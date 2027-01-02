use super::{AssistantTool, Tool, catalog};
use reqwest::{Client, Url, redirect::Policy};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    net::IpAddr,
    sync::{Mutex, OnceLock},
    time::Duration,
};
use tokio::sync::oneshot;

pub mod budget;
mod stream;
type Failure = &'static str;
const LIMIT: usize = 512 * 1024;
const INVALID: Failure = "模型返回的数据不符合对话格式，请检查模型名称和接口地址。";
const LARGE: Failure = "这轮对话太长，请缩短选文或开始新对话。";
const STOP: Failure = "本次请求已停止。";
static ACTIVE: Mutex<BTreeMap<String, oneshot::Sender<()>>> = Mutex::new(BTreeMap::new());

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Chat {
    request_id: String,
    endpoint: String,
    model: String,
    key: String,
    tools: Vec<Tool>,
    messages: Vec<Message>,
}
#[derive(Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Role {
    System,
    Assistant,
    User,
    Tool,
}
#[derive(Deserialize, Serialize)]
pub struct Message {
    role: Role,
    content: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tool_call_id: Option<String>,
    #[serde(
        default,
        deserialize_with = "nullable_calls",
        skip_serializing_if = "Vec::is_empty"
    )]
    tool_calls: Vec<Call>,
}
fn nullable_calls<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<Call>, D::Error> {
    Ok(Option::<Vec<Call>>::deserialize(d)?.unwrap_or_default())
}
#[derive(Deserialize, Serialize)]
struct Call {
    id: String,
    #[serde(rename = "type")]
    kind: String,
    function: Function,
}
#[derive(Deserialize, Serialize)]
struct Function {
    name: Tool,
    arguments: String,
}
#[derive(Deserialize)]
struct Response {
    choices: Vec<Choice>,
}
#[derive(Deserialize)]
struct Choice {
    message: Message,
}

fn schema(tool: AssistantTool) -> Value {
    use Tool::*;
    let text = json!({"type":"string"});
    let position = json!({"type":"integer","minimum":0});
    let category = json!({"type":"string","enum":["outline","person","time","world","idea"]});
    let input = || json!({"text":text, "a":{"type":"integer"},"b":{"type":"integer"},"c":{"type":"integer"},"d":{"type":"integer"}});
    let (props, required) = match &tool.name {
        ListChapters => (json!({"offset":position}), json!([])),
        ReadChapter => (json!({"chapter":text,"offset":position}), json!([])),
        SearchBook => (json!({"query":text}), json!(["query"])),
        FindMaterials => (
            json!({"query":text,"category":category,"id":text,"offset":position}),
            json!([]),
        ),
        ProposeCard => (
            json!({"category":category,"title":text,"content":text,"id":text}),
            json!(["category", "title", "content"]),
        ),
        ProposeProse => (json!({"content":text}), json!(["content"])),
        TestPlugin => (
            json!({"id":{"type":"string","pattern":"^[a-z][a-z0-9_]{0,31}$"},
            "title":text,"description":text,"source":text,
            "tests":{"type":"array","minItems":2,"maxItems":8,"items":{
                "type":"object","additionalProperties":false,"required":["input","expect"],
                "properties":{"input":{"type":"object","properties":input(),"additionalProperties":false},
                    "expect":{"type":"integer"},"marks":{"type":"array","items":{"type":"integer"},"maxItems":64}}
            }}}),
            json!(["id", "title", "description", "source", "tests"]),
        ),
        LoadPlugin => (json!({"ticket":text}), json!(["ticket"])),
        ReadPlugin => (json!({"id":text}), json!(["id"])),
        Plugin(_) => {
            let mut props = input();
            props["source"] = json!({"type":"string","enum":["input","excerpt","chapter"]});
            props["offset"] = position;
            (props, json!([]))
        }
    };
    json!({"type":"function","function":{"name":tool.name,"description":tool.description,
        "parameters":{"type":"object","properties":props,"additionalProperties":false,"required":required}}})
}

fn schemas(tools: &[Tool]) -> Result<Vec<Value>, Failure> {
    if tools.len() > 17 {
        return Err(INVALID);
    }
    let mut names = BTreeSet::new();
    let mut result: Vec<_> = catalog()
        .into_iter()
        .filter(|t| tools.contains(&t.name))
        .map(schema)
        .collect();
    for t in tools {
        if let Tool::Plugin(name) = t {
            if !names.insert(name) || names.len() > 8 {
                return Err(INVALID);
            }
            result.push(schema(AssistantTool{
                name:t.clone(),scope:"book",
                description:"在本机计算，source 默认 input 取 text，excerpt 取已附节选，chapter 需正文授权。返回 value 和 marks。",
            }));
        }
    }
    Ok(result)
}

