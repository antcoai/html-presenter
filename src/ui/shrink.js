// Ảnh quá lớn (máy ảnh, điện thoại) làm slide tải chậm và giật: thu về tối đa 2560px trước khi lưu.
window.shrinkImage = async f => {
  const keep = async () => ({ name: f.name, buf: await f.arrayBuffer() });
  if (!/^image\/(jpeg|png|webp)$/.test(f.type) || f.size < 600e3) return keep();
  try {
    const bmp = await createImageBitmap(f), k = Math.min(1, 2560 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
    const out = await new Promise(r => c.toBlob(r, 'image/webp', 0.88));
    if (!out || out.type !== 'image/webp' || out.size > f.size * 0.8) return keep();
    return { name: f.name.replace(/\.\w+$/, '') + '.webp', buf: await out.arrayBuffer() };
  } catch { return keep(); }
};
