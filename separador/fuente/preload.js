const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('sep', {
  estado: () => ipcRenderer.invoke('estado'),
  instalar: () => ipcRenderer.invoke('instalar'),
  arrancar: () => ipcRenderer.invoke('arrancar'),
  orden: (o) => ipcRenderer.invoke('orden', o),
  ajustes: (c) => ipcRenderer.invoke('ajustes', c),
  elegirArchivo: () => ipcRenderer.invoke('elegirArchivo'),
  elegirCarpeta: () => ipcRenderer.invoke('elegirCarpeta'),
  abrirCarpeta: (p) => ipcRenderer.invoke('abrirCarpeta', p),
  mostrar: (p) => ipcRenderer.invoke('mostrar', p),
  registro: () => ipcRenderer.invoke('registro'),
  borrar: (c) => ipcRenderer.invoke('borrar', c),
  arrastrar: (archivos) => ipcRenderer.send('arrastrar', archivos),
  rutaDe: (archivo) => webUtils.getPathForFile(archivo),
  alMotor: (fn) => ipcRenderer.on('motor', (_e, d) => fn(d)),
  version: () => ipcRenderer.invoke('version'),
  actualizar: () => ipcRenderer.invoke('actualizar'),
  alActualizacion: (fn) => ipcRenderer.on('actualizacion', (_e, d) => fn(d)),
  alActualizando: (fn) => ipcRenderer.on('actualizando', (_e, p) => fn(p)),
  alInstalar: (fn) => ipcRenderer.on('instalando', (_e, t) => fn(t)),
});