fn url(endpoint: &str) -> Result<Url, Failure> {
    let invalid = "请使用 HTTPS 接口或本机 HTTP 地址，地址不能含密钥、参数或片段。";
    let mut url = Url::parse(endpoint.trim()).map_err(|_| invalid)?;
    let host = url.host_str().ok_or(invalid)?;
    let local = host == "localhost"
        || host
            .trim_matches(['[', ']'])
            .parse::<IpAddr>()
            .is_ok_and(|a| a.is_loopback());
    if !(url.scheme() == "https" || local && url.scheme() == "http")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(invalid);
    }
    let base = url.path().trim_end_matches('/');
    let path = if base.ends_with("/chat/completions") {
        base.to_owned()
    } else {
        format!("{base}/chat/completions")
    };
    url.set_path(&path);
    Ok(url)
}

// Client construction and all network I/O happen outside the writer mutex.
fn client() -> Result<&'static Client, Failure> {
    static CLIENT: OnceLock<Result<Client, Failure>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            Client::builder()
                .no_proxy()
                .redirect(Policy::none())
                .connect_timeout(Duration::from_secs(12))
                .timeout(Duration::from_secs(100))
                .build()
                .map_err(|_| "无法初始化模型连接。")
        })
        .as_ref()
        .map_err(|e| *e)
}
type Progress<'a> = &'a (dyn Fn(String) -> Result<(), Failure> + Sync);
async fn deliver(req: Chat, progress: Option<Progress<'_>>) -> Result<Message, Failure> {
    let endpoint = url(&req.endpoint)?;
    validate(&req.model, &req.key)?;
    if req.messages.is_empty() || req.messages.len() > 512 {
        return Err(LARGE);
    }
    let mut payload =
        json!({"model":req.model.trim(),"messages":req.messages,"stream":progress.is_some()});
    let tools = schemas(&req.tools)?;
    if !tools.is_empty() {
        payload["tools"] = Value::Array(tools)
    }
    let reply = submit(endpoint, &req.key, payload, !req.tools.is_empty()).await?;
    if let Some(send) = progress
        && reply
            .headers()
            .get("content-type")
            .and_then(|s| s.to_str().ok())
            .is_some_and(|s| {
                s.split(';')
                    .next()
                    .unwrap_or("")
                    .trim()
                    .eq_ignore_ascii_case("text/event-stream")
            })
    {
        return stream::read(reply, &req.tools, send).await;
    }
    // Some providers ignore stream=true and reply with a regular completion.
    // Accept that response in place, without billing the author a second time.
    let bytes = collect(reply, LIMIT).await?;
    decode(&bytes, &req.tools)
}

