// PowerPoint: nền là ảnh slide (đã giấu chữ), chữ là ô chữ thật để sửa được, kèm ghi chú người nói.
'use strict';
const { zip } = require('./zip');
const E = v => Math.round(v * 9525); // px → EMU
// eslint-disable-next-line no-control-regex
const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/', CT = 'application/vnd.openxmlformats-officedocument.presentationml.';
const rels = list => X + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, t, to]) => `<Relationship Id="${id}" Type="${R}${t}" Target="${to}"/>`).join('')}</Relationships>`;
const ROOT = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const clr = (n, v) => `<a:${n}><a:srgbClr val="${v}"/></a:${n}>`;
const fill3 = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3);
const theme = X + `<a:theme ${NS.split(' ')[0]} name="HTML Presenter"><a:themeElements><a:clrScheme name="HP">${clr('dk1', '1A1C1F')}${clr('lt1', 'FFFFFF')}${clr('dk2', '44546A')}${clr('lt2', 'F2F3F3')}${clr('accent1', 'C43E1C')}${clr('accent2', '2F6FED')}${clr('accent3', '17856B')}${clr('accent4', 'E0A526')}${clr('accent5', '7A5AE0')}${clr('accent6', '6E6F71')}${clr('hlink', '2F6FED')}${clr('folHlink', '7A5AE0')}</a:clrScheme>
<a:fontScheme name="HP"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>
<a:fmtScheme name="HP"><a:fillStyleLst>${fill3}</a:fillStyleLst><a:lnStyleLst>${'<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>'.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill3}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

function run(r) {
  const c = r.c;
  return `<a:r><a:rPr lang="vi-VN" sz="${Math.max(100, Math.round(r.s * 75))}"${r.b ? ' b="1"' : ''}${r.i ? ' i="1"' : ''}${r.u ? ' u="sng"' : ''}${r.k ? ' strike="sngStrike"' : ''}${r.ls ? ` spc="${Math.round(r.ls * 75)}"` : ''} dirty="0"><a:solidFill><a:srgbClr val="${c.hex}">${c.a < 0.995 ? `<a:alpha val="${Math.round(c.a * 100000)}"/>` : ''}</a:srgbClr></a:solidFill>${['latin', 'ea', 'cs'].map(t => `<a:${t} typeface="${esc(r.f)}"/>`).join('')}</a:rPr><a:t>${esc(r.t)}</a:t></a:r>`;
}
const ALG = { center: 'ctr', right: 'r', end: 'r' };
function box(b, id) {
  // ô chữ không tự xuống dòng (giữ đúng chỗ ngắt dòng trên slide); nới rộng để font thay thế không tràn lệch
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Chữ ${id - 2}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${E(b.x)}" y="${E(b.y)}"/><a:ext cx="${E(Math.max(1, b.w))}" cy="${E(Math.max(1, b.h))}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/>${b.lines.map(l => `<a:p><a:pPr algn="${ALG[b.al] || 'l'}"><a:lnSpc><a:spcPts val="${Math.max(100, Math.round(b.lh * 75))}"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef></a:pPr>${l.map(run).join('')}</a:p>`).join('')}</p:txBody></p:sp>`;
}
/** slides: [{ jpeg, boxes, notes }] */
function pptx({ slides, size: [W, H], title }) {
  const f = [], ov = [], add = (n, b, type) => { f.push([n, b, Buffer.isBuffer(b)]); if (type) ov.push(`<Override PartName="/${n}" ContentType="${type}"/>`); };
  const T = (x, root) => X + `<p:${root} ${NS}>${x}</p:${root}>`;
  const some = slides.some(s => s.notes);
  add('ppt/theme/theme1.xml', theme, 'application/vnd.openxmlformats-officedocument.theme+xml');
  add('ppt/slideMasters/slideMaster1.xml', T(`<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${ROOT}</p:spTree></p:cSld>${MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles>`, 'sldMaster'), CT + 'slideMaster+xml');
  add('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'theme', '../theme/theme1.xml']]));
  add('ppt/slideLayouts/slideLayout1.xml', X + `<p:sldLayout ${NS} type="blank"><p:cSld name="Trống"><p:spTree>${ROOT}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`, CT + 'slideLayout+xml');
  add('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]));
  if (some) {
    add('ppt/theme/theme2.xml', theme, 'application/vnd.openxmlformats-officedocument.theme+xml');
    add('ppt/notesMasters/notesMaster1.xml', T(`<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${ROOT}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Ảnh slide"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="1143000"/><a:ext cx="5486400" cy="3086100"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Ghi chú"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="vi-VN"/></a:p></p:txBody></p:sp></p:spTree></p:cSld>${MAP}`, 'notesMaster'), CT + 'notesMaster+xml');
    add('ppt/notesMasters/_rels/notesMaster1.xml.rels', rels([['rId1', 'theme', '../theme/theme2.xml']]));
  }
  slides.forEach((s, i) => {
    const n = i + 1;
    add(`ppt/media/image${n}.jpg`, s.jpeg);
    add(`ppt/slides/slide${n}.xml`, T(`<p:cSld><p:spTree>${ROOT}<p:pic><p:nvPicPr><p:cNvPr id="2" name="Nền slide"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${E(W)}" cy="${E(H)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>${s.boxes.map((b, j) => box(b, j + 3)).join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>`, 'sld'), CT + 'slide+xml');
    add(`ppt/slides/_rels/slide${n}.xml.rels`, rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'image', `../media/image${n}.jpg`], ...(s.notes ? [['rId3', 'notesSlide', `../notesSlides/notesSlide${n}.xml`]] : [])]));
    if (s.notes) {
      add(`ppt/notesSlides/notesSlide${n}.xml`, T(`<p:cSld><p:spTree>${ROOT}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Ảnh slide"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Ghi chú"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${s.notes.split('\n').map(t => `<a:p>${t ? `<a:r><a:rPr lang="vi-VN"/><a:t>${esc(t)}</a:t></a:r>` : ''}</a:p>`).join('')}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>`, 'notes'), CT + 'notesSlide+xml');
      add(`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, rels([['rId1', 'notesMaster', '../notesMasters/notesMaster1.xml'], ['rId2', 'slide', `../slides/slide${n}.xml`]]));
    }
  });
  const N = slides.length;
  add('ppt/presentation.xml', T(`<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${some ? `<p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>` : ''}<p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 10}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${E(W)}" cy="${E(H)}"/><p:notesSz cx="6858000" cy="9144000"/>`, 'presentation'), CT + 'presentation.main+xml');
  add('ppt/_rels/presentation.xml.rels', rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ...(some ? [['rId2', 'notesMaster', 'notesMasters/notesMaster1.xml']] : []), ['rId3', 'theme', 'theme/theme1.xml'], ...Array.from({ length: N }, (_, i) => [`rId${i + 10}`, 'slide', `slides/slide${i + 1}.xml`])]));
  add('docProps/core.xml', X + `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title></cp:coreProperties>`, 'application/vnd.openxmlformats-package.core-properties+xml');
  f.unshift(['_rels/.rels', rels([['rId1', 'officeDocument', 'ppt/presentation.xml']]).replace('</Relationships>', '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>')]);
  f.unshift(['[Content_Types].xml', X + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/>${ov.join('')}</Types>`]);
  return zip(f);
}
module.exports = { pptx };
