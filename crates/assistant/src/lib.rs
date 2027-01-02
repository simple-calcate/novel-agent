//! Tool catalog and stateless Chat Completions adapter. This crate cannot
//! open a manuscript, read a file or execute model-provided commands.
#![forbid(unsafe_code)]
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
#[cfg(feature = "transport")]
mod transport;
#[cfg(feature = "transport")]
pub use transport::budget::{Limits, Measurement, Probe, Tokens, limits, measure};
#[cfg(feature = "transport")]
pub use transport::{Chat, Message, Portrait, cancel, chat, chat_stream, portrait};

#[derive(Clone, Debug, Serialize, Deserialize, JsonSchema, Eq, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Tool {
    ListChapters,
    ReadChapter,
    SearchBook,
    FindMaterials,
    ProposeCard,
    ProposeProse,
    TestPlugin,
    LoadPlugin,
    ReadPlugin,
    // Not a static catalog entry. Each turn receives just the names from
    // this book and connection. Never treat a wire name as an RPC route.
    #[serde(untagged)]
    #[schemars(skip)]
    Plugin(#[serde(deserialize_with = "plugin_name")] String),
}

fn plugin_name<'de, D: serde::Deserializer<'de>>(input: D) -> Result<String, D::Error> {
    let name = String::deserialize(input)?;
    if name.strip_prefix("keel_").is_some_and(|id| {
        (1..=32).contains(&id.len())
            && id.as_bytes()[0].is_ascii_lowercase()
            && id
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
    }) {
        Ok(name)
    } else {
        Err(serde::de::Error::custom("未知的工具名。"))
    }
}

#[derive(Clone, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct AssistantTool {
    pub name: Tool,
    pub scope: &'static str,
    pub description: &'static str,
}
pub fn catalog() -> Vec<AssistantTool> {
    use Tool::*;
    [
        (ListChapters,"prose","查看当前作品的章节目录与章节 ID"),
        (ReadChapter,"prose","读本书的指定章节。留空读当前章，按字符偏移分页"),
        (SearchBook,"prose","在本书内搜索词句，返回所在章节、段落与上下文"),
        (FindMaterials,"materials","按类型或关键词查本书大纲、人物、时间线、设定或灵感。partial 表示节选。用返回的 id 和 offset=next 逐页读取原文。修订前必须读完同一版原文，随文思路只读"),
        (ProposeCard,"draft","提交一项大纲、人物、时间线、设定或灵感草稿。需要作者手动采纳。更新时带原素材的 id 及完整新内容"),
        (ProposeProse,"draft","向作者提议插入或替换选文。只提交纯小说正文，不含标题、解释或标记，需作者手动采纳"),
        (TestPlugin,"plugin","为本书编写受限 Rust 函数体，附 2–8 组不同的虚构输入与预期。测试失败按错误修正再试。成功不代表安装，仅获准启用时返回临时凭据。"),
        (LoadPlugin,"plugin","用本次任务 test_plugin 已返回的凭据发布通过测试的版本。成功后下轮即可调用新工具。"),
        (ReadPlugin,"plugin","按插件 id 读取当前连接在本书已启用的插件源码和测试，修改前先读取。"),
    ].into_iter().map(|(name,scope,description)|AssistantTool{name,scope,description}).collect()
}
