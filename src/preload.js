'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('hp', {
  init: () => ipcRenderer.invoke('init'),
  openDialog: mode => ipcRenderer.invoke('open-dialog', mode),
  openPath: p => ipcRenderer.invoke('open-path', p),
  forgetRecent: p => ipcRenderer.invoke('forget-recent', p),
  exportPdf: () => ipcRenderer.invoke('export-pdf'),
  remoteToggle: () => ipcRenderer.invoke('remote-toggle'),
  remoteInfo: () => ipcRenderer.invoke('remote-info'),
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
  on: (ch, fn) => {
    const h = (_e, ...a) => fn(...a);
    ipcRenderer.on(ch, h);
    return () => ipcRenderer.removeListener(ch, h);
  },
});
