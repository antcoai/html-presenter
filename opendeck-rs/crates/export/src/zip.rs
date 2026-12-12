//! Lưu cả bộ slide thành gói .zip (port DeckEditor.exportZip trong src/lib/deckedit.js
//! và tên mặc định của `edit:exportZip` trong src/main.js).

use std::io::Write;
use std::path::{Path, PathBuf};
use zip::write::SimpleFileOptions;

/// Tên gói mặc định: mở từ `x.zip` → `x-da-sua.zip` cạnh nó; mở từ thư mục `d` → `d.zip` cạnh thư mục.
/// (Bản gốc với file .hpdeck giữ nguyên tên, tức ghi đè gói gốc; ở đây thành `x-da-sua.zip`.)
pub fn default_zip_path(root: &Path, opened_from: Option<&Path>) -> PathBuf {
    if let Some(z) = opened_from {
        let s = z.to_string_lossy();
        let stem = if s.to_ascii_lowercase().ends_with(".zip") { s[..s.len() - 4].to_string() } else { z.with_extension("").to_string_lossy().into_owned() };
        return PathBuf::from(format!("{stem}-da-sua.zip"));
    }
    let name = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "bo-slide".into());
    root.parent().unwrap_or(Path::new(".")).join(format!("{name}.zip"))
}

fn walk(root: &Path, rel: &str, dest: &Path, out: &mut Vec<String>) -> std::io::Result<()> {
    let mut es: Vec<_> = std::fs::read_dir(root.join(rel))?.collect::<Result<_, _>>()?;
    es.sort_by_key(|e| e.file_name());
    for e in es {
        let name = e.file_name().to_string_lossy().into_owned();
        let r = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
        if r == ".hp-backup" || name == ".DS_Store" {
            continue;
        }
        let ft = e.file_type()?;
        if ft.is_dir() {
            walk(root, &r, dest, out)?;
        } else if ft.is_file() && std::fs::canonicalize(root.join(&r)).ok().as_deref() != Some(dest) {
            out.push(r);
        }
    }
    Ok(())
}

/// Nén toàn bộ thư mục bộ slide (trừ bản sao lưu `.hp-backup` và `.DS_Store`) thành `dest`.
/// File trong gói nằm ngay gốc (như `zip -r dest .`). Ghi ra file tạm rồi đổi tên.
pub fn export_zip(root: &Path, dest: &Path) -> std::io::Result<PathBuf> {
    let tmp = PathBuf::from(format!("{}.dang-xuat", dest.display()));
    let dest_abs = dest.parent().filter(|p| !p.as_os_str().is_empty()).and_then(|p| std::fs::canonicalize(p).ok()).map(|p| p.join(dest.file_name().unwrap_or_default())).unwrap_or_else(|| dest.to_path_buf());
    let mut files = Vec::new();
    walk(root, "", &dest_abs, &mut files)?;
    let r = (|| {
        let mut z = zip::ZipWriter::new(std::fs::File::create(&tmp)?);
        let o = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).large_file(false);
        for f in &files {
            if f.ends_with(".dang-xuat") && root.join(f) == tmp {
                continue;
            }
            z.start_file(f.as_str(), o)?;
            z.write_all(&std::fs::read(root.join(f))?)?;
        }
        z.finish()?;
        std::fs::rename(&tmp, dest)
    })();
    let _ = std::fs::remove_file(&tmp);
    r.map(|_| dest.to_path_buf()).map_err(|e: std::io::Error| e)
}
