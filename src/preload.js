'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('hp', {
  init: () => ipcRenderer.invoke('init'),
  openDialog: mode => ipcRenderer.invoke('open-dialog', mode),
  openPath: p => ipcRenderer.invoke('open-path', p),
  newDeck: () => ipcRenderer.invoke('new-deck'),
  setLang: lang => ipcRenderer.invoke('set-lang', lang),
  setQrPos: pos => ipcRenderer.invoke('set-qr-pos', pos),
  forgetRecent: p => ipcRenderer.invoke('forget-recent', p),
  exportPdf: () => ipcRenderer.invoke('export-pdf'),
  exportQa: () => ipcRenderer.invoke('export-qa'),
  remoteToggle: () => ipcRenderer.invoke('remote-toggle'),
  remoteInfo: () => ipcRenderer.invoke('remote-info'),
  tunnelInfo: () => ipcRenderer.invoke('tunnel-info'),
  tunnelDownload: () => ipcRenderer.invoke('tunnel-download'),
  tunnelToggle: () => ipcRenderer.invoke('tunnel-toggle'),
  tunnelCustom: url => ipcRenderer.invoke('tunnel-custom', url),
  drawEvent: ev => ipcRenderer.send('draw-event', ev),
  pathForFile: f => webUtils.getPathForFile(f),
  cmd: (type, arg) => ipcRenderer.send('cmd', type, arg),
  select: i => ipcRenderer.send('select', i),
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
  },
  ai: (name, ...args) => ipcRenderer.invoke('ai', name, args),
  aiAttach: (name, buf) => ipcRenderer.invoke('ai:attach', name, buf),
  on: (ch, fn) => {
    const h = (_e, ...a) => fn(...a);
    ipcRenderer.on(ch, h);
    return () => ipcRenderer.removeListener(ch, h);
  },
});