fn validate(model: &str, key: &str) -> Result<(), Failure> {
    if model.trim().is_empty()
        || model.len() > 256
        || key.len() > 8192
        || key.chars().any(char::is_control)
    {
        return Err("请检查模型名称与密钥。");
    }
    Ok(())
}
async fn submit(
    endpoint: Url,
    key: &str,
    payload: Value,
    tools: bool,
) -> Result<reqwest::Response, Failure> {
    let data = serde_json::to_vec(&payload).map_err(|_| LARGE)?;
    if data.len() > LIMIT {
        return Err(LARGE);
    }
    let mut request = client()?
        .post(endpoint)
        .header("Content-Type", "application/json")
        .body(data);
    if !key.trim().is_empty() {
        request = request.bearer_auth(key.trim())
    }
    let reply = request.send().await.map_err(|e| {
        if e.is_timeout() {
            "模型响应超时，已停止等待。"
        } else {
            "无法连接模型，请确认服务已启动并检查地址。"
        }
    })?;
    if !reply.status().is_success() {
        return Err(match reply.status().as_u16() {
            301..=399 => "模型地址发生跳转，已停止。请直接填写最终地址。",
            401 | 403 => "模型服务未授权。请检查本次会话的密钥。",
            404 => "模型或接口不存在。请检查模型名称和接口地址。",
            429 => "模型服务繁忙或额度不足，请稍后再试。",
            400 | 422 if tools => {
                "请求被模型拒绝。检查模型名称，或在助手设置中关闭工具调用后重试。"
            }
            _ => "模型服务未完成请求，请检查服务设置后重试。",
        });
    }
    Ok(reply)
}
async fn collect(mut reply: reqwest::Response, limit: usize) -> Result<Vec<u8>, Failure> {
    if reply.content_length().is_some_and(|n| n > limit as u64) {
        return Err(if limit == LIMIT {
            LARGE
        } else {
            "插画超过大小限制，请改用较小的输出。"
        });
    }
    let mut bytes = Vec::new();
    while let Some(part) = reply.chunk().await.map_err(|_| "模型回复中断，请重试。")? {
        if bytes.len() + part.len() > limit {
            return Err(if limit == LIMIT {
                LARGE
            } else {
                "插画超过大小限制，请改用较小的输出。"
            });
        }
        bytes.extend_from_slice(&part);
    }
    Ok(bytes)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Portrait {
    request_id: String,
    endpoint: String,
    model: String,
    key: String,
    prompt: String,
}

fn portrait_url(endpoint: &str) -> Result<Url, Failure> {
    // Normalize the same trusted service root as chat. A response-supplied
    // URL is never fetched, even when it belongs to the configured provider.
    let mut address = url(endpoint)?;
    let root = address
        .path()
        .strip_suffix("/chat/completions")
        .ok_or(INVALID)?;
    address.set_path(&format!("{root}/images/generations"));
    Ok(address)
}
#[derive(Deserialize)]
struct Illustration {
    data: Vec<EncodedImage>,
}
#[derive(Deserialize)]
struct EncodedImage {
    b64_json: String,
}
fn picture(bytes: &[u8]) -> Result<String, Failure> {
    let message = "没有收到有效的插画。请使用能返回 b64_json 图像的绘图模型。";
    let raw: Illustration = serde_json::from_slice(bytes).map_err(|_| message)?;
    let data = raw.data.into_iter().next().ok_or(message)?.b64_json;
    if data.len() < 12
        || data.len() > 11_184_812
        || !data
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'+' | b'/' | b'='))
    {
        return Err(message);
    }
    Ok(data)
}
pub async fn portrait(req: Portrait) -> Result<String, Failure> {
    validate(&req.model, &req.key)?;
    if req.prompt.trim().is_empty()
        || req.prompt.chars().count() > 1800
        || req.prompt.contains('\0')
    {
        return Err("请填写不超过 1800 字的画面描述。");
    }
    let endpoint = portrait_url(&req.endpoint)?;
    let payload =
        json!({"model":req.model.trim(),"prompt":req.prompt.trim(),"size":"1024x1024","n":1});
    cancellable(req.request_id, async {
        let reply = submit(endpoint, &req.key, payload, false).await?;
        let bytes = collect(reply, 12 * 1024 * 1024).await?;
        picture(&bytes)
    })
    .await
}

fn decode(bytes: &[u8], allowed: &[Tool]) -> Result<Message, Failure> {
    let response: Response = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
    let message = response.choices.into_iter().next().ok_or(INVALID)?.message;
    if message.role != Role::Assistant
        || message.tool_call_id.is_some()
        || message.tool_calls.len() > 6
        || (message.tool_calls.is_empty()
            && message
                .content
                .as_deref()
                .is_none_or(|s| s.trim().is_empty()))
    {
        return Err(INVALID);
    }
    let mut ids = BTreeSet::new();
    for call in &message.tool_calls {
        if call.kind != "function"
            || call.id.is_empty()
            || call.id.len() > 192
            || !ids.insert(&call.id)
            || !allowed.contains(&call.function.name)
            || call.function.arguments.len() > 64000
        {
            return Err("模型申请了本轮未开放的工具或参数不合规，请检查授权范围。");
        }
    }
    Ok(message)
}

