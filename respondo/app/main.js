// Respondo — pulsas un atajo, Claude lee la pantalla y pega un borrador en el campo de texto
const {
  app, globalShortcut, Tray, Menu, BrowserWindow, desktopCapturer, screen, clipboard,
  nativeImage, safeStorage, ipcMain, shell, Notification, systemPreferences,
} = require('electron');
// Un fallo inesperado no debe abrir avisos en bucle ni tumbar la app: se apunta en el registro y se sigue
process.on('uncaughtException', (e) => { try { console.error('[Respondo] error no controlado:', e && e.stack || e); } catch {} });
process.on('unhandledRejection', (e) => { try { console.error('[Respondo] promesa rechazada:', e && e.stack || e); } catch {} });
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const claude = require('./claude');
const actualizador = require('./actualizador');
// Versión del código que corre (puede ser una actualización descargada desde la app)
const VERSION = require('./package.json').version;

if (!app.requestSingleInstanceLock()) app.quit();

// La tele enseña cada cuadro en cuanto llega. Sin esto guarda un colchón por si la red se atrasa, y a 4K ese colchón se nota
app.commandLine.appendSwitch('force-fieldtrials', 'WebRTC-ForceSendPlayoutDelay/min_ms:0,max_ms:0/');
// En Windows, Chromium codifica con el procesador el H.264 que pide la tele, aunque haya tarjeta gráfica. Esto le deja usarla; si no puede, vuelve solo al procesador
if (process.platform === 'win32') app.commandLine.appendSwitch('enable-features', 'PlatformH264CbpEncoding');

const MAC = process.platform === 'darwin';
const DATOS = app.getPath('userData');
const CONFIG = path.join(DATOS, 'config.json');
const CONOCIMIENTO = path.join(DATOS, 'conocimiento');
const RECURSOS = path.join(__dirname, 'recursos');

const POR_DEFECTO = {
  modo: 'api', // 'api' = clave del crédito del plan; 'cli' = Claude Code con la sesión del plan
  modelo: 'claude-sonnet-5-5',
  atajo: process.platform === 'darwin' ? 'Command+Shift+Space' : 'Control+Alt+Space',
  atajoInstruccion: process.platform === 'darwin' ? 'Command+Alt+Shift+Space' : 'Control+Alt+Shift+Space',
  perfil: 'auto',
  clave: '', // cifrada con safeStorage (base64)
  // Consola (iPad/iPhone)
  consola: true,
  consolaPuerto: 7781,
  atajoDictado: process.platform === 'darwin' ? 'Alt+Space' : 'Control+Space', // el de Handy: se mantiene pulsado mientras hablas
  carpetaIdeas: '',            // 2brain/RAW
  modeloOrdenes: 'claude-haiku-5-5',
  aparatos: [],                // aparatos emparejados { t, nombre, desde }
  teles: [],                   // teles que pueden ver esta pantalla { id, nombre, llave, desde }
};

let cfg = { ...POR_DEFECTO };
let tray = null, indicador = null, ventanaAjustes = null, ventanaInstruccion = null;
let ocupado = false;
let consola = null;
let actualizacion = null; // { version, notas, manifiesto, instalador } cuando hay una más nueva
let actualizando = false;

