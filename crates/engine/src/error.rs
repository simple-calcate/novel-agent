use serde::Serialize;
use std::fmt;

pub type Result<T> = std::result::Result<T, Fault>;

#[derive(Debug, Clone, Serialize)]
pub struct Fault {
    pub code: &'static str,
    pub message: String,
}

impl Fault {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new("invalid", message)
    }
    pub fn plan(message: impl Into<String>) -> Self {
        Self::new("plan", message)
    }
    pub fn missing(what: &str) -> Self {
        Self::new("missing", format!("找不到{what}，请刷新后再试。"))
    }
    pub fn conflict() -> Self {
        Self::new(
            "conflict",
            "文稿已在其他窗口更新。为保留两份改动，已停止覆盖，请先导出当前草稿。",
        )
    }
}
impl fmt::Display for Fault {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.message)
    }
}
impl std::error::Error for Fault {}
impl From<rusqlite::Error> for Fault {
    fn from(err: rusqlite::Error) -> Self {
        Self::new("storage", format!("本地数据库错误（{err}）"))
    }
}
impl From<std::io::Error> for Fault {
    fn from(err: std::io::Error) -> Self {
        Self::new("io", format!("读写失败（{err}）"))
    }
}
impl From<serde_json::Error> for Fault {
    fn from(err: serde_json::Error) -> Self {
        Self::new("format", format!("数据格式不正确（{err}）"))
    }
}

impl From<keel_runtime::Error> for Fault {
    fn from(error: keel_runtime::Error) -> Self {
        use keel_runtime::Kind;
        let code = match error.kind {
            Kind::Method => "method",
            Kind::Invalid => "invalid",
            Kind::Format => "format",
            Kind::Stale => "stale",
            _ => "plan",
        };
        Self::new(code, error.message)
    }
}
