//! File người dùng đính kèm vào khung chat: lưu bản sao, rút chữ (PDF, Word, PowerPoint, Excel, văn bản).
//! Chuyển từ src/ai/attach.js.

use crate::util::{basename, extname, head, hex_id, mkdir_private};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

pub const MAX: usize = 40 * 1024 * 1024;
const TXT: &[&str] = &[".txt", ".md", ".csv", ".tsv", ".json", ".html", ".htm", ".srt", ".vtt", ".xml"];

pub fn image_mime(ext: &str) -> Option<&'static str> {
    match ext {
        ".png" => Some("image/png"),
        ".jpg" | ".jpeg" => Some("image/jpeg"),
        ".webp" => Some("image/webp"),
        ".gif" => Some("image/gif"),
        _ => None,
    }
}

/// Thông tin trả về giao diện sau khi đính kèm.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AttachInfo {
    pub id: String,
    pub name: String,
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chars: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Meta {
    id: String,
    name: String,
    kind: String,
    file: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    chars: Option<usize>,
}

/// Một file đính kèm đã lưu.
#[derive(Debug, Clone)]
pub struct Attachment {
    pub id: String,
    pub name: String,
    /// image | doc
    pub kind: String,
    pub path: PathBuf,
    pub mime: Option<&'static str>,
    pub chars: Option<usize>,
    dir: PathBuf,
}

impl Attachment {
    pub fn text(&self) -> std::io::Result<String> {
        std::fs::read_to_string(self.dir.join("text.txt"))
    }
}

fn ent(s: &str) -> String {
    static NUM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"&#(\d+);").unwrap());
    let s = s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'");
    let s = NUM.replace_all(&s, |c: &regex::Captures| c[1].parse::<u32>().ok().and_then(char::from_u32).map(String::from).unwrap_or_else(|| "\u{FFFD}".into()));
    s.replace("&amp;", "&")
}
static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]+>").unwrap());
fn strip(s: &str) -> String {
    TAG.replace_all(s, "").into_owned()
}

/// Chữ trong file Word/PowerPoint/Excel (đọc thẳng trong zip, cùng cách lọc như bản JS).
pub fn office_text(bytes: &[u8], ext: &str) -> Result<String, String> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| e.to_string())?;
    let names: Vec<String> = (0..z.len()).filter_map(|i| z.name_for_index(i).map(str::to_string)).collect();
    let mut rd = |f: &str| -> Result<String, String> {
        let mut e = z.by_name(f).map_err(|_| format!("ENOENT: no such file or directory, open '{f}'"))?;
        let mut s = String::new();
        e.read_to_string(&mut s).map_err(|e| e.to_string())?;
        Ok(s)
    };
    let ls = |d: &str| -> Vec<String> {
        static NUM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(\d+)\.xml$").unwrap());
        let mut v: Vec<String> = names.iter().filter_map(|n| n.strip_prefix(&format!("{d}/"))).filter(|n| !n.contains('/') && n.ends_with(".xml")).map(str::to_string).collect();
        v.sort();
        v.sort_by_key(|f| NUM.captures(f).and_then(|c| c[1].parse::<u64>().ok()).unwrap_or(0));
        v
    };
    match ext {
        ".docx" => {
            let x = rd("word/document.xml")?.replace("<w:tab/>", "\t").replace("</w:tc>", " | ").replace("</w:p>", "\n");
            Ok(ent(&strip(&x)))
        }
        ".pptx" => {
            static NL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n{2,}").unwrap());
            let mut out = Vec::new();
            for (i, f) in ls("ppt/slides").iter().enumerate() {
                let t = ent(&strip(&rd(&format!("ppt/slides/{f}"))?.replace("</a:p>", "\n")));
                out.push(format!("--- Trang {} ---\n{}", i + 1, NL.replace_all(&t, "\n").trim()));
            }
            Ok(out.join("\n\n"))
        }
        _ => {
            static SI: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<si>([\s\S]*?)</si>").unwrap());
            static ROW: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<row[^>]*>([\s\S]*?)</row>").unwrap());
            static CELL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<c\b([^>]*?)(?:/>|>([\s\S]*?)</c>)").unwrap());
            static V: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<v>([\s\S]*?)</v>").unwrap());
            let shared: Vec<String> = rd("xl/sharedStrings.xml").map(|x| SI.captures_iter(&x).map(|m| ent(&strip(&m[1]))).collect()).unwrap_or_default();
            let mut out = Vec::new();
            for (i, f) in ls("xl/worksheets").iter().enumerate() {
                let x = rd(&format!("xl/worksheets/{f}"))?;
                let rows: Vec<String> = ROW
                    .captures_iter(&x)
                    .map(|r| {
                        CELL.captures_iter(&r[1])
                            .map(|c| {
                                let body = c.get(2).map(|m| m.as_str()).unwrap_or("");
                                let v = V.captures(body).map(|m| m[1].to_string());
                                if c[1].contains("t=\"s\"") {
                                    return v.and_then(|v| v.trim().parse::<usize>().ok()).and_then(|k| shared.get(k).cloned()).unwrap_or_default();
                                }
                                match v {
                                    Some(v) => ent(&v),
                                    None => ent(&strip(body)),
                                }
                            })
                            .collect::<Vec<_>>()
                            .join(" | ")
                    })
                    .collect();
                out.push(format!("--- Bảng {} ---\n{}", i + 1, rows.join("\n")));
            }
            Ok(out.join("\n\n"))
        }
    }
}