// ---------- actualizaciones ----------
async function buscarActualizacion(avisar = false) {
  try {
    const r = await actualizador.comprobar(VERSION);
    actualizacion = r.hay ? r : null;
    construirMenu();
    if (r.hay && (avisar || cfg.avisadaVersion !== r.version)) {
      cfg.avisadaVersion = r.version; guardarConfig();
      const n = new Notification({ title: `Respondo ${r.version} disponible`, body: r.instalador ? 'Esta versión necesita descargar la app completa.' : `${r.notas || 'Mejoras y arreglos.'} Pulsa para actualizar.` });
      n.on('click', () => instalarActualizacion());
      n.show();
    }
    return r;
  } catch (e) { return { error: e.message }; }
}
async function instalarActualizacion() {
  if (!actualizacion || actualizando) return;
  if (actualizacion.instalador) { if (actualizacion.instalador) shell.openExternal(actualizacion.instalador); return; }
  actualizando = true; construirMenu();
  try {
    mostrarIndicador(`Descargando Respondo ${actualizacion.version}…`);
    await actualizador.instalar(actualizacion.manifiesto, (p) => mostrarIndicador(`Descargando Respondo ${actualizacion.version}… ${Math.round(p * 100)} %`));
    mostrarIndicador('Actualizado. Reiniciando…', 'ok', 1500);
    setTimeout(() => actualizador.reiniciar(), 1200);
  } catch (e) {
    actualizando = false; construirMenu();
    mostrarIndicador('No se pudo actualizar: ' + e.message, 'error', 7000);
  }
}

// ---------- configuración ----------
function cargarConfig() {
  cfg = { ...POR_DEFECTO };
  // Si un apagón dejó el archivo a medias, se usa la copia anterior (así no se pierden los aparatos emparejados)
  for (const f of [CONFIG, CONFIG + '.copia']) { try { cfg = { ...POR_DEFECTO, ...JSON.parse(fs.readFileSync(f, 'utf8')) }; break; } catch {} }
  // En Windows, Handy usa Ctrl+Espacio (Alt+Espacio abre el menú de la ventana): se corrige el valor antiguo
  if (process.platform !== 'darwin' && cfg.atajoDictado === 'Alt+Space') cfg.atajoDictado = 'Control+Space';
}
function guardarConfig() {
  fs.mkdirSync(DATOS, { recursive: true });
  // Se escribe aparte y se cambia de golpe: un apagado a mitad no estropea la configuración
  const tmp = CONFIG + '.nuevo', txt = JSON.stringify(cfg, null, 2);
  try {
    fs.writeFileSync(tmp, txt);
    try { JSON.parse(fs.readFileSync(CONFIG, 'utf8')); fs.copyFileSync(CONFIG, CONFIG + '.copia'); } catch {}
    fs.renameSync(tmp, CONFIG);
  } catch { fs.writeFileSync(CONFIG, txt); }
}
async function leerClave() {
  if (!cfg.clave) return '';
  if (cfg.clave.startsWith('plano:')) return Buffer.from(cfg.clave.slice(6), 'base64').toString();
  try {
    const r = await safeStorage.decryptStringAsync(Buffer.from(cfg.clave, 'base64'));
    return typeof r === 'string' ? r : (r.result ?? r.decrypted ?? '');
  } catch { return ''; }
}
async function guardarClave(c) {
  if (!c) cfg.clave = '';
  else if (await safeStorage.isAsyncEncryptionAvailable().catch(() => false)) cfg.clave = (await safeStorage.encryptStringAsync(c)).toString('base64');
  else cfg.clave = 'plano:' + Buffer.from(c).toString('base64');
  guardarConfig();
}

// ---------- base de conocimiento ----------
function prepararConocimiento() {
  fs.mkdirSync(CONOCIMIENTO, { recursive: true });
  const semilla = path.join(global.RESPONDO_INSTALADOR || __dirname, 'conocimiento');
  if (fs.readdirSync(CONOCIMIENTO).length === 0 && fs.existsSync(semilla)) {
    for (const f of fs.readdirSync(semilla)) fs.copyFileSync(path.join(semilla, f), path.join(CONOCIMIENTO, f));
  }
}
function archivosConocimiento() {
  try { return fs.readdirSync(CONOCIMIENTO).filter((f) => /\.(md|txt)$/i.test(f)).sort((a, b) => (/^general\./i.test(b) - /^general\./i.test(a)) || a.localeCompare(b, 'es')); } catch { return []; }
}
function perfiles() {
  return archivosConocimiento().filter((f) => !/^general\./i.test(f)).map((f) => f.replace(/\.(md|txt)$/i, ''));
}
function textoConocimiento() {
  return archivosConocimiento()
    .map((f) => `--- ${f.replace(/\.(md|txt)$/i, '')} ---\n${fs.readFileSync(path.join(CONOCIMIENTO, f), 'utf8').trim()}`)
    .join('\n\n');
}

