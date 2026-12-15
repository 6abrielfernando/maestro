const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('respondo', {
  leer: () => ipcRenderer.invoke('ajustes:leer'),
  guardar: (d) => ipcRenderer.invoke('ajustes:guardar', d),
  probar: () => ipcRenderer.invoke('ajustes:probar'),
  carpeta: () => ipcRenderer.invoke('ajustes:carpeta'),
  permiso: (c) => ipcRenderer.invoke('ajustes:permiso', c),
  consola: () => ipcRenderer.invoke('ajustes:consola'),
  enviarInstruccion: (t) => ipcRenderer.send('instruccion:enviar', t),
  cancelarInstruccion: () => ipcRenderer.send('instruccion:cancelar'),
  alIndicador: (fn) => ipcRenderer.on('indicador', (_e, d) => fn(d)),
  // Consola (iPad/iPhone)
  escuchaTexto: (t) => ipcRenderer.send('escucha:texto', t),
  alEscucha: (fn) => ipcRenderer.on('escucha', (_e, d) => fn(d)),
  consolaDatos: () => ipcRenderer.invoke('consola:datos'),
  consolaOlvidar: (t) => ipcRenderer.invoke('consola:olvidar', t),
  elegirCarpetaIdeas: () => ipcRenderer.invoke('consola:carpeta'),
  abrirConectar: () => ipcRenderer.invoke('consola:conectar'), consolaEstado: () => ipcRenderer.invoke('consola:estado'),
  consolaRemoto: () => ipcRenderer.invoke('consola:remoto'),
  abrirTailscale: (url) => ipcRenderer.invoke('consola:abrirTailscale', url),
  consolaRemotoActivar: () => ipcRenderer.invoke('consola:remotoActivar'),
  consolaRemotoDesactivar: () => ipcRenderer.invoke('consola:remotoDesactivar'),
  buscarActualizacion: () => ipcRenderer.invoke('ajustes:buscarActualizacion'),
  instalarActualizacion: () => ipcRenderer.invoke('ajustes:instalarActualizacion'),
});