/// Chữ trong PDF, theo từng trang.
pub fn pdf_text(bytes: &[u8]) -> Result<String, String> {
    let pages = std::panic::catch_unwind(|| pdf_extract::extract_text_from_mem_by_pages(bytes)).map_err(|_| "PDF hỏng".to_string())?.map_err(|e| e.to_string())?;
    Ok(pages.iter().enumerate().map(|(i, t)| format!("--- Trang {} ---\n{t}", i + 1)).collect::<Vec<_>>().join("\n\n"))
}

/// Kho file đính kèm ở <dataDir>/dinh-kem/<mã>/.
#[derive(Debug, Clone)]
pub struct Attachments {
    pub dir: PathBuf,
}

impl Attachments {
    pub fn new(data_dir: &Path) -> Self {
        Attachments { dir: data_dir.join("dinh-kem") }
    }

    pub fn add(&self, name: &str, buf: &[u8]) -> Result<AttachInfo, String> {
        if buf.len() > MAX {
            return Err("File lớn hơn 40 MB".into());
        }
        let name = head(&basename(if name.is_empty() { "file" } else { name }), 120);
        let ext = extname(&name).to_lowercase();
        let kind = if image_mime(&ext).is_some() { "image" } else { "doc" };
        if kind == "doc" && !TXT.contains(&ext.as_str()) && ![".pdf", ".docx", ".pptx", ".xlsx"].contains(&ext.as_str()) {
            return Err(format!("Chưa đọc được loại file {}. Hỗ trợ: ảnh, PDF, Word, PowerPoint, Excel, văn bản.", if ext.is_empty() { &name } else { &ext }));
        }
        let id = hex_id(5);
        let dir = self.dir.join(&id);
        mkdir_private(&dir).map_err(|e| e.to_string())?;
        let file = format!("file{ext}");
        std::fs::write(dir.join(&file), buf).map_err(|e| e.to_string())?;
        let mut meta = Meta { id: id.clone(), name: name.clone(), kind: kind.into(), file, chars: None };
        if kind == "doc" {
            let text = if ext == ".pdf" {
                pdf_text(buf)
            } else if TXT.contains(&ext.as_str()) {
                Ok(String::from_utf8_lossy(buf).into_owned())
            } else {
                office_text(buf, &ext)
            };
            let text = match text {
                Ok(t) => t,
                Err(e) => {
                    let _ = std::fs::remove_dir_all(&dir);
                    return Err(format!("Không đọc được {name}: {e}"));
                }
            };
            std::fs::write(dir.join("text.txt"), &text).map_err(|e| e.to_string())?;
            meta.chars = Some(text.encode_utf16().count());
        }
        std::fs::write(dir.join("meta.json"), serde_json::to_string(&meta).unwrap()).map_err(|e| e.to_string())?;
        Ok(AttachInfo { id, name, kind: kind.into(), chars: meta.chars })
    }

