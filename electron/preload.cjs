const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("gfouProject", {
  selectProjectFolder: () => ipcRenderer.invoke("gfou:select-project-folder"),
  openProjectFolder: () => ipcRenderer.invoke("gfou:open-project-folder"),
  generate: (data) => ipcRenderer.invoke("gfou:generate", data),
  saveScene: (data) => ipcRenderer.invoke("gfou:save-scene", data),
});