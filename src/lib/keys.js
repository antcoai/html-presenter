// Ánh xạ phím (input của before-input-event) → lệnh trình chiếu.
'use strict';

const MAP = {
  ArrowRight: 'next', ArrowDown: 'next', PageDown: 'next', ' ': 'next', Enter: 'next', n: 'next', N: 'next',
  ArrowLeft: 'prev', ArrowUp: 'prev', PageUp: 'prev', Backspace: 'prev', p: 'prev', P: 'prev',
  Home: 'first', End: 'last',
  b: 'black', B: 'black', '.': 'black',
  w: 'white', W: 'white', ',': 'white',
  r: 'replay', R: 'replay',
  Tab: 'toggleView',
  Escape: 'end',
  g: 'grid', G: 'grid', '-': 'grid',
  q: 'audienceQrCycle', Q: 'audienceQrCycle',
  l: 'laser', L: 'laser',
  d: 'pen', D: 'pen',
  c: 'clearInk', C: 'clearInk',
  F5: 'noop',
};

/** @returns {{type:string, value?:number}|null} */
function keyAction(input) {
  if (!input || input.type !== 'keyDown') return null;
  if (input.meta || input.control || input.alt) return null; // để menu/hệ thống xử lý
  if (/^[0-9]$/.test(input.key)) return { type: 'digit', value: Number(input.key) };
  const t = MAP[input.key];
  return t ? { type: t } : null;
}

module.exports = { keyAction };