    pub fn get(&self, id: &str) -> Result<Attachment, String> {
        let missing = || format!("Không có file đính kèm {id}");
        if id.len() != 10 || !id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
            return Err(missing());
        }
        let dir = self.dir.join(id);
        let m: Meta = std::fs::read_to_string(dir.join("meta.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).ok_or_else(missing)?;
        Ok(Attachment { mime: image_mime(&extname(&m.file)), path: dir.join(&m.file), id: m.id, name: m.name, kind: m.kind, chars: m.chars, dir })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn zip_of(files: &[(&str, &str)]) -> Vec<u8> {
        let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for (n, c) in files {
            w.start_file(*n, zip::write::SimpleFileOptions::default()).unwrap();
            w.write_all(c.as_bytes()).unwrap();
        }
        w.finish().unwrap().into_inner()
    }

    #[test]
    fn van_ban_anh_va_loai_la() {
        let d = tempfile::tempdir().unwrap();
        let a = Attachments::new(d.path());
        let t = a.add("a.txt", "xin chào".as_bytes()).unwrap();
        assert_eq!(t.kind, "doc");
        assert_eq!(a.get(&t.id).unwrap().text().unwrap(), "xin chào");
        let i = a.add("dir/Ảnh 1.PNG", b"png").unwrap();
        assert_eq!((i.kind.as_str(), i.name.as_str()), ("image", "Ảnh 1.PNG"));
        assert_eq!(a.get(&i.id).unwrap().mime, Some("image/png"));
        assert!(a.add("a.exe", b"").unwrap_err().contains("Chưa đọc được"));
        assert!(a.get("../../etc").unwrap_err().contains("Không có file"));
        assert!(a.add("big.txt", &vec![b'a'; MAX + 1]).unwrap_err().contains("40 MB"));
    }

    #[test]
    fn word_powerpoint_excel() {
        let docx = zip_of(&[("word/document.xml", "<w:document><w:p><w:r><w:t>Xin</w:t></w:r><w:tab/><w:t>chào &amp; &lt;b&gt;</w:t></w:p><w:tbl><w:tc><w:p>A</w:p></w:tc></w:tbl></w:document>")]);
        assert_eq!(office_text(&docx, ".docx").unwrap(), "Xin\tchào & <b>\nA\n | ");
        let pptx = zip_of(&[
            ("ppt/slides/slide10.xml", "<p:sld><a:p><a:t>Mười</a:t></a:p></p:sld>"),
            ("ppt/slides/slide2.xml", "<p:sld><a:p><a:t>Hai</a:t></a:p><a:p></a:p><a:p><a:t>dòng</a:t></a:p></p:sld>"),
            ("ppt/slides/_rels/slide2.xml.rels", "<x/>"),
        ]);
        assert_eq!(office_text(&pptx, ".pptx").unwrap(), "--- Trang 1 ---\nHai\ndòng\n\n--- Trang 2 ---\nMười");
        let xlsx = zip_of(&[
            ("xl/sharedStrings.xml", "<sst><si><t>Tên</t></si><si><r><t>Giá</t></r></si></sst>"),
            ("xl/worksheets/sheet1.xml", r#"<ws><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Táo</t></is></c><c r="B2"><v>12.5</v></c><c r="C2"/></row></sheetData></ws>"#),
        ]);
        assert_eq!(office_text(&xlsx, ".xlsx").unwrap(), "--- Bảng 1 ---\nTên | Giá\nTáo | 12.5 | ");
        let d = tempfile::tempdir().unwrap();
        let a = Attachments::new(d.path());
        let r = a.add("x.docx", &docx).unwrap();
        assert_eq!(r.chars, Some(20));
        assert!(a.add("hong.docx", b"khong phai zip").unwrap_err().starts_with("Không đọc được hong.docx"));
        assert_eq!(std::fs::read_dir(&a.dir).unwrap().count(), 1, "file hỏng không để lại thư mục");
    }
}
