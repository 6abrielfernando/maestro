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
    const nombre = limpiarNombre(o.nombre) || `Grabación ${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}-${z(d.getMinutes())}-${z(d.getSeconds())}`;
    o.archivo = libre(path.join(dir, nombre + '.wav'));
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
// Separaciones anteriores: cada carpeta «… - stems» con su ficha separador.json
function leerSeparaciones(raiz) {
  const res = [];
  try {
    for (const d of fs.readdirSync(raiz)) {
      if (!/ - stems$/.test(d)) continue;
      const carpeta = path.join(raiz, d), ficha = path.join(carpeta, 'separador.json');
      try {
        const info = JSON.parse(fs.readFileSync(ficha, 'utf8'));
        info.carpeta = carpeta; info.mtime = fs.statSync(ficha).mtimeMs;
        info.pistas = info.pistas.map((p) => ({ ...p, archivo: path.join(carpeta, p.archivo), midi: p.midi ? path.join(carpeta, p.midi) : undefined,
          limpia: p.limpia && fs.existsSync(path.join(carpeta, p.limpia)) ? path.join(carpeta, p.limpia) : undefined }))
          .filter((p) => fs.existsSync(p.archivo));
        if (info.pistas.length) res.push(info);
      } catch { /* carpeta sin ficha (versión anterior) */ }
    }
  } catch {}
  return res.sort((a, b) => b.mtime - a.mtime);
}
const carpetaArchivo = () => path.join(carpetaSalida(), 'Archivo');
// Separaciones guardadas: las activas se muestran como mezcladores; las archivadas, en una lista aparte
ipcMain.handle('historial', () => ({ activas: leerSeparaciones(carpetaSalida()).slice(0, 40), archivadas: leerSeparaciones(carpetaArchivo()) }));
const dentroDe = (p, raiz) => path.resolve(p).startsWith(path.resolve(raiz) + path.sep);
ipcMain.handle('archivar', (_e, carpeta) => {
  try {
    if (!dentroDe(carpeta, carpetaSalida()) || dentroDe(carpeta, carpetaArchivo())) return { ok: false, error: 'No se puede archivar' };
    fs.mkdirSync(carpetaArchivo(), { recursive: true });
    const destino = libre(path.join(carpetaArchivo(), path.basename(carpeta)));
    fs.renameSync(carpeta, destino); return { ok: true };
  } catch (e) { return { ok: false, error: 'No se pudo archivar: ' + (e.code === 'EBUSY' || e.code === 'EPERM' ? 'algún archivo está abierto (¿en Cubase?)' : e.message) }; }
});
ipcMain.handle('restaurar', (_e, carpeta) => {
  try {
    if (!dentroDe(carpeta, carpetaArchivo())) return { ok: false, error: 'No está en el archivo' };
    const destino = libre(path.join(carpetaSalida(), path.basename(carpeta)));
    fs.renameSync(carpeta, destino); return { ok: true, carpeta: destino };
  } catch (e) { return { ok: false, error: 'No se pudo restaurar: ' + e.message }; }
});
// Borrar para siempre (sin papelera), previa confirmación; opcionalmente también la grabación original
ipcMain.handle('borrarDef', async (_e, carpeta) => {
  if (!dentroDe(carpeta, carpetaSalida()) || !/ - stems$/.test(carpeta)) return { ok: false, error: 'Solo se borran separaciones de Separador' };
  let origen = null;
  try { origen = JSON.parse(fs.readFileSync(path.join(carpeta, 'separador.json'), 'utf8')).origen; } catch {}
  const esGrabacion = origen && dentroDe(origen, path.join(carpetaSalida(), 'Grabaciones')) && fs.existsSync(origen);
  const r = await dialog.showMessageBox(ventana, { type: 'warning', buttons: ['Borrar definitivamente', 'Cancelar'], defaultId: 1, cancelId: 1,
    message: '¿Borrar estas pistas para siempre?', detail: path.basename(carpeta) + '\n\nNo irán a la papelera: no se podrán recuperar. Si quieres guardarlas por si acaso, usa «Archivar».',
    checkboxLabel: esGrabacion ? 'Borrar también la grabación original' : undefined, checkboxChecked: false });
  if (r.response !== 0) return { ok: false };
  try {
    fs.rmSync(carpeta, { recursive: true, force: true });
    if (esGrabacion && r.checkboxChecked) fs.rmSync(origen, { force: true });
    return { ok: true };
  } catch (e) { return { ok: false, error: 'No se pudo borrar: ' + (e.code === 'EBUSY' || e.code === 'EPERM' ? 'algún archivo está abierto (¿en Cubase?)' : e.message) }; }
});
// Nombres de archivo válidos en Windows y Mac
function limpiarNombre(n) { return String(n || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 120); }
function libre(ruta) { // «nombre.wav», «nombre (2).wav»…
  if (!fs.existsSync(ruta)) return ruta;
  const { dir, name, ext } = path.parse(ruta);
  for (let i = 2; ; i++) { const r = path.join(dir, `${name} (${i})${ext}`); if (!fs.existsSync(r)) return r; }
}
// Renombrar una canción separada: carpeta, pistas (y sus MIDI), ficha y, si es una grabación de la app, el audio original
ipcMain.handle('renombrar', (_e, carpeta, nuevo) => {
  try {
    nuevo = limpiarNombre(nuevo); if (!nuevo) return { ok: false, error: 'Nombre vacío' };
    if (!dentroDe(carpeta, carpetaSalida())) return { ok: false, error: 'Fuera de la carpeta de Separador' };
    const ficha = path.join(carpeta, 'separador.json');
    const info = JSON.parse(fs.readFileSync(ficha, 'utf8'));
    const viejo = info.titulo;
    const destino = path.join(path.dirname(carpeta), nuevo + ' - stems');
    if (path.resolve(destino) !== path.resolve(carpeta) && fs.existsSync(destino)) return { ok: false, error: 'Ya hay una canción con ese nombre' };
    for (const p of info.pistas) {
      const n = p.archivo.startsWith(viejo + ' - ') ? nuevo + p.archivo.slice(viejo.length) : p.archivo;
      if (n !== p.archivo) { fs.renameSync(path.join(carpeta, p.archivo), path.join(carpeta, n)); p.archivo = n; }
      if (p.limpia && p.limpia.startsWith(viejo + ' - ')) { const m = nuevo + p.limpia.slice(viejo.length); try { fs.renameSync(path.join(carpeta, p.limpia), path.join(carpeta, m)); p.limpia = m; } catch {} }
      if (p.midi && p.midi.startsWith(viejo + ' - ')) { const m = nuevo + p.midi.slice(viejo.length); try { fs.renameSync(path.join(carpeta, p.midi), path.join(carpeta, m)); p.midi = m; } catch {} }
    }
    const grab = path.join(carpetaSalida(), 'Grabaciones');
    if (info.origen && dentroDe(info.origen, grab) && fs.existsSync(info.origen)) {
      const o = libre(path.join(path.dirname(info.origen), nuevo + path.extname(info.origen)));
      fs.renameSync(info.origen, o); info.origen = o;
    }
    info.titulo = nuevo;
    fs.writeFileSync(ficha, JSON.stringify(info));
    if (path.resolve(destino) !== path.resolve(carpeta)) fs.renameSync(carpeta, destino);
    info.carpeta = destino;
    info.pistas = info.pistas.map((p) => ({ ...p, archivo: path.join(destino, p.archivo), midi: p.midi ? path.join(destino, p.midi) : undefined, limpia: p.limpia ? path.join(destino, p.limpia) : undefined }));
    return { ok: true, info };
  } catch (e) { return { ok: false, error: 'No se pudo renombrar: ' + (e.code === 'EBUSY' || e.code === 'EPERM' ? 'algún archivo está abierto en otro programa (¿Cubase?)' : e.message) }; }
});
// Corregir el tempo a mano (×2, ÷2 o un valor)
ipcMain.handle('ponerBpm', (_e, carpeta, bpm) => {
  try {
    if (!dentroDe(carpeta, carpetaSalida())) return { ok: false };
    const ficha = path.join(carpeta, 'separador.json'), info = JSON.parse(fs.readFileSync(ficha, 'utf8'));
    info.bpm = Math.round(bpm * 10) / 10; fs.writeFileSync(ficha, JSON.stringify(info)); return { ok: true, bpm: info.bpm };
  } catch (e) { return { ok: false, error: e.message }; }
});
// Borrar canales sueltos (o un grupo): sus audios, versión limpia y MIDI, del disco y de la ficha
ipcMain.handle('borrarPistas', async (_e, carpeta, archivos, nombres) => {
  if (!dentroDe(carpeta, carpetaSalida())) return { ok: false, error: 'Fuera de la carpeta de Separador' };
  const r = await dialog.showMessageBox(ventana, { type: 'warning', buttons: ['Borrar', 'Cancelar'], defaultId: 1, cancelId: 1,
    message: nombres.length === 1 ? `¿Borrar el canal «${nombres[0]}»?` : `¿Borrar estos ${nombres.length} canales?`,
    detail: (nombres.length > 1 ? nombres.join(', ') + '\n\n' : '') + 'Se borran del disco para siempre (también su versión limpia y su MIDI).' });
  if (r.response !== 0) return { ok: false };
  try {
    const ficha = path.join(carpeta, 'separador.json'), info = JSON.parse(fs.readFileSync(ficha, 'utf8'));
    const quitar = new Set(archivos.map((a) => path.basename(a)));
    for (const p of info.pistas.filter((p) => quitar.has(p.archivo))) {
      for (const f of [p.archivo, p.limpia, p.midi]) if (f) fs.rmSync(path.join(carpeta, f), { force: true });
    }
    info.pistas = info.pistas.filter((p) => !quitar.has(p.archivo));
    fs.writeFileSync(ficha, JSON.stringify(info));
    return { ok: true, quedan: info.pistas.length };
  } catch (e) { return { ok: false, error: 'No se pudo borrar: ' + (e.code === 'EBUSY' || e.code === 'EPERM' ? 'algún archivo está abierto (¿en Cubase?)' : e.message) }; }
});
ipcMain.handle('registro', () => shell.openPath(motor.registro()));

