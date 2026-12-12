//! PDF: mỗi trang là ảnh chụp slide, phủ một lớp chữ vô hình để tìm và sao chép được (port src/export/pdf.js).
//! Ghi PDF trực tiếp (giống hệt bản JS, từng byte) — chỉ cần zlib cho luồng nén; `lopdf` dùng để kiểm thử.

use capture::{SlideShot, TextLine};
use flate2::{write::ZlibEncoder, Compression};
use std::io::Write;

/// Chuỗi → mã UTF-16 dạng hex (mã hoá Identity-H, ToUnicode ánh xạ thẳng).
fn hex(s: &str) -> String {
    s.encode_utf16().map(|u| format!("{u:04x}")).collect()
}

/// Số theo kiểu `String(n)` của JS (1440 → "1440", 1024.5 → "1024.5").
pub(crate) fn js_num(v: f64) -> String {
    if v.fract() == 0.0 && v.abs() < 1e15 { format!("{}", v as i64) } else { format!("{v}") }
}

fn deflate(b: &[u8]) -> Vec<u8> {
    let mut e = ZlibEncoder::new(Vec::new(), Compression::default());
    e.write_all(b).unwrap();
    e.finish().unwrap()
}

fn text_layer(lines: &[TextLine], h: f64, k: f64) -> String {
    lines
        .iter()
        .filter(|l| !l.text.trim().is_empty() && l.w > 0.0)
        .map(|l| {
            let n = l.text.encode_utf16().count() as f64;
            let fs = l.h * k * 0.8;
            let hz = l.w * k / (n * fs * 0.5) * 100.0; // mỗi chữ rộng 500/1000
            format!("{hz:.2} Tz /F {fs:.2} Tf 1 0 0 1 {:.2} {:.2} Tm <{}> Tj", l.x * k, (h - l.y - l.h * 0.78) * k, hex(&l.text))
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// `pages`: ảnh JPEG + dòng chữ của từng slide; `size`: cỡ slide (px). Trang PDF = cỡ slide × 0,75 điểm.
pub fn pdf(pages: &[SlideShot], size: (u32, u32), title: &str) -> Vec<u8> {
    let (w, h) = (size.0 as f64, size.1 as f64);
    let k = 0.75;
    let mut out: Vec<u8> = b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n".to_vec();
    let mut at: Vec<usize> = vec![0];
    let mut n = 0usize;
    let mut id = || {
        n += 1;
        n
    };
    let put = |out: &mut Vec<u8>, at: &mut Vec<usize>, i: usize, dict: &str, stream: Option<&[u8]>| {
        if at.len() <= i {
            at.resize(i + 1, 0);
        }
        at[i] = out.len();
        match stream {
            Some(s) => {
                out.extend_from_slice(format!("{i} 0 obj\n<<{dict}/Length {}>>\nstream\n", s.len()).as_bytes());
                out.extend_from_slice(s);
                out.extend_from_slice(b"\nendstream\nendobj\n");
            }
            None => out.extend_from_slice(format!("{i} 0 obj\n{dict}\nendobj\n").as_bytes()),
        }
    };
    let (cat, tree, info, font, cid, desc, uni) = (id(), id(), id(), id(), id(), id(), id());
    let mut kids = Vec::new();
    for p in pages {
        let (pg, im, ct) = (id(), id(), id());
        kids.push(pg);
        let text = text_layer(&p.text.lines, h, k);
        put(&mut out, &mut at, pg, &format!("<</Type/Page/Parent {tree} 0 R/MediaBox[0 0 {} {}]/Resources<</XObject<</I {im} 0 R>>/Font<</F {font} 0 R>>>>/Contents {ct} 0 R>>", js_num(w * k), js_num(h * k)), None);
        put(&mut out, &mut at, im, &format!("/Type/XObject/Subtype/Image/Width {}/Height {}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode", p.w, p.h), Some(&p.jpeg));
        let content = format!("q {} 0 0 {} 0 0 cm /I Do Q\nBT 3 Tr\n{text}\nET", js_num(w * k), js_num(h * k));
        put(&mut out, &mut at, ct, "/Filter/FlateDecode", Some(&deflate(content.as_bytes())));
    }
    put(&mut out, &mut at, cat, &format!("<</Type/Catalog/Pages {tree} 0 R/ViewerPreferences<</DisplayDocTitle true>>/Lang(vi)>>"), None);
    let kid_refs: Vec<String> = kids.iter().map(|x| format!("{x} 0 R")).collect();
    put(&mut out, &mut at, tree, &format!("<</Type/Pages/Count {}/Kids[{}]>>", kids.len(), kid_refs.join(" ")), None);
    put(&mut out, &mut at, info, &format!("<</Title<feff{}>/Producer(HTML Presenter)>>", hex(title)), None);
    put(&mut out, &mut at, font, &format!("<</Type/Font/Subtype/Type0/BaseFont/Helvetica/Encoding/Identity-H/DescendantFonts[{cid} 0 R]/ToUnicode {uni} 0 R>>"), None);
    put(&mut out, &mut at, cid, &format!("<</Type/Font/Subtype/CIDFontType2/BaseFont/Helvetica/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/FontDescriptor {desc} 0 R/DW 500/CIDToGIDMap/Identity>>"), None);
    put(&mut out, &mut at, desc, "<</Type/FontDescriptor/FontName/Helvetica/Flags 4/FontBBox[0 -200 1000 900]/ItalicAngle 0/Ascent 800/Descent -200/CapHeight 700/StemV 80>>", None);
    let ranges: Vec<String> = (0..256).map(|i| format!("<{i:02x}00><{i:02x}ff><{i:02x}00>")).collect();
    let mut cm = String::from("/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /U def /CMapType 2 def 1 begincodespacerange <0000><ffff> endcodespacerange\n");
    for r in ranges.chunks(100) {
        cm += &format!("{} beginbfrange\n{}\nendbfrange\n", r.len(), r.join("\n"));
    }
    cm += "endcmap end end";
    put(&mut out, &mut at, uni, "/Filter/FlateDecode", Some(&deflate(cm.as_bytes())));
    let pos = out.len();
    let mut x = format!("xref\n0 {}\n0000000000 65535 f \n", n + 1);
    for off in &at[1..=n] {
        x += &format!("{off:010} 00000 n \n");
    }
    x += &format!("trailer\n<</Size {}/Root {cat} 0 R/Info {info} 0 R>>\nstartxref\n{pos}\n%%EOF\n", n + 1);
    out.extend_from_slice(x.as_bytes());
    out
}
