// La pantalla de este ordenador en LifeHub TV, por la red de casa y sin pasar por internet.
// La tele se conecta a /api/tv. La primera vez hay que permitirla aquí; después se reconocen con una llave que
// cada una guarda y que firma cada mensaje. La imagen va directa por WebRTC, cifrada, desde una ventana oculta.
const { BrowserWindow, desktopCapturer, screen, ipcMain, powerSaveBlocker, systemPreferences, shell } = require('electron');
const path = require('path');
const crypto = require('crypto');

const MAC = process.platform === 'darwin';
const firma = (llave, ...p) => crypto.createHmac('sha256', llave).update(p.join('|')).digest('hex');
const igual = (a, b) => typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** El mismo número sale en la tele y aquí: así se sabe quién pide permiso */
const codigo = (a, b) => String(parseInt(crypto.createHash('sha256').update(`${a}|${b}`).digest('hex').slice(0, 8), 16) % 10000).padStart(4, '0');
const TAMANOS = { hd: [1920, 1080], '4k': [3840, 2160] };

function crear(d) {
  // d: { cfg, guardarConfig, mostrarIndicador, ui, nombre, cambia }
  const { cfg } = d;
  if (!Array.isArray(cfg.teles)) cfg.teles = [];
  const abiertas = new Map(), vetadas = new Map(); // las que miran ahora; las que rechazaste hace poco
  let permiso = null, despierto = null;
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
    for (const x of f) { const p = todas.find((y) => String(y.id) === String(x.display_id)) || screen.getPrimaryDisplay(); x.forma = p.size.width / p.size.height; }
    return f.sort((a, b) => (String(b.display_id) === prim) - (String(a.display_id) === prim));
  }

  /** Una tele conectada. Devuelve qué hacer con sus mensajes */
  function conecta(c) {
    // c: { ip, propia, manda, corta }
    const mio = crypto.randomBytes(16).toString('hex');
    let suyo = '', quien = null, tele = null, ventana = null, fin = false, visto = Date.now(), pidiendo = false, clave = '';
    const pulso = setInterval(() => { if (Date.now() - visto > 15000) c.corta(); }, 5000);
    const puerta = setTimeout(() => { if (!quien) c.corta(); }, 5000);

    const ventanaSale = () => { if (ventana && !ventana.isDestroyed()) ventana.destroy(); ventana = null; ipcMain.removeListener('tele:sale', deVentana); if (abiertas.get(clave)?.yo === c) { abiertas.delete(clave); vigila(); } };
    const acaba = (por) => { if (fin) return; ventanaSale(); c.manda({ t: 'fin', por }); c.corta(); };
    const no = (por) => c.manda({ t: 'no', por });

    /** La ventana oculta manda su oferta; aquí se firma. Los nombres .local que inventa Chromium se cambian por la IP real */
    const deVentana = (e, m) => {
      if (!ventana || ventana.isDestroyed() || e.sender !== ventana.webContents) return;
      if (m.t === 'oferta') { const sdp = String(m.sdp).replace(/[\w-]+\.local\b/g, c.propia); c.manda({ t: 'oferta', sdp, pantallas: m.pantallas, pantalla: m.pantalla, forma: m.forma, sonido: !!m.sonido, m: firma(tele.llave, 'oferta', suyo, mio, sdp) }); }
      if (m.t === 'pantalla') c.manda({ t: 'pantalla', pantalla: m.pantalla, forma: m.forma });
      if (m.t === 'mal') { console.error('[tele]', m.error); no(/denied|permission/i.test(m.error) ? 'permiso' : 'captura'); ventanaSale(); }
    };

    async function empieza(m) {
      if (MAC && systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
        d.mostrarIndicador('La tele necesita el permiso de Grabación de pantalla', 'error', 6000);
        shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
        return no('permiso');
      }
      ventanaSale(); sale(clave);
      const lista = await pantallas().catch(() => []);
      if (fin) return;
      if (!lista.length) return no('captura');
      const i = Math.min(Math.max(0, m.pantalla | 0), lista.length - 1), [ancho, alto] = TAMANOS[m.calidad] || TAMANOS.hd;
      ventana = new BrowserWindow({ width: 320, height: 200, show: false, skipTaskbar: true, webPreferences: { preload: path.join(__dirname, 'tele-puente.js'), backgroundThrottling: false } });
      ipcMain.on('tele:sale', deVentana);
      ventana.webContents.on('render-process-gone', () => acaba('captura'));
      abiertas.set(clave, { yo: c, nombre: tele.nombre, fin: acaba }); vigila();
      const w = ventana;
      await w.loadFile(path.join(d.ui, 'tele.html')).catch(() => {});
      if (!w.isDestroyed()) w.webContents.send('tele:entra', { t: 'empieza', fuentes: lista.map((x) => x.id), formas: lista.map((x) => x.forma), pantalla: i, ancho, alto, sonido: !MAC }); // el Mac pide un permiso que la app instalada no declara: sin él, macOS la cerraría
      d.mostrarIndicador(`Tu pantalla se ve en ${tele.nombre}`, 'ok', 3000);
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
      if (m.t === 'pantalla' && ventana) { if (!igual(m.m, firma(tele.llave, 'pantalla', suyo, mio, m.pantalla))) return no('llave'); return ventana.webContents.send('tele:entra', { t: 'pantalla', pantalla: m.pantalla | 0 }); }
    }
    return { mensaje: (m) => { mensaje(m).catch((e) => console.error('[tele]', e)); }, cerrado: () => { fin = true; clearInterval(pulso); clearTimeout(puerta); if (pidiendo) pidePermiso.cierra?.(); ventanaSale(); } };
  }

  /** Lo que sale en la bandeja: cortar lo que se está viendo y olvidar una tele */
  function menu() {
    const r = [...abiertas].map(([id, v]) => ({ label: `Dejar de mostrar en ${v.nombre}`, click: () => sale(id) }));
    if (cfg.teles.length) r.push({ label: 'Teles permitidas', submenu: cfg.teles.map((t) => ({ label: `Olvidar ${t.nombre}`, click: () => { sale(t.id); cfg.teles = cfg.teles.filter((x) => x.id !== t.id); d.guardarConfig(); d.cambia?.(); } })) });
    return r;
  }
  return { conecta, menu };
}

module.exports = { crear, firma, codigo };
