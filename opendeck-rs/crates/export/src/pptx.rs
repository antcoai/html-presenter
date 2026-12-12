//! PowerPoint: nền là ảnh slide (đã giấu chữ), chữ là ô chữ thật để sửa được, kèm ghi chú người nói
//! (port src/export/pptx.js — cùng cấu trúc OOXML, ghi bằng crate `zip`).

use capture::{TextBox, TextRun};
use std::io::{Cursor, Write};
use zip::write::SimpleFileOptions;
use zip::CompressionMethod;

/// Một slide cho PowerPoint.
pub struct PptxSlide<'a> {
    pub jpeg: &'a [u8],
    pub boxes: &'a [TextBox],
    pub notes: &'a str,
}

/// Làm tròn như Math.round của JS.
fn round(v: f64) -> i64 {
    (v + 0.5).floor() as i64
}
/// px → EMU
fn e(v: f64) -> i64 {
    round(v * 9525.0)
}

pub(crate) fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\u{0}'..='\u{8}' | '\u{b}' | '\u{c}' | '\u{e}'..='\u{1f}' | '\u{fffe}' | '\u{ffff}' => {}
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            c => o.push(c),
        }
    }
    o
}

const X: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";
const NS: &str = r#"xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main""#;
const NS_A: &str = r#"xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main""#;
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const CT: &str = "application/vnd.openxmlformats-officedocument.presentationml.";
const ROOT: &str = r#"<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>"#;
const MAP: &str = r#"<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>"#;

