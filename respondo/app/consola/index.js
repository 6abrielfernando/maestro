// La Consola: el iPad o el iPhone como extensión del ordenador.
// Dictar con Handy a distancia, Respondo, órdenes por voz e ideas al segundo cerebro.
const { BrowserWindow, ipcMain, clipboard, screen, app, dialog } = require('electron');
// En las versiones nuevas de Electron, readText puede devolver una promesa: siempre texto, y nunca un fallo
const leerPorta = async () => { try { return String((await clipboard.readText()) ?? ''); } catch { return ''; } };
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const servidor = require('./servidor');
const teclas = require('./teclas');
const sistema = require('./sistema');
const tailscale = require('./tailscale');
const ordenes = require('./ordenes');
const puntero = require('./puntero');
const tele = require('./tele');

const MAC = process.platform === 'darwin';

function iniciar(d) {
  // d: { cfg, guardarConfig, generar, leerClave, mostrarIndicador, preload, ui }
  const { cfg } = d;
  if (!Array.isArray(cfg.aparatos)) cfg.aparatos = [];
  // Identidad fija de este ordenador: la dirección IP puede cambiar al reiniciar, esto no
  if (!cfg.consolaId) { cfg.consolaId = crypto.randomBytes(8).toString('hex'); d.guardarConfig(); }
  const pendientes = new Map();     // id → plan por confirmar
  let ultimosArchivos = [];
  let atajoAbajo = false;           // si el atajo de dictado está pulsado ahora mismo
  /** Suelta solo lo que se pulsó: un «soltar» suelto de Ctrl+Espacio le llega a la app de delante como un espacio, y un vídeo se para o arranca */
  const atajo = async (abajo) => { if (!abajo && !atajoAbajo) return; atajoAbajo = abajo; await teclas.tecla(cfg.atajoDictado, abajo); };
  let dictando = null;              // temporizador de seguridad mientras se mantiene el dictado
  let alFrente = '';

  // ---------------- escuchar con Handy (texto para órdenes, ideas e instrucciones) ----------------
  let vEscucha = null, textoEscucha = '', ultimoCambio = 0, appPrevia = '', portaAntes = '';
  ipcMain.on('escucha:texto', (_e, t) => { textoEscucha = String(t || ''); ultimoCambio = Date.now(); });
  function ventanaEscucha() {
    if (vEscucha && !vEscucha.isDestroyed()) return vEscucha;
    vEscucha = new BrowserWindow({
      width: 520, height: 130, frame: false, transparent: true, resizable: false, skipTaskbar: true,
      alwaysOnTop: true, show: false, hasShadow: false, webPreferences: { preload: d.preload },
    });
    vEscucha.setAlwaysOnTop(true, 'pop-up-menu');
    vEscucha.loadFile(path.join(d.ui, 'escucha.html'));
    return vEscucha;
  }
  async function empezarEscucha(titulo) {
    appPrevia = await sistema.appAlFrente();
    const v = ventanaEscucha();
    const dsp = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    v.setPosition(Math.round(dsp.x + (dsp.width - 520) / 2), dsp.y + 40);
    textoEscucha = ''; ultimoCambio = 0; portaAntes = await leerPorta();
    v.webContents.send('escucha', { titulo });
    if (MAC) app.focus({ steal: true });
    v.show(); v.focus(); v.webContents.focus();
    // Esperar a que la ventana tenga el foco de verdad (si no, Handy escribiría en otra app)
    for (let i = 0; i < 15 && !v.isFocused(); i++) { await new Promise((r) => setTimeout(r, 40)); if (MAC) app.focus({ steal: true }); v.focus(); }
    await new Promise((r) => setTimeout(r, 120));
    await atajo(true);
  }
  async function terminarEscucha() {
    await atajo(false);
    // Handy transcribe al soltar: esperamos a que el texto deje de cambiar
    const inicio = Date.now();
    for (;;) {
      await new Promise((r) => setTimeout(r, 150));
      const quieto = textoEscucha.trim() && Date.now() - ultimoCambio > 900;
      let porta = false;
      if (!textoEscucha.trim() && Date.now() - inicio > 2500) { const p = await leerPorta(); porta = !!p.trim() && p !== portaAntes; }
      if (quieto || (porta && Date.now() - inicio > 4000) || Date.now() - inicio > 20000) break;
    }
    let texto = textoEscucha.trim();
    // Plan B: si Handy no pudo escribir en la ventana, su texto suele quedar en el portapapeles
    if (!texto) { const p = (await leerPorta()).trim(); if (p && p !== portaAntes.trim()) texto = p; }
    if (vEscucha && !vEscucha.isDestroyed()) vEscucha.hide();
    if (appPrevia) await sistema.activarApp(appPrevia).catch(() => {});
    await new Promise((r) => setTimeout(r, 250));
    if (!texto) throw new Error('No llegó texto de Handy. ¿Está abierto y con el atajo ' + cfg.atajoDictado + '?');
    return texto;
  }

  // ---------------- ideas al segundo cerebro ----------------
  function carpetaIdeas() {
    if (cfg.carpetaIdeas && fs.existsSync(cfg.carpetaIdeas)) return cfg.carpetaIdeas;
    const c = [
      path.join(os.homedir(), '2Brain', 'RAW'), path.join(os.homedir(), 'Documents', '2Brain', 'RAW'),
      path.join(os.homedir(), 'Documentos', '2Brain', 'RAW'), path.join(os.homedir(), '2brain', 'RAW'),
      'D:\\Produciendo\\Gabriel Fernando Alvarez\\Programaciones mías\\2Brain\\RAW',
    ].find((p) => fs.existsSync(p));
    if (c) return c;
    const p = path.join(os.homedir(), 'Documents', 'Ideas (Respondo)');
    fs.mkdirSync(p, { recursive: true });
    return p;
  }
  function guardarIdea(texto) {
    const ahora = new Date();
    const dia = ahora.toLocaleDateString('sv-SE'); // AAAA-MM-DD en hora local
    const hora = ahora.toTimeString().slice(0, 5);
    const dir = carpetaIdeas();
    const f = path.join(dir, `${dia}-ideas-consola.md`);
    if (!fs.existsSync(f)) fs.writeFileSync(f, `# Ideas sueltas\nFecha: ${dia}\nFuente: dictado desde la Consola (${os.hostname().replace(/\.local$/, '')})\n\n`);
    fs.appendFileSync(f, `- ${hora} — ${texto.replace(/\s*\n\s*/g, ' ')}\n`);
    return { archivo: path.basename(f), carpeta: dir };
  }

  // ---------------- órdenes ----------------
  async function contexto() {
    return {
      sistema: MAC ? 'macOS' : 'Windows',
      alFrente: await sistema.appAlFrente(),
      abiertas: await sistema.appsAbiertas(),
      instaladas: sistema.appsInstaladas(),
      atajos: await sistema.atajosApple(),
      navegador: await sistema.navegadorPredeterminado(),
    };
  }
  const dudas = new Map(); // id → { texto, duda, antes } para poder contestar a una pregunta
  async function planear(texto, sigue) {
    const previa = sigue && dudas.get(sigue);
    const antes = previa ? [...previa.antes, { texto: previa.texto, duda: previa.duda }] : [];
    const plan = ordenes.revisar(await ordenes.interpretar({ texto, antes, clave: await d.leerClave(), modelo: cfg.modeloOrdenes || 'claude-haiku-5-5', contexto: await contexto(), url: process.env.RESPONDO_API_URL }));
    plan.texto = texto;
    if (plan.duda || !plan.pasos.length) {
      const id = crypto.randomBytes(6).toString('hex');
      const duda = plan.duda || 'No sé qué hacer con eso. ¿Me lo dices de otra forma?';
      dudas.set(id, { texto, duda, antes: antes.slice(-3) });
      setTimeout(() => dudas.delete(id), 10 * 60000);
      return { tipo: 'duda', id, texto, mensaje: duda, opciones: plan.opciones };
    }
    if (plan.confirmar) {
      const id = crypto.randomBytes(6).toString('hex');
      pendientes.set(id, plan);
      setTimeout(() => pendientes.delete(id), 5 * 60000);
      return { tipo: 'confirmar', id, texto, resumen: plan.resumen, pasos: plan.pasos };
    }
    return ejecutar(plan);
  }
  async function ejecutar(plan) {
    const hechos = [];
    let archivos = null;
    for (const p of plan.pasos) {
      switch (p.accion) {
        case 'abrir_app': await sistema.abrirApp(p.app); await espera(1200); break;
        case 'cerrar_app': await sistema.cerrarApp(p.app); break;
        case 'ocultar_app': await sistema.ocultarApp(p.app); break;
        case 'activar_app': await sistema.activarApp(p.app); await espera(400); break;
        case 'atajo': if (p.app) { await sistema.activarApp(p.app); await espera(400); } await teclas.pulsar(p.teclas); await espera(150); break;
        case 'escribir': await sistema.escribir(String(p.texto || ''), clipboard); break;
        case 'abrir_url': await sistema.abrirUrl(p.url); break;
        case 'ventana': await sistema.ventana(p.posicion); break;
        case 'volumen': await sistema.volumen(p.nivel); break;
        case 'atajo_apple': await sistema.atajoApple(p.nombre); break;
        case 'buscar_archivo': archivos = await sistema.buscarArchivos(String(p.consulta || '')); ultimosArchivos = archivos; break;
        case 'idea': guardarIdea(String(p.texto || plan.texto)); break;
        case 'respondo': d.generar(p.instruccion || null); break;
        case 'esperar': await espera(Math.min(10, Number(p.segundos) || 1) * 1000); break;
        default: continue;
      }
      hechos.push(p.accion);
    }
    if (archivos) return { tipo: 'archivos', texto: plan.texto, resumen: archivos.length ? `${archivos.length} resultados` : 'No encontré nada', archivos: archivos.map((r) => ({ ruta: r, nombre: path.basename(r), dir: path.dirname(r).replace(os.homedir(), '~') })) };
    return { tipo: 'hecho', texto: plan.texto, resumen: plan.resumen || 'Hecho' };
  }
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------------- acciones que llegan del iPad/iPhone ----------------
  async function procesarTexto(para, texto, sigue) {
    if (para === 'idea') { const r = guardarIdea(texto); return { tipo: 'idea', texto, resumen: `Guardada en ${r.archivo}` }; }
    if (para === 'instruccion') { const borrador = await d.generar(texto, { pegar: false, desdeConsola: true }); return { tipo: 'borrador', texto, borrador }; }
    return planear(texto, sigue);
  }

  async function accion(nombre, datos) {
    switch (nombre) {
      case 'hola': return { ok: true, version: (() => { try { return require('../package.json').version; } catch { return ''; } })(), equipo: srv.nombre(), id: cfg.consolaId, dirs: srv.direcciones(), remota: srv.remota(), sistema: MAC ? 'mac' : 'win', alFrente, atajoDictado: cfg.atajoDictado };
      case 'dictar': {
        const abajo = datos.estado === 'abajo';
        clearTimeout(dictando);
        if (abajo) dictando = setTimeout(() => atajo(false).catch(() => {}), 90000); // por si se pierde el «soltar»
        await atajo(abajo);
        return { ok: true };
      }
      case 'escuchar': {
        if (datos.estado === 'abajo') { await empezarEscucha({ orden: 'Orden', idea: 'Idea para 2brain', instruccion: 'Instrucción para Respondo' }[datos.para] || 'Escuchando'); return { ok: true }; }
        const texto = await terminarEscucha();
        return procesarTexto(datos.para, texto, datos.sigue);
      }
      case 'texto': return procesarTexto(datos.para, String(datos.texto || '').trim(), datos.sigue);
      case 'respondo': {
        if (datos.vista) return { tipo: 'borrador', borrador: await d.generar(datos.instruccion || null, { pegar: false, desdeConsola: true }) };
        d.generar(datos.instruccion || null);
        return { ok: true };
      }
      case 'pegar': await sistema.escribir(String(datos.texto || ''), clipboard); return { ok: true };
      case 'confirmar': {
        const plan = pendientes.get(String(datos.id));
        if (!plan) return { tipo: 'duda', mensaje: 'Esa orden ya caducó. Repítela.' };
        pendientes.delete(String(datos.id));
        return datos.si ? ejecutar(plan) : { tipo: 'cancelado', resumen: 'Cancelado' };
      }
      case 'abrir_archivo': {
        if (!ultimosArchivos.includes(datos.ruta)) return { tipo: 'duda', mensaje: 'Ese archivo no está en la última búsqueda.' };
        await sistema.abrirRuta(datos.ruta); return { ok: true };
      }
      case 'atajo': await teclas.pulsar(String(datos.teclas || '')); return { ok: true };
      default: return { error: 'Acción desconocida' };
    }
  }

  // ---------------- servidor ----------------
  const pantalla = tele.crear({ cfg, guardarConfig: d.guardarConfig, mostrarIndicador: d.mostrarIndicador, ui: d.ui, nombre: () => srv.nombre(), cambia: () => d.cambia?.() });
  const srv = servidor.crear({
    tele: pantalla.conecta,
    puerto: cfg.consolaPuerto,
    id: cfg.consolaId,
    tokens: () => cfg.aparatos.map((a) => a.t),
    // La lista va por nombre de aparato («iPad»): así la comparten Safari y la app de la pantalla de inicio, y sobrevive a volver a emparejar
    equiposDe: (t) => { const a = cfg.aparatos.find((x) => x.t === t); return (a && cfg.consolaEquipos?.[a.nombre]) || []; },
    guardarEquipos: (t, lista) => { const a = cfg.aparatos.find((x) => x.t === t); if (!a) return; cfg.consolaEquipos = { ...(cfg.consolaEquipos || {}), [a.nombre]: lista }; d.guardarConfig(); },
    // Puente con Studio: Studio deja puerto y clave en un archivo de la misma cuenta, y solo escucha en este ordenador
    studio: async (tipo, datos) => {
      const ruta = require('path').join(require('electron').app.getPath('appData'), 'Studio', 'puente.json');
      let pj; try { pj = JSON.parse(require('fs').readFileSync(ruta, 'utf8')); } catch { return { abierto: false }; }
      if (!Number.isInteger(pj.puerto) || typeof pj.clave !== 'string') return { abierto: false };
      try {
        const r = await fetch('http://127.0.0.1:' + pj.puerto, { method: 'POST', headers: { 'x-puente': pj.clave, 'content-type': 'application/json' }, body: JSON.stringify({ tipo, datos }), signal: AbortSignal.timeout(6000) });
        const j = await r.json().catch(() => ({})); return r.ok ? j : { abierto: tipo !== 'estado', error: j.error || 'Studio no responde.' };
      } catch { return { abierto: false }; }
    },
    nuevoToken: (t, nombre) => { cfg.aparatos.push({ t, nombre, desde: new Date().toISOString() }); d.guardarConfig(); d.mostrarIndicador(`Consola emparejada: ${nombre}`, 'ok', 3000); },
    accion,
    alConectar: () => srv.enviar('app', { alFrente }),
    // Trackpad y teclado
    mensaje: (m) => {
      switch (m.t) {
        case 'm': puntero.mover(Number(m.x) || 0, Number(m.y) || 0); break;
        case 'b': puntero.boton(m.b, !!m.d); break;
        case 'c': puntero.clic(m.b === 'r' ? 'r' : 'l', Math.min(3, Number(m.n) || 1)); break;
        case 'w': puntero.rueda(Number(m.y) || 0, Number(m.x) || 0); break;
        case 'k': puntero.texto(String(m.s || '').slice(0, 500)); break;
        case 'd': puntero.borrar(Number(m.n) || 1); break;
        case 'a': puntero.tecla(String(m.k || '')).catch(() => {}); break;
        case 'p': punteroVisible(!!m.on); break;
        case 'g': if (m.g === 'launchpad') (MAC ? sistema.abrirApp('Launchpad') : puntero.tecla('Command')).catch(() => {}); break;
      }
    },
    wsCerrado: () => { puntero.soltarTodo(); punteroVisible(false); },
  });
  // ---------- Puntero propio ----------
  // Algunas pantallas remotas (las de Meta Quest, por ejemplo) no dibujan el puntero de Windows cuando
  // el ratón es simulado. Respondo dibuja el suyo en una ventanita transparente que sigue al ratón:
  // al formar parte de la imagen de la pantalla, se ve en cualquier visor.
  let vPuntero = null, tPuntero = null, ultimoP = '';
  const SVG_PUNTERO = encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="21" viewBox="0 0 24 32"><path d="M2 2 L2 26 L8 20 L12 30 L16 28 L12 18 L21 18 Z" fill="#fff" stroke="#000" stroke-width="1.6" stroke-linejoin="round"/></svg>');
  function punteroVisible(on) {
    if (!on) { clearInterval(tPuntero); tPuntero = null; if (vPuntero && !vPuntero.isDestroyed()) vPuntero.destroy(); vPuntero = null; ultimoP = ''; return; }
    if (vPuntero && !vPuntero.isDestroyed()) return;
    vPuntero = new BrowserWindow({ width: 16, height: 21, frame: false, transparent: true, resizable: false, movable: false, focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false, webPreferences: { sandbox: true } });
    vPuntero.setAlwaysOnTop(true, 'screen-saver');
    vPuntero.setIgnoreMouseEvents(true);
    try { vPuntero.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch {}
    const html = `<html><body style="margin:0;background:transparent;overflow:hidden"><img src="data:image/svg+xml,${SVG_PUNTERO}" style="display:block"></body></html>`;
    vPuntero.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    vPuntero.once('ready-to-show', () => vPuntero && !vPuntero.isDestroyed() && vPuntero.showInactive());
    tPuntero = setInterval(() => {
      if (!vPuntero || vPuntero.isDestroyed()) return;
      const p = screen.getCursorScreenPoint(), k = p.x + ',' + p.y;
      if (k !== ultimoP) { ultimoP = k; vPuntero.setPosition(p.x - 1, p.y - 1); if (!vPuntero.isVisible()) vPuntero.showInactive(); vPuntero.moveTop(); }
    }, 16);
  }

  if (process.env.RESPONDO_PRUEBA_CONSOLA) setTimeout(() => console.log('[consola] codigo', srv.nuevoCodigo()), 500);
  // Arranque con reintentos: tras una actualización, el Respondo anterior puede tardar unos segundos en soltar el puerto.
  const est = { activo: false, error: '', intentos: 0 };
  const arrancar = () => srv.arrancar().then(() => { est.activo = true; est.error = ''; }, (e) => {
    est.activo = false; est.intentos++; est.error = e.code === 'EADDRINUSE' ? `El puerto ${cfg.consolaPuerto} está ocupado por otro programa (¿otro Respondo abierto?).` : (e.message || String(e));
    if (est.intentos === 1) d.mostrarIndicador(`Consola: el puerto ${cfg.consolaPuerto} está ocupado. Reintentando…`, 'error', 5000);
    if (est.intentos < 40) setTimeout(arrancar, 3000);
  });
  arrancar();

  // App al frente → la Consola cambia de botones (fase 2)
  // Nunca se lanza una consulta si la anterior no ha terminado: con el sistema ocupado (instalaciones, aviso de
  // permisos de Windows) se acumulaban decenas de procesos y Respondo se quedaba colgado.
  let mirando = false;
  setInterval(async () => {
    if (mirando || !srv.hayClientes()) return;
    mirando = true;
    try {
      const a = await sistema.appAlFrente();
      if (a && a !== alFrente && a !== 'Respondo' && a !== 'Electron') { alFrente = a; srv.enviar('app', { alFrente }); }
    } catch {} finally { mirando = false; }
  }, 1500);

  // ---------------- ventana «Conectar iPad o iPhone» ----------------
  let vConectar = null;
  ipcMain.handle('consola:datos', async () => ({
    codigo: srv.nuevoCodigo(), fijo: await srv.comprobarNombre(), direcciones: srv.direcciones(),
    aparatos: cfg.aparatos.map((a) => ({ nombre: a.nombre, desde: a.desde, id: a.t.slice(0, 8) })),
  }));
  // Acceso remoto con Tailscale
  let remota = '';
  const refrescarRemota = async () => { const e = await tailscale.estado(cfg.consolaPuerto); remota = e.activo ? e.base : ''; srv.ponerRemota(remota); return e; };
  ipcMain.handle('consola:remoto', async () => refrescarRemota());
  ipcMain.handle('consola:abrirTailscale', (_e, url) => { if (/^https:\/\/(login\.tailscale\.com|tailscale\.com)\//.test(String(url))) require('electron').shell.openExternal(url); });
  ipcMain.handle('consola:remotoActivar', async () => {
    const r = await tailscale.activar(cfg.consolaPuerto);
    if (r.ok) { cfg.consolaRemota = true; d.guardarConfig(); }
    return { ...r, estado: await refrescarRemota() };
  });
  ipcMain.handle('consola:remotoDesactivar', async () => { await tailscale.desactivar(); cfg.consolaRemota = false; d.guardarConfig(); return refrescarRemota(); });
  // Al arrancar: si se había activado, se comprueba y se vuelve a publicar si hiciera falta
  setTimeout(async () => {
    try {
      const e = await refrescarRemota();
      if (cfg.consolaRemota && e.conectado && !e.activo) { const r = await tailscale.activar(cfg.consolaPuerto); if (r.ok) await refrescarRemota(); }
    } catch {}
  }, 4000);
  ipcMain.handle('consola:olvidar', (_e, id) => { cfg.aparatos = cfg.aparatos.filter((a) => !a.t.startsWith(id)); d.guardarConfig(); return true; });
  ipcMain.handle('consola:carpeta', async () => {
    const r = await dialog.showOpenDialog({ title: 'Carpeta para las ideas (2brain/RAW)', properties: ['openDirectory', 'createDirectory'], defaultPath: carpetaIdeas() });
    if (!r.canceled && r.filePaths[0]) { cfg.carpetaIdeas = r.filePaths[0]; d.guardarConfig(); }
    return carpetaIdeas();
  });
  function abrirConectar() {
    if (vConectar && !vConectar.isDestroyed()) { vConectar.focus(); return; }
    vConectar = new BrowserWindow({ width: 460, height: 860, title: 'Consola · Conectar', resizable: false, webPreferences: { preload: d.preload } });
    vConectar.setMenu?.(null);
    vConectar.loadFile(path.join(d.ui, 'consola-conectar.html'));
    if (MAC) app.focus({ steal: true });
  }

  return { abrirConectar, carpetaIdeas, accion, tele: pantalla, estado: () => ({ ...est, puerto: cfg.consolaPuerto }) };
}

module.exports = { iniciar };
