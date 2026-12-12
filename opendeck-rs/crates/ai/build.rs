// Nhúng khuôn bộ slide chuẩn (chuan/template) vào thư viện: chép ra đĩa không cần file đi kèm.
use std::path::Path;

fn walk(dir: &Path, base: &Path, out: &mut Vec<String>) {
    let mut v: Vec<_> = std::fs::read_dir(dir).unwrap().flatten().map(|e| e.path()).collect();
    v.sort();
    for p in v {
        if p.is_dir() {
            walk(&p, base, out);
        } else {
            let rel = p.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
            out.push(format!("    ({rel:?}, include_bytes!({:?})),\n", p.display().to_string()));
        }
    }
}

fn main() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("chuan/template");
    println!("cargo:rerun-if-changed=chuan");
    let mut items = Vec::new();
    walk(&root, &root, &mut items);
    let code = format!("pub static TEMPLATE: &[(&str, &[u8])] = &[\n{}];\n", items.concat());
    std::fs::write(Path::new(&std::env::var("OUT_DIR").unwrap()).join("template.rs"), code).unwrap();
}
