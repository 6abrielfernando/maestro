// Proyectos completos en la nube: subir desde un ordenador y abrir en otro, con el audio original intacto.
// En el almacén, dentro de la carpeta de la cuenta:
//   _proyectos/<id>/manifiesto.json          la versión actual: qué archivos tiene el proyecto y de qué trozos se compone cada uno
//   _proyectos/<id>/versiones/<fecha>.json   las anteriores (se guardan las 3 últimas)
//   _proyectos/<id>/trozos/<sha1>.flac|json  el contenido, en trozos de unos 4 MB con el nombre de su contenido: solo sube lo que cambió
// Nada se pisa sin red: al abrir, un archivo local distinto se aparta en audio/_anterior; si hay cambios sin subir, se descarga como copia aparte.
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), { Worker } = require('worker_threads');
const RAIZ_NUBE = '_proyectos', TROZO = 4 * 1048576, GUARDADAS = 3, A_LA_VEZ = 5, GRANDE = +process.env.ESTUDIO_NUBE_GRANDE || 1073741824;
const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');
/** Huella de lo que importa del proyecto. No cuentan la vista, los localizadores ni en qué archivo está cada plugin: cambian solos al abrir o cerrar. */
const huella = (P) => { const { vista, loc, nube, metronomo, ...x } = P; return sha1(JSON.stringify(x, (k, v) => (k === 'id' && typeof v === 'string' ? v.replace(/^([^-]+-.*-)[0-9a-f]+(-[0-9a-f]+)$/i, '$1*$2') : v))); };
const esId = (x) => typeof x === 'string' && /^[\w-]{20,60}$/.test(x);

/** Hilos que comprimen y descomprimen. Se cierran solos al terminar. */
function hilos() {
  const n = Math.max(1, Math.min(4, os.cpus().length - 1)), libres = [], cola = [], vivos = [], pend = new Map(); let sig = 0;
  const dar = () => { while (cola.length && (libres.length || vivos.length < n)) { let w = libres.pop(); if (!w) { w = new Worker(path.join(__dirname, 'nube-flac.js')); vivos.push(w); w.on('message', (m) => { libres.push(w); const p = pend.get(m.id); pend.delete(m.id); m.error ? p.no(new Error(m.error)) : p.ok(m.r); dar(); }); w.on('error', (e) => { for (const p of pend.values()) p.no(e); pend.clear(); }); } const t = cola.shift(); pend.set(t.m.id, t); w.postMessage(t.m); } };
  return { pide: (m) => new Promise((ok, no) => { cola.push({ m: { ...m, id: ++sig }, ok, no }); dar(); }), cerrar: () => { for (const w of vivos) w.terminate(); } };
}
/** Ejecuta fn sobre cada elemento, varios a la vez. Al primer fallo, para. */
async function varios(lista, n, fn) { let i = 0, falla = null; await Promise.all(Array.from({ length: Math.min(n, lista.length) }, async () => { while (i < lista.length && !falla) { const x = lista[i++]; try { await fn(x); } catch (e) { falla ||= e; } } })); if (falla) throw falla; }

/** Un WAV de 16 o 24 bits se parte por muestras y se comprime como audio. Lo demás viaja tal cual. */
function formaDe(ruta, bytes) {
  const f = fs.openSync(ruta, 'r');
  try {
    const c = Buffer.alloc(Math.min(bytes, 65536)); fs.readSync(f, c, 0, c.length, 0); if (c.length < 44 || c.toString('latin1', 0, 4) !== 'RIFF' || c.toString('latin1', 8, 12) !== 'WAVE') return null;
    let p = 12, fmt = 0; while (p + 8 <= c.length) {
      const id = c.toString('latin1', p, p + 4), n = c.readUInt32LE(p + 4); if (id === 'fmt ') fmt = p + 8;
      if (id === 'data') {
        if (!fmt || fmt + 16 > c.length) return null; let tipo = c.readUInt16LE(fmt); const canales = c.readUInt16LE(fmt + 2), sr = c.readUInt32LE(fmt + 4), bits = c.readUInt16LE(fmt + 14); if (tipo === 0xfffe && fmt + 26 <= c.length) tipo = c.readUInt16LE(fmt + 24);
        const paso = canales * bits / 8, ini = p + 8, largo = Math.floor(Math.min(n, bytes - ini) / paso) * paso, cola = bytes - ini - largo;
        if (tipo !== 1 || (bits !== 16 && bits !== 24) || canales < 1 || canales > 2 || !largo || cola > 65536) return null;
        const fin = Buffer.alloc(cola); if (cola) fs.readSync(f, fin, 0, cola, ini + largo);
        return { ini, largo, cola: fin, cab: c.subarray(0, ini), pcm: { canales, bits, sr }, tam: Math.floor(TROZO / (paso * 4096)) * paso * 4096 };
      }
      p += 8 + n + (n & 1);
    }
    return null;
  } finally { fs.closeSync(f); }
}

