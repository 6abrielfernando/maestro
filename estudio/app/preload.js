const { contextBridge, ipcRenderer, webUtils } = require('electron');
const inv = (c) => (...a) => ipcRenderer.invoke(c, ...a);
contextBridge.exposeInMainWorld('est', {
  plataforma: process.platform,
  version: inv('version'), ajustes: inv('ajustes'), elegirCarpeta: inv('carpeta:elegir'), motorMatar: inv('motor:matar'), motorDiag: inv('motor:diag'), alFrente: inv('ventana:frente'), contarPlugins: inv('carpeta:plugins'), limites: inv('ventana:limites'),
  nuevo: inv('proy:nuevo'), abrir: inv('proy:abrir'), guardar: inv('proy:guardar'), guardarComo: inv('proy:guardarComo'),
  elegirArchivos: inv('dialogo:archivos'), importar: inv('audio:importar'), leerArchivo: inv('archivo:leer'),
  leerAudio: inv('audio:leer'), escribirAudio: inv('audio:escribir'), rutaAudio: inv('audio:ruta'),
  exportar: inv('exportar'), carpeta: inv('carpeta'),
  buscarAct: inv('buscarAct'), actualizar: inv('actualizar'),
  sobrescribirAudio: inv('audio:sobrescribir'), kitLimpiar: inv('kit:limpiar'), puenteResp: (d) => ipcRenderer.send('puente:resp', d), puenteRespondo: inv('puente:respondo'), lyriaClave: inv('lyria:clave'), movilCuenta: inv('movil:cuenta'), movilNube: inv('movil:nube'), nubeProyecto: inv('nube:proyecto'), lyriaOrden: inv('lyria:orden'), yueEstado: inv('yue:estado'), yueOrden: inv('yue:orden'), genEstado: inv('gen:estado'), genOrden: inv('gen:orden'), analisisRuta: inv('analisis:ruta'), analisisLeer: inv('analisis:leer'), iaClave: inv('ia:clave'), iaMensaje: inv('ia:mensaje'), alIaProgreso: (f) => ipcRenderer.on('ia:progreso', (_e, x) => f(x)), motorOrden: inv('motor:orden'), exportarRuta: inv('exportar:ruta'), mostrarArchivo: inv('exportar:mostrar'), sepDisponible: inv('sep:disponible'), sepOrden: inv('sep:orden'),
  rutaDe: (f) => webUtils.getPathForFile(f),
  cerrarYa: () => ipcRenderer.send('cerrarYa'),
  al: (canal, fn) => ipcRenderer.on(canal, (_e, d) => fn(d)),
});
