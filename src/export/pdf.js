// PDF: mỗi trang là ảnh chụp slide, phủ một lớp chữ vô hình để tìm và sao chép được.
'use strict';
const zlib = require('zlib');
const hex = s => { let o = ''; for (let i = 0; i < s.length; i++) o += s.charCodeAt(i).toString(16).padStart(4, '0'); return o; };
/** pages: [{ jpeg, w, h (điểm ảnh của ảnh), lines: [{t,x,y,w,h}] }] ; size [W,H] px */
function pdf({ pages, size: [W, H], title }) {
  const k = 0.75, out = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')], at = []; let pos = out[0].length, n = 0;
  const id = () => ++n;
  const put = (i, dict, stream) => {
    const b = stream ? Buffer.concat([Buffer.from(`${i} 0 obj\n<<${dict}/Length ${stream.length}>>\nstream\n`), stream, Buffer.from('\nendstream\nendobj\n')]) : Buffer.from(`${i} 0 obj\n${dict}\nendobj\n`);
    at[i] = pos; pos += b.length; out.push(b);
  };
  const cat = id(), tree = id(), info = id(), font = id(), cid = id(), desc = id(), uni = id(), kids = [];
  for (const p of pages) {
    const pg = id(), im = id(), ct = id(); kids.push(pg);
    const text = p.lines.filter(l => l.t.trim() && l.w > 0).map(l => {
      const fs = l.h * k * 0.8, hz = l.w * k / (l.t.length * fs * 0.5) * 100; // mỗi chữ rộng 500/1000
      return `${hz.toFixed(2)} Tz /F ${fs.toFixed(2)} Tf 1 0 0 1 ${(l.x * k).toFixed(2)} ${((H - l.y - l.h * 0.78) * k).toFixed(2)} Tm <${hex(l.t)}> Tj`;
    }).join('\n');
    put(pg, `<</Type/Page/Parent ${tree} 0 R/MediaBox[0 0 ${W * k} ${H * k}]/Resources<</XObject<</I ${im} 0 R>>/Font<</F ${font} 0 R>>>>/Contents ${ct} 0 R>>`);
    put(im, `/Type/XObject/Subtype/Image/Width ${p.w}/Height ${p.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode`, p.jpeg);
    put(ct, '/Filter/FlateDecode', zlib.deflateSync(Buffer.from(`q ${W * k} 0 0 ${H * k} 0 0 cm /I Do Q\nBT 3 Tr\n${text}\nET`)));
  }
  put(cat, `<</Type/Catalog/Pages ${tree} 0 R/ViewerPreferences<</DisplayDocTitle true>>/Lang(vi)>>`);
  put(tree, `<</Type/Pages/Count ${kids.length}/Kids[${kids.map(x => x + ' 0 R').join(' ')}]>>`);
  put(info, `<</Title<feff${hex(title)}>/Producer(HTML Presenter)>>`);
  put(font, `<</Type/Font/Subtype/Type0/BaseFont/Helvetica/Encoding/Identity-H/DescendantFonts[${cid} 0 R]/ToUnicode ${uni} 0 R>>`);
  put(cid, `<</Type/Font/Subtype/CIDFontType2/BaseFont/Helvetica/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/FontDescriptor ${desc} 0 R/DW 500/CIDToGIDMap/Identity>>`);
  put(desc, '<</Type/FontDescriptor/FontName/Helvetica/Flags 4/FontBBox[0 -200 1000 900]/ItalicAngle 0/Ascent 800/Descent -200/CapHeight 700/StemV 80>>');
  const ranges = Array.from({ length: 256 }, (_, i) => { const x = i.toString(16).padStart(2, '0'); return `<${x}00><${x}ff><${x}00>`; });
  let cm = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /U def /CMapType 2 def 1 begincodespacerange <0000><ffff> endcodespacerange\n';
  for (let i = 0; i < 256; i += 100) { const r = ranges.slice(i, i + 100); cm += `${r.length} beginbfrange\n${r.join('\n')}\nendbfrange\n`; }
  put(uni, '/Filter/FlateDecode', zlib.deflateSync(Buffer.from(cm + 'endcmap end end')));
  out.push(Buffer.from(`xref\n0 ${n + 1}\n0000000000 65535 f \n${Array.from({ length: n }, (_, i) => String(at[i + 1]).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${n + 1}/Root ${cat} 0 R/Info ${info} 0 R>>\nstartxref\n${pos}\n%%EOF\n`));
  return Buffer.concat(out);
}
module.exports = { pdf };
