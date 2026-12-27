//! Parse Chat Completions SSE in the host. Only visible text deltas leave the
//! adapter. Tool calls must be complete and pass the same checks as a normal
//! response before the frontend can see them.
use super::{Failure, INVALID, LARGE, LIMIT, Message, Progress, Role, Tool, decode};
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::BTreeMap,
    time::{Duration, Instant},
};

const INTERRUPTED: Failure = "模型回复中断，未提交这次结果。可以重试或关闭边生成边显示。";
// The envelope repeats model metadata for every token.
const WIRE_LIMIT: usize = 8 * LIMIT;
#[derive(Deserialize)]
struct Event {
    choices: Vec<Choice>,
    error: Option<serde_json::Value>,
}
#[derive(Deserialize)]
struct Choice {
    index: Option<usize>,
    delta: Option<Delta>,
    finish_reason: Option<String>,
}
#[derive(Deserialize)]
struct Delta {
    role: Option<Role>,
    content: Option<String>,
    tool_calls: Option<Vec<Fragment>>,
}
#[derive(Deserialize)]
struct Fragment {
    index: usize,
    id: Option<String>,
    #[serde(rename = "type")]
    kind: Option<String>,
    function: Option<Function>,
}
#[derive(Deserialize)]
struct Function {
    name: Option<String>,
    arguments: Option<String>,
}
#[derive(Default)]
struct PartialCall {
    id: String,
    kind: String,
    name: String,
    arguments: String,
}
#[derive(Default)]
struct Stream {
    received: usize,
    line: Vec<u8>,
    event: Vec<u8>,
    text: String,
    calls: BTreeMap<usize, PartialCall>,
    finished: bool,
}
impl Stream {
    // Frame bytes, not strings. A transport chunk can split a UTF-8 scalar,
    // a CRLF pair, a JSON token or any part of a function argument.
    fn feed(&mut self, bytes: &[u8]) -> Result<(), Failure> {
        self.received += bytes.len();
        if self.received > WIRE_LIMIT {
            return Err(LARGE);
        }
        for part in bytes.split_inclusive(|&b| b == b'\n') {
            if self.finished {
                break;
            }
            self.line.extend_from_slice(part);
            if self.line.len() > LIMIT {
                return Err(LARGE);
            }
            if !self.line.ends_with(b"\n") {
                continue;
            }
            self.line.pop();
            if self.line.ends_with(b"\r") {
                self.line.pop();
            }
            if self.line.is_empty() && !self.event.is_empty() {
                self.on_event()?;
                self.event.clear();
            } else if let Some(field) = self.line.strip_prefix(b"data:") {
                if !self.event.is_empty() {
                    self.event.push(b'\n')
                }
                self.event
                    .extend_from_slice(field.strip_prefix(b" ").unwrap_or(field));
                if self.event.len() > LIMIT {
                    return Err(LARGE);
                }
            }
            self.line.clear();
        }
        Ok(())
    }
    fn on_event(&mut self) -> Result<(), Failure> {
        if self.event.trim_ascii() == b"[DONE]" {
            self.finished = true;
            return Ok(());
        }
        let event: Event = serde_json::from_slice(&self.event).map_err(|_| INVALID)?;
        if event.error.is_some() {
            return Err(INTERRUPTED);
        }
        // Usage reports have no choices. Never concatenate alternatives.
        let Some(choice) = event
            .choices
            .into_iter()
            .find(|c| c.index.unwrap_or(0) == 0)
        else {
            return Ok(());
        };
        match choice.finish_reason.as_deref() {
            None | Some("") => {}
            Some("stop" | "tool_calls") => self.finished = true,
            _ => return Err(INTERRUPTED),
        }
        let Some(delta) = choice.delta else {
            return Ok(());
        };
        if delta.role.is_some_and(|r| r != Role::Assistant) {
            return Err(INVALID);
        }
        if let Some(text) = delta.content {
            self.text.push_str(&text);
            if self.text.len() > LIMIT {
                return Err(LARGE);
            }
        }
        for part in delta.tool_calls.unwrap_or_default() {
            if part.index >= 6 {
                return Err(INVALID);
            }
            let call = self.calls.entry(part.index).or_default();
            if let Some(id) = part.id {
                call.id.push_str(&id)
            }
            if let Some(kind) = part.kind {
                call.kind.push_str(&kind)
            }
            if let Some(function) = part.function {
                if let Some(name) = function.name {
                    call.name.push_str(&name)
                }
                if let Some(args) = function.arguments {
                    call.arguments.push_str(&args)
                }
            }
            if call.id.len() > 192
                || call.kind.len() > 16
                || call.name.len() > 64
                || call.arguments.len() > 64000
            {
                return Err(INVALID);
            }
        }
        Ok(())
    }
    fn finish(mut self, allowed: &[Tool]) -> Result<Message, Failure> {
        if !self.finished {
            self.feed(b"\n\n")?;
        }
        if !self.finished {
            return Err(INTERRUPTED);
        }
        let mut calls = Vec::new();
        for (index, c) in self.calls {
            if index != calls.len() {
                return Err(INVALID);
            }
            calls.push(
                json!({"id":c.id,"type":c.kind,"function":{"name":c.name,"arguments":c.arguments}}),
            );
        }
        let message = json!({"role":"assistant","content":(!self.text.is_empty()).then_some(self.text),"tool_calls":calls});
        let bytes =
            serde_json::to_vec(&json!({"choices":[{"message":message}]})).map_err(|_| INVALID)?;
        if bytes.len() > LIMIT {
            return Err(LARGE);
        }
        decode(&bytes, allowed)
    }
}
pub(super) async fn read(
    mut reply: reqwest::Response,
    allowed: &[Tool],
    send: Progress<'_>,
) -> Result<Message, Failure> {
    let mut stream = Stream::default();
    let mut offset = 0;
    let mut last = Instant::now();
    while let Some(part) = reply.chunk().await.map_err(|_| INTERRUPTED)? {
        stream.feed(&part)?;
        if stream.finished {
            break;
        }
        if stream.text.len() > offset
            && (offset == 0 || last.elapsed() >= Duration::from_millis(35))
        {
            send(stream.text[offset..].to_owned())?;
            offset = stream.text.len();
            last = Instant::now();
        }
    }
    stream.finish(allowed)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn event(delta: serde_json::Value) -> Vec<u8> {
        format!(
            "data: {}\r\n\r\n",
            json!({"choices":[{"index":0,"delta":delta}]})
        )
        .into_bytes()
    }
    #[test]
    fn split_utf8_metadata_and_finish_marker() {
        let mut bytes = b": heartbeat\r\n\r\nevent: message\n".to_vec();
        bytes.extend(event(
            json!({"role":"assistant","reasoning_content":"private","content":"落潮🌒"}),
        ));
        bytes.extend(b"data: {\"choices\":\ndata: [{\"delta\":{\"content\":\"!\"}}]}\n\n");
        bytes.extend(b"data: {\"choices\":[],\"usage\":{\"total_tokens\":4}}\n\ndata: [DONE]");
        for width in [1, 2, 3, 7, 29, 1024] {
            let mut s = Stream::default();
            for part in bytes.chunks(width) {
                s.feed(part).unwrap()
            }
            assert_eq!(s.text, "落潮🌒!");
            let msg = s.finish(&[]).unwrap();
            assert_eq!(msg.content.as_deref(), Some("落潮🌒!"));
        }
    }
    #[test]
    fn interleaved_fragments_still_require_permission_and_unique_ids() {
        let stream = |id: &str| {
            let mut s = Stream::default();
            s.feed(&event(json!({"role":"assistant","tool_calls":[
                {"index":1,"id":id,"type":"function","function":{"name":"propose_","arguments":"{\"content\":"}},
                {"index":0,"id":"a","type":"function","function":{"name":"read_chapter","arguments":"{"}}
            ]}))).unwrap();
            s.feed(&event(json!({"tool_calls":[
                {"index":0,"function":{"arguments":"}"}},
                {"index":1,"function":{"name":"prose","arguments":"\"雪\"}"}}
            ]})))
            .unwrap();
            s.feed(b"data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"tool_calls\"}]}\n\n")
                .unwrap();
            s
        };
        let allowed = [Tool::ProposeProse, Tool::ReadChapter];
        assert!(stream("b").finish(&[Tool::ProposeProse]).is_err());
        assert!(stream("a").finish(&allowed).is_err());
        let msg = stream("b").finish(&allowed).unwrap();
        assert_eq!(msg.content, None);
        assert_eq!(msg.tool_calls[0].function.name, Tool::ReadChapter);
        assert_eq!(msg.tool_calls[1].function.arguments, "{\"content\":\"雪\"}");
    }
    #[test]
    fn never_complete_a_broken_or_oversized_stream() {
        let mut s = Stream::default();
        s.feed(&event(json!({"content":"前半段"}))).unwrap();
        assert!(s.finish(&[]).is_err());
        for bad in [
            event(json!({"role":"user","content":"wrong role"})),
            event(json!({"tool_calls":[{"index":6}]})),
            event(json!({"tool_calls":[{"index":0,"function":{"arguments":"x".repeat(64001)}}]})),
            b"data: {\"choices\":[{\"finish_reason\":\"length\"}]}\n\n".to_vec(),
            b"data: {\"choices\":[],\"error\":{\"message\":\"do not echo\"}}\n\n".to_vec(),
            vec![b'x'; LIMIT + 1],
        ] {
            assert!(Stream::default().feed(&bad).is_err());
        }
        let mut s = Stream::default();
        s.feed(&event(json!({"tool_calls":[{"index":1,"type":"function","id":"b","function":{"name":"read_chapter","arguments":"{}"}}]}))).unwrap();
        s.feed(b"data: [DONE]\n\n").unwrap();
        assert!(s.finish(&[Tool::ReadChapter]).is_err());
    }
}
