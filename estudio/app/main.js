// Estudio — proceso principal: ventana, menús (con el árbol de Cubase), proyectos en disco, Separador y actualizaciones.
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, session, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const actualizador = require('./actualizador');
const VERSION = require('./package.json').version;
const MAC = process.platform === 'darwin', WIN = process.platform === 'win32';

let ventana = null, actualizacion = null;
// Al cerrar Studio, los motores (audio, separador, generador) aún mandan avisos: si la ventana ya no existe, se descartan.
const enviar = (canal, d) => { try { if (ventana && !ventana.isDestroyed() && !ventana.webContents.isDestroyed()) ventana.webContents.send(canal, d); } catch {} };
const hijas = new Map();   // ventanas sueltas de Studio, por nombre
const AJUSTES = () => path.join(app.getPath('userData'), 'ajustes.json');
const leerAjustes = () => { try { return JSON.parse(fs.readFileSync(AJUSTES(), 'utf8')); } catch { return {}; } };
const guardarAjustes = (a) => { try { fs.writeFileSync(AJUSTES(), JSON.stringify(a, null, 1)); } catch {} };
const RAIZ = () => { const d = path.join(app.getPath('documents'), 'Studio'); fs.mkdirSync(d, { recursive: true }); return d; };
const TEMP = () => { const d = path.join(app.getPath('userData'), 'sin-guardar'); fs.mkdirSync(d, { recursive: true }); return d; };
const limpiar = (n) => String(n || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 100);
function libre(ruta) { if (!fs.existsSync(ruta)) return ruta; const { dir, name, ext } = path.parse(ruta); for (let i = 2; ; i++) { const r = path.join(dir, `${name} (${i})${ext}`); if (!fs.existsSync(r)) return r; } }

// Solo se tocan carpetas de proyecto: las temporales de la app o las que el usuario abrió o guardó en esta sesión
const permitidas = new Set();
const dirOk = (d) => { const r = path.resolve(d); if (![...permitidas].some((p) => r === p)) throw new Error('Carpeta de proyecto no autorizada'); return r; };
const enDir = (d, nombre) => { const base = path.join(dirOk(d), 'audio'); const r = path.resolve(base, nombre); if (!r.startsWith(base + path.sep)) throw new Error('Ruta no válida'); return r; };

function recordar(archivo) {
  const a = leerAjustes(); a.recientes = [archivo, ...(a.recientes || []).filter((x) => x !== archivo)].slice(0, 12); guardarAjustes(a); menu();
}

