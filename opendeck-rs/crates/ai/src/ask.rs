//! Hỏi AI một câu, lấy chữ trả lời (không cho công cụ nào). Tài khoản hết lượt thì thử tài khoản khác đang đăng nhập.
//! Chuyển từ src/ai/ask.js.

use crate::accounts::{Account, Accounts};
use crate::mcp::McpServer;
use crate::run::{is_unavailable, run_agent, AgentEvent, AgentRun};
use crate::util::{head, mkdir_private};
use regex::Regex;
use std::path::Path;
use std::sync::LazyLock;
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;

/// Những gì cần để hỏi nhanh.
pub struct Asker<'a> {
    pub accounts: &'a Accounts,
    pub data_dir: &'a Path,
    pub gemini_base: Option<&'a str>,
    /// máy chủ MCP không có công cụ
    pub mcp: &'a McpServer,
}

async fn once(a: &Asker<'_>, acc: &Account, message: &str, system: &str, limit: Duration) -> (Option<String>, String) {
    let cwd = a.data_dir.join("sandbox");
    let _ = mkdir_private(&cwd);
    let cancel = CancellationToken::new();
    let c2 = cancel.clone();
    let timer = tokio::spawn(async move {
        tokio::time::sleep(limit).await;
        c2.cancel();
    });
    let mut out = String::new();
    let err = run_agent(
        AgentRun {
            account: acc,
            bin: a.accounts.bin(&acc.provider),
            env: a.accounts.env(acc),
            cwd: &cwd,
            message,
            system,
            mcp_url: &a.mcp.url,
            token: &a.mcp.token,
            tools: &[],
            call_tool: None,
            gemini_base: a.gemini_base.map(str::to_string),
            cancel,
        },
        &mut |ev| {
            if let AgentEvent::Text { text } = ev {
                out.push_str(&text);
            }
        },
    )
    .await;
    timer.abort();
    (err, out)
}

/// Hỏi một câu; thử lần lượt tài khoản `account_id` rồi các tài khoản khác đang đăng nhập.
pub async fn ask(a: &Asker<'_>, message: &str, system: &str, account_id: Option<&str>) -> Result<String, String> {
    let all = a.accounts.list();
    let first = account_id.and_then(|id| all.iter().find(|x| x.id == id)).cloned();
    let mut why = "Chưa đăng nhập Claude, ChatGPT hoặc Gemini".to_string();
    let order: Vec<Account> = first.iter().cloned().chain(all.iter().filter(|x| Some(&x.id) != first.as_ref().map(|f| &f.id)).cloned()).collect();
    for acc in order {
        if !a.accounts.status(&acc).await.logged_in {
            continue;
        }
        let (err, out) = once(a, &acc, message, system, Duration::from_secs(240)).await;
        if err.is_none() && !out.trim().is_empty() {
            return Ok(out);
        }
        why = err.clone().unwrap_or_else(|| "AI không trả lời".into());
        if err.is_some_and(|e| !is_unavailable(&e)) {
            break;
        }
    }
    Err(why)
}

/// Hỏi thử một câu rất ngắn để chắc tài khoản trả lời được thật (không chỉ "đã đăng nhập"). → số mili giây.
pub async fn ping(a: &Asker<'_>, account_id: &str) -> Result<u64, String> {
    let acc = a.accounts.list().into_iter().find(|x| x.id == account_id).ok_or("Không có tài khoản này")?;
    let st = a.accounts.status(&acc).await;
    if !st.logged_in {
        return Err(if st.missing { st.detail } else { "Chưa đăng nhập".into() });
    }
    let t = Instant::now();
    let (err, out) = once(a, &acc, "Kiểm tra kết nối. Chỉ trả lời đúng một chữ: OK", "Trả lời thật ngắn.", Duration::from_secs(90)).await;
    if let Some(e) = err {
        return Err(friendly(&e));
    }
    if out.trim().is_empty() {
        return Err("AI không trả lời. Thử lại sau ít phút.".into());
    }
    Ok(t.elapsed().as_millis() as u64)
}

/// Lỗi kỹ thuật → câu người dùng hiểu.
pub fn friendly(m: &str) -> String {
    static LIMIT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)hit your .*limit|usage limit|out of (usage )?credits|rate limit|quota|\b429\b|hết lượt|session limit|weekly limit").unwrap());
    static AUTH: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)not logged in|please run .*login|authenticat|unauthorized|\b401\b|chưa đăng nhập|expired|hết hạn").unwrap());
    static KEY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)invalid api key|api key not valid|khoá api|\b403\b").unwrap());
    static MODEL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)model").unwrap());
    static NOTFOUND: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)not found|not exist|invalid|unknown|không có").unwrap());
    static SLOW: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)aborted|timeout|timed out").unwrap());
    static NET: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)ENOTFOUND|ECONNREFUSED|ECONNRESET|network|fetch failed|không nối được").unwrap());
    if LIMIT.is_match(m) {
        return "Tài khoản này đã hết lượt dùng. Đợi lượt mới hoặc dùng tài khoản khác.".into();
    }
    if AUTH.is_match(m) {
        return "Phiên đăng nhập đã hết hạn. Đăng xuất rồi kết nối lại.".into();
    }
    if KEY.is_match(m) {
        return "Khoá API không còn dùng được. Dán khoá mới.".into();
    }
    if MODEL.is_match(m) && NOTFOUND.is_match(m) {
        return "Tên mô hình không đúng. Mở “Nâng cao”, để trống ô Mô hình rồi Lưu.".into();
    }
    if SLOW.is_match(m) {
        return "AI trả lời quá lâu. Kiểm tra mạng rồi thử lại.".into();
    }
    if NET.is_match(m) {
        return "Không nối được tới máy chủ AI. Kiểm tra mạng rồi thử lại.".into();
    }
    head(m.trim(), 400)
}

#[cfg(test)]
mod tests {
    #[test]
    fn loi_de_hieu() {
        use super::friendly;
        assert!(friendly("You've hit your usage limit").contains("hết lượt"));
        assert!(friendly("Invalid API key · Please run /login").contains("hết hạn"), "giống JS: kiểm đăng nhập trước khoá");
        assert!(friendly("API key not valid").contains("Khoá API"));
        assert!(friendly("model claude-x not found").contains("mô hình"));
        assert_eq!(friendly("  lỗi lạ  "), "lỗi lạ");
    }
}