fn rels(list: &[(&str, &str, String)]) -> String {
    let items: String = list.iter().map(|(id, t, to)| format!(r#"<Relationship Id="{id}" Type="{R}{t}" Target="{to}"/>"#)).collect();
    format!(r#"{X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{items}</Relationships>"#)
}

fn theme() -> String {
    let clr = |n: &str, v: &str| format!(r#"<a:{n}><a:srgbClr val="{v}"/></a:{n}>"#);
    let fill3 = r#"<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>"#.repeat(3);
    let scheme: String = [("dk1", "1A1C1F"), ("lt1", "FFFFFF"), ("dk2", "44546A"), ("lt2", "F2F3F3"), ("accent1", "C43E1C"), ("accent2", "2F6FED"), ("accent3", "17856B"), ("accent4", "E0A526"), ("accent5", "7A5AE0"), ("accent6", "6E6F71"), ("hlink", "2F6FED"), ("folHlink", "7A5AE0")]
        .iter()
        .map(|(n, v)| clr(n, v))
        .collect();
    format!(
        "{X}<a:theme {NS_A} name=\"HTML Presenter\"><a:themeElements><a:clrScheme name=\"HP\">{scheme}</a:clrScheme>\n<a:fontScheme name=\"HP\"><a:majorFont><a:latin typeface=\"Calibri\"/><a:ea typeface=\"\"/><a:cs typeface=\"\"/></a:majorFont><a:minorFont><a:latin typeface=\"Calibri\"/><a:ea typeface=\"\"/><a:cs typeface=\"\"/></a:minorFont></a:fontScheme>\n<a:fmtScheme name=\"HP\"><a:fillStyleLst>{fill3}</a:fillStyleLst><a:lnStyleLst>{}</a:lnStyleLst><a:effectStyleLst>{}</a:effectStyleLst><a:bgFillStyleLst>{fill3}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>",
        r#"<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>"#.repeat(3),
        "<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)
    )
}

fn run(r: &TextRun) -> String {
    let c = &r.color;
    let mut s = format!(r#"<a:r><a:rPr lang="vi-VN" sz="{}""#, round(r.font_size * 75.0).max(100));
    if r.bold { s += r#" b="1""# }
    if r.italic { s += r#" i="1""# }
    if r.underline { s += r#" u="sng""# }
    if r.strike { s += r#" strike="sngStrike""# }
    if r.letter_spacing != 0.0 { s += &format!(r#" spc="{}""#, round(r.letter_spacing * 75.0)) }
    let alpha = if c.alpha < 0.995 { format!(r#"<a:alpha val="{}"/>"#, round(c.alpha * 100000.0)) } else { String::new() };
    let faces: String = ["latin", "ea", "cs"].iter().map(|t| format!(r#"<a:{t} typeface="{}"/>"#, esc(&r.font))).collect();
    s += &format!(r#" dirty="0"><a:solidFill><a:srgbClr val="{}">{alpha}</a:srgbClr></a:solidFill>{faces}</a:rPr><a:t>{}</a:t></a:r>"#, c.hex, esc(&r.text));
    s
}

fn algn(al: &str) -> &'static str {
    match al {
        "center" => "ctr",
        "right" | "end" => "r",
        _ => "l",
    }
}

fn text_box(b: &TextBox, id: usize) -> String {
    // ô chữ không tự xuống dòng (giữ đúng chỗ ngắt dòng trên slide)
    let paras: String = b
        .lines
        .iter()
        .map(|l| format!(r#"<a:p><a:pPr algn="{}"><a:lnSpc><a:spcPts val="{}"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef></a:pPr>{}</a:p>"#, algn(&b.align), round(b.line_height * 75.0).max(100), l.iter().map(run).collect::<String>()))
        .collect();
    format!(
        r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="Chữ {}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/>{paras}</p:txBody></p:sp>"#,
        id - 2,
        e(b.x),
        e(b.y),
        e(b.w.max(1.0)),
        e(b.h.max(1.0))
    )
}

fn t(x: &str, root: &str) -> String {
    format!("{X}<p:{root} {NS}>{x}</p:{root}>")
}

/// Tạo file .pptx; `size` là cỡ slide (px).
pub fn pptx(slides: &[PptxSlide], size: (u32, u32), title: &str) -> Vec<u8> {
    let (w, h) = (size.0 as f64, size.1 as f64);
    // (tên, nội dung, không nén?)
    let mut f: Vec<(String, Vec<u8>, bool)> = Vec::new();
    let mut ov: Vec<String> = Vec::new();
    let mut add = |n: String, b: Vec<u8>, store: bool, ty: Option<String>| {
        if let Some(ty) = ty {
            ov.push(format!(r#"<Override PartName="/{n}" ContentType="{ty}"/>"#));
        }
        f.push((n, b, store));
    };
    let xml = |n: &str, s: String, ty: Option<String>| (n.to_string(), s.into_bytes(), false, ty);
    let some = slides.iter().any(|s| !s.notes.is_empty());
    let theme_ct = Some("application/vnd.openxmlformats-officedocument.theme+xml".to_string());
    let parts = vec![
        xml("ppt/theme/theme1.xml", theme(), theme_ct.clone()),
        xml("ppt/slideMasters/slideMaster1.xml", t(&format!(r#"<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>{ROOT}</p:spTree></p:cSld>{MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles>"#), "sldMaster"), Some(format!("{CT}slideMaster+xml"))),
        xml("ppt/slideMasters/_rels/slideMaster1.xml.rels", rels(&[("rId1", "slideLayout", "../slideLayouts/slideLayout1.xml".into()), ("rId2", "theme", "../theme/theme1.xml".into())]), None),
        xml("ppt/slideLayouts/slideLayout1.xml", format!(r#"{X}<p:sldLayout {NS} type="blank"><p:cSld name="Trống"><p:spTree>{ROOT}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"#), Some(format!("{CT}slideLayout+xml"))),
        xml("ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels(&[("rId1", "slideMaster", "../slideMasters/slideMaster1.xml".into())]), None),
    ];
    for (n, b, s, ty) in parts {
        add(n, b, s, ty);
    }
    if some {
        add("ppt/theme/theme2.xml".into(), theme().into_bytes(), false, theme_ct.clone());
        add("ppt/notesMasters/notesMaster1.xml".into(), t(&format!(r#"<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>{ROOT}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Ảnh slide"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="1143000"/><a:ext cx="5486400" cy="3086100"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Ghi chú"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="vi-VN"/></a:p></p:txBody></p:sp></p:spTree></p:cSld>{MAP}"#), "notesMaster").into_bytes(), false, Some(format!("{CT}notesMaster+xml")));
        add("ppt/notesMasters/_rels/notesMaster1.xml.rels".into(), rels(&[("rId1", "theme", "../theme/theme2.xml".into())]).into_bytes(), false, None);
    }
    for (i, s) in slides.iter().enumerate() {
        let n = i + 1;
        add(format!("ppt/media/image{n}.jpg"), s.jpeg.to_vec(), true, None);
        let boxes: String = s.boxes.iter().enumerate().map(|(j, b)| text_box(b, j + 3)).collect();
        add(format!("ppt/slides/slide{n}.xml"), t(&format!(r#"<p:cSld><p:spTree>{ROOT}<p:pic><p:nvPicPr><p:cNvPr id="2" name="Nền slide"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{}" cy="{}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>{boxes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>"#, e(w), e(h)), "sld").into_bytes(), false, Some(format!("{CT}slide+xml")));
        let mut r = vec![("rId1", "slideLayout", "../slideLayouts/slideLayout1.xml".to_string()), ("rId2", "image", format!("../media/image{n}.jpg"))];
        if !s.notes.is_empty() {
            r.push(("rId3", "notesSlide", format!("../notesSlides/notesSlide{n}.xml")));
        }
        add(format!("ppt/slides/_rels/slide{n}.xml.rels"), rels(&r).into_bytes(), false, None);
        if !s.notes.is_empty() {
            let paras: String = s.notes.split('\n').map(|l| if l.is_empty() { "<a:p></a:p>".to_string() } else { format!(r#"<a:p><a:r><a:rPr lang="vi-VN"/><a:t>{}</a:t></a:r></a:p>"#, esc(l)) }).collect();
            add(format!("ppt/notesSlides/notesSlide{n}.xml"), t(&format!(r#"<p:cSld><p:spTree>{ROOT}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Ảnh slide"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Ghi chú"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>{paras}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>"#), "notes").into_bytes(), false, Some(format!("{CT}notesSlide+xml")));
            add(format!("ppt/notesSlides/_rels/notesSlide{n}.xml.rels"), rels(&[("rId1", "notesMaster", "../notesMasters/notesMaster1.xml".into()), ("rId2", "slide", format!("../slides/slide{n}.xml"))]).into_bytes(), false, None);
        }
    }
    let ids: String = (0..slides.len()).map(|i| format!(r#"<p:sldId id="{}" r:id="rId{}"/>"#, 256 + i, i + 10)).collect();
    let nm = if some { r#"<p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>"# } else { "" };
    add("ppt/presentation.xml".into(), t(&format!(r#"<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>{nm}<p:sldIdLst>{ids}</p:sldIdLst><p:sldSz cx="{}" cy="{}"/><p:notesSz cx="6858000" cy="9144000"/>"#, e(w), e(h)), "presentation").into_bytes(), false, Some(format!("{CT}presentation.main+xml")));
    let mut pr = vec![("rId1".to_string(), "slideMaster", "slideMasters/slideMaster1.xml".to_string())];
    if some {
        pr.push(("rId2".into(), "notesMaster", "notesMasters/notesMaster1.xml".into()));
    }
    pr.push(("rId3".into(), "theme", "theme/theme1.xml".into()));
    for i in 0..slides.len() {
        pr.push((format!("rId{}", i + 10), "slide", format!("slides/slide{}.xml", i + 1)));
    }
    let pr: Vec<(&str, &str, String)> = pr.iter().map(|(a, b, c)| (a.as_str(), *b, c.clone())).collect();
    add("ppt/_rels/presentation.xml.rels".into(), rels(&pr).into_bytes(), false, None);
    add("docProps/core.xml".into(), format!(r#"{X}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>{}</dc:title></cp:coreProperties>"#, esc(title)).into_bytes(), false, Some("application/vnd.openxmlformats-package.core-properties+xml".into()));
    let root_rels = rels(&[("rId1", "officeDocument", "ppt/presentation.xml".into())]).replace("</Relationships>", r#"<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>"#);
    let types = format!(r#"{X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/>{}</Types>"#, ov.join(""));
    f.insert(0, ("_rels/.rels".into(), root_rels.into_bytes(), false));
    f.insert(0, ("[Content_Types].xml".into(), types.into_bytes(), false));

    let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, body, store) in f {
        let o = SimpleFileOptions::default().compression_method(if store { CompressionMethod::Stored } else { CompressionMethod::Deflated });
        z.start_file(name, o).expect("ghi zip vào bộ nhớ");
        z.write_all(&body).expect("ghi zip vào bộ nhớ");
    }
    z.finish().expect("ghi zip vào bộ nhớ").into_inner()
}
