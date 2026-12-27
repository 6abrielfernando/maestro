const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('puente', {
  manda: (m) => ipcRenderer.send('tele:sale', m),
  alEntrar: (fn) => ipcRenderer.on('tele:entra', (_e, m) => fn(m)),
  permiso: (si) => ipcRenderer.send('tele:permiso', !!si),
});
