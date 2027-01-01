//! Tokenize locally on the blocking pool outside the manuscript mutex. Only
//! the separate, explicit limits request can contact the configured service.
use super::{Failure, LIMIT, Tool, cancellable, catalog, client, collect, schema, url, validate};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Measurement {
    request_id: String,
    model: String,
    encoding: String,
    tools: Vec<Tool>,
    parts: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tokens {
    encoding: &'static str,
    tools: usize,
    parts: Vec<usize>,
}

fn measure_text(req: Measurement) -> Result<Tokens, Failure> {
    if req.parts.len() > 512 || req.parts.iter().map(String::len).sum::<usize>() > 4 * LIMIT {
        return Err("单次计数的材料过多。");
    }
    let name = req.model.rsplit('/').next().unwrap_or_default();
    let encoding = match req.encoding.as_str() {
        "auto" => tiktoken::model_to_encoding(name)
            .filter(|s| tiktoken::get_encoding(s).is_some())
            .unwrap_or("bytes"),
        "bytes" => "bytes",
        "cl100k_base" => "cl100k_base",
        "o200k_base" => "o200k_base",
        "o200k_harmony" => "o200k_harmony",
        "qwen2" => "qwen2",
        "qwen3_5" => "qwen3_5",
        "deepseek_v3" => "deepseek_v3",
        "deepseek_v4" => "deepseek_v4",
        _ => return Err("未安装所选分词器。"),
    };
    let tokenizer = tiktoken::get_encoding(encoding);
    let count = |text: &str| tokenizer.map_or_else(|| text.len(), |enc| enc.count(text));
    let schemas: Vec<_> = catalog()
        .into_iter()
        .filter(|tool| req.tools.contains(&tool.name))
        .map(schema)
        .collect();
    let tools = if schemas.is_empty() {
        0
    } else {
        count(&Value::Array(schemas).to_string())
    };
    Ok(Tokens {
        encoding,
        tools,
        parts: req.parts.iter().map(|s| count(s)).collect(),
    })
}

pub async fn measure(req: Measurement) -> Result<Tokens, Failure> {
    validate(&req.model, "")?;
    if req.request_id.len() > 80 {
        return Err("计数请求无效。");
    }
    tokio::task::spawn_blocking(move || measure_text(req))
        .await
        .map_err(|_| "本机分词失败。")?
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Probe {
    request_id: String,
    endpoint: String,
    key: String,
    model: String,
    worker: Option<String>,
}

#[derive(Serialize)]
pub struct Limits {
    main: Option<u32>,
    worker: Option<u32>,
}

// Providers exposing only IDs or an output cap give no reliable window size.
// Never substitute the largest entry, a substring match, or max_tokens.
fn context(data: &Value, model: &str) -> Option<u32> {
    let mut rows = data
        .get("data")?
        .as_array()?
        .iter()
        .filter(|item| item.get("id").and_then(Value::as_str) == Some(model));
    let entry = rows.next()?;
    if rows.next().is_some() {
        return None;
    }
    [
        "/context_length",
        "/context_window",
        "/max_context_length",
        "/max_model_len",
        "/max_position_embeddings",
        "/top_provider/context_length",
    ]
    .iter()
    .filter_map(|p| entry.pointer(p)?.as_u64())
    .filter(|n| (1024..=16_777_216).contains(n))
    .min()
    .map(|n| n as u32)
}

pub async fn limits(req: Probe) -> Result<Limits, Failure> {
    validate(&req.model, &req.key)?;
    if let Some(worker) = &req.worker {
        validate(worker, "")?;
    }
    let mut address = url(&req.endpoint)?;
    let root = address
        .path()
        .strip_suffix("/chat/completions")
        .ok_or("模型服务地址不正确。")?;
    address.set_path(&format!("{root}/models"));
    let mut request = client()?.get(address).timeout(Duration::from_secs(12));
    if !req.key.trim().is_empty() {
        request = request.bearer_auth(req.key.trim());
    }
    cancellable(req.request_id, async {
        let response = request
            .send()
            .await
            .map_err(|_| "无法读取模型列表。可手动填写上下文窗口。")?;
        if !response.status().is_success() {
            return Err("服务未提供模型列表，请核对连接或手动填写窗口。");
        }
        let raw = collect(response, LIMIT)
            .await
            .map_err(|_| "模型列表过大或传输中断。请手动填写窗口。")?;
        let data: Value = serde_json::from_slice(&raw).map_err(|_| "未识别服务返回的模型列表。")?;
        Ok(Limits {
            main: context(&data, req.model.trim()),
            worker: req.worker.and_then(|name| context(&data, name.trim())),
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_use_matching_model_window_never_output_or_sibling_limits() {
        let data = json!({"data":[
            {"id":"lead-v2","context_length":131072},
            {"id":"lead","max_tokens":9000,"context_length":65536,"top_provider":{"context_length":32768}},
            {"id":"worker","max_model_len":8192},
            {"id":"unused","max_completion_tokens":4096},
            {"id":"duplicate","context_window":4096},{"id":"duplicate","context_window":9000}
        ]});
        assert_eq!(context(&data, "lead"), Some(32768));
        assert_eq!(context(&data, "worker"), Some(8192));
        for name in ["le", "unused", "duplicate"] {
            assert_eq!(context(&data, name), None);
        }
    }

    #[test]
    fn real_local_token_counts_and_conservative_unknown_models() {
        let run = |model: &str, encoding: &str| {
            measure_text(Measurement {
                request_id: "meter".into(),
                model: model.into(),
                encoding: encoding.into(),
                tools: vec![Tool::FindMaterials],
                parts: vec![
                    "hello world".into(),
                    "沈霜回到青桐渡。".into(),
                    "𠮷🌙".into(),
                ],
            })
            .unwrap()
        };
        let gpt = run("gpt-4o", "auto");
        assert_eq!(gpt.encoding, "o200k_base");
        assert_eq!(gpt.parts[0], 2);
        assert!(gpt.parts[1] < "沈霜回到青桐渡。".len() && gpt.tools > 50);
        assert_eq!(run("local", "o200k_base").parts, gpt.parts);
        assert_eq!(run("unknown", "auto").parts, [11, 24, 8]);
        assert_eq!(run("local/Qwen2.5-7B", "auto").encoding, "qwen2");
        assert_eq!(run("deepseek-v3", "auto").encoding, "deepseek_v3");
    }
}