// ---------- captura de pantalla ----------
function permisoPantallaMac() {
  if (!MAC) return true;
  const s = systemPreferences.getMediaAccessStatus('screen');
  return s === 'granted';
}

async function capturar() {
  const punto = screen.getCursorScreenPoint();
  const d = screen.getDisplayNearestPoint(punto);
  const ancho = Math.round(d.size.width * d.scaleFactor), alto = Math.round(d.size.height * d.scaleFactor);
  const fuentes = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: ancho, height: alto } });
  if (!fuentes.length) throw new Error('No pude capturar la pantalla.');
  const f = fuentes.find((s) => String(s.display_id) === String(d.id)) || fuentes[0];
  let img = f.thumbnail;
  if (img.isEmpty()) throw new Error(MAC ? 'Falta el permiso de Grabación de pantalla.' : 'No pude capturar la pantalla.');
  // Claude trabaja mejor con el lado largo en ~1600 px
  const { width, height } = img.getSize();
  const max = 1600;
  if (Math.max(width, height) > max) {
    const k = max / Math.max(width, height);
    img = img.resize({ width: Math.round(width * k), height: Math.round(height * k), quality: 'best' });
  }
  return img.toJPEG(82).toString('base64');
}

// ---------- pegar ----------
function pulsarPegar() {
  return new Promise((resolve) => {
    if (MAC) {
      execFile('osascript', ['-e', 'tell application "System Events" to keystroke "v" using command down'], (e) => resolve(!e));
    } else if (process.platform === 'win32') {
      // Por el PowerShell de teclas que ya está abierto: no abre procesos ni se queda esperando a la ventana
      require('./consola/teclas').pulsar('Control+V').then(() => resolve(true), () => resolve(false));
    } else {
      execFile('xdotool', ['key', '--clearmodifiers', 'ctrl+v'], (e) => resolve(!e));
    }
  });
}

