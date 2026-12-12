//! Danh sách bộ slide mở gần đây (lưu JSON trong thư mục cấu hình của app).

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const MAX_RECENT: usize = 12;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecentItem {
    pub path: PathBuf,
    pub title: String,
    pub slides: usize,
    /// giây kể từ 1970
    pub opened_at: u64,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub struct Recent {
    pub items: Vec<RecentItem>,
}

impl Recent {
    pub fn load(file: &Path) -> Self {
        std::fs::read_to_string(file).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
    }
    pub fn save(&self, file: &Path) -> std::io::Result<()> {
        if let Some(d) = file.parent() { std::fs::create_dir_all(d)?; }
        let tmp = file.with_extension("tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(self).unwrap_or_default())?;
        std::fs::rename(tmp, file)
    }
    /// Đưa lên đầu; trùng đường dẫn thì thay; giữ tối đa MAX_RECENT.
    pub fn push(&mut self, item: RecentItem) {
        self.items.retain(|r| r.path != item.path);
        self.items.insert(0, item);
        self.items.truncate(MAX_RECENT);
    }
    pub fn forget(&mut self, path: &Path) { self.items.retain(|r| r.path != path); }
}
