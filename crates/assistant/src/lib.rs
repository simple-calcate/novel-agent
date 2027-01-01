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

#[derive(Copy, Clone, Debug, Serialize, Deserialize, JsonSchema, Eq, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Tool {
    ListChapters,
    ReadChapter,
    SearchBook,
    FindMaterials,
    ProposeCard,
    ProposeProse,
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
    ].into_iter().map(|(name,scope,description)|AssistantTool{name,scope,description}).collect()
}