// ---------- indicador flotante (no roba el foco) ----------
function crearIndicador() {
  indicador = new BrowserWindow({
    width: 300, height: 56, frame: false, transparent: true, resizable: false, movable: false,
    focusable: false, skipTaskbar: true, alwaysOnTop: true, show: false, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  indicador.setIgnoreMouseEvents(true);
  indicador.setAlwaysOnTop(true, 'screen-saver');
  if (MAC) indicador.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  indicador.loadFile(path.join(__dirname, 'ui', 'indicador.html'));
}
let mostrarIndicador = function (texto, tipo = 'trabajando', ms = 0) {
  if (!indicador || indicador.isDestroyed()) crearIndicador();
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const { x, y, width, height } = d.workArea;
  indicador.setPosition(x + width - 320, y + height - 76);
  indicador.webContents.send('indicador', { texto, tipo });
  indicador.showInactive();
  clearTimeout(mostrarIndicador.t);
  if (ms) mostrarIndicador.t = setTimeout(() => indicador && !indicador.isDestroyed() && indicador.hide(), ms);
};

// ---------- flujo principal ----------
async function generar(instruccion, opciones = {}) {
  if (ocupado) { if (opciones.desdeConsola) throw new Error('Respondo ya está trabajando en otro borrador.'); return; }
  ocupado = true;
  try {
    if (!permisoPantallaMac()) {
      mostrarIndicador('Falta permiso de Grabación de pantalla', 'error', 5000);
      shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
      return;
    }
    mostrarIndicador('Leyendo la pantalla…');
    const imagenBase64 = await capturar();
    mostrarIndicador('Escribiendo el borrador…');
    const datos = { conocimiento: textoConocimiento(), perfil: cfg.perfil, imagenBase64, instruccion };
    const texto = cfg.modo === 'cli'
      ? await claude.porClaudeCode(datos)
      : await claude.porApi({ ...datos, clave: await leerClave(), modelo: cfg.modelo, url: process.env.RESPONDO_API_URL });
    if (!texto) throw new Error('Claude no devolvió texto.');
    if (opciones.pegar === false) { mostrarIndicador('Borrador listo en la Consola', 'ok', 2000); return texto; }
    await clipboard.writeText(texto);
    const ok = await pulsarPegar();
    if (ok) mostrarIndicador('Borrador pegado. Revísalo y envía tú.', 'ok', 2500);
    else mostrarIndicador('Borrador copiado. Pégalo con ' + (MAC ? '⌘V' : 'Ctrl+V'), 'aviso', 5000);
    return texto;
  } catch (e) {
    mostrarIndicador(e.message || String(e), 'error', 6000);
    if (opciones.desdeConsola) throw e;
  } finally {
    ocupado = false;
  }
}

// ---------- ventana de instrucción ----------
function pedirInstruccion() {
  if (ocupado) return;
  if (ventanaInstruccion && !ventanaInstruccion.isDestroyed()) { ventanaInstruccion.focus(); return; }
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  ventanaInstruccion = new BrowserWindow({
    width: 520, height: 120, frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true,
    transparent: true, show: false, x: Math.round(d.workArea.x + (d.workArea.width - 520) / 2), y: Math.round(d.workArea.y + d.workArea.height * 0.3),
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  ventanaInstruccion.loadFile(path.join(__dirname, 'ui', 'instruccion.html'));
  ventanaInstruccion.once('ready-to-show', () => { ventanaInstruccion.show(); ventanaInstruccion.focus(); });
  ventanaInstruccion.on('blur', () => cerrarInstruccion(null));
}
function cerrarInstruccion(texto) {
  const w = ventanaInstruccion;
  if (!w || w.isDestroyed()) return;
  ventanaInstruccion = null;
  w.removeAllListeners('blur');
  w.close();
  if (texto === null) return;
  // Devolver el foco a la app de donde venías antes de pegar
  if (MAC) app.hide();
  setTimeout(() => generar(texto), MAC ? 350 : 250);
}

// ---------- ajustes ----------
function abrirAjustes() {
  if (ventanaAjustes && !ventanaAjustes.isDestroyed()) { ventanaAjustes.show(); ventanaAjustes.focus(); return; }
  ventanaAjustes = new BrowserWindow({
    width: 560, height: 880, title: 'Respondo — Ajustes', resizable: false, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  ventanaAjustes.setMenuBarVisibility(false);
  ventanaAjustes.loadFile(path.join(__dirname, 'ui', 'ajustes.html'));
  ventanaAjustes.once('ready-to-show', () => ventanaAjustes.show());
  if (MAC) { app.dock.show(); ventanaAjustes.on('closed', () => app.dock.hide()); }
}

// ---------- atajos ----------
function registrarAtajos() {
  globalShortcut.unregisterAll();
  const fallos = [];
  try { if (!globalShortcut.register(cfg.atajo, () => generar(null))) fallos.push(cfg.atajo); } catch { fallos.push(cfg.atajo); }
  try { if (!globalShortcut.register(cfg.atajoInstruccion, pedirInstruccion)) fallos.push(cfg.atajoInstruccion); } catch { fallos.push(cfg.atajoInstruccion); }
  return fallos;
}
const bonito = (a) => (MAC
  ? a.replace(/Control/g, '⌃').replace(/Alt/g, '⌥').replace(/Shift/g, '⇧').replace(/Command|CommandOrControl/g, '⌘').replace(/\+/g, '').replace('Space', ' Espacio')
  : a.replace(/Control/g, 'Ctrl').replace('Space', 'Espacio'));

// ---------- bandeja ----------
function construirMenu() {
  const lista = perfiles();
  const menu = Menu.buildFromTemplate([
    { label: `Borrador  (${bonito(cfg.atajo)})`, click: () => setTimeout(() => generar(null), 300) },
    { label: `Borrador con instrucción  (${bonito(cfg.atajoInstruccion)})`, click: pedirInstruccion },
    { type: 'separator' },
    { label: 'Perfil', submenu: [
      { label: 'Automático (según la pantalla)', type: 'radio', checked: cfg.perfil === 'auto', click: () => { cfg.perfil = 'auto'; guardarConfig(); } },
      { type: 'separator' },
      ...lista.map((p) => ({ label: p, type: 'radio', checked: cfg.perfil === p, click: () => { cfg.perfil = p; guardarConfig(); } })),
    ] },
    { label: 'Abrir base de conocimiento', click: () => shell.openPath(CONOCIMIENTO) },
    { label: 'Consola: conectar iPad o iPhone…', enabled: !!consola, click: () => consola?.abrirConectar() },
    ...(consola?.tele.menu() || []),
    { label: 'Ajustes…', click: abrirAjustes },
    actualizacion
      ? { label: actualizando ? `Actualizando a ${actualizacion.version}…` : `⬆︎ Actualizar a la versión ${actualizacion.version}`, enabled: !actualizando, click: instalarActualizacion }
      : { label: `Buscar actualizaciones (v${VERSION})`, click: async () => { const r = await buscarActualizacion(true); if (!r.hay) mostrarIndicador(r.error ? 'Sin conexión para buscar actualizaciones' : `Tienes la última versión (${VERSION})`, r.error ? 'aviso' : 'ok', 3000); } },
    { type: 'separator' },
    { label: 'Abrir al iniciar sesión', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
      click: (i) => app.setLoginItemSettings({ openAtLogin: i.checked, openAsHidden: true }) },
    { label: 'Salir', click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
}
function crearBandeja() {
  const icono = nativeImage.createFromPath(path.join(RECURSOS, MAC ? 'bandejaTemplate.png' : 'bandeja.png'));
  if (MAC) icono.setTemplateImage(true);
  tray = new Tray(icono);
  tray.setToolTip('Respondo');
  construirMenu();
  tray.on('click', () => { if (!MAC) tray.popUpContextMenu(); });
}

// ---------- IPC ----------
ipcMain.handle('ajustes:leer', async () => ({
  modo: cfg.modo, modelo: cfg.modelo, atajo: cfg.atajo, atajoInstruccion: cfg.atajoInstruccion,
  atajoDictado: cfg.atajoDictado, carpetaIdeas: consola ? consola.carpetaIdeas() : cfg.carpetaIdeas,
  hayClave: !!(await leerClave()), carpeta: CONOCIMIENTO, plataforma: process.platform, version: VERSION,
  permisoPantalla: MAC ? systemPreferences.getMediaAccessStatus('screen') : 'granted',
  permisoAccesibilidad: MAC ? systemPreferences.isTrustedAccessibilityClient(false) : true,
}));
ipcMain.handle('ajustes:guardar', async (_e, d) => {
  if (typeof d.clave === 'string' && d.clave.trim()) await guardarClave(d.clave.trim());
  if (d.borrarClave) await guardarClave('');
  for (const k of ['modo', 'modelo', 'atajo', 'atajoInstruccion', 'atajoDictado']) if (d[k]) cfg[k] = d[k];
  guardarConfig();
  const fallos = registrarAtajos();
  construirMenu();
  return { fallos };
});
ipcMain.handle('ajustes:probar', async () => {
  try {
    if (cfg.modo === 'cli') {
      const r = await claude.porClaudeCode({ conocimiento: '', perfil: 'auto', imagenBase64: PIXEL, instruccion: 'Responde solo: OK' });
      return { ok: true, texto: r };
    }
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': await leerClave(), 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: cfg.modelo, max_tokens: 10, messages: [{ role: 'user', content: 'Responde solo: OK' }] }),
    });
    const j = await r.json();
    if (!r.ok) return { ok: false, texto: j?.error?.message || `HTTP ${r.status}` };
    return { ok: true, texto: j.content?.[0]?.text || 'OK' };
  } catch (e) { return { ok: false, texto: e.message }; }
});
ipcMain.handle('ajustes:carpeta', () => shell.openPath(CONOCIMIENTO));
ipcMain.handle('ajustes:permiso', (_e, cual) => {
  if (!MAC) return;
  if (cual === 'accesibilidad') systemPreferences.isTrustedAccessibilityClient(true);
  shell.openExternal(cual === 'pantalla'
    ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
    : 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
});
ipcMain.handle('ajustes:consola', () => shell.openExternal('https://claude.ai/settings'));
ipcMain.handle('consola:conectar', () => consola?.abrirConectar());
ipcMain.handle('consola:estado', () => (consola ? consola.estado() : { activo: false, error: cfg.consola ? 'La Consola no pudo iniciarse.' : 'La Consola está desactivada.' }));
ipcMain.handle('ajustes:buscarActualizacion', () => buscarActualizacion(true));
ipcMain.handle('ajustes:instalarActualizacion', () => instalarActualizacion());
ipcMain.on('instruccion:enviar', (_e, t) => cerrarInstruccion(String(t || '').trim() || ''));
ipcMain.on('instruccion:cancelar', () => cerrarInstruccion(null));

// JPEG de 1×1 px para la prueba de Claude Code
const PIXEL = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';

// ---------- arranque ----------
app.whenReady().then(async () => {
  if (MAC) app.dock.hide();
  cargarConfig();
  prepararConocimiento();
  crearBandeja();
  crearIndicador();
  const fallos = registrarAtajos();
  if (cfg.consola) {
    try {
      consola = require('./consola').iniciar({
        cfg, guardarConfig, generar, leerClave, mostrarIndicador: (...a) => mostrarIndicador(...a), cambia: construirMenu,
        preload: path.join(__dirname, 'preload.js'), ui: path.join(__dirname, 'ui'),
      });
      construirMenu();
    } catch (e) { console.error('Consola:', e); }
  }
  if (process.env.RESPONDO_PRUEBA_ACT) { console.log('[version]', VERSION, __dirname); setTimeout(async () => { const r = await buscarActualizacion(); console.log('[actualizacion]', JSON.stringify({ hay: r.hay, version: r.version, error: r.error })); if (r.hay) instalarActualizacion(); }, 2000); }
  else setTimeout(() => buscarActualizacion(), 15000);
  setInterval(() => buscarActualizacion(), 6 * 3600 * 1000);
  if (fallos.length) new Notification({ title: 'Respondo', body: `Otro programa ya usa: ${fallos.map(bonito).join(', ')}. Cámbialo en Ajustes.` }).show();
  if (!cfg.clave && cfg.modo === 'api') abrirAjustes();
  if (MAC && !systemPreferences.isTrustedAccessibilityClient(false)) systemPreferences.isTrustedAccessibilityClient(true);
  if (process.env.RESPONDO_PRUEBA) {
    if (process.env.RESPONDO_CLAVE) await guardarClave(process.env.RESPONDO_CLAVE);
    const orig = mostrarIndicador;
    mostrarIndicador = (t, tipo, ms) => { console.log('[indicador]', tipo || 'trabajando', t); orig(t, tipo, ms); };
    setTimeout(async () => { await generar(process.env.RESPONDO_INSTRUCCION || null); console.log('[portapapeles]', await clipboard.readText()); setTimeout(() => app.exit(0), 500); }, 1500);
  }
});
app.on('second-instance', abrirAjustes);
app.on('window-all-closed', (e) => e.preventDefault?.());
app.on('will-quit', () => globalShortcut.unregisterAll());
