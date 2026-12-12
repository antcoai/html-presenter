//! Phiên trò chuyện do app tự giữ, không dựa vào phiên của Claude/ChatGPT/Gemini: đổi nhà cung cấp lúc nào cũng còn nguyên ngữ cảnh.
//! Mỗi bộ slide một "sổ": { key, active, brief (ghi nhớ chung), chats: [{ id, at, messages, summary?: { text, upto } }] }.
//! Chuyển từ src/ai/history.js.

use crate::util::head;
use crate::context::{fix_brief, line, turn_numbers, Brief, Message, Summary};
use crate::util::{char_len, now_ms, rid};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Chat {
    pub id: String,
    #[serde(default)]
    pub at: i64,
    #[serde(default)]
    pub messages: Vec<Message>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<Summary>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Book {
    pub key: String,
    pub active: String,
    pub brief: Brief,
    pub chats: Vec<Chat>,
}

impl Book {
    pub fn chat(&self, id: &str) -> Option<&Chat> {
        self.chats.iter().find(|c| c.id == id)
    }
    pub fn chat_mut(&mut self, id: &str) -> Option<&mut Chat> {
        self.chats.iter_mut().find(|c| c.id == id)
    }
    /// Cuộc đang mở (luôn có).
    pub fn active_chat(&self) -> &Chat {
        self.chat(&self.active).unwrap_or_else(|| self.chats.last().expect("sổ luôn có ít nhất một cuộc"))
    }
    pub fn active_chat_mut(&mut self) -> &mut Chat {
        let id = if self.chats.iter().any(|c| c.id == self.active) { self.active.clone() } else { self.chats.last().unwrap().id.clone() };
        self.chat_mut(&id).unwrap()
    }
}

pub fn new_chat(messages: Vec<Message>) -> Chat {
    Chat { id: rid(), at: now_ms() as i64, messages, summary: None, extra: Map::new() }
}

/// Đọc sổ đã lưu (hiểu cả kiểu cũ chỉ có một cuộc).
pub fn open_book(key: &str, raw: Option<&Value>) -> Book {
    let mut chats: Vec<Chat> = Vec::new();
    if let Some(Value::Array(list)) = raw.and_then(|r| r.get("chats")) {
        chats = list
            .iter()
            .filter(|c| c.get("id").is_some_and(|i| i.as_str().is_some_and(|s| !s.is_empty())) && c.get("messages").is_some_and(Value::is_array))
            .filter_map(|c| serde_json::from_value(c.clone()).ok())
            .collect();
    } else if let Some(Value::Array(ms)) = raw.and_then(|r| r.get("messages")) {
        chats = vec![new_chat(ms.iter().filter_map(|m| serde_json::from_value(m.clone()).ok()).collect())];
    }
    if chats.is_empty() {
        chats.push(new_chat(vec![]));
    }
    for c in &mut chats {
        for m in &mut c.messages {
            if m.state_is("run") {
                m.state = Some("stop".into()); // app tắt giữa chừng
            }
        }
    }
    let want = raw.and_then(|r| r.get("active")).and_then(Value::as_str);
    let active = match want {
        Some(a) if chats.iter().any(|c| c.id == a) => a.to_string(),
        _ => chats.last().unwrap().id.clone(),
    };
    Book { key: key.into(), active, chats, brief: fix_brief(raw.and_then(|r| r.get("brief"))) }
}

pub fn title_of(c: &Chat) -> String {
    let m = c.messages.iter().find(|x| x.role == "user");
    let t = m
        .and_then(|m| m.text.clone().filter(|t| !t.is_empty()).or_else(|| m.files.as_ref().and_then(|f| f.first()).map(|f| f.name.clone()).filter(|n| !n.is_empty())))
        .unwrap_or_else(|| "Cuộc trò chuyện mới".into());
    let t = regex::Regex::new(r"\s+").unwrap().replace_all(&t, " ").into_owned();
    head(&t, 60)
}

/// Hội thoại dạng chữ để gửi kèm mỗi lượt: gần đây giữ nguyên, xa thì rút ngắn, quá xa thì lược.
pub fn transcript(messages: &[Message], full: usize, short: usize) -> String {
    let t_nums = turn_numbers(messages);
    let mut out: Vec<String> = Vec::new();
    let mut i = messages.len() as isize - 1;
    let mut used = 0;
    while i >= 0 {
        let t = head(&line(&messages[i as usize], t_nums[i as usize]), 10000);
        if used + char_len(&t) > full {
            break;
        }
        used += char_len(&t);
        out.insert(0, t);
        i -= 1;
    }
    used = 0;
    while i >= 0 {
        let mut t = line(&messages[i as usize], t_nums[i as usize]);
        if char_len(&t) > 300 {
            t = head(&t, 300) + "…";
        }
        if used + char_len(&t) > short {
            break;
        }
        used += char_len(&t);
        out.insert(0, t);
        i -= 1;
    }
    if i >= 0 {
        out.insert(0, format!("(đã lược {} tin cũ hơn)", i + 1));
    }
    out.join("\n\n")
}