// Arrastrar pistas a Cubase (o a cualquier carpeta / DAW)
// Icono del arrastre: tiene que ser PNG (con SVG, Windows cancela el arrastre sin avisar)
const ICONO = nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAABpklEQVR4nO2bTY7CMAyF02g2cEa4BZxiuAWcEZawyiiT5s/UyXMTf5sRnYj6vTxbKVIXQ+D39HxT1qO4Po5L7driwr2ITlEyw+b+uXfxpkJD1J0RhMeIpWGVgFHFm4Q2W1owGqHG7AyYgT8DZth9h6/VhhdmwWnWFkAXgGaZMf4+0ydADUAXgEYNQBeARg1AF4BmegN+uL/wcj+srt3OL+7bsDF9AlgNiO2+dLokQLIx8BYIzeltFtsQ3FI4MiHNElAz+VPCexrSrQWkzgEWA6SKq4H9IGSYDj6X+8Hczq9/f1vcv2kL5AoJBcXWujUtE0ZOwNZpL+1YzJ4AaQJLNJkBJVIpKvV6C3NZExArsKZorjXfQE7A1kK+mSEt2wr+LBDSe4bADUgJdtdbG9LFAKqIXuKNhASggRog4cygCeh1Iwm7HUN/D0AXgKbbs4DfApKeCiEJkCLeaAuoAWqAGoAuAI0aQHnBaDSuj+OiCUAXgMYa4nt2o+A02/DCDPhatQX8DzOkINS4SsDIJsS0ZcWO8jZJblOzM2CENJQ0kATuJRGUjfsArzOU7aycfNoAAAAASUVORK5CYII=');
ipcMain.on('arrastrar', (e, archivos) => {
  const lista = (Array.isArray(archivos) ? archivos : [archivos]).filter((f) => fs.existsSync(f));
  if (!lista.length) return;
  try { e.sender.startDrag(lista.length === 1 ? { file: lista[0], icon: ICONO } : { files: lista, file: lista[0], icon: ICONO }); }
  catch (err) { e.sender.send('motor', { evento: 'error', texto: 'No se pudo arrastrar: ' + err.message }); }
});
