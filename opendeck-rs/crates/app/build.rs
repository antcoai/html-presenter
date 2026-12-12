// Gói bridge (Rust → WASM) được nhúng thẳng vào file chạy; phải dựng trước bằng scripts/build-bridge.sh.
fn main() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/bridge");
    for f in ["bridge.js", "bridge_bg.wasm"] {
        let p = dir.join(f);
        if !p.is_file() { panic!("Thiếu {}: chạy scripts/build-bridge.sh trước.", p.display()) }
        println!("cargo:rerun-if-changed={}", p.display());
    }
}