// ---------- menús: mismo árbol que Cubase (lo que aún no existe sale desactivado) ----------
function menu() {
  const c = (id, label, acc, extra = {}) => ({ label, accelerator: MAC ? undefined : acc, registerAccelerator: false, click: () => enviar('menu', id), ...extra });
  const no = (label) => ({ label, enabled: false });
  const rec = (leerAjustes().recientes || []).filter((f) => fs.existsSync(f));
  const plantilla = [
    ...(MAC ? [{ role: 'appMenu' }] : []),
    { label: 'Archivo', submenu: [
      c('nuevo', 'Nuevo proyecto…', 'Ctrl+N'), c('abrir', 'Abrir…', 'Ctrl+O'), c('nubeAbrir', 'Abrir desde la nube…'),
      { label: 'Proyectos recientes', enabled: rec.length > 0, submenu: rec.map((f) => ({ label: path.basename(f, '.estudio'), sublabel: f, click: () => enviar('menu', { id: 'abrirRuta', ruta: f }) })) },
      { type: 'separator' }, c('guardar', 'Guardar', 'Ctrl+S'), c('guardarComo', 'Guardar como…', 'Ctrl+Shift+S'), c('nubeSubir', 'Subir a la nube'),
      { type: 'separator' },
      { label: 'Importar', submenu: [c('importarAudio', 'Archivo de audio…'), c('importarMidi', 'Archivo MIDI…')] },
      { label: 'Exportar', submenu: [c('exportar', 'Mezcla de audio…'), c('movilEnviar', 'Enviar al móvil…'), no('Archivo MIDI…')] },
      { type: 'separator' }, MAC ? { role: 'close', label: 'Cerrar' } : { role: 'quit', label: 'Salir' }] },
    { label: 'Edición', submenu: [
      c('deshacer', 'Deshacer', 'Ctrl+Z'), c('rehacer', 'Rehacer', 'Ctrl+Shift+Z'), { type: 'separator' },
      c('cortar', 'Cortar', 'Ctrl+X'), c('copiar', 'Copiar', 'Ctrl+C'), c('pegar', 'Pegar', 'Ctrl+V'), c('suprimir', 'Suprimir', 'Backspace'),
      { type: 'separator' }, c('dividir', 'Dividir en el cursor', 'Alt+X'), c('duplicar', 'Duplicar', 'Ctrl+D'), c('silenciarEv', 'Enmudecer', 'Shift+M'),
      { type: 'separator' }, c('todo', 'Seleccionar todo', 'Ctrl+A'), c('nada', 'Anular selección', 'Ctrl+Shift+A'),
      { type: 'separator' }, c('edGrupo', 'Edición en grupo (pistas del mismo grupo)', 'K')] },
    { label: 'Proyecto', submenu: [
      { label: 'Añadir pista', submenu: [c('pistaAudio', 'Audio…'), c('pistaInst', 'Instrumento…'), c('pistaFx', 'Canal FX…'), c('pistaGrupo', 'Canal de grupo…'), { type: 'separator' }, c('pistaCarpeta', 'Carpeta')] },
      c('dupPista', 'Duplicar pistas'), c('borrarPista', 'Suprimir pistas seleccionadas'), { type: 'separator' },
      c('autoMostrar', 'Mostrar automatización', 'Ctrl+Shift+T'), { type: 'separator' }, c('tempo', 'Tempo y compás del proyecto…'), c('detectarTempo', 'Detectar tempo del evento seleccionado'), c('bounce', 'Bouncear la pista seleccionada', 'Ctrl+B')] },
    { label: 'Audio', submenu: [
      c('editorAudio', 'Abrir editor de muestras'), c('hitpoints', 'Hitpoints: calcular'), c('trocear', 'Hitpoints: dividir eventos en hitpoints'), c('hitWarp', 'Hitpoints: crear marcadores de warp'),
      { type: 'separator' }, c('variaudio', 'VariAudio: analizar afinación'), c('warpQuitar', 'AudioWarp: quitar estirado'),
      { type: 'separator' }, c('separar', 'Separar en pistas (IA)…'), c('aMidi', 'Convertir a MIDI (IA)…')] },
    { label: 'MIDI', submenu: [c('editorTeclas', 'Abrir editor de teclas'), c('cuantizar', 'Cuantizar', 'Q'), c('transponer', 'Transponer…')] },
    { label: 'Transporte', submenu: [
      c('play', 'Iniciar / Detener', 'Space'), c('grabar', 'Grabar', 'num*'), c('inicio', 'Ir al inicio', 'num.'),
      { type: 'separator' }, c('ciclo', 'Ciclo', 'num/'), c('metronomo', 'Metrónomo', 'C'), c('locSel', 'Localizadores a la selección', 'P')] },
    { label: 'Estudio', submenu: [c('mezclador', 'MixConsole', 'F3'), c('mezclaVentana', 'MixConsole en ventana aparte', 'Alt+F3'), c('editorVentana', 'Editor en ventana aparte'), c('zonaInf', 'Zona inferior', 'Ctrl+Alt+E'), { type: 'separator' }, c('configEstudio', 'Configuración de estudio…'), c('rack', 'Instrumentos VST', 'F11'), c('plugins', 'Plugins VST…'), { type: 'separator' }, c('asistente', 'Asistente IA', 'Ctrl+Alt+A')] },
    { label: 'Ventana', submenu: [{ role: 'minimize', label: 'Minimizar' }, { role: 'togglefullscreen', accelerator: MAC ? 'Ctrl+Cmd+F' : 'Shift+F11', label: 'Pantalla completa' }, { role: 'zoomIn', label: 'Ampliar interfaz' }, { role: 'zoomOut', label: 'Reducir interfaz' }, { role: 'resetZoom', label: 'Tamaño normal' }] },
    { label: 'Ayuda', submenu: [c('buscarAct', 'Buscar actualizaciones'), c('atajos', 'Atajos de teclado'), { label: 'Herramientas de desarrollo', click: () => ventana?.webContents.toggleDevTools() }, { label: `Estudio ${VERSION}`, enabled: false }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(plantilla));
}

function crear() {
  ventana = new BrowserWindow({ width: 1500, height: 920, minWidth: 1000, minHeight: 640, backgroundColor: '#0f0f13', title: 'Studio', icon: path.join(__dirname, 'ui', 'icono.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  ventana.loadFile(path.join(__dirname, 'ui', 'index.html'));
  // Ventanas aparte (MixConsole y editor): las abre la interfaz con window.open y comparten su estado
  ventana.webContents.setWindowOpenHandler(({ url, frameName }) => ((url === 'about:blank' || url === '') && /^studio-(mezcla|editor|panel-[a-z]+)$/.test(frameName)
    ? { action: 'allow', overrideBrowserWindowOptions: { minWidth: frameName.startsWith('studio-panel') ? 240 : 480, minHeight: frameName.startsWith('studio-panel') ? 160 : 220, useContentSize: frameName.startsWith('studio-panel'), backgroundColor: '#0f0f13', icon: path.join(__dirname, 'ui', 'icono.png'), autoHideMenuBar: true } } : { action: 'deny' }));
  ventana.webContents.on('did-create-window', (w, d) => { if (d?.frameName) { hijas.set(d.frameName, w); w.on('closed', () => { if (hijas.get(d.frameName) === w) hijas.delete(d.frameName); }); } if (process.platform !== 'darwin') w.removeMenu(); if (!visible(w.getBounds())) w.center(); });
  ventana.on('closed', () => { for (const w of BrowserWindow.getAllWindows()) if (w !== ventana) w.destroy(); });
  let puedeCerrar = false;
  ventana.on('close', (e) => { if (puedeCerrar) return; e.preventDefault(); enviar('menu', 'cerrando'); });
  ipcMain.removeAllListeners('cerrarYa'); ipcMain.on('cerrarYa', () => { puedeCerrar = true; ventana?.close(); });
}

async function buscarActualizacion(manual) {
  try {
    const r = await actualizador.comprobar(VERSION);
    if (r.hay) { actualizacion = r; enviar('actualizacion', { version: r.version, notas: r.notas }); }
    else if (manual) enviar('aviso', 'Tienes la última versión (' + VERSION + ').');
  } catch (e) { if (manual) enviar('aviso', 'No se pudo comprobar: ' + e.message); }
}

app.whenReady().then(() => {
  setTimeout(() => { asegurarMotor().catch(() => {}); }, 9000);   // trae o actualiza el motor nativo en segundo plano
  if (process.platform === 'darwin') { try { app.dock.setIcon(path.join(__dirname, 'ui', 'icono.png')); } catch {} }
  // Micrófono y MIDI: la app es local, se conceden a su propia ventana
  session.defaultSession.setPermissionRequestHandler((_wc, permiso, cb) => cb(['media', 'midi', 'midiSysex', 'audioCapture'].includes(permiso)));
  session.defaultSession.setPermissionCheckHandler((_wc, permiso) => ['media', 'midi', 'midiSysex', 'audioCapture'].includes(permiso));
  menu(); crear();
  setTimeout(buscarActualizacion, 5000); setInterval(buscarActualizacion, 6 * 3600 * 1000);
});
// Trae delante una ventana de Studio que ya está abierta, también si estaba minimizada o detrás de otro programa
ipcMain.handle('ventana:frente', (_e, nombre) => { const w = hijas.get(String(nombre)); if (!w || w.isDestroyed()) return false; if (w.isMinimized()) w.restore(); w.show(); w.moveTop(); w.focus(); return true; });
// ---------- motor nativo (plugins VST3 / AU): programa aparte, una orden JSON por línea ----------
let motorN = null, bufN = '', versionMotor = null;
// Últimas órdenes y respuestas del motor. Si se cierra solo o se queda parado por un plugin, se guardan en Descargas para poder encontrar la causa.
const motorHist = []; let motorVoluntario = false;
const motorAnota = (t) => { motorHist.push(`[${new Date().toISOString().slice(11, 23)}] ${String(t).slice(0, 700)}`); if (motorHist.length > 400) motorHist.splice(0, 100); };
const motorDiag = (motivo) => { try { fs.writeFileSync(path.join(app.getPath('downloads'), 'Studio-motor-diagnostico.txt'), `Studio ${app.getVersion()} · ${process.platform} · ${new Date().toISOString()}\n${motivo}\n\n${motorHist.join('\n')}\n`); } catch {} };
const motorResume = (o) => { if (o.cmd === 'leer') return `leer ${o.archivos?.length || 0} audios`; if (o.cmd !== 'proyecto') return JSON.stringify(o, (k, v) => (k === 'estado' ? '…' : v)); const l = []; for (const t of o.p?.pistas || []) { if (t.vsti?.id) l.push(t.vsti.id); for (const x of t.inserts || []) if (x?.tipo === 'vst') l.push(x.id); } return `proyecto: ${o.p?.pistas?.length || 0} pistas, plugins: ${l.join(' ; ') || 'ninguno'}`; };
ipcMain.handle('motor:diag', (_e, motivo) => { motorDiag(String(motivo || '').slice(0, 300)); return true; });
const rutaMotor = () => { const d = path.join(app.getPath('appData'), 'Studio', 'motor'); return MAC ? path.join(d, 'studio-motor.app', 'Contents', 'MacOS', 'studio-motor') : path.join(d, WIN ? 'studio-motor.exe' : 'studio-motor'); };
// El motor ya compilado se publica en el canal de actualización (estudio/motor/). Studio lo descarga solo: no hay que compilar en cada equipo.
const CANAL_MOTOR = (process.env.ESTUDIO_ACT_URL || 'https://raw.githubusercontent.com/6abrielfernando/maestro/main/estudio/') + 'motor/';
const verMayor = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
let bajandoMotor = null;
function asegurarMotor() {
  if (bajandoMotor) return bajandoMotor;
  bajandoMotor = (async () => {
    const dir = path.join(app.getPath('appData'), 'Studio', 'motor'), r = rutaMotor(), fv = path.join(dir, 'version.txt');
    const local = fs.existsSync(r) ? (fs.existsSync(fv) ? fs.readFileSync(fv, 'utf8').trim() : '0.0.0') : null;
    try {
      const { net } = require('electron'), crypto = require('crypto');
      const resp = await net.fetch(CANAL_MOTOR + 'motor.json', { cache: 'no-store', signal: AbortSignal.timeout(6000) }); if (!resp.ok) return { ok: !!local, local };
      const info = await resp.json(), pl = info[WIN ? 'win' : MAC ? 'mac-' + process.arch : 'linux'];
      if (!pl || !/^[A-Za-z0-9._-]+$/.test(pl.archivo || '')) return { ok: !!local, local, sinBinario: true };
      const vNueva = pl.version || info.version;   // cada plataforma lleva su versión: no se compilan todas a la vez
      if (local && !verMayor(vNueva, local)) return { ok: true, local };
      if (motorN) return { ok: true, local };   // en uso: se actualiza en el próximo arranque
      enviar('motor', { ev: 'aviso', texto: 'Descargando el motor nativo ' + vNueva + '…' });
      const r2 = await net.fetch(CANAL_MOTOR + pl.archivo, { cache: 'no-store' }); if (!r2.ok) throw new Error('descarga ' + r2.status);
      const datos = Buffer.from(await r2.arrayBuffer()); if (crypto.createHash('sha256').update(datos).digest('hex') !== pl.sha256) throw new Error('el archivo descargado no coincide con el publicado');
      fs.mkdirSync(dir, { recursive: true });
      if (MAC) {
        const { execFileSync } = require('child_process'), zip = path.join(dir, 'motor.zip'), appN = path.join(dir, 'studio-motor.app');
        fs.writeFileSync(zip, datos); fs.rmSync(appN, { recursive: true, force: true }); execFileSync('/usr/bin/ditto', ['-x', '-k', zip, dir]); fs.rmSync(zip, { force: true });
        try { execFileSync('/usr/bin/xattr', ['-cr', appN]); execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', appN]); } catch {}
      } else { const tmp = r + '.nuevo'; fs.writeFileSync(tmp, datos, { mode: 0o755 }); fs.renameSync(tmp, r); }
      fs.writeFileSync(fv, String(vNueva)); enviar('motor', { ev: 'aviso', texto: 'Motor nativo ' + vNueva + ' instalado.' });
      return { ok: true, local: vNueva, instalado: true };
    } catch (e) { return { ok: !!local, local, error: e.message }; }
  })().finally(() => { bajandoMotor = null; });
  return bajandoMotor;
}
// Cierra el motor a la fuerza (lo usa la búsqueda de plugins cuando uno se queda colgado). Studio lo arranca de nuevo con la siguiente orden.
ipcMain.handle('motor:matar', () => { if (motorN) { motorAnota('Studio cierra el motor a la fuerza'); motorVoluntario = true; try { motorN.kill(); } catch {} return true; } return false; });
ipcMain.handle('motor:orden', async (_e, o) => {
  if (!motorN) { try { await asegurarMotor(); } catch {} }   // antes de arrancarlo: trae la versión nueva si la hay
  let r = rutaMotor(); if (!fs.existsSync(r)) { const m = await asegurarMotor(); if (!fs.existsSync(r)) return { ok: false, falta: true, ruta: r, sinBinario: !!m.sinBinario, error: m.error }; }
  if (!motorN) {
    try { motorN = spawn(r, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: false });   // sin windowsHide: con él, Windows escondía la primera ventana del motor, y un plugin que preguntaba algo al cargar lo dejaba parado
      motorVoluntario = false; motorAnota('ARRANCA ' + r); motorN.stderr.on('data', (d) => motorAnota('ERR ' + d.toString().trim())); } catch (e) { motorN = null; return { ok: false, error: e.message }; }
    bufN = '';
    // La tarjeta de sonido elegida en «Configuración de estudio» se aplica antes que cualquier otra orden
    try { const au = leerAjustes().audioNativo; if (au && typeof au === 'object') motorN.stdin.write(JSON.stringify({ cmd: 'audio', tipo: String(au.tipo || ''), salida: String(au.salida || ''), entrada: String(au.entrada || ''), frecuencia: +au.frecuencia || 0, bloque: +au.bloque || 0 }) + '\n'); } catch {}
    motorN.stdout.on('data', (d) => { bufN += d.toString('utf8'); let i; while ((i = bufN.indexOf('\n')) >= 0) { const l = bufN.slice(0, i).trim(); bufN = bufN.slice(i + 1); if (l) { if (!l.includes('"ev": "pos"') && !l.includes('"ev":"pos"')) motorAnota('← ' + l); try { enviar('motor', JSON.parse(l)); } catch {} } } });
    motorN.stdin.on('error', () => {}); motorN.on('exit', (cod, sen) => { motorN = null; const c = cod == null ? String(sen) : cod > 0x7fffffff || cod < 0 ? '0x' + (cod >>> 0).toString(16).toUpperCase() : String(cod); motorAnota('SE CIERRA, código ' + c); if (cod !== 0 || sen) motorDiag(motorVoluntario ? 'El motor no respondía y Studio lo cerró.' : 'El motor se cerró solo, código ' + c); enviar('motor', { ev: 'cerrado', codigo: c, bien: cod === 0 && !sen }); }); motorN.on('error', (e) => { motorN = null; enviar('motor', { ev: 'error', texto: e.message }); });
  }
  if (o && typeof o === 'object') { if (o.cmd === 'bounce' && o.archivo && o.archivo !== rutaExport && o.archivo !== rutaAnalisis) return { ok: false, error: 'Ruta de exportación no válida' };
    if (o.cmd === 'grabar') { try { const f = libre(enDir(o.dir, limpiar(o.nombre) || 'Toma.wav')); o = { cmd: 'grabar', archivo: f, canales: o.canales }; motorN.stdin.write(JSON.stringify(o) + '\n'); return { ok: true, archivo: path.basename(f) }; } catch (e) { return { ok: false, error: e.message }; } }
    if ((o.cmd === 'proyecto' || o.cmd === 'leer') && o.dir) { try { o = { ...o, dirAudio: path.join(dirOk(o.dir), 'audio') }; delete o.dir; } catch (e) { return { ok: false, error: e.message }; } }
    if (o.cmd !== 'midi') motorAnota('→ ' + motorResume(o)); try { motorN.stdin.write(JSON.stringify(o) + '\n'); } catch (e) { return { ok: false, error: e.message }; } }
  // La versión se lee al preguntar por el motor, no con cada orden: silenciar una pista en un proyecto grande manda decenas
  if (o && versionMotor) return { ok: true, version: versionMotor };
  let version = null; try { version = fs.readFileSync(path.join(path.dirname(MAC ? path.resolve(r, '../../..') : r), 'version.txt'), 'utf8').trim(); } catch {} versionMotor = version;
  return { ok: true, version };
});
app.on('window-all-closed', () => { motorSep?.kill(); motorN?.kill(); genProc?.kill(); yueProc?.kill(); app.quit(); });

// ---------- asistente IA: habla con la API de Claude con la clave del usuario ----------
// La clave se guarda cifrada con el almacén del sistema y no sale de este proceso.
const RUTA_IA = () => path.join(app.getPath('userData'), 'ia.bin');
const MODELOS_IA = ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'];
const modeloIA = () => { const m = leerAjustes().iaModelo; return MODELOS_IA.includes(m) ? m : MODELOS_IA[0]; };
ipcMain.handle('ia:clave', async (_e, d) => {
  const { safeStorage } = require('electron');
  try {
    if (d && typeof d.modelo === 'string' && MODELOS_IA.includes(d.modelo)) guardarAjustes({ ...leerAjustes(), iaModelo: d.modelo });
    if (d && d.borrar) fs.rmSync(RUTA_IA(), { force: true });
    if (d && typeof d.clave === 'string' && d.clave.trim()) {
      if (!(await safeStorage.isAsyncEncryptionAvailable().catch(() => false))) return { ok: false, hay: fs.existsSync(RUTA_IA()), modelo: modeloIA(), error: 'Este equipo no ofrece almacén cifrado: la clave no se guarda.' };
      fs.writeFileSync(RUTA_IA(), await safeStorage.encryptStringAsync(d.clave.trim()), { mode: 0o600 });
    }
    return { ok: true, hay: fs.existsSync(RUTA_IA()), modelo: modeloIA() };
  } catch (e) { return { ok: false, hay: false, modelo: modeloIA(), error: e.message }; }
});
// La respuesta llega en directo (SSE). Así no hay un tope de tiempo total: solo se corta si Claude deja de enviar datos un buen rato.
const IA_SILENCIO_MS = 120000, IA_TOTAL_MS = 20 * 60000;
ipcMain.handle('ia:mensaje', async (e, d) => {
  const { safeStorage, net } = require('electron');
  let clave = ''; try { const r = await safeStorage.decryptStringAsync(fs.readFileSync(RUTA_IA())); clave = typeof r === 'string' ? r : r?.result || ''; } catch {}
  if (!clave) return { ok: false, error: 'Falta la clave de API. Pulsa ⚙ en el asistente.' };
  const corte = new AbortController(); let motivo = '', perro = null; const t0 = Date.now();
  const vigilar = () => { clearTimeout(perro); perro = setTimeout(() => { motivo = 'silencio'; corte.abort(); }, IA_SILENCIO_MS); };
  const total = setTimeout(() => { motivo = 'total'; corte.abort(); }, IA_TOTAL_MS);
  const avisar = (x) => { try { if (!e.sender.isDestroyed()) e.sender.send('ia:progreso', x); } catch {} };
  try {
    vigilar();
    const r = await net.fetch(process.env.ESTUDIO_IA_URL || 'https://api.anthropic.com/v1/messages', { method: 'POST', signal: corte.signal,
      headers: { 'x-api-key': clave, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: modeloIA(), max_tokens: 16000, stream: true, system: String(d?.system || '').slice(0, 200000), messages: Array.isArray(d?.messages) ? d.messages : [], tools: Array.isArray(d?.tools) ? d.tools : [] }) });
    if (!r.ok) { const j = await r.json().catch(() => ({}));
      return { ok: false, error: r.status === 401 ? 'La clave de API no es válida. Cámbiala en ⚙.' : r.status === 429 ? 'Límite de uso alcanzado. Espera un momento.' : r.status === 529 ? 'Claude está saturado ahora mismo. Prueba en un minuto.' : r.status === 400 && /credit/i.test(j?.error?.message || '') ? 'La cuenta de la API no tiene crédito.' : `Error ${r.status}: ${j?.error?.message || 'sin detalle'}` }; }
    const bloques = [], json = {}; let parada = null, resto = '', letras = 0, ultimo = 0, fallo = '';
    const tratar = (ev) => {
      if (ev.type === 'content_block_start') { bloques[ev.index] = { ...ev.content_block }; if (ev.content_block.type === 'tool_use') { json[ev.index] = ''; bloques[ev.index].input = {}; } }
      else if (ev.type === 'content_block_delta') { const b = bloques[ev.index], x = ev.delta || {}; if (!b) return;
        if (x.type === 'text_delta') { b.text = (b.text || '') + x.text; letras += x.text.length; }
        else if (x.type === 'input_json_delta') { json[ev.index] += x.partial_json; letras += x.partial_json.length; }
        else if (x.type === 'thinking_delta') { b.thinking = (b.thinking || '') + x.thinking; letras += x.thinking.length; }
        else if (x.type === 'signature_delta') b.signature = (b.signature || '') + x.signature; }
      else if (ev.type === 'content_block_stop') { const b = bloques[ev.index]; if (b?.type === 'tool_use') { try { b.input = json[ev.index] ? JSON.parse(json[ev.index]) : {}; } catch { b.input = {}; b._cortada = true; } } }
      else if (ev.type === 'message_delta') { if (ev.delta?.stop_reason) parada = ev.delta.stop_reason; }
      else if (ev.type === 'error') fallo = ev.error?.message || 'error';
      if (Date.now() - ultimo > 400) { ultimo = Date.now(); const b = bloques[bloques.length - 1]; avisar({ fase: b?.type === 'tool_use' ? 'orden' : b?.type === 'thinking' ? 'pensando' : 'texto', herramienta: b?.name || '', letras, seg: Math.round((Date.now() - t0) / 1000) }); }
    };
    const lector = r.body.getReader(), dec = new TextDecoder();
    for (;;) { const { done, value } = await lector.read(); if (done) break; vigilar(); resto += dec.decode(value, { stream: true });
      let k; while ((k = resto.indexOf('\n')) >= 0) { const linea = resto.slice(0, k).replace(/\r$/, ''); resto = resto.slice(k + 1); if (linea.startsWith('data:')) { try { tratar(JSON.parse(linea.slice(5).trim())); } catch {} } } }
    if (fallo) return { ok: false, error: /overloaded/i.test(fallo) ? 'Claude está saturado ahora mismo. Prueba en un minuto.' : 'Error de Claude: ' + fallo };
    const content = bloques.filter(Boolean); if (content.some((b) => b._cortada)) parada = 'max_tokens'; for (const b of content) delete b._cortada;
    if (!parada) parada = 'max_tokens';   // el flujo terminó sin cierre: se trata como cortado
    return { ok: true, content, stop_reason: parada };
  } catch (err) { return { ok: false, error: motivo === 'silencio' ? 'Claude dejó de responder a mitad. Escribe «sigue».' : motivo === 'total' ? 'La respuesta pasó de 20 minutos y la corté. Pide un tramo más corto.' : 'Sin conexión con Claude: ' + err.message }; }
  finally { clearTimeout(perro); clearTimeout(total); }
});

// ---------- generador de instrumentos: ACE-Step 1.5, un modelo local que se instala aparte ----------
// Studio arranca su servidor (solo en este equipo, 127.0.0.1) al primer uso y le pide una pista por HTTP.
const GEN_PUERTO = 47811, GEN_URL = process.env.ESTUDIO_GEN_URL || 'http://127.0.0.1:' + GEN_PUERTO;
const dirGen = () => (process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || app.getPath('home'), 'StudioGenerador') : path.join(app.getPath('home'), 'StudioGenerador'));
const pyGen = () => path.join(dirGen(), 'ACE-Step-1.5', '.venv', process.platform === 'win32' ? 'Scripts\\python.exe' : 'bin/python');
const genInstalado = () => !!process.env.ESTUDIO_GEN_URL || (fs.existsSync(path.join(dirGen(), 'instalado.txt')) && fs.existsSync(pyGen()));
let genProc = null, genCola = '';
const genVivo = async () => { try { const r = await fetch(GEN_URL + '/health', { signal: AbortSignal.timeout(2500) }); return r.ok; } catch { return false; } };
async function genArrancar() {
  if (await genVivo()) return true;
  if (process.env.ESTUDIO_GEN_URL) return false;
  if (!genProc) {
    const { spawn } = require('child_process');
    genCola = ''; enviar('gen', { texto: 'Arrancando el generador (la primera vez carga el modelo)…' });
    genProc = spawn(pyGen(), ['acestep/api_server.py'], { cwd: path.join(dirGen(), 'ACE-Step-1.5'), windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', ACESTEP_API_HOST: '127.0.0.1', ACESTEP_API_PORT: String(GEN_PUERTO), ACESTEP_CONFIG_PATH: 'acestep-v15-base', ACESTEP_INIT_LLM: 'false', TOKENIZERS_PARALLELISM: 'false', ...(process.platform === 'darwin' ? { ACESTEP_LM_BACKEND: 'mlx' } : {}) } });
    const guardar = (d) => { genCola = (genCola + d.toString('utf8')).slice(-4000); };
    genProc.stdout.on('data', guardar); genProc.stderr.on('data', guardar);
    genProc.on('exit', () => { genProc = null; }); genProc.on('error', () => { genProc = null; });
  }
  for (let i = 0; i < 240 && genProc; i++) { if (await genVivo()) return true; await new Promise((r) => setTimeout(r, 2500)); }   // hasta 10 minutos
  return false;
}
ipcMain.handle('gen:estado', async () => ({ instalado: genInstalado(), corriendo: await genVivo(), carpeta: dirGen() }));
ipcMain.handle('gen:orden', async (_e, o) => {
  if (!genInstalado()) return { ok: false, error: 'El generador no está instalado en este equipo.' };
  try {
    if (!(await genArrancar())) return { ok: false, error: 'El generador no arrancó. Últimas líneas: ' + genCola.split(/\r?\n/).filter(Boolean).slice(-4).join(' | ').slice(-500) };
    const f = new FormData(), txt = (v, n) => String(v ?? '').slice(0, n);
    const campos = { task_type: !o.fuente ? 'text2music' : o.tarea === 'cover' ? 'cover' : 'lego', prompt: txt(o.descripcion, 2000), lyrics: '[Instrumental]', audio_format: 'wav', batch_size: 1, inference_steps: 50, guidance_scale: 7, thinking: false, use_cot_caption: false, use_cot_language: false, use_format: false,
      bpm: Math.round(+o.bpm || 120), key_scale: txt(o.tonalidad, 40), time_signature: txt(o.compas || '4', 4), audio_duration: Math.max(10, Math.min(600, +o.segundos || 30)), vocal_language: 'en' };
    if (o.fuente && o.tarea === 'cover') campos.audio_cover_strength = Math.max(0.2, Math.min(1, +o.fidelidad || 0.7));
    if (o.fuente && o.tarea !== 'cover') { campos.instruction = `Generate the ${txt(o.instrumento, 30)} track based on the audio context:`; campos.repainting_start = 0; campos.repainting_end = -1; }
    if (o.fuente) { f.append('src_audio', new Blob([Buffer.from(o.fuente)], { type: 'audio/wav' }), 'contexto.wav'); }
    for (const [k, v] of Object.entries(campos)) f.append(k, String(v));
    enviar('gen', { texto: 'Generando la pista…' });
    const r = await fetch(GEN_URL + '/release_task', { method: 'POST', body: f, signal: AbortSignal.timeout(120000) }), j = await r.json().catch(() => ({}));
    const id = j?.data?.task_id; if (!r.ok || !id) return { ok: false, error: 'El generador rechazó la petición: ' + (j?.error || r.status) };
    const t0 = Date.now();
    while (Date.now() - t0 < 30 * 60000) {
      await new Promise((q) => setTimeout(q, 2500));
      const c = await (await fetch(GEN_URL + '/query_result', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ task_id_list: [id] }), signal: AbortSignal.timeout(30000) })).json().catch(() => null);
      const d = c?.data?.[0]; if (!d) continue;
      if (d.status === 2) return { ok: false, error: 'La generación falló: ' + txt(d.result || d.error || genCola.split(/\r?\n/).filter(Boolean).slice(-2).join(' | '), 400) };
      if (d.status === 1) {
        let res = d.result; try { if (typeof res === 'string') res = JSON.parse(res); } catch {}
        const archivo = (Array.isArray(res) ? res : [res]).map((x) => x?.file).find(Boolean); if (!archivo) return { ok: false, error: 'El generador no devolvió audio.' };
        const a = await fetch(/^https?:/.test(archivo) ? archivo : GEN_URL + archivo, { signal: AbortSignal.timeout(120000) }); if (!a.ok) return { ok: false, error: 'No se pudo recoger el audio generado.' };
        return { ok: true, datos: Buffer.from(await a.arrayBuffer()), segundos: Math.round((Date.now() - t0) / 1000) };
      }
      enviar('gen', { texto: `Generando la pista… ${Math.round((Date.now() - t0) / 1000)} s` });
    }
    return { ok: false, error: 'El generador tardó demasiado.' };
  } catch (e) { return { ok: false, error: 'Fallo del generador: ' + e.message }; }
  finally { enviar('gen', { texto: '' }); }
});

// ---------- Lyria 4 (Google): generador en la nube, por la API de Gemini. Es el generador por defecto; ACE-Step y YuE2 siguen disponibles. ----------
// Cada petición cuesta 0,10 $ en la cuenta de Google del usuario. La clave se guarda cifrada en este equipo, como la de Claude.
// El formato de la petición sigue el de «generateContent» de la API de Gemini (v1beta). Si Google rechaza un campo, el mensaje de error llega tal cual al usuario.
const RUTA_LYRIA = () => path.join(app.getPath('userData'), 'lyria.bin');
const LYRIA_URL = () => process.env.ESTUDIO_LYRIA_URL || 'https://generativelanguage.googleapis.com/v1beta/models/lyria-4:generateContent';
const LYRIA_MAX_SUBIDA = 13 * 1024 * 1024;   // audio de referencia en línea: margen bajo el tope de 20 MB de la petición
async function lyriaClave() { const { safeStorage } = require('electron'); try { const r = await safeStorage.decryptStringAsync(fs.readFileSync(RUTA_LYRIA())); return typeof r === 'string' ? r : r?.result || ''; } catch { return ''; } }
ipcMain.handle('lyria:clave', async (_e, d) => {
  const { safeStorage } = require('electron');
  try {
    if (d && d.borrar) fs.rmSync(RUTA_LYRIA(), { force: true });
    if (d && typeof d.clave === 'string' && d.clave.trim()) {
      if (!(await safeStorage.isAsyncEncryptionAvailable().catch(() => false))) return { ok: false, hay: fs.existsSync(RUTA_LYRIA()), error: 'Este equipo no ofrece almacén cifrado: la clave no se guarda.' };
      fs.writeFileSync(RUTA_LYRIA(), await safeStorage.encryptStringAsync(d.clave.trim()), { mode: 0o600 });
    }
    return { ok: true, hay: fs.existsSync(RUTA_LYRIA()) };
  } catch (e) { return { ok: false, hay: fs.existsSync(RUTA_LYRIA()), error: e.message }; }
});
// ---------- Studio en el móvil: la nube de AVI Music ----------
// Cada cuenta solo ve su carpeta (lo impone el almacén, no esta app). La contraseña no se guarda: solo la sesión, cifrada.
const NUBE = process.env.ESTUDIO_NUBE_URL || 'https://aohmgjhvprayalrozrxn.supabase.co', NUBE_CLAVE = 'sb_publishable_BX4xgTr0kjtsdaj-AtkE4A_aWd6g72k';   // clave pública
const RUTA_NUBE = () => path.join(app.getPath('userData'), 'nube.bin');
let nube = null, nubeLeida = false, nubeRenueva = null;   // { uid, email, refresco, acceso, hasta }
async function nubeGuardar() { const { safeStorage } = require('electron'); if (!nube) return fs.rmSync(RUTA_NUBE(), { force: true }); try { if (await safeStorage.isAsyncEncryptionAvailable()) fs.writeFileSync(RUTA_NUBE(), await safeStorage.encryptStringAsync(JSON.stringify({ uid: nube.uid, email: nube.email, refresco: nube.refresco })), { mode: 0o600 }); } catch {} }
async function nubeLeer() { if (nubeLeida) return nube; nubeLeida = true; const { safeStorage } = require('electron'); try { const r = await safeStorage.decryptStringAsync(fs.readFileSync(RUTA_NUBE())); nube = JSON.parse(typeof r === 'string' ? r : r.result); } catch { nube = null; } return nube; }
async function nubeEntrar(tipo, cuerpo) {
  const r = await require('electron').net.fetch(NUBE + '/auth/v1/token?grant_type=' + tipo, { method: 'POST', headers: { apikey: NUBE_CLAVE, 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) }), d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(tipo === 'password' ? 'Email o contraseña incorrectos.' : 'La sesión caducó: entra otra vez en tu cuenta.'); e.sesion = r.status < 500; throw e; }
  nube = { uid: d.user.id, email: d.user.email, refresco: d.refresh_token, acceso: d.access_token, hasta: Date.now() + (d.expires_in || 3600) * 1000 }; await nubeGuardar(); return nube;
}
async function nubeAcceso() {
  await nubeLeer(); if (!nube) { const e = new Error('Entra primero en tu cuenta de AVI Music.'); e.sesion = true; throw e; }
  if (nube.acceso && nube.hasta - Date.now() > 60000) return nube;
  nubeRenueva ||= nubeEntrar('refresh_token', { refresh_token: nube.refresco }).catch(async (e) => { if (e.sesion) { nube = null; await nubeGuardar(); } throw e; }).finally(() => { nubeRenueva = null; });
  return nubeRenueva;
}
ipcMain.handle('movil:cuenta', async (_e, d) => {
  try { if (d?.salir) { nube = null; nubeLeida = true; await nubeGuardar(); } else if (d?.email) await nubeEntrar('password', { email: String(d.email).trim(), password: String(d.clave || '') }); else await nubeLeer(); return { ok: true, email: nube?.email || '' }; } catch (e) { return { ok: false, email: '', error: /fetch|net::/i.test(e.message) ? 'No hay conexión con la nube.' : e.message }; }
});
// op: listar | leer | subir | borrar. La ruta es siempre relativa a la carpeta de la cuenta.
async function nubeOp({ op, ruta, datos, tipo, rutas } = {}) {
    const bien = (x) => { if (typeof x !== 'string' || !/^[\w.\-/]*$/.test(x) || x.includes('..')) throw new Error('Ruta no válida.'); return x; };
    const n = await nubeAcceso(), base = NUBE + '/storage/v1/object', cab = { apikey: NUBE_CLAVE, Authorization: 'Bearer ' + n.acceso }, { net } = require('electron');
    const pedir = async (url, o) => { for (let i = 0; ; i++) { try { const r = await net.fetch(url, o); if (r.status >= 500 && i < 3) throw new Error('El servidor respondió ' + r.status); return r; } catch (e) { if (i >= 3) throw e; await new Promise((q) => setTimeout(q, 800 * (i + 1))); } } };
    const falla = async (r) => { const t = await r.text().catch(() => ''); throw new Error(/bucket not found/i.test(t) ? 'El espacio de Studio en la nube aún no está creado.' : /exceeded|too large/i.test(t) ? 'El archivo es demasiado grande para la nube.' : 'La nube respondió ' + r.status + '.'); };
    if (op === 'listar') { const l = []; for (let off = 0; ; off += 1000) { const r = await pedir(base + '/list/studio', { method: 'POST', headers: { ...cab, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: n.uid + '/' + bien(ruta), limit: 1000, offset: off, sortBy: { column: 'name', order: 'asc' } }) }); if (!r.ok) await falla(r); const x = await r.json(); l.push(...x.map((q) => q.name)); if (x.length < 1000) break; } return { ok: true, lista: l }; }
    if (op === 'leer') { const r = await pedir(base + '/authenticated/studio/' + n.uid + '/' + bien(ruta) + '?t=' + Date.now(), { headers: cab }); if (r.status === 400 || r.status === 404) return { ok: true, datos: null }; if (!r.ok) await falla(r); return { ok: true, datos: new Uint8Array(await r.arrayBuffer()) }; }
    if (op === 'subir') { const r = await pedir(base + '/studio/' + n.uid + '/' + bien(ruta), { method: 'POST', headers: { ...cab, 'Content-Type': tipo === 'json' ? 'application/json' : 'audio/flac', 'x-upsert': 'true', 'cache-control': tipo === 'json' ? 'no-cache' : 'max-age=31536000' }, body: tipo === 'json' ? datos : Buffer.from(datos) }); if (!r.ok) await falla(r); return { ok: true }; }
    if (op === 'borrar') { for (let i = 0; i < rutas.length; i += 200) { const r = await pedir(base + '/studio', { method: 'DELETE', headers: { ...cab, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: rutas.slice(i, i + 200).map((x) => n.uid + '/' + bien(x)) }) }); if (!r.ok) await falla(r); } return { ok: true }; }
    throw new Error('Operación desconocida.');
}
ipcMain.handle('movil:nube', async (_e, o) => { try { return await nubeOp(o); } catch (e) { return { ok: false, sesion: !!e.sesion, error: /fetch|net::/i.test(e.message) ? 'No hay conexión con la nube.' : e.message }; } });
// Proyectos completos en la nube, para seguir en otro ordenador
let nubeProy = null;
ipcMain.handle('nube:proyecto', (e, que, d = {}) => {
  if (que === 'subir') { dirOk(d.dir); if (path.dirname(path.resolve(d.archivo)) !== path.resolve(d.dir)) return { ok: false, error: 'Ruta no válida.' }; }
  nubeProy ||= require('./motor/nube-proyecto')({ op: nubeOp, enviar, RAIZ, datosUsuario: app.getPath('userData'), limpiar, libre, recordar }); return nubeProy(e, que, d);
});
// WAV PCM de 16 bits a mono (para que una referencia larga quepa en la petición)
function wavAMono(b) {
  try { if (b.toString('ascii', 0, 4) !== 'RIFF') return b; let p = 12, fmt = null, datos = null;
    while (p + 8 <= b.length) { const id = b.toString('ascii', p, p + 4), n = b.readUInt32LE(p + 4); if (id === 'fmt ') fmt = p + 8; if (id === 'data') { datos = [p + 8, Math.min(n, b.length - p - 8)]; break; } p += 8 + n + (n & 1); }
    if (fmt == null || !datos || b.readUInt16LE(fmt) !== 1 || b.readUInt16LE(fmt + 14) !== 16 || b.readUInt16LE(fmt + 2) !== 2) return b;
    const sr = b.readUInt32LE(fmt + 4), n = datos[1] >> 2, out = Buffer.alloc(44 + n * 2);
    out.write('RIFF', 0); out.writeUInt32LE(36 + n * 2, 4); out.write('WAVEfmt ', 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(sr, 24); out.writeUInt32LE(sr * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) out.writeInt16LE((b.readInt16LE(datos[0] + i * 4) + b.readInt16LE(datos[0] + i * 4 + 2)) >> 1, 44 + i * 2);
    return out;
  } catch { return b; }
}
// WAV PCM de 16 bits mono a otra frecuencia más baja (media de cada tramo: filtra y reduce a la vez)
function wavReducir(b, srNuevo) {
  try { if (b.toString('ascii', 0, 4) !== 'RIFF' || b.readUInt16LE(22) !== 1 || b.readUInt16LE(34) !== 16 || b.toString('ascii', 36, 40) !== 'data') return b;
    const sr = b.readUInt32LE(24); if (srNuevo >= sr) return b; const n = (b.length - 44) >> 1, m = Math.floor(n * srNuevo / sr), out = Buffer.alloc(44 + m * 2), paso = sr / srNuevo;
    b.copy(out, 0, 0, 44); out.writeUInt32LE(36 + m * 2, 4); out.writeUInt32LE(srNuevo, 24); out.writeUInt32LE(srNuevo * 2, 28); out.writeUInt32LE(m * 2, 40);
    for (let i = 0; i < m; i++) { const a = Math.floor(i * paso), z = Math.min(n, Math.max(a + 1, Math.floor((i + 1) * paso))); let s = 0; for (let k = a; k < z; k++) s += b.readInt16LE(44 + k * 2); out.writeInt16LE(Math.round(s / (z - a)), 44 + i * 2); }
    return out;
  } catch { return b; }
}
// Servicio de archivos de Gemini: sube el audio completo y devuelve la dirección con la que se cita en la petición. Google lo borra solo a las 48 horas; Studio lo borra al terminar.
const LYRIA_ARCHIVOS = () => process.env.ESTUDIO_LYRIA_ARCHIVOS || 'https://generativelanguage.googleapis.com';
async function lyriaSubir(clave, buf) {
  const t0 = Date.now(), mb = (buf.length / 1048576).toFixed(0), reloj = setInterval(() => enviar('gen', { texto: `Lyria 4: subiendo el audio completo (${mb} MB)… ${Math.round((Date.now() - t0) / 1000)} s` }), 1000);
  try {
    const r1 = await fetch(LYRIA_ARCHIVOS() + '/upload/v1beta/files', { method: 'POST', signal: AbortSignal.timeout(60000),
      headers: { 'x-goog-api-key': clave, 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start', 'X-Goog-Upload-Header-Content-Length': String(buf.length), 'X-Goog-Upload-Header-Content-Type': 'audio/wav', 'content-type': 'application/json' },
      body: JSON.stringify({ file: { display_name: 'studio-referencia.wav' } }) });
    const url = r1.headers.get('x-goog-upload-url'); if (!r1.ok || !url) { const j = await r1.json().catch(() => ({})); return { ok: false, error: `(${r1.status}) ${String(j?.error?.message || 'sin dirección de subida').slice(0, 200)}` }; }
    const r2 = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(10 * 60000), headers: { 'Content-Length': String(buf.length), 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' }, body: buf });
    const j = await r2.json().catch(() => ({})); let f = j?.file; if (!r2.ok || !f?.uri) return { ok: false, error: `(${r2.status}) ${String(j?.error?.message || 'Google no confirmó el archivo').slice(0, 200)}` };
    for (let i = 0; i < 30 && f.state === 'PROCESSING'; i++) { await new Promise((q) => setTimeout(q, 1500)); f = await (await fetch(`${LYRIA_ARCHIVOS()}/v1beta/${f.name}`, { headers: { 'x-goog-api-key': clave }, signal: AbortSignal.timeout(20000) })).json().catch(() => f); }
    if (f.state && f.state !== 'ACTIVE') return { ok: false, error: 'Google no terminó de preparar el archivo (' + f.state + ').' };
    return { ok: true, uri: f.uri, nombre: f.name };
  } catch (e) { return { ok: false, error: e.name === 'TimeoutError' ? 'la subida tardó demasiado' : e.message }; }
  finally { clearInterval(reloj); }
}
const lyriaBorrar = (clave, nombre) => { if (nombre) fetch(`${LYRIA_ARCHIVOS()}/v1beta/${nombre}`, { method: 'DELETE', headers: { 'x-goog-api-key': clave }, signal: AbortSignal.timeout(20000) }).catch(() => {}); };
// Qué bloqueó Google y dónde. No se adivina: si Google no lo dice, el aviso tampoco. Siempre va el código y el mensaje originales.
function lyriaMotivo(j, texto = '') {
  const e = j?.error || {}, pf = j?.promptFeedback || {}, c = j?.candidates?.[0], det = [e.message, pf.blockReasonMessage, c?.finishMessage, texto].map((x) => String(x || '').trim()).find(Boolean) || '';
  const fin = c?.finishReason && c.finishReason !== 'STOP' ? c.finishReason : '', cod = [typeof e.code === 'string' ? e.code : '', e.status, pf.blockReason, fin].filter(Boolean).join(' · ');
  const bloqueo = !!pf.blockReason || /PROHIBITED|RECITATION|SAFETY|BLOCK/i.test(cod) || (!!e.message && /\bblocked\b|prohibited[ _]content/i.test(det)), voz = bloqueo && /\b(vocals?|voices?|sing(?:ing|er)?|sung|humming|speech)\b/i.test(det), calca = bloqueo && /RECITATION/i.test(cod), duda = bloqueo && !pf.blockReason && !e.message;
  const que = !bloqueo ? '' : voz ? 'Google cree que hay una voz en el audio enviado. Si solo hay instrumentos, su filtro se equivoca: conviene probar con otro sonido, por ejemplo piano.' : calca ? 'Google bloqueó la música que generó porque se parece demasiado a una obra existente. Al repetir sale otra distinta y puede pasar.' : duda ? 'Google bloqueó la petición sin decir si fue el envío o la música generada.' : 'Google bloqueó el envío (el texto o el audio) antes de generar.';
  return { bloqueo, calca, que, dice: `Google: ${cod || 'sin código'}${det ? ' · ' + det.slice(0, 300) : ''}` };
}
// ---------- registro de Lyria: Documentos/Studio/lyria.log ----------
// Una línea por petición, salga bien o mal, para comparar qué pasa y qué se bloquea. Nunca lleva la clave ni el audio.
const VERSION_STUDIO = (() => { try { return require('./package.json').version; } catch { return ''; } })();
const LOG_TOPE = 1024 * 1024, RUTA_LOG = () => path.join(RAIZ(), 'lyria.log');
/** Datos del WAV enviado: duración, canales, nivel. Ayudan a ver qué audios confunden al filtro. */
function lyriaMedida(b) {
  try { if (!b) return 'sin audio'; if (b.toString('ascii', 0, 4) !== 'RIFF' || b.readUInt16LE(34) !== 16) return `audio de ${(b.length / 1048576).toFixed(1)} MB`;
    const nc = b.readUInt16LE(22), sr = b.readUInt32LE(24), n = (b.length - 44) >> 1; let pico = 0, s = 0, k = 0; for (let i = 0; i < n; i += 5) { const v = Math.abs(b.readInt16LE(44 + i * 2)); if (v > pico) pico = v; s += v * v; k++; }
    const db = (x) => (x > 0 ? (20 * Math.log10(x / 32768)).toFixed(0) : '-inf') + ' dB'; return `audio ${(n / nc / sr).toFixed(1)} s, ${nc === 1 ? 'mono' : 'estéreo'} ${sr} Hz, ${(b.length / 1048576).toFixed(1)} MB, pico ${db(pico)}, media ${db(Math.sqrt(s / (k || 1)))}`;
  } catch { return 'audio sin medir'; }
}
function lyriaAnota(...campos) {
  try {
    const f = RUTA_LOG(), linea = [new Date().toLocaleString('sv-SE'), 'ordenador ' + VERSION_STUDIO, ...campos].map((x) => String(x ?? '').replace(/AIza[\w-]{10,}/g, '[clave]').replace(/\s+/g, ' ').trim()).join(' | ') + '\n';
    if (fs.existsSync(f) && fs.statSync(f).size > LOG_TOPE) { const t = fs.readFileSync(f, 'utf8'); fs.writeFileSync(f, t.slice(t.indexOf('\n', t.length - LOG_TOPE / 2) + 1)); }
    fs.appendFileSync(f, linea);
  } catch {}
}
/** El móvil no tiene carpeta propia: deja su registro en la cuenta y aquí se baja al lado del otro (lyria-movil-xxxx.log) */
async function lyriaLogMovil() {
  try { await nubeLeer(); if (!nube) return; const { lista } = await nubeOp({ op: 'listar', ruta: '_registro' });
    for (const n of lista.filter((x) => /^movil-[a-z0-9]{4}\.log$/.test(x))) { const { datos } = await nubeOp({ op: 'leer', ruta: '_registro/' + n }); if (datos) fs.writeFileSync(path.join(RAIZ(), 'lyria-' + n), Buffer.from(datos)); }
  } catch {}
}
app.whenReady().then(() => setTimeout(lyriaLogMovil, 20000));
/** Google tira a veces lo que él mismo genera porque se parece a una obra existente (RECITATION). Lo bloqueado no se cobra, así que se vuelve a pedir
 *  algo más original: primero lo mismo con el aviso de no citar otras obras; después, si el pedido lo permite, con figuras nuevas sobre los mismos acordes. */
function lyriaMasOriginal(contents, n, suelta) {
  const u = contents.at(-1), parts = u.parts.map((p) => {
    if (typeof p.text !== 'string') return p; let t = p.text;
    if (suelta && n >= 2) t = t.replace(/Stay very close to the original:[^.]*\.|Keep the original melody,[^.]*\.|Keep the melody and chord progression recognisable;[^.]*\.|Keep the chord progression, tempo and key;[^.]*\./, 'Keep only the tempo, the key and the chord progression; write new figures, voicings and rhythm patterns.').replace(/Make a new version of this uploaded instrumental track(?:: a new performance of the same part)?\./, 'Write a new part inspired by this uploaded instrumental track.');
    return { ...p, text: t + ' The result must be original: do not quote, imitate or reproduce any existing song or recording.' };
  });
  return [...contents.slice(0, -1), { ...u, parts }];
}
let lyriaOcupado = false;
async function lyriaLlamar(clave, contents, wav, rotulo) {
  const t0 = Date.now(), reloj = setInterval(() => enviar('gen', { texto: `${rotulo}… ${Math.round((Date.now() - t0) / 1000)} s` }), 1000);
  try {
    for (const conFormato of wav ? [true, false] : [false]) {
      const cuerpo = { contents, generationConfig: { responseModalities: ['AUDIO', 'TEXT'], ...(conFormato ? { responseFormat: { audio: { mimeType: 'AUDIO_WAV' } } } : {}) } };
      const r = await fetch(LYRIA_URL(), { method: 'POST', headers: { 'x-goog-api-key': clave, 'content-type': 'application/json' }, body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(12 * 60000) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { const m = String(j?.error?.message || ''), est = j?.error?.status || '';
        if (conFormato && r.status === 400 && /responseFormat|response_format|AUDIO_WAV|Unknown name/i.test(m)) continue;   // sin WAV: se pide de nuevo en el formato por defecto
        const pista = r.status === 401 || r.status === 403 || /API key/i.test(m) ? 'La clave de Gemini no es válida o no tiene permiso. Revísala en ⚙.' : r.status === 429 ? 'Google ha alcanzado el límite de uso de tu cuenta. Espera un momento.' : /billing|paid tier|free tier|FAILED_PRECONDITION/i.test(m + est) ? 'Lyria 4 necesita una cuenta de Gemini con facturación activa (nivel de pago).' : lyriaMotivo(j).que;
        return { ok: false, http: r.status, bloqueo: lyriaMotivo(j).bloqueo, calca: lyriaMotivo(j).calca, error: `${pista ? pista + ' ' : ''}(${r.status}) ${lyriaMotivo(j).dice}` }; }
      const cand = j?.candidates?.[0], partes = cand?.content?.parts || [];
      const audio = partes.find((p) => (p.inlineData || p.inline_data)?.data && /^audio\//i.test((p.inlineData || p.inline_data).mimeType || (p.inlineData || p.inline_data).mime_type || 'audio/'));
      const texto = partes.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('\n').slice(0, 4000);
      if (!audio) { const mot = lyriaMotivo(j, texto); return { ok: false, bloqueo: mot.bloqueo, calca: mot.calca, error: `${mot.que || 'Google no devolvió audio.'} ${mot.dice}` }; }
      const d = audio.inlineData || audio.inline_data;
      return { ok: true, datos: Buffer.from(d.data, 'base64'), mime: String(d.mimeType || d.mime_type || 'audio/mpeg'), texto, turno: cand.content };
    }
    return { ok: false, error: 'Google rechazó el formato de salida.' };
  } catch (e) { return { ok: false, error: e.name === 'TimeoutError' ? 'Google tardó más de 12 minutos y corté la espera.' : 'Sin conexión con Google: ' + e.message }; }
  finally { clearInterval(reloj); }
}
ipcMain.handle('lyria:orden', async (_e, o) => {
  const clave = await lyriaClave(); if (!clave) return { ok: false, error: 'Falta la clave de la API de Gemini.', sinClave: true };
  if (lyriaOcupado) return { ok: false, error: 'Lyria ya está generando otra cosa.' };
  lyriaOcupado = true; const t0 = Date.now(); let llamadas = 0;
  try {
    const txt = (v, n) => String(v ?? '').slice(0, n), seg = Math.max(10, Math.min(300, Math.round(+o.segundos || 30)));
    const ref = o.fuente ? Buffer.from(o.fuente) : null, medida = lyriaMedida(ref); let paso = 0;
    const llamar = async (contents, wav, rotulo) => { const t = Date.now(), r = await lyriaLlamar(clave, contents, wav, rotulo), pedido = contents.at(-1).parts.map((p) => p.text).filter(Boolean).join(' '); paso++;
      lyriaAnota(r.ok ? 'BIEN' : r.bloqueo ? 'BLOQUEADO' : 'FALLO', `${o.tarea || 'texto'}, paso ${paso}`, medida, 'pistas: ' + (txt(o.pistas, 400) || '-'), `${Math.round((Date.now() - t) / 1000)} s`, r.ok ? 'sin error' : r.error, 'pedido: ' + pedido.slice(0, 1500)); return r; };
    // Si Google descarta el resultado por parecido, se pide otro más original: hasta tres veces. Lo bloqueado no se cobra.
    let suelto = false; const insiste = async (contents, wav, rotulo, suelta = false) => { for (let n = 0; ; n++) { const r = await llamar(n ? lyriaMasOriginal(contents, n, suelta) : contents, wav, n ? `Lyria 4: Google descartó el resultado, pido otro (${n + 1} de 3)` : rotulo);
      if (r.ok) { suelto = suelta && n >= 2; return r; } if (!r.calca) return r; if (n >= 2) return { ...r, error: 'Google descartó tres resultados por parecerse a obras existentes. Suele ayudar un tramo más corto, de 8 o 16 compases, o describir otro estilo. ' + r.error.slice(Math.max(0, r.error.indexOf('Google: '))) }; } };
    const generar = async (audio) => {
    const ritmo = +o.bpm > 20 ? ` Tempo: exactly ${Math.round(+o.bpm * 100) / 100} BPM, perfectly steady from start to end, no tempo drift, no rubato, on the grid.` : '';
    const base = `${txt(o.descripcion, 2000)}. Instrumental only, no vocals. Duration: about ${seg} seconds.${ritmo}`;
    let r;
    if (o.tarea === 'golpe') { r = await insiste([{ role: 'user', parts: [{ text: `Sample library recording of one single percussion sound, played as isolated one-shot hits: one hit, then about two seconds of complete silence, repeated. No rhythm, no groove, no music, no melody, no other instruments, no voices. Dry, close-miked, each hit rings out fully. The sound: ${txt(o.descripcion, 400)}.` }] }], true, 'Lyria 4: haciendo el sonido'); if (r.ok) llamadas++; } else if (o.tarea === 'aislar' || o.tarea === 'retoque') {
      if (!ref) return { ok: false, error: 'Falta el audio sobre el que trabajar.' };
      const f = (x) => { const s = Math.max(0, Math.round(+x || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
      const pide = o.tarea === 'aislar'
        ? `Isolate the ${txt(o.instrumento, 40)} stem of this uploaded instrumental track. Output only that stem, with every other instrument removed. Do not change the performance, the timing or the length.`
        : `Edit this uploaded instrumental track only between ${f(o.t0)} and ${f(o.t1)}. Change in that window: ${txt(o.cambio, 1200)}. Keep everything outside that window exactly as it is, and keep the tempo (${Math.round(+o.bpm || 120)} BPM), the key, the length and the timing of the whole track unchanged.`;
      r = await insiste([{ role: 'user', parts: [...audio, { text: pide }] }], true, o.tarea === 'aislar' ? `Lyria 4: aislando ${txt(o.instrumento, 30)}` : 'Lyria 4: retocando la región'); if (r.ok) llamadas++;
    } else if (ref && o.tarea === 'lego') {
      // Dos pasos, como documenta Google: añadir el instrumento sobre el audio subido y, después, aislar esa pista.
      const pide = `Add one new stem to this uploaded instrumental track: ${txt(o.instrumento, 30)}. Keep every existing instrument, the tempo, the key and the structure exactly as they are, and keep the new part locked to the beat of the uploaded track, starting at the same instant. The new part: ${base}`;
      const turno1 = { role: 'user', parts: [...audio, { text: pide }] };
      // Este paso devuelve la mezcla entera con el instrumento nuevo: si la canción ya existe, Google la reconoce. Entonces se pide solo la pista nueva.
      const sola = () => insiste([{ role: 'user', parts: [...audio, { text: `Listen to this uploaded instrumental track and write a new ${txt(o.instrumento, 30)} part that accompanies it. Output only the new ${txt(o.instrumento, 30)} part, solo, with none of the uploaded track in the result. Lock it to the beat and the chords of the uploaded track, starting at the same instant. The new part: ${base}` }] }], true, 'Lyria 4: Google descartó la mezcla, pido solo la pista nueva');
      const a = await llamar([turno1], false, 'Lyria 4: añadiendo el instrumento (1 de 2)'); if (a.ok) llamadas++; else if (!a.calca) return a;
      if (!a.ok) { r = await sola(); if (r.ok) llamadas++; return r.ok ? r : { ...r, llamadas }; }
      r = await llamar([turno1, { ...a.turno, role: a.turno.role || 'model' }, { role: 'user', parts: [{ text: `Isolate the ${txt(o.instrumento, 30)} stem you just added. Output only that stem, with every other instrument removed.` }] }], true, 'Lyria 4: aislando la pista (2 de 2)'); if (!r.ok && r.calca) r = await sola(); if (r.ok) llamadas++;
      if (!r.ok) return { ...r, error: 'El instrumento se generó, pero no se pudo aislar. ' + r.error };
    } else if (ref) {
      const fid = Math.max(0.2, Math.min(1, +o.fidelidad || 0.7));
      const pide = `Make a new version of this uploaded instrumental track. ${fid >= 0.8 ? 'Stay very close to the original: same melody, harmony, structure, tempo and key.' : fid >= 0.5 ? 'Keep the original melody, harmony, structure, tempo and key; the arrangement and sound may change.' : 'Keep the melody and chord progression recognisable; be free with arrangement and sound.'} ${base}`;
      r = await insiste([{ role: 'user', parts: [...audio, { text: pide }] }], true, 'Lyria 4: generando la versión', fid < 0.8); if (r.ok) llamadas++;
    } else { r = await insiste([{ role: 'user', parts: [{ text: base }] }], true, 'Lyria 4: generando'); if (r.ok) llamadas++; }
    return r.ok ? r : { ...r, llamadas };
    };
    // Cómo viaja el audio de referencia. Si cabe en la petición, va dentro. Si no (tramos largos), se sube antes con el servicio de archivos
    // de Gemini y la petición lo cita: así llega entero y sin perder calidad. Si Google no aceptara la cita, se reenvía reducido.
    let r, reducida = '', subido = null;
    const dentro = (b) => [{ inlineData: { mimeType: 'audio/wav', data: b.toString('base64') } }];
    if (!ref) r = await generar([]);
    else if (ref.length <= LYRIA_MAX_SUBIDA) r = await generar(dentro(ref));
    else {
      subido = await lyriaSubir(clave, ref);
      if (subido.ok) r = await generar([{ fileData: { mimeType: 'audio/wav', fileUri: subido.uri } }]);
      const rechazaCita = subido.ok && r && !r.ok && r.http === 400 && !r.bloqueo && llamadas === 0;
      if (!subido.ok || rechazaCita) {
        let b = wavAMono(ref); reducida = 'mono'; for (const sr of [32000, 22050]) if (b.length > LYRIA_MAX_SUBIDA) { b = wavReducir(b, sr); reducida = 'mono a ' + Math.round(sr / 1000) + ' kHz'; }
        if (b.length > LYRIA_MAX_SUBIDA) return { ok: false, error: 'El tramo es demasiado largo para enviarlo como referencia. El máximo es de unos cinco minutos.' };
        reducida += subido.ok ? '; Google no aceptó el archivo subido' : '; no se pudo subir el archivo completo: ' + subido.error;
        r = await generar(dentro(b));
      }
    }
    if (subido?.ok) lyriaBorrar(clave, subido.nombre);
    if (!r.ok) return { ...r, llamadas };
    return { ok: true, datos: r.datos, mime: r.mime, notas: r.texto, segundos: Math.round((Date.now() - t0) / 1000), llamadas, reducida, suelto };
  } finally { lyriaOcupado = false; enviar('gen', { texto: '' }); lyriaLogMovil(); }
});

// ---------- YuE2: segundo generador local (canción completa, o pieza instrumental a partir de una partitura). Solo PC con NVIDIA. ----------
// Cada petición arranca Python, carga el modelo, genera y termina: así no ocupa la gráfica entre usos.
const dirYue = () => path.join(process.env.LOCALAPPDATA || app.getPath('home'), 'StudioYuE2');
const pyYue = () => process.env.ESTUDIO_YUE_PY || path.join(dirYue(), 'YuE', '.venv', process.platform === 'win32' ? 'Scripts\\python.exe' : 'bin/python');
const yueInstalado = () => !!process.env.ESTUDIO_YUE_PY || (fs.existsSync(path.join(dirYue(), 'instalado.txt')) && fs.existsSync(pyYue()));
const YUE_GUION = "# Lo escribe Studio. Genera con YuE2 lo que pide peticion.json y deja audio.flac en la carpeta de trabajo.\nimport json, sys, traceback\nfrom pathlib import Path\n\ndef decir(**k):\n    print(json.dumps(k, ensure_ascii=False), flush=True)\n\ndef main():\n    trabajo = Path(sys.argv[1]); p = json.loads((trabajo / \"peticion.json\").read_text(encoding=\"utf-8\"))\n    repo = Path(__file__).resolve().parent / \"YuE\"\n    from yue2 import YuE2Pipeline\n    base = dict(style=p[\"style\"], lyrics=p.get(\"lyrics\", \"\"), seed=int(p.get(\"seed\", 831001)), id=\"studio\")\n    decir(paso=\"Cargando YuE2\")\n    with YuE2Pipeline.from_pretrained(\"m-a-p/YuE2-3B\", device=\"auto\", memory_budget_gib=float(p.get(\"vram\", 16)), low_vram=True, progress=False) as pipe:\n        abc = p.get(\"abc\")\n        if p.get(\"instrumental\") and not abc:\n            # Flujo oficial de m\u00fasica sin voz: YuE2 escribe la partitura y la melod\u00eda de la voz pasa al instrumento\n            decir(paso=\"Escribiendo la partitura\")\n            plan = pipe.plan(cot=\"full\", **base)\n            if not plan.abc:\n                raise RuntimeError(\"YuE2 no devolvi\u00f3 partitura\")\n            sys.path.insert(0, str(repo / \"skills\" / \"yue2-music\" / \"instrumental\" / \"scripts\"))\n            from instrumentalize import convert_score\n            abc, _ = convert_score(plan.abc, overlap=\"vocal\", keep_chords=True)\n            (trabajo / \"partitura-original.abc\").write_text(plan.abc, encoding=\"utf-8\")\n        if abc:\n            (trabajo / \"partitura.abc\").write_text(abc, encoding=\"utf-8\")\n        decir(paso=\"Generando el audio\")\n        cot = p.get(\"cot\") or (\"full\" if abc else \"full\")\n        song = pipe(cot=cot, **({\"abc\": abc} if abc else {}), **base)\n        song.save(trabajo / \"audio.flac\")\n        decir(hecho=True, segundos=round(len(song.audio) / 48000, 1) if hasattr(song, \"audio\") else None, truncado=bool(getattr(song, \"truncated\", False)))\n\ntry:\n    main()\nexcept BaseException as e:\n    decir(error=f\"{type(e).__name__}: {e}\", traza=traceback.format_exc()[-1500:])\n    sys.exit(1)\n";
let yueProc = null;
ipcMain.handle('yue:estado', () => ({ instalado: yueInstalado(), ocupado: !!yueProc, carpeta: dirYue() }));
ipcMain.handle('yue:orden', async (_e, o) => {
  if (!yueInstalado()) return { ok: false, error: 'YuE2 no está instalado en este equipo.' };
  if (yueProc) return { ok: false, error: 'YuE2 ya está generando otra cosa.' };
  if (genProc) { genProc.kill(); genProc = null; }   // libera la gráfica: los dos modelos no caben a la vez
  const { spawn } = require('child_process'), os = require('os');
  const trabajo = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-yue2-')), guion = process.env.ESTUDIO_YUE_GUION || path.join(fs.existsSync(dirYue()) ? dirYue() : trabajo, 'studio_yue2.py');
  try {
    if (!process.env.ESTUDIO_YUE_GUION) fs.writeFileSync(guion, YUE_GUION);
    const txt = (v, n) => String(v ?? '').slice(0, n);
    fs.writeFileSync(path.join(trabajo, 'peticion.json'), JSON.stringify({ style: txt(o.estilo, 1200), lyrics: txt(o.letra, 6000), instrumental: !!o.instrumental, abc: o.abc ? txt(o.abc, 60000) : undefined, cot: ['full', 'melody', 'off'].includes(o.cot) ? o.cot : undefined, seed: Number.isInteger(o.semilla) && o.semilla >= 0 ? o.semilla : Math.floor(Math.random() * 2 ** 31), vram: 16 }));
    const t0 = Date.now(); let cola = '', resto = '', fin = null;
    enviar('gen', { texto: 'YuE2: arrancando…' });
    const r = await new Promise((res) => {
      yueProc = spawn(pyYue(), [guion, trabajo], { cwd: fs.existsSync(dirYue()) ? dirYue() : trabajo, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', TOKENIZERS_PARALLELISM: 'false' } });
      const tope = setTimeout(() => yueProc?.kill(), 45 * 60000);
      yueProc.stdout.on('data', (d) => { resto += d.toString('utf8'); let i; while ((i = resto.indexOf('\n')) >= 0) { const l = resto.slice(0, i).trim(); resto = resto.slice(i + 1); if (!l) continue; try { const j = JSON.parse(l); if (j.paso) enviar('gen', { texto: 'YuE2: ' + j.paso + '…' }); if (j.hecho || j.error) fin = j; } catch { cola = (cola + l + ' | ').slice(-1500); } } });
      yueProc.stderr.on('data', (d) => { cola = (cola + d.toString('utf8')).slice(-1500); });
      yueProc.on('error', (e) => { clearTimeout(tope); yueProc = null; res({ codigo: -1, error: e.message }); });
      yueProc.on('exit', (c) => { clearTimeout(tope); yueProc = null; res({ codigo: c }); });
    });
    const audio = path.join(trabajo, 'audio.flac');
    if (r.codigo !== 0 || !fs.existsSync(audio)) return { ok: false, error: 'YuE2 falló: ' + txt(fin?.error || r.error || cola.split(/\r?\n/).filter(Boolean).slice(-3).join(' | ') || 'sin detalle', 600) };
    let partitura = null; try { partitura = fs.readFileSync(path.join(trabajo, 'partitura.abc'), 'utf8'); } catch {}
    return { ok: true, datos: fs.readFileSync(audio), segundos: Math.round((Date.now() - t0) / 1000), truncado: !!fin?.truncado, partitura };
  } catch (e) { return { ok: false, error: 'Fallo de YuE2: ' + e.message }; }
  finally { enviar('gen', { texto: '' }); try { fs.rmSync(trabajo, { recursive: true, force: true }); } catch {} }
});

// ---------- puente con Respondo: un servidor solo local (127.0.0.1) para que su consola maneje Studio ----------
// Respondo lee el puerto y la clave en puente.json (misma cuenta de usuario). Cada petición va a la ventana, que decide qué órdenes acepta.
const RUTA_PUENTE = path.join(app.getPath('appData'), 'Studio', 'puente.json');
let puenteVisto = 0, puenteN = 0, puenteSrv = null; const puentePend = new Map();
function puenteArrancar() {
  const http = require('http'), clave = require('crypto').randomBytes(24).toString('hex');
  puenteSrv = http.createServer((req, res) => {
    const fin = (c, o) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.method !== 'POST' || req.headers['x-puente'] !== clave) return fin(403, { error: 'no' });
    let b = ''; req.on('data', (d) => { b += d; if (b.length > 200000) req.destroy(); });
    req.on('end', () => { let o; try { o = JSON.parse(b || '{}'); } catch { return fin(400, { error: 'json' }); }
      puenteVisto = Date.now(); if (!ventana || ventana.isDestroyed()) return fin(503, { error: 'sin ventana' });
      const id = ++puenteN, t = setTimeout(() => { puentePend.delete(id); fin(504, { error: 'Studio no respondió.' }); }, 5000);
      puentePend.set(id, (r) => { clearTimeout(t); fin(200, r ?? {}); }); enviar('puente', { id, tipo: String(o.tipo || ''), datos: o.datos }); });
  });
  puenteSrv.on('error', () => {});
  puenteSrv.listen(0, '127.0.0.1', () => { try { fs.mkdirSync(path.dirname(RUTA_PUENTE), { recursive: true }); fs.writeFileSync(RUTA_PUENTE, JSON.stringify({ puerto: puenteSrv.address().port, clave, pid: process.pid }), { mode: 0o600 }); } catch {} });
}
ipcMain.on('puente:resp', (_e, d) => { const f = puentePend.get(d?.id); if (f) { puentePend.delete(d.id); f(d.r); } });
ipcMain.handle('puente:respondo', () => Date.now() - puenteVisto < 8000);
app.whenReady().then(puenteArrancar);
app.on('will-quit', () => { try { fs.rmSync(RUTA_PUENTE, { force: true }); } catch {} });

// ---------- proyectos ----------
ipcMain.handle('version', () => VERSION);
// Posición de la ventana principal (se guarda con el proyecto). Si la pantalla ya no está, no se mueve fuera de la vista.
const visible = (b) => screen.getAllDisplays().some((d) => { const a = d.workArea; return b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 60; });
ipcMain.handle('ventana:limites', (_e, l) => {
  if (!ventana) return null;
  if (l && Number.isFinite(l.x + l.y + l.w + l.h)) {
    if (ventana.isMaximized()) ventana.unmaximize();
    const b = { x: Math.round(l.x), y: Math.round(l.y), width: Math.max(1000, Math.round(l.w)), height: Math.max(640, Math.round(l.h)) };
    if (visible(b)) ventana.setBounds(b); if (l.max) ventana.maximize();
  }
  const n = ventana.getNormalBounds(); return { x: n.x, y: n.y, w: n.width, h: n.height, max: ventana.isMaximized() };
});
// Elegir una carpeta del equipo (p. ej. una carpeta más donde buscar plugins). Devuelve la ruta o null.
ipcMain.handle('carpeta:elegir', async (_e, titulo) => { const r = await dialog.showOpenDialog(ventana, { title: String(titulo || 'Elegir carpeta').slice(0, 80), properties: ['openDirectory'] }); return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]; });
// Qué plugins hay dentro de una carpeta (y sus subcarpetas): los VST3, que Studio carga, y los VST2 (.dll / .vst), que no
ipcMain.handle('carpeta:plugins', (_e, carpeta) => {
  const r = { existe: false, vst3: [], vst2: 0 }; let vistos = 0;
  const andar = (d, nivel) => { let l; try { l = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const x of l) { if (++vistos > 20000) return; const n = x.name.toLowerCase();
      if (n.endsWith('.vst3')) { if (r.vst3.length < 300) r.vst3.push(x.name.replace(/\.vst3$/i, '')); continue; }   // puede ser archivo o carpeta-paquete: no se entra
      if (x.isDirectory()) { if (nivel < 6) andar(path.join(d, x.name), nivel + 1); } else if (n.endsWith('.dll') || n.endsWith('.vst')) r.vst2++; } };
  try { if (typeof carpeta === 'string' && path.isAbsolute(carpeta) && fs.statSync(carpeta).isDirectory()) { r.existe = true; andar(carpeta, 0); } } catch {}
  return r;
});
ipcMain.handle('ajustes', (_e, cambios) => { const a = { ...leerAjustes(), ...(cambios || {}) }; if (cambios) guardarAjustes(a); return a; });
ipcMain.handle('proy:nuevo', () => {
  // Las carpetas temporales vacías de sesiones anteriores se limpian
  try { for (const d of fs.readdirSync(TEMP())) { const p = path.join(TEMP(), d); if (!fs.existsSync(path.join(p, 'audio')) || !fs.readdirSync(path.join(p, 'audio')).length) fs.rmSync(p, { recursive: true, force: true }); } } catch {}
  const dir = path.join(TEMP(), 'proyecto-' + Date.now()); fs.mkdirSync(path.join(dir, 'audio'), { recursive: true }); permitidas.add(path.resolve(dir));
  return { dir, archivo: null };
});
function abrirRuta(archivo) {
  const dir = path.dirname(archivo); permitidas.add(path.resolve(dir)); fs.mkdirSync(path.join(dir, 'audio'), { recursive: true });
  recordar(archivo); return { dir, archivo, datos: JSON.parse(fs.readFileSync(archivo, 'utf8')) };
}
ipcMain.handle('proy:abrir', async (_e, ruta) => {
  if (!ruta) {
    const r = await dialog.showOpenDialog(ventana, { defaultPath: RAIZ(), properties: ['openFile'], filters: [{ name: 'Proyecto de Studio', extensions: ['estudio'] }] });
    if (r.canceled) return null; ruta = r.filePaths[0];
  } else if (!(leerAjustes().recientes || []).includes(ruta)) return null;
  try { return abrirRuta(ruta); } catch (e) { return { error: 'No se pudo abrir: ' + e.message }; }
});
ipcMain.handle('proy:guardar', (_e, dir, archivo, json) => {
  dirOk(dir); if (path.dirname(path.resolve(archivo)) !== path.resolve(dir)) throw new Error('Ruta no válida');
  const tmp = archivo + '.tmp'; fs.writeFileSync(tmp, json); fs.renameSync(tmp, archivo); return true;
});
ipcMain.handle('proy:guardarComo', async (_e, dirActual, json, nombre) => {
  const r = await dialog.showSaveDialog(ventana, { title: 'Guardar proyecto (se crea una carpeta con su audio)', defaultPath: path.join(RAIZ(), limpiar(nombre) || 'Mi proyecto'), buttonLabel: 'Guardar' });
  if (r.canceled) return null;
  const nom = limpiar(path.basename(r.filePath, '.estudio')) || 'Proyecto', dir = libre(path.join(path.dirname(r.filePath), nom));
  fs.mkdirSync(path.join(dir, 'audio'), { recursive: true });
  const origen = path.join(dirOk(dirActual), 'audio');
  for (const f of fs.existsSync(origen) ? fs.readdirSync(origen) : []) if (fs.statSync(path.join(origen, f)).isFile()) fs.copyFileSync(path.join(origen, f), path.join(dir, 'audio', f));
  const archivo = path.join(dir, nom + '.estudio'); fs.writeFileSync(archivo, json); permitidas.add(path.resolve(dir)); recordar(archivo);
  return { dir, archivo, nombre: nom };
});
ipcMain.handle('dialogo:archivos', async (_e, tipo) => {
  const filtros = tipo === 'midi' ? [{ name: 'MIDI', extensions: ['mid', 'midi'] }] : [{ name: 'Audio', extensions: ['wav', 'mp3', 'flac', 'aif', 'aiff', 'm4a', 'ogg', 'opus'] }];
  const r = await dialog.showOpenDialog(ventana, { properties: ['openFile', 'multiSelections'], filters: filtros });
  return r.canceled ? [] : r.filePaths;
});
// Importar: copia el archivo a la carpeta de audio del proyecto y devuelve su nombre y sus datos
ipcMain.handle('audio:importar', (_e, dir, origen) => {
  if (!fs.statSync(origen).isFile()) throw new Error('No es un archivo');
  const destino = libre(path.join(dirOk(dir), 'audio', limpiar(path.basename(origen)) || 'audio.wav'));
  fs.copyFileSync(origen, destino); return { nombre: path.basename(destino), datos: fs.readFileSync(destino) };
});
ipcMain.handle('archivo:leer', (_e, ruta) => fs.readFileSync(ruta));   // solo rutas elegidas por el usuario en un diálogo o arrastradas
ipcMain.handle('audio:leer', async (_e, dir, nombre) => { try { return await fs.promises.readFile(enDir(dir, nombre)); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } });   // sin parar el programa: al abrir un proyecto se leen varios a la vez
ipcMain.handle('audio:escribir', (_e, dir, nombre, datos) => {
  const f = libre(enDir(dir, limpiar(nombre) || 'audio.wav')); fs.writeFileSync(f, Buffer.from(datos)); return path.basename(f);
});
// Archivo de nombre fijo que se reescribe (muestras procesadas de los pads)
ipcMain.handle('audio:sobrescribir', (_e, dir, nombre, datos) => { const f = enDir(dir, limpiar(nombre) || 'pad.wav'); fs.writeFileSync(f, Buffer.from(datos)); return path.basename(f); });
ipcMain.handle('audio:ruta', (_e, dir, nombre) => enDir(dir, nombre));
ipcMain.handle('exportar', async (_e, datos, nombre) => {
  const r = await dialog.showSaveDialog(ventana, { title: 'Exportar mezcla de audio', defaultPath: path.join(app.getPath('music'), (limpiar(nombre) || 'Mezcla') + '.wav'), filters: [{ name: 'WAV', extensions: ['wav'] }] });
  if (r.canceled) return null; fs.writeFileSync(r.filePath, Buffer.from(datos)); shell.showItemInFolder(r.filePath); return r.filePath;
});
let rutaExport = null;
// Mezcla temporal para que el asistente analice el sonido (se sobrescribe cada vez)
const rutaAnalisis = path.join(app.getPath('temp'), 'studio-analisis.wav');
ipcMain.handle('analisis:ruta', () => rutaAnalisis);
ipcMain.handle('analisis:leer', () => { try { return fs.readFileSync(rutaAnalisis); } catch { return null; } });
ipcMain.handle('exportar:ruta', async (_e, nombre) => { const r = await dialog.showSaveDialog(ventana, { title: 'Exportar mezcla de audio', defaultPath: path.join(app.getPath('music'), (limpiar(nombre) || 'Mezcla') + '.wav'), filters: [{ name: 'WAV', extensions: ['wav'] }] }); rutaExport = r.canceled ? null : r.filePath; return rutaExport; });
ipcMain.handle('exportar:mostrar', (_e, f) => { if (f && f === rutaExport && fs.existsSync(f)) shell.showItemInFolder(f); });
// Con casilla devuelve { boton, casilla }; sin ella, solo el número del botón
ipcMain.handle('confirmar', async (_e, mensaje, detalle, botones, casilla) => {
  const r = await dialog.showMessageBox(ventana, { type: 'question', message: mensaje, detail: detalle || '', buttons: botones || ['Aceptar', 'Cancelar'], defaultId: 0, cancelId: (botones || [0, 0]).length - 1, ...(casilla ? { checkboxLabel: casilla.texto, checkboxChecked: !!casilla.marcada } : {}) });
  return casilla ? { boton: r.response, casilla: !!r.checkboxChecked } : r.response;
});
ipcMain.handle('carpeta', (_e, p) => shell.openPath(p));

// ---------- actualizaciones ----------
ipcMain.handle('buscarAct', () => buscarActualizacion(true));
ipcMain.handle('actualizar', async () => {
  if (!actualizacion?.manifiesto) return { ok: false, error: 'No hay actualización pendiente' };
  try { await actualizador.instalar(actualizacion.manifiesto, (p) => enviar('actualizando', p)); setTimeout(() => actualizador.reiniciar(), 800); return { ok: true }; }
  catch (e) { return { ok: false, error: String(e.message || e) }; }
});

// ---------- Separador integrado: usa el motor de IA que instala la app Separador ----------
let motorSep = null, restoSep = '', erroresSep = '';   // erroresSep: el final de lo que el motor escribe por el canal de errores, para decir por qué se cerró
function rutasSeparador() {
  const base = path.join(app.getPath('appData'), 'Separador', 'motor');
  return { base, py: WIN ? path.join(base, 'venv', 'Scripts', 'python.exe') : path.join(base, 'venv', 'bin', 'python') };
}
ipcMain.handle('sep:disponible', () => fs.existsSync(rutasSeparador().py));
let sepCancelado = false;
// Diagnóstico del motor de separación: todo lo que escribe por el canal de errores queda en Descargas, para poder ver dónde se atasca
let sepDiag = null, sepDiagTam = 0;
const sepAnotar = (txt) => { try { if (!sepDiag || sepDiagTam > 400000) return; fs.appendFileSync(sepDiag, txt); sepDiagTam += txt.length; } catch {} };
ipcMain.handle('sep:orden', (_e, o) => {
  if (o?.orden === 'cancelar') { if (motorSep) { sepCancelado = true; motorSep.kill(); } return { ok: true }; }
  const { base, py } = rutasSeparador();
  if (!fs.existsSync(py)) return { ok: false, error: 'Para usar la IA instala antes la app Separador y pulsa «Instalar» en ella (comparten el motor).' };
  if (o.archivo) o.archivo = enDir(o.dir, o.archivo);
  if (o.orden === 'separar') { o.salida = path.join(dirOk(o.dir), 'audio'); }
  if (!motorSep) {
    try { sepDiag = path.join(app.getPath('downloads'), 'Studio-separador-diagnostico.txt'); sepDiagTam = 0; fs.writeFileSync(sepDiag, `Studio ${app.getVersion()} · ${new Date().toISOString()} · ${py}\n`); } catch { sepDiag = null; }
    motorSep = spawn(py, ['-u', path.join(__dirname, 'motor', 'motor.py')], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', SEPARADOR_MODELOS: path.join(base, 'modelos') } });
    motorSep.stdout.on('data', (d) => { restoSep += d.toString('utf8'); let i; while ((i = restoSep.indexOf('\n')) >= 0) { const l = restoSep.slice(0, i).trim(); restoSep = restoSep.slice(i + 1); if (l) { if (!l.includes('"picos"')) sepAnotar(`[${new Date().toISOString().slice(11, 19)}] ${l.slice(0, 400)}\n`); try { enviar('sep', JSON.parse(l)); } catch {} } } });
    motorSep.stderr.on('data', (d) => { const txt = d.toString(), m = txt.match(/(\d+)%\|/g); if (m) enviar('sep', { evento: 'porcentaje', valor: parseInt(m[m.length - 1]) }); else { erroresSep = (erroresSep + txt).slice(-4000); sepAnotar(txt); } });
    motorSep.on('exit', (cod) => { motorSep = null; sepAnotar(`[${new Date().toISOString().slice(11, 19)}] FIN código ${cod}${sepCancelado ? ' (cancelado)' : ''}\n`); const lineas = erroresSep.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^(Thread|File|Current thread|Timeout)/.test(l)); erroresSep = ''; if (sepCancelado) { sepCancelado = false; enviar('sep', { evento: 'caido', texto: 'proceso cancelado.' }); return; } enviar('sep', { evento: 'caido', texto: 'el motor de separación se ha cerrado' + (cod ? ` (código ${cod})` : '') + (lineas.length ? ': ' + lineas[lineas.length - 1].slice(0, 300) : '.') }); });
    motorSep.on('error', (e) => { motorSep = null; enviar('sep', { evento: 'caido', texto: 'no se pudo arrancar el motor de separación: ' + e.message }); });
  }
  delete o.dir; sepAnotar(`[${new Date().toISOString().slice(11, 19)}] ORDEN ${JSON.stringify(o).slice(0, 400)}\n`); motorSep.stdin.write(JSON.stringify(o) + '\n'); return { ok: true };
});
