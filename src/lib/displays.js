// Chọn màn chiếu / màn người trình bày. Hàm thuần để test được.
'use strict';

/**
 * @param displays  danh sách display của Electron ({id, bounds, ...})
 * @param primaryId id màn chính (màn laptop)
 * @param preferredId id màn chiếu người dùng đã chọn (có thể null / không còn cắm)
 * @param swapped   người dùng đã bấm "Đổi màn"
 */
function pickDisplays(displays, primaryId, preferredId = null, swapped = false) {
  const primary = displays.find(d => d.id === primaryId) || displays[0];
  if (displays.length < 2) return { single: true, audience: primary, presenter: primary };

  let audience = displays.find(d => d.id === preferredId)
    || displays.find(d => d.id !== primary.id);
  let presenter = audience.id === primary.id
    ? displays.find(d => d.id !== primary.id)
    : primary;
  if (swapped) [audience, presenter] = [presenter, audience];
  return { single: false, audience, presenter };
}

module.exports = { pickDisplays };
