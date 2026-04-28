'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// Expose storage API — same shape as window.storage polyfill and sandbox native.
// The App.jsx polyfill guard fires on this: window.storage exists and has no
// __isLocalPolyfill marker, so the localStorage polyfill does not install.
contextBridge.exposeInMainWorld('storage', {
  get:    (key)         => ipcRenderer.invoke('storage:get', key),
  set:    (key, value)  => ipcRenderer.invoke('storage:set', key, value),
  delete: (key)         => ipcRenderer.invoke('storage:delete', key),
  list:   (prefix)      => ipcRenderer.invoke('storage:list', prefix),
});

// Expose Anthropic API call for production (dev uses Vite proxy at /api).
// App.jsx can detect: if (window.electronAPI) use this; else use fetch('/api/...')
contextBridge.exposeInMainWorld('fileAPI', {
  save: (filename, content) => ipcRenderer.invoke('file:save', { filename, content }),
});

contextBridge.exposeInMainWorld('electronAPI', {
  callClaude: (apiKey, body) => ipcRenderer.invoke('api:call', { apiKey, body }),
  isElectron: true,
});