struct Pending(String);
impl Drop for Pending {
    fn drop(&mut self) {
        if let Ok(mut active) = ACTIVE.lock() {
            active.remove(&self.0);
        }
    }
}
pub fn cancel(id: &str) {
    if let Ok(mut active) = ACTIVE.lock()
        && let Some(sender) = active.remove(id)
    {
        let _ = sender.send(());
    }
}
pub async fn chat(req: Chat) -> Result<Message, Failure> {
    cancellable(req.request_id.clone(), deliver(req, None)).await
}
pub async fn chat_stream(
    req: Chat,
    send: impl Fn(String) -> Result<(), Failure> + Sync,
) -> Result<Message, Failure> {
    cancellable(req.request_id.clone(), deliver(req, Some(&send))).await
}
async fn cancellable<T>(
    id: String,
    work: impl Future<Output = Result<T, Failure>>,
) -> Result<T, Failure> {
    let (send, stop) = oneshot::channel();
    {
        let mut active = ACTIVE.lock().map_err(|_| STOP)?;
        if id.len() > 80 || id.len() < 12 || active.len() >= 4 || active.contains_key(&id) {
            return Err("已有请求正在处理，请稍后再试。");
        }
        active.insert(id.clone(), send);
    }
    let _pending = Pending(id);
    tokio::select! { biased; _=stop=>Err(STOP), result=work=>result }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn envelope_fits_history_reserve() {
        // Keep in sync with fitHistory in agents/history.ts. A control
        // character can expand into six JSON bytes in the model name.
        let mut names: Vec<_> = catalog().into_iter().map(|t| t.name).collect();
        names.extend((0..8).map(|i| Tool::Plugin(format!("keel_a{i:031}"))));
        let tools = schemas(&names).unwrap();
        let payload = json!({
            "model": "\0".repeat(256), "messages": [], "stream": false, "tools": tools
        });
        assert!(serde_json::to_vec(&payload).unwrap().len() + 496 * 1024 <= LIMIT);
    }

    #[test]
    fn every_dynamic_tool_must_be_declared_for_this_round() {
        let enabled = Tool::Plugin("keel_echo".into());
        let response = |name: &str| {
            serde_json::to_vec(&json!({"choices":[{"message":{"role":"assistant","content":null,"tool_calls":[{"type":"function","id":"1","function":{"name":name,"arguments":"{}"}}]}}]})).unwrap()
        };
        assert!(decode(&response("keel_echo"), std::slice::from_ref(&enabled)).is_ok());
        assert!(decode(&response("keel_other"), std::slice::from_ref(&enabled)).is_err());
        for bad in [
            "system.reload",
            "keel_",
            "keel_../book",
            "keel_1test",
            "keel_a-b",
        ] {
            assert!(serde_json::from_value::<Tool>(json!(bad)).is_err());
        }
        assert!(schemas(&[enabled.clone(), enabled]).is_err());
    }

    #[test]
    fn endpoint_boundary() {
        for addr in [
            "http://example.org",
            "https://user:pass@host",
            "http://127.0.0.1.invalid",
            "file:///tmp/model",
            "https://example.org/v1?token=bad",
            "https://example.org/#foo",
        ] {
            assert!(url(addr).is_err(), "{addr}");
        }
        assert_eq!(
            url("http://[::1]:8123/v1/").unwrap().as_str(),
            "http://[::1]:8123/v1/chat/completions"
        );
        assert_eq!(
            url("https://example.org/v1/chat/completions/")
                .unwrap()
                .path(),
            "/v1/chat/completions"
        );
    }
    #[test]
    fn portrait_uses_the_chat_origin_and_never_fetches_response_urls() {
        for addr in [
            "https://api.example/v1/",
            "https://api.example/v1/chat/completions",
        ] {
            assert_eq!(
                portrait_url(addr).unwrap().as_str(),
                "https://api.example/v1/images/generations"
            );
        }
        assert!(portrait_url("https://user@example.org/v1").is_err());
        assert!(portrait_url("http://example.org/v1").is_err());
        assert_eq!(
            picture(br#"{"data":[{"b64_json":"iVBORw0KGgoAAA=="}]}"#).unwrap(),
            "iVBORw0KGgoAAA=="
        );
        for reply in [
            r#"{"data":[{"url":"http://localhost/a.png"}]}"#,
            r#"{"data":[{"b64_json":"data:text/html,hello"}]}"#,
            r#"{"data":[]}"#,
        ] {
            assert!(picture(reply.as_bytes()).is_err());
        }
    }
    #[test]
    fn only_declared_calls_are_accepted() {
        let response = json!({"choices":[{"message":{"role":"assistant","content":null,"tool_calls":[{"type":"function","id":"1","function":{"name":"read_chapter","arguments":"{}"}}]}}]});
        let raw = serde_json::to_vec(&response).unwrap();
        assert!(decode(&raw, &[Tool::ReadChapter]).is_ok());
        assert!(decode(&raw, &[Tool::ProposeCard]).is_err());
        assert!(decode(b"{}", &[]).is_err());
        let plain =
            br#"{"choices":[{"message":{"role":"assistant","content":"ok","tool_calls":null}}]}"#;
        assert_eq!(decode(plain, &[]).unwrap().content.as_deref(), Some("ok"));
    }
}
