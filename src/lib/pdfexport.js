// Tạo file PDF 1.4 từ mảng ảnh JPEG của từng slide (không cần thư viện ngoài).
'use strict';

/**
 * @param {Array<{width:number, height:number, jpeg:Buffer}>} pages
 * @returns {Buffer}
 */
function buildPdfFromJpegs(pages) {
  if (!Array.isArray(pages) || !pages.length) {
    throw new Error('Không có trang nào để xuất PDF.');
  }
  const chunks = [];
  let offset = 0;
  const offsets = [0]; // index 0 unused (free obj)

  const push = buf => {
    const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf, 'latin1');
    chunks.push(b);
    offset += b.length;
  };
  const beginObj = id => {
    offsets[id] = offset;
    push(`${id} 0 obj\n`);
  };
  const endObj = () => push('\nendobj\n');

  push('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  const kids = [];
  for (let i = 0; i < pages.length; i++) kids.push(`${3 + i * 3} 0 R`);

  // 1: Catalog
  beginObj(1);
  push('<< /Type /Catalog /Pages 2 0 R >>');
  endObj();

  // 2: Pages
  beginObj(2);
  push(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`);
  endObj();

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const pageId = 3 + i * 3;
    const contentId = 4 + i * 3;
    const imgId = 5 + i * 3;
    const pw = +(p.width * 0.75).toFixed(2);
    const ph = +(p.height * 0.75).toFixed(2);
    const stream = `q\n${pw} 0 0 ${ph} 0 0 cm\n/Im0 Do\nQ\n`;

    beginObj(pageId);
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    endObj();

    beginObj(contentId);
    push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream`);
    endObj();

    beginObj(imgId);
    push(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
    push(p.jpeg);
    push('\nendstream');
    endObj();
  }

  const totalObjs = 2 + pages.length * 3;
  const xrefOffset = offset;
  push(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= totalObjs; id++) {
    push(String(offsets[id]).padStart(10, '0') + ' 00000 n \n');
  }
  push(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  return Buffer.concat(chunks);
}

module.exports = { buildPdfFromJpegs };
