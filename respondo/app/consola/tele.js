// La pantalla de este ordenador en LifeHub TV, por la red de casa y sin pasar por internet.
// La tele se conecta a /api/tv. La primera vez hay que permitirla aquí; después se reconocen con una llave que
// cada una guarda y que firma cada mensaje. La imagen va directa por WebRTC, cifrada, desde una ventana oculta.
const { app, BrowserWindow, desktopCapturer, screen, ipcMain, powerSaveBlocker, systemPreferences, shell, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const sola = require('./sola');

const MAC = process.platform === 'darwin';
const firma = (llave, ...p) => crypto.createHmac('sha256', llave).update(p.join('|')).digest('hex');
const igual = (a, b) => typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** El mismo número sale en la tele y aquí: así se sabe quién pide permiso */
const codigo = (a, b) => String(parseInt(crypto.createHash('sha256').update(`${a}|${b}`).digest('hex').slice(0, 8), 16) % 10000).padStart(4, '0');
// Cómo se ve va dentro del número de pantalla, en las centenas: así sirve la app que la tele ya tiene instalada.
// La tele pide 0 entera, 1 llena la tele, 2 una sola pantalla, del tamaño de la imagen que pidió (4K o Full HD). Aquí se contesta lo que quedó: 2 en 4K, 3 en 1440, 4 en 1080, 5 no se pudo, 6 este ordenador no sabe
// Detrás de la coma va el puntero. «,25» dice que este Respondo sabe mandarlo; la web contesta 1000 si lo quiere. A partir de «,5» lleva la posición:
// así la tele lo pinta al momento, sin esperar a la imagen. La parte entera no cambia nunca, y es lo único que mira quien no sabe de esto.
const SABE = 0.25, PUNTERO = 1000, PASOS = 8191;
const conPuntero = (n, x, y) => n + (2 ** 26 + Math.round(x * (PASOS - 1)) * 2 ** 13 + Math.round(y * (PASOS - 1))) / 2 ** 27;
const sinPuntero = (n) => n + (2 ** 26 + PASOS * 2 ** 13 + PASOS) / 2 ** 27;
const ENTERA = 0, LLENA = 1, SOLA = 2, SALIR = 'Control+Alt+F10';
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const TAMANOS = { hd: [1920, 1080], '4k': [3840, 2160] };

function crear(d) {
  // d: { cfg, guardarConfig, mostrarIndicador, ui, nombre, cambia }
  const { cfg } = d;
  if (!Array.isArray(cfg.teles)) cfg.teles = [];
  const abiertas = new Map(), vetadas = new Map(); // las que miran ahora; las que rechazaste hace poco
  let permiso = null, despierto = null;
  const unica = sola.crear({ lanza: d.lanzaSola, cambia: (si) => {
    d.cambia?.(); // con los monitores apagados no se ve la bandeja: por eso hay un atajo
    if (si) globalShortcut.register(SALIR, () => { for (const id of [...abiertas.keys()]) sale(id); unica.quita().catch(() => {}); }); else globalShortcut.unregister(SALIR);
  } });
  const sale = (id) => { const v = abiertas.get(id); if (v) v.fin('cortada'); };

  function vigila() {
    if (abiertas.size && despierto === null) despierto = powerSaveBlocker.start('prevent-display-sleep');
    if (!abiertas.size && despierto !== null) { powerSaveBlocker.stop(despierto); despierto = null; }
    d.cambia?.();
  }

  // ---------- permiso la primera vez ----------
  function pidePermiso(nombre, num) {
    if (permiso) return Promise.resolve('ocupado');
    return new Promise((resolve) => {
      const a = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
      const w = new BrowserWindow({
        width: 440, height: 264, x: Math.round(a.x + (a.width - 440) / 2), y: a.y + 80, title: 'Respondo', resizable: false, minimizable: false, maximizable: false,
        fullscreenable: false, alwaysOnTop: true, show: false, webPreferences: { preload: path.join(__dirname, 'tele-puente.js') },
      });
      permiso = w; w.setMenu?.(null); w.setAlwaysOnTop(true, 'pop-up-menu');
      let hecho = false;
      const acaba = (r) => { if (hecho) return; hecho = true; clearTimeout(t); ipcMain.removeListener('tele:permiso', oye); permiso = null; if (!w.isDestroyed()) w.destroy(); resolve(r); };
      const oye = (e, si) => { if (!w.isDestroyed() && e.sender === w.webContents) acaba(si ? 'si' : 'no'); };
      const t = setTimeout(() => acaba('caduca'), 120000);
      ipcMain.on('tele:permiso', oye);
      w.on('closed', () => acaba('no'));
      w.loadFile(path.join(d.ui, 'tele-permiso.html'), { query: { nombre, num } });
      w.once('ready-to-show', () => { if (!w.isDestroyed()) w.showInactive(); });
      pidePermiso.cierra = () => acaba('caduca'); // la tele se fue: no es un rechazo
    });
  }

  // ---------- la imagen ----------
  async function pantallas() {
    const f = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
    const prim = String(screen.getPrimaryDisplay().id);
    const todas = screen.getAllDisplays();
    for (const x of f) { const p = todas.find((y) => String(y.id) === String(x.display_id)) || screen.getPrimaryDisplay(); x.forma = p.size.width / p.size.height; x.marco = p.bounds; }
    return f.sort((a, b) => (String(b.display_id) === prim) - (String(a.display_id) === prim));
  }

  /** Medidas de las pantallas y de la imagen que se manda, en Descargas, para saber qué pasa si la tele no la enseña bien. Sin imágenes ni textos */
  function anota(dato) {
    try { const f = path.join(app.getPath('downloads'), 'Respondo-tele-diagnostico.txt'), antes = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').slice(-19) : []; fs.writeFileSync(f, [...antes, JSON.stringify({ hora: new Date().toISOString(), version: app.getVersion(), electron: process.versions.electron, pantallas: screen.getAllDisplays().map((p) => ({ id: p.id, sitio: p.bounds, trabajo: p.workArea, escala: p.scaleFactor })), ...dato })].join('\n') + '\n'); } catch (e) { console.error('[tele]', e.message); }
  }

  /** Windows tarda un poco en rehacer las pantallas: se espera a que dejen de cambiar */
  async function quietas() { let antes = '', igual = 0; for (let k = 0; k < 24 && igual < 3; k++) { await espera(200); const y = JSON.stringify(screen.getAllDisplays().map((p) => [p.id, p.bounds, p.scaleFactor])); igual = y === antes ? igual + 1 : 0; antes = y; } }

  /** Pone la vista pedida y devuelve qué quedó, en qué pantalla y cuáles hay */
  async function vista(n, tamano) {
    n = Math.min(699, Math.max(0, n | 0)); const v = Math.floor(n / 100), quiere = v === 1 ? LLENA : v >= 2 && v <= 4 ? SOLA : ENTERA; let que = quiere;
    if (quiere === SOLA) { const antes = unica.puesta, r = await unica.pon(...tamano); que = r ? (r[1] >= 2160 ? 2 : r[1] >= 1440 ? 3 : 4) : unica.sabe ? 5 : 6; if (r && r !== antes) await quietas(); if (r && !antes) { d.mostrarIndicador(`Una sola pantalla para la tele. ${SALIR.replace('Control', 'Ctrl')} la quita`, 'ok', 5000); } }
    else if (unica.puesta) { await unica.quita(); await quietas(); }
    const lista = await pantallas().catch(() => []), i = que >= 2 && que <= 4 ? 0 : Math.min(n % 100, Math.max(0, lista.length - 1)); if (quiere === SOLA) anota({ vista: que, quedo: unica.puesta }); return { que, i, lista };
  }

  /** Una tele conectada. Devuelve qué hacer con sus mensajes */
  function conecta(c) {
    // c: { ip, propia, manda, corta }
    const mio = crypto.randomBytes(16).toString('hex');
    let suyo = '', quien = null, tele = null, ventana = null, fin = false, visto = Date.now(), pidiendo = false, clave = '', sigue = null, turno = 0, tamano = TAMANOS.hd, puntero = null, quierePuntero = false;
    const pulso = setInterval(() => { if (Date.now() - visto > 15000) c.corta(); }, 5000);
    const puerta = setTimeout(() => { if (!quien) c.corta(); }, 5000);

    /** Con la tele llena, la imagen sigue al ratón: se le cuenta a la ventana por dónde va, de 0 a 1 */
    const sigueRaton = (marco) => { clearInterval(sigue); sigue = null; if (!marco) return; let ux = -9, uy = -9; sigue = setInterval(() => { const p = screen.getCursorScreenPoint(), x = (p.x - marco.x) / marco.width, y = (p.y - marco.y) / marco.height; if ((x === ux && y === uy) || x < 0 || y < 0 || x > 1 || y > 1 || !ventana || ventana.isDestroyed()) return; ux = x; uy = y; ventana.webContents.send('tele:entra', { t: 'raton', x, y }); }, 16); };
    /** Por dónde va el puntero dentro de la imagen de la tele, contando las bandas de una pantalla que no es 16:9. Solo cuando se mueve */
    const mandaPuntero = (que, i, { marco, forma }) => {
      clearInterval(puntero); puntero = null; if (!quierePuntero || que === LLENA || !marco) return;
      const n = que * 100 + i, an = Math.min(1, forma * 9 / 16), al = Math.min(1, 16 / 9 / forma); let ux = null, uy = null;
      puntero = setInterval(() => {
        const p = screen.getCursorScreenPoint(); if (p.x === ux && p.y === uy) return; const era = ux; ux = p.x; uy = p.y; if (era === null) return; // el primero solo dice dónde está
        const x = (p.x - marco.x) / marco.width, y = (p.y - marco.y) / marco.height, dentro = x >= 0 && y >= 0 && x < 1 && y < 1;
        c.manda({ t: 'pantalla', pantalla: dentro ? conPuntero(n, (1 - an) / 2 + x * an, (1 - al) / 2 + y * al) : sinPuntero(n), forma });
      }, 8);
    };
    const ventanaSale = () => { sigueRaton(null); clearInterval(puntero); puntero = null; if (ventana && !ventana.isDestroyed()) ventana.destroy(); ventana = null; ipcMain.removeListener('tele:sale', deVentana); if (abiertas.get(clave)?.yo === c) { abiertas.delete(clave); vigila(); } if (!abiertas.size) unica.suelta(5000); };
    const acaba = (por) => { if (fin) return; ventanaSale(); c.manda({ t: 'fin', por }); c.corta(); };
    const no = (por) => c.manda({ t: 'no', por });

    /** La ventana oculta manda su oferta; aquí se firma. Los nombres .local que inventa Chromium se cambian por la IP real */
    const deVentana = (e, m) => {
      if (!ventana || ventana.isDestroyed() || e.sender !== ventana.webContents) return;
      if (m.t === 'oferta') { const sdp = String(m.sdp).replace(/[\w-]+\.local\b/g, c.propia); c.manda({ t: 'oferta', sdp, pantallas: m.pantallas, pantalla: m.pantalla, forma: m.forma, sonido: !!m.sonido, m: firma(tele.llave, 'oferta', suyo, mio, sdp) }); }
      if (m.t === 'dato') anota({ quedo: unica.puesta, ...m.dato });
      if (m.t === 'pantalla') c.manda({ t: 'pantalla', pantalla: m.pantalla, forma: m.forma });
      if (m.t === 'conectada' && ahora.lista) c.manda({ t: 'pantalla', pantalla: ahora.que * 100 + ahora.i + SABE, forma: ahora.lista[ahora.i].forma });
      if (m.t === 'mal') { console.error('[tele]', m.error); no(/denied|permission/i.test(m.error) ? 'permiso' : 'captura'); ventanaSale(); }
    };

    let ahora = {}; // qué se está mandando: { que, i, lista }
    async function empieza(m) {
      if (MAC && systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
        d.mostrarIndicador('La tele necesita el permiso de Grabación de pantalla', 'error', 6000);
        shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
        return no('permiso');
      }
      ventanaSale(); sale(clave); tamano = TAMANOS[m.calidad] || TAMANOS.hd; quierePuntero = false;
      const { que, i, lista } = ahora = await vista(m.pantalla, tamano);
      if (fin) { if (!abiertas.size) unica.suelta(0); return; }
      if (!lista.length) return no('captura');
      // Si ninguna pantalla llega a 4K, mandarla ampliada a 4K cuesta cuatro veces más y no se ve mejor
      const [ancho, alto] = que >= 2 && que <= 4 && unica.puesta && unica.puesta[1] <= 1080 ? TAMANOS.hd : tamano;
      ventana = new BrowserWindow({ width: 320, height: 200, show: false, skipTaskbar: true, webPreferences: { preload: path.join(__dirname, 'tele-puente.js'), backgroundThrottling: false } });
      ipcMain.on('tele:sale', deVentana);
      ventana.webContents.on('render-process-gone', () => acaba('captura'));
      abiertas.set(clave, { yo: c, nombre: tele.nombre, fin: acaba }); vigila();
      const w = ventana;
      await w.loadFile(path.join(d.ui, 'tele.html')).catch(() => {});
      if (!w.isDestroyed()) w.webContents.send('tele:entra', { t: 'empieza', ...paraVentana(que, i, lista), ancho, alto, sonido: !MAC }); // el Mac pide un permiso que la app instalada no declara: sin él, macOS la cerraría
      sigueRaton(que === LLENA && lista[i].marco);
      if (!unica.puesta) d.mostrarIndicador(`Tu pantalla se ve en ${tele.nombre}`, 'ok', 3000);
    }
    const paraVentana = (que, i, lista) => ({ fuente: lista[i].id, forma: lista[i].forma, llena: que === LLENA, cuantas: lista.length, pantalla: que * 100 + i });
    /** Otra pantalla u otra vista, sin cortar la conexión */
    async function cambia(n) {
      if (n >= PUNTERO) { quierePuntero = n === PUNTERO; return ahora.lista && mandaPuntero(ahora.que, ahora.i, ahora.lista[ahora.i]); }
      const mio2 = ++turno, { que, i, lista } = await vista(n, tamano); if (fin || mio2 !== turno || !ventana || ventana.isDestroyed() || !lista.length) return; ahora = { que, i, lista };
      ventana.webContents.send('tele:entra', { t: 'pantalla', ...paraVentana(que, i, lista) }); sigueRaton(que === LLENA && lista[i].marco); mandaPuntero(que, i, lista[i]);
    }

    async function mensaje(m) {
      visto = Date.now();
      if (!m || fin) return;
      if (m.t === 'late') return c.manda({ t: 'late' });
      if (m.t === 'hola' && !quien) {
        if (typeof m.id !== 'string' || !/^[\w-]{8,64}$/.test(m.id) || typeof m.n !== 'string' || !/^[0-9a-f]{32}$/.test(m.n)) return c.corta();
        clearTimeout(puerta); suyo = m.n; clave = m.id; quien = { id: m.id, nombre: String(m.nombre || 'Tele').replace(/[\u0000-\u001f]/g, ' ').slice(0, 40) };
        tele = cfg.teles.find((x) => x.id === m.id) || null;
        return c.manda({ t: 'hola', v: 1, id: cfg.consolaId, nombre: d.nombre(), n: mio, conocida: !!tele });
      }
      if (!quien) return c.corta();
      if (m.t === 'vincula' && !pidiendo) {
        if ((vetadas.get(c.ip) || 0) > Date.now()) return no('rechazada');
        pidiendo = true;
        const r = await pidePermiso(quien.nombre, codigo(suyo, mio));
        pidiendo = false;
        if (r === 'no') vetadas.set(c.ip, Date.now() + 30000);
        if (fin) return;
        if (r !== 'si') return no({ no: 'rechazada', caduca: 'caduca', ocupado: 'ocupado' }[r]);
        tele = { ...quien, llave: crypto.randomBytes(32).toString('hex'), desde: new Date().toISOString() };
        cfg.teles = [...cfg.teles.filter((x) => x.id !== quien.id), tele]; d.guardarConfig(); d.cambia?.();
        return c.manda({ t: 'llave', llave: tele.llave });
      }
      if (!tele) return no('llave');
      if (m.t === 'ver') { if (!igual(m.m, firma(tele.llave, 'ver', suyo, mio, m.calidad, m.pantalla))) return no('llave'); return empieza(m); }
      if (m.t === 'respuesta' && ventana) { if (!igual(m.m, firma(tele.llave, 'respuesta', suyo, mio, m.sdp))) return no('llave'); return ventana.webContents.send('tele:entra', { t: 'respuesta', sdp: String(m.sdp).replace(/[\w-]+\.local\b/g, c.ip) }); }
      if (m.t === 'pantalla' && ventana) { if (!igual(m.m, firma(tele.llave, 'pantalla', suyo, mio, m.pantalla))) return no('llave'); return cambia(m.pantalla); }
    }
    return { mensaje: (m) => { mensaje(m).catch((e) => console.error('[tele]', e)); }, cerrado: () => { fin = true; clearInterval(pulso); clearTimeout(puerta); if (pidiendo) pidePermiso.cierra?.(); ventanaSale(); } };
  }

  /** Lo que sale en la bandeja: cortar lo que se está viendo y olvidar una tele */
  function menu() {
    const r = unica.puesta ? [{ label: 'Volver a mis pantallas', click: () => { for (const id of [...abiertas.keys()]) sale(id); unica.quita().catch(() => {}); } }] : [];
    r.push(...[...abiertas].map(([id, v]) => ({ label: `Dejar de mostrar en ${v.nombre}`, click: () => sale(id) })));
    if (cfg.teles.length) r.push({ label: 'Teles permitidas', submenu: cfg.teles.map((t) => ({ label: `Olvidar ${t.nombre}`, click: () => { sale(t.id); cfg.teles = cfg.teles.filter((x) => x.id !== t.id); d.guardarConfig(); d.cambia?.(); } })) });
    return r;
  }
  return { conecta, menu };
}

module.exports = { crear, firma, codigo };
