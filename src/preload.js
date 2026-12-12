'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('hp', {
  init: () => ipcRenderer.invoke('init'),
  openDialog: () => ipcRenderer.invoke('open-dialog'),
  openPath: p => ipcRenderer.invoke('open-path', p),
  forgetRecent: p => ipcRenderer.invoke('forget-recent', p),
  pathForFile: f => webUtils.getPathForFile(f),
  cmd: (type, arg) => ipcRenderer.send('cmd', type, arg),
  select: i => ipcRenderer.send('select', i),
  // khán giả xem qua QR (máy chủ LAN + đường hầm Cloudflare)
  drawEvent: ev => ipcRenderer.send('draw-event', ev),
  setQrPos: pos => ipcRenderer.invoke('set-qr-pos', pos),
  exportQa: () => ipcRenderer.invoke('export-qa'),
  remoteToggle: () => ipcRenderer.invoke('remote-toggle'),
  remoteInfo: () => ipcRenderer.invoke('remote-info'),
  tunnelInfo: () => ipcRenderer.invoke('tunnel-info'),
  tunnelDownload: () => ipcRenderer.invoke('tunnel-download'),
  tunnelToggle: () => ipcRenderer.invoke('tunnel-toggle'),
  tunnelCustom: url => ipcRenderer.invoke('tunnel-custom', url),
  dimFrame: on => ipcRenderer.send('dim-frame', !!on),
  edit: {
    ops: (file, ops, v) => ipcRenderer.invoke('edit:ops', file, ops, v),
    undo: file => ipcRenderer.invoke('edit:undo', file),
    redo: file => ipcRenderer.invoke('edit:redo', file),
    history: file => ipcRenderer.invoke('edit:history', file),
    slides: (action, args) => ipcRenderer.invoke('edit:slides', action, args),
    upload: (file, name, buf) => ipcRenderer.invoke('edit:upload', file, name, buf),
    components: () => ipcRenderer.invoke('edit:components'),
    saveComponent: p => ipcRenderer.invoke('edit:saveComponent', p),
    deleteComponent: id => ipcRenderer.invoke('edit:deleteComponent', id),
    insertComponent: (file, stageId, cid, x, y, v) => ipcRenderer.invoke('edit:insertComponent', file, stageId, cid, x, y, v),
    exportZip: () => ipcRenderer.invoke('edit:exportZip'),
    shared: (file, action, args) => ipcRenderer.invoke('edit:shared', file, action, args),
    setDeck: (key, value) => ipcRenderer.invoke('edit:setDeck', key, value),
  },
  ai: (name, ...args) => ipcRenderer.invoke('ai', name, args),
  video: (name, ...args) => ipcRenderer.invoke('video', name, args),
  saveVideo: id => ipcRenderer.invoke('video:save', id),
  gamma: (name, arg) => ipcRenderer.invoke('gamma', name, [arg]),
  mediaUrl: (id, f) => `/media/${id}/${f}`,
  exportFile: kind => ipcRenderer.invoke('export', kind),
  exportStop: () => ipcRenderer.invoke('export:stop'),
  exportShow: p => ipcRenderer.invoke('export:show', p),
  library: () => ipcRenderer.invoke('library'),
  removeDeck: p => ipcRenderer.invoke('remove-deck', p),
  aiAttach: (name, buf) => ipcRenderer.invoke('ai:attach', name, buf),
  on: (ch, fn) => {
    const h = (_e, ...a) => fn(...a);
    ipcRenderer.on(ch, h);
    return () => ipcRenderer.removeListener(ch, h);
  },
});
