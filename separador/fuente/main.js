const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { Motor } = require('./motor');
const actualizador = require('./actualizador');
const VERSION = require('./package.json').version;
let actualizacion = null;

// Busca versiones nuevas al arrancar y cada 6 horas; la app avisa y se actualiza con un clic.
async function buscarActualizacion() {
  try {
    const r = await actualizador.comprobar(VERSION);
    if (r.hay) { actualizacion = r; enviar('actualizacion', { version: r.version, notas: r.notas, instalador: r.instalador }); }
  } catch { /* sin conexión: se reintenta más tarde */ }
}

let ventana = null, motor = null;
const AJUSTES = () => path.join(app.getPath('userData'), 'ajustes.json');
const leerAjustes = () => { try { return JSON.parse(fs.readFileSync(AJUSTES(), 'utf8')); } catch { return {}; } };
const guardarAjustes = (a) => { try { fs.writeFileSync(AJUSTES(), JSON.stringify(a, null, 1)); } catch {} };
const carpetaSalida = () => leerAjustes().salida || path.join(app.getPath('music'), 'Separador');
const enviar = (canal, d) => ventana?.webContents.send(canal, d);

function crear() {
  ventana = new BrowserWindow({
    width: 980, height: 760, minWidth: 720, minHeight: 560, backgroundColor: '#0f0f13', title: 'Separador',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  ventana.loadFile(path.join(__dirname, 'ui', 'index.html'));
}

app.whenReady().then(() => {
  motor = new Motor(app.getPath('userData'), path.join(__dirname, 'motor'));
  motor.on('evento', (e) => enviar('motor', e));
  motor.on('instalando', (t) => enviar('instalando', t));
  crear();
  setTimeout(buscarActualizacion, 4000);
  setInterval(buscarActualizacion, 6 * 3600 * 1000);
});
ipcMain.handle('version', () => VERSION);
ipcMain.handle('actualizar', async () => {
  if (!actualizacion?.manifiesto) return { ok: false, error: 'No hay actualización pendiente' };
  try {
    await actualizador.instalar(actualizacion.manifiesto, (p) => enviar('actualizando', p));
    motor?.cerrar(); setTimeout(() => actualizador.reiniciar(), 800);
    return { ok: true };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
});
app.on('window-all-closed', () => { motor?.cerrar(); app.quit(); });

ipcMain.handle('estado', () => ({ listo: motor.listo(), parcial: motor.parcial(), salida: carpetaSalida(), plataforma: process.platform, ajustes: leerAjustes() }));
ipcMain.handle('instalar', async () => {
  try { await motor.instalar(); motor.arrancar(); return { ok: true }; }
  catch (e) { return { ok: false, error: String(e.message || e) }; }
});
ipcMain.handle('arrancar', () => { motor.arrancar(); return true; });
ipcMain.handle('orden', (_e, o) => {
  if (o.orden === 'separar') { o.salida = o.salida || carpetaSalida(); fs.mkdirSync(o.salida, { recursive: true }); }
  if (o.orden === 'grabar') {
    const dir = path.join(carpetaSalida(), 'Grabaciones'); fs.mkdirSync(dir, { recursive: true });
    const d = new Date(), z = (n) => String(n).padStart(2, '0');
    o.archivo = path.join(dir, `Grabación ${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}-${z(d.getMinutes())}-${z(d.getSeconds())}.wav`);
  }
  motor.mandar(o); return o;
});
ipcMain.handle('ajustes', (_e, cambios) => { const a = { ...leerAjustes(), ...cambios }; guardarAjustes(a); return a; });
ipcMain.handle('elegirArchivo', async () => {
  const r = await dialog.showOpenDialog(ventana, { properties: ['openFile'], filters: [{ name: 'Audio', extensions: ['wav', 'mp3', 'flac', 'aif', 'aiff', 'm4a', 'ogg', 'opus'] }] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('elegirCarpeta', async () => {
  const r = await dialog.showOpenDialog(ventana, { properties: ['openDirectory', 'createDirectory'], defaultPath: carpetaSalida() });
  if (r.canceled) return null;
  guardarAjustes({ ...leerAjustes(), salida: r.filePaths[0] }); return r.filePaths[0];
});
ipcMain.handle('abrirCarpeta', (_e, p) => shell.openPath(p || carpetaSalida()));
ipcMain.handle('mostrar', (_e, p) => shell.showItemInFolder(p));
ipcMain.handle('registro', () => shell.openPath(motor.registro()));
// Borrar una separación: va a la papelera (se puede recuperar), previa confirmación
ipcMain.handle('borrar', async (_e, carpeta) => {
  const raiz = path.resolve(carpetaSalida());
  if (!path.resolve(carpeta).startsWith(raiz + path.sep) || !/ - stems$/.test(carpeta)) return { ok: false, error: 'Solo se borran carpetas de pistas de Separador' };
  const r = await dialog.showMessageBox(ventana, { type: 'question', buttons: ['Mover a la papelera', 'Cancelar'], defaultId: 1, cancelId: 1,
    message: '¿Borrar las pistas de esta canción?', detail: carpeta + '\n\nIrán a la papelera: se pueden recuperar.' });
  if (r.response !== 0) return { ok: false };
  try { await shell.trashItem(carpeta); return { ok: true }; } catch (e) { return { ok: false, error: String(e.message || e) }; }
});

// Arrastrar pistas a Cubase (o a cualquier carpeta / DAW)
const ICONO = nativeImage.createFromDataURL('data:image/svg+xml;base64,' + Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" rx="7" fill="#8b5cf6"/><path d="M6 16h3l2-6 3 12 3-9 2 5 2-2h5" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>').toString('base64'));
ipcMain.on('arrastrar', (e, archivos) => {
  const lista = (Array.isArray(archivos) ? archivos : [archivos]).filter((f) => fs.existsSync(f));
  if (!lista.length) return;
  e.sender.startDrag(lista.length === 1 ? { file: lista[0], icon: ICONO } : { files: lista, file: lista[0], icon: ICONO });
});