module.exports = function nubeProyectos({ op, enviar, RAIZ, datosUsuario, limpiar, libre, recordar }) {
  const RUTA = path.join(datosUsuario, 'nube-proyectos.json'); let cancelado = false, ocupado = false;
  const leerEstado = () => { try { const e = JSON.parse(fs.readFileSync(RUTA, 'utf8')); return { proy: e.proy || {}, sumas: e.sumas || {} }; } catch { return { proy: {}, sumas: {} }; } };
  const guardarEstado = (e) => { for (const k of Object.keys(e.sumas)) if (!fs.existsSync(k)) delete e.sumas[k]; const t = RUTA + '.tmp'; fs.writeFileSync(t, JSON.stringify(e)); fs.renameSync(t, RUTA); };
  const leeJson = async (ruta) => { const r = await op({ op: 'leer', ruta }); if (!r.datos) return null; try { return JSON.parse(Buffer.from(r.datos).toString('utf8')); } catch { return null; } };
  const base = (id) => { if (!esId(id)) throw new Error('Proyecto no válido.'); return RAIZ_NUBE + '/' + id; };
  const manifiesto = async (id) => { const m = await leeJson(base(id) + '/manifiesto.json'); if (m && m.v !== 1) throw new Error('Ese proyecto se subió con un Studio más nuevo. Actualiza Studio en este ordenador.'); return m; };
  const listar = async (ruta) => (await op({ op: 'listar', ruta })).lista;
  const sigue = () => { if (cancelado) { const e = new Error('Cancelado.'); e.cancelado = true; throw e; } };
  const equipo = os.hostname().replace(/\.(local|lan|home)$/i, '');
  const proyDe = (archivo) => { try { return JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch { return null; } };
  const mismo = (a, b) => { const n = (x) => { const r = path.resolve(x); return process.platform === 'win32' ? r.toLowerCase() : r; }; return !!a && !!b && n(a) === n(b); };
  /** ¿La versión de la nube salió de este mismo archivo? Entonces lo que hay aquí es eso o algo posterior, diga lo que diga el número anotado en el proyecto.
      est.proy[id].v guarda las últimas versiones que este ordenador publicó o trajo. En las libretas de antes no está: vale que la subiera este mismo ordenador. */
  const nuestra = (est, id, archivo, m) => { const r = est.proy[id]; return !!m && !!r && mismo(r.archivo, archivo) && (r.v ? r.v.includes(m.version) : m.equipo === equipo); };
  const deAqui = (archivo, cambiado) => { try { return { guardado: fs.statSync(archivo).mtime.toISOString(), cambiado: !!cambiado }; } catch { return null; } };
  /** Cambia un archivo de golpe. En Windows, el antivirus o un sincronizador pueden tenerlo ocupado un instante: se insiste. */
  async function colocar(archivo, datos) { const t = archivo + '.tmp'; fs.writeFileSync(t, datos); for (let i = 0; ; i++) try { return fs.renameSync(t, archivo); } catch (e) { if (i >= 8 || !/EPERM|EBUSY|EACCES/.test(e.code)) throw e; await new Promise((r) => setTimeout(r, 60 * (i + 1))); } }
  const nombreT = (t, sha) => sha + (t === 'f' ? '.flac' : '.json');

  /** Descripción de un archivo: { n, b, t:'f'|'r', cab, cola, lp, pcm, z:[sha…] }. Si no cambió desde la última vez, sale de la libreta. */
  async function describir(H, ruta, nombre, sumas, alSumar) {
    const s = fs.statSync(ruta), ya = sumas[ruta]; if (ya && ya.b === s.size && ya.m === s.mtimeMs) { alSumar?.(s.size); return { ...ya.d, n: nombre }; }
    const f = formaDe(ruta, s.size), d = f ? { b: s.size, t: 'f', cab: f.cab.toString('base64'), cola: f.cola.toString('base64'), lp: f.tam, pcm: f.pcm, z: [] } : { b: s.size, t: 'r', lp: TROZO, z: [] };
    const ini = f ? f.ini : 0, largo = f ? f.largo : s.size, partes = Array.from({ length: Math.ceil(largo / d.lp) }, (_, i) => i);
    await varios(partes, 4, async (i) => { sigue(); const n = Math.min(d.lp, largo - i * d.lp); d.z[i] = (await H.pide({ op: 'leer', soloSha: true, ruta, desde: ini + i * d.lp, n })).sha; alSumar?.(n); });
    sumas[ruta] = { b: s.size, m: s.mtimeMs, d }; return { ...d, n: nombre };
  }
  const iguales = (a, b) => a.b === b.b && a.t === b.t && (a.cab || '') === (b.cab || '') && (a.cola || '') === (b.cola || '') && a.z.join() === b.z.join();
  /** Archivos de audio que el proyecto nombra en cualquier sitio: eventos, capas, pads, pistas congeladas… Los procesados se rehacen solos. */
  function usados(P, dir) {
    const d = path.join(dir, 'audio'), hay = new Map(); for (const f of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) if (f.isFile() && !/^(\.|_proc-)/.test(f.name)) hay.set(f.name.normalize('NFC'), f.name);
    const r = new Map(), andar = (x) => { if (typeof x === 'string') { if (x.length < 300) { const f = hay.get(x.normalize('NFC')); if (f) r.set(x, path.join(d, f)); } } else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) if (k !== 'proc') andar(v); }; andar(P);   // «proc» son las muestras ya procesadas de los pads: cada ordenador hace las suyas
    return r;
  }

  async function subir({ dir, archivo, id, version, forzar, sola }) {
    const b = base(id), antes = await manifiesto(id); est = leerEstado(), bien = antes && (antes.version === version || nuestra(est, id, archivo, antes)), ya = aqui(id, est, antes); if (antes && !bien && !forzar) return { conflicto: { equipo: antes.equipo, fecha: antes.fecha }, aqui: deAqui(archivo, !ya || !mismo(ya.archivo, archivo) || ya.cambiado) };
    if (bien && ya && !ya.cambiado && mismo(ya.archivo, archivo)) { const Q = proyDe(archivo); if (Q?.nube?.version !== antes.version) await colocar(archivo, JSON.stringify({ ...Q, nube: { id, version: antes.version } })).catch(() => {}); return { version: antes.version, sinCambios: true }; }
    const H = hilos(), P = proyDe(archivo); if (!P) throw new Error('No se pudo leer el proyecto guardado.');
    try {
      const nueva = crypto.randomUUID(), fecha = new Date().toISOString(), lista = usados(P, dir), total = [...lista.values()].reduce((s, f) => s + fs.statSync(f).size, 0); let leido = 0; if (sola && !antes && total > GRANDE) return { grande: total };   // se pregunta antes de una primera subida enorme que nadie pidió
      const sumar = (n) => { leido += n; enviar('nube', { texto: 'Revisando el audio', hecho: leido, total }); }, archivos = [];
      for (const [n, ruta] of lista) { sigue(); archivos.push(await describir(H, ruta, n, est.sumas, sumar)); }
      // El proyecto viaja con su versión nueva dentro; en el disco se anota solo cuando la subida ha terminado
      const texto = Buffer.from(JSON.stringify({ ...P, nube: { id, version: nueva } })), tmp = path.join(datosUsuario, 'nube-envio.tmp'); fs.writeFileSync(tmp, texto);
      const proyecto = await describir(H, tmp, 'proyecto', {});
      const hay = new Set(await listar(b + '/trozos')), faltan = new Map();
      for (const [d, ruta] of [[proyecto, tmp], ...archivos.map((a) => [a, lista.get(a.n)])]) { const ini = d.t === 'f' ? Buffer.from(d.cab, 'base64').length : 0, largo = d.b - ini - (d.t === 'f' ? Buffer.from(d.cola, 'base64').length : 0); d.z.forEach((z, i) => { const n = nombreT(d.t, z); if (!hay.has(n)) faltan.set(n, { ruta, desde: ini + i * d.lp, n: Math.min(d.lp, largo - i * d.lp), pcm: d.pcm, z }); }); }
      const porSubir = [...faltan.values()].reduce((s, x) => s + x.n, 0); let hecho = 0, bytes = 0;
      await varios([...faltan], A_LA_VEZ, async ([nombre, t]) => {
        sigue(); const r = await H.pide({ op: 'leer', ruta: t.ruta, desde: t.desde, n: t.n, pcm: t.pcm }); if (r.sha !== t.z) throw new Error('El audio cambió mientras se subía. Vuelve a intentarlo.');
        sigue(); await op({ op: 'subir', ruta: b + '/trozos/' + nombre, datos: r.datos, tipo: nombre.endsWith('.json') ? 'json' : undefined }); hecho += t.n; bytes += r.datos.length; enviar('nube', { texto: 'Subiendo', hecho, total: porSubir });
      });
      sigue(); const ahora = await manifiesto(id); if ((ahora?.version || null) !== (antes?.version || null)) return { conflicto: { equipo: ahora?.equipo, fecha: ahora?.fecha } };   // otro ordenador subió mientras tanto
      if (antes) await op({ op: 'subir', ruta: b + '/versiones/' + antes.fecha.replace(/[^\dT]/g, '').slice(0, 15) + '-' + antes.version.slice(0, 8) + '.json', datos: JSON.stringify(antes), tipo: 'json' });
      const man = { v: 1, id, movil: esId(P.movil?.id) ? P.movil.id : undefined, nombre: P.nombre, version: nueva, fecha, equipo, bpm: P.bpm, pistas: (P.pistas || []).filter((t) => t.tipo !== 'carpeta').length, bytes: total + texto.length, proyecto, archivos };
      // Primero se apunta en la libreta qué versión va a publicarse. Si algo se corta entre la nube y el disco, al abrir se sabe que era nuestra.
      est.proy[id] = { ...(mismo(est.proy[id]?.archivo, archivo) ? est.proy[id] : {}), archivo, v: [...(mismo(est.proy[id]?.archivo, archivo) && est.proy[id].v || []), nueva].slice(-6) }; guardarEstado(est);
      await op({ op: 'subir', ruta: b + '/manifiesto.json', datos: JSON.stringify(man), tipo: 'json' }); fs.rmSync(tmp, { force: true });
      // En el disco queda anotada la versión subida. Si guardaste algo mientras subía, eso se respeta y cuenta como cambio pendiente.
      const disco = proyDe(archivo) || P, igual = JSON.stringify(disco) === JSON.stringify(P), final = igual ? texto : Buffer.from(JSON.stringify({ ...disco, nube: { id, version: nueva } }));
      await colocar(archivo, final).catch(() => {}); est.proy[id].sha = igual ? huella(P) : ''; guardarEstado(est);   // si el disco no deja, ya está subido y la libreta lo sabe
      await limpiarNube(id, man).catch(() => {}); return { ok: true, version: nueva, trozos: faltan.size, bytes };
    } catch (e) { if (e.cancelado && !antes) await ordenes.quitar({ id }).catch(() => {}); throw e; }   // primera subida cancelada: no deja restos. Si se cortó la red, lo subido se aprovecha al repetir
    finally { H.cerrar(); }
  }
  /** Deja las últimas versiones y borra los trozos que ya no usa ninguna. */
  async function limpiarNube(id, actual) {
    const b = base(id), vs = (await listar(b + '/versiones')).filter((n) => n.endsWith('.json')).sort().reverse(), quedan = vs.slice(0, GUARDADAS), usa = new Set();
    const anotar = (m) => { for (const d of [m.proyecto, ...m.archivos]) for (const z of d.z) usa.add(nombreT(d.t, z)); }; anotar(actual);
    for (const n of quedan) { const m = await leeJson(b + '/versiones/' + n); if (!m) return; anotar(m); }   // si una no se puede leer, no se borra nada
    const sobra = [...vs.slice(GUARDADAS).map((n) => b + '/versiones/' + n), ...(await listar(b + '/trozos')).filter((n) => !usa.has(n)).map((n) => b + '/trozos/' + n)]; if (sobra.length) await op({ op: 'borrar', rutas: sobra });
  }

  /** Qué hay de este proyecto en este ordenador */
  function aqui(id, est, m) { const r = est.proy[id]; if (!r || !fs.existsSync(r.archivo)) return null; const P = proyDe(r.archivo); if (P?.nube?.id !== id) return null; return { archivo: r.archivo, version: nuestra(est, id, r.archivo, m) ? m.version : P.nube.version, cambiado: huella(P) !== r.sha }; }
  async function lista() {
    const est = leerEstado(), ids = (await listar(RAIZ_NUBE)).filter(esId), l = [];
    await varios(ids, 6, async (id) => { const m = await leeJson(base(id) + '/manifiesto.json'); if (!m) return; const a = aqui(id, est, m); l.push({ id, movil: m.movil, nombre: m.nombre, fecha: m.fecha, equipo: m.equipo, bytes: m.bytes, pistas: m.pistas, bpm: m.bpm, aqui: !a ? '' : a.version === m.version ? (a.cambiado ? 'cambios' : 'igual') : a.cambiado ? 'distinto' : 'viejo' }); });
    return { lista: l.sort((a, b) => b.fecha.localeCompare(a.fecha)), equipo };
  }

  async function bajar({ id, anterior, copia }) {
    const b = base(id), m = anterior ? await leeJson(b + '/versiones/' + String(anterior).replace(/[^\w.-]/g, '')) : await manifiesto(id); if (!m) throw new Error('Ese proyecto ya no está en la nube.');
    const est = leerEstado(), a = anterior ? null : aqui(id, est, m);
    if (a && !copia) { if (a.version === m.version) return { archivo: a.archivo, yaEstaba: true, cambiado: a.cambiado }; if (a.cambiado) return { conflicto: { equipo: m.equipo, fecha: m.fecha }, aqui: deAqui(a.archivo, true), archivo: a.archivo }; }
    for (const d of m.archivos) if (path.basename(d.n) !== d.n || /[\\/:]|^\.+$/.test(d.n)) throw new Error('El proyecto de la nube tiene un nombre de archivo no válido.');
    const nom = (limpiar(m.nombre) || 'Proyecto') + (anterior ? ' (versión del ' + new Date(m.fecha).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(/[:,]/g, (c) => (c === ':' ? '.' : '')) + ')' : '');
    const nuevo = !a || copia, dir = nuevo ? libre(path.join(RAIZ(), nom)) : path.dirname(a.archivo), archivo = nuevo ? path.join(dir, path.basename(dir) + '.estudio') : a.archivo, audio = path.join(dir, 'audio'), espera = path.join(audio, '_llegando'), H = hilos();
    try {
      fs.mkdirSync(espera, { recursive: true }); const traer = [];
      for (const d of m.archivos) { sigue(); const r = path.join(audio, d.n); if (fs.existsSync(r) && fs.statSync(r).size === d.b && iguales(await describir(H, r, d.n, est.sumas), d)) continue; traer.push(d); }
      const total = traer.reduce((s, d) => s + d.b, 0) + m.proyecto.b; let hecho = 0;
      const montar = async (d, ruta) => {
        const cab = Buffer.from(d.cab || '', 'base64'), cola = Buffer.from(d.cola || '', 'base64'), f = fs.openSync(ruta, 'w');
        try { if (cab.length) fs.writeSync(f, cab, 0, cab.length, 0); if (cola.length) fs.writeSync(f, cola, 0, cola.length, d.b - cola.length);
          await varios(d.z.map((z, i) => [z, i]), A_LA_VEZ, async ([z, i]) => { sigue(); const r = await op({ op: 'leer', ruta: b + '/trozos/' + nombreT(d.t, z) }); if (!r.datos) throw new Error(`Falta un trozo de «${d.n}» en la nube. Súbelo otra vez desde el otro ordenador.`); const x = Buffer.from((await H.pide({ op: 'abrir', datos: r.datos, pcm: d.t === 'f', sha: z })).datos); fs.writeSync(f, x, 0, x.length, cab.length + i * d.lp); hecho += x.length; enviar('nube', { texto: 'Descargando', hecho, total }); });
        } finally { fs.closeSync(f); }
        if (fs.statSync(ruta).size !== d.b) throw new Error(`«${d.n}» llegó incompleto.`);
      };
      for (const d of traer) await montar(d, path.join(espera, d.n)); await montar(m.proyecto, path.join(espera, '_proyecto'));
      sigue(); // Todo está aquí y comprobado: ahora se coloca. Lo que hubiera distinto se aparta, no se borra.
      for (const d of traer) { const r = path.join(audio, d.n); if (fs.existsSync(r)) { const v = path.join(audio, '_anterior'); fs.mkdirSync(v, { recursive: true }); fs.renameSync(r, libre(path.join(v, d.n))); } fs.renameSync(path.join(espera, d.n), r); }
      let texto = fs.readFileSync(path.join(espera, '_proyecto')); const P = JSON.parse(texto);
      if (anterior) { delete P.nube; delete P.movil; P.nombre = path.basename(dir); texto = Buffer.from(JSON.stringify(P)); }   // una versión recuperada es un proyecto aparte
      await colocar(archivo, texto); fs.rmSync(espera, { recursive: true, force: true });
      if (!anterior) est.proy[id] = { archivo, sha: huella(P), v: [m.version] }; guardarEstado(est); recordar(archivo); return { archivo, bajados: traer.length, bytes: total };
    } catch (e) { fs.rmSync(nuevo ? dir : espera, { recursive: true, force: true }); throw e; } finally { H.cerrar(); }
  }

  const ordenes = {
    lista, subir, bajar,
    pendiente: ({ id, archivo }) => { const a = aqui(id, leerEstado()); return { pendiente: !a || !mismo(a.archivo, archivo) || a.cambiado }; },
    mirar: async ({ id, version, archivo }) => { const m = await manifiesto(id), est = leerEstado(); if (!m) return { nueva: null }; if (m.version === version || nuestra(est, id, archivo, m)) return { nueva: null, version: m.version }; const a = aqui(id, est, m); return { nueva: { equipo: m.equipo, fecha: m.fecha }, aqui: deAqui(archivo, !a || !mismo(a.archivo, archivo) || a.cambiado) }; },
    versiones: async ({ id }) => { const l = (await listar(base(id) + '/versiones')).filter((n) => n.endsWith('.json')).sort().reverse(), r = []; for (const n of l) { const m = await leeJson(base(id) + '/versiones/' + n); if (m) r.push({ archivo: n, fecha: m.fecha, equipo: m.equipo }); } return { lista: r }; },
    quitar: async ({ id }) => { const b = base(id), r = [b + '/manifiesto.json'], mv = (await leeJson(b + '/manifiesto.json'))?.movil; if (esId(mv)) { r.push(mv + '/proyecto.json', mv + '/mezcla.json'); for (const d of ['audio', 'tomas']) r.push(...(await listar(mv + '/' + d)).map((n) => mv + '/' + d + '/' + n)); }
      for (const d of ['versiones', 'trozos']) r.push(...(await listar(b + '/' + d)).map((n) => b + '/' + d + '/' + n)); await op({ op: 'borrar', rutas: r }); return {}; },
  };
  return async (_e, que, datos = {}) => {
    if (que === 'cancelar') { cancelado = true; return { ok: true }; } const larga = que === 'subir' || que === 'bajar';
    if (larga && ocupado) return { ok: false, error: 'Ya hay una subida o descarga en marcha.' };
    try { if (!Object.hasOwn(ordenes, que)) throw new Error('Operación desconocida.'); if (larga) { ocupado = true; cancelado = false; } return { ok: true, ...(await ordenes[que](datos)) }; }
    catch (e) { return { ok: false, sesion: !!e.sesion, cancelado: !!e.cancelado, error: /fetch|net::/i.test(e.message) ? 'No hay conexión con la nube.' : /ENOSPC/.test(e.message) ? 'No queda espacio en el disco.' : e.message }; }
    finally { if (larga) ocupado = false; }
  };
};
