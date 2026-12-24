// Studio en el móvil (avimusica.com/studio). El ordenador manda una «versión de viaje» del proyecto: cada pista ya grabada con sus plugins,
// en FLAC de 16 bits (sin pérdidas), troceada en tramos de 15 s. Los tramos se nombran por su contenido: al reenviar, solo suben los que cambiaron.
// Lo que se graba en el móvil vuelve como pistas de audio nuevas. El proyecto original no se toca.
const MOVIL_WEB = 'avimusica.com/studio', MOVIL_TRAMO = 15, MOVIL_MAX = 8;
const movilNube = async (o) => { const r = await window.est.movilNube(o); if (!r.ok) { const e = new Error(r.error); e.sesion = r.sesion; throw e; } return r; };
async function movilEntrar(motivo) {
  let error = motivo || '';
  for (;;) {
    const v = await dialogo('Tu cuenta de AVI Music', [...(error ? [{ tipo: 'nota', etiqueta: error }] : []), { id: 'email', etiqueta: 'Email', valor: '' }, { id: 'clave', etiqueta: 'Contraseña', tipo: 'clave', valor: '' }, { tipo: 'nota', etiqueta: 'Es la misma cuenta de Backstage (BSM). En el móvil tienes que entrar con la misma.' }], 'Entrar');
    if (!v) return false; estado('Entrando…'); const r = await window.est.movilCuenta({ email: v.email, clave: v.clave }); estado(''); if (r.ok) return true; error = r.error;
  }
}
async function movilSesion() { const r = await window.est.movilCuenta(); return r.email ? true : movilEntrar(); }
// ---------- qué pistas viajan ----------
// Cada pista tiene un 📱 en el inspector: encendido, viaja; apagado, no. Una carpeta encendida viaja como una sola pista.
// t.movil: true | false | sin valor. Mientras nadie toque ningún 📱, viaja todo lo que suena.
const movilHoja = (t) => (t.tipo === 'audio' || t.tipo === 'inst') && t.clips.some((c) => !c.mute);
function movilTapa(t) { let r = null, x = t; for (let k = 0; k < 20 && x?.carpeta; k++) { x = A.P.pistas.find((q) => q.id === x.carpeta && q.tipo === 'carpeta'); if (x?.movil === true) r = x; } return r; }
function movilUnidad(t, hojas, carpeta) { return { id: t.id, nombre: t.nombre, color: t.color || hojas[0].color, carpeta, muda: hojas.every((h) => h.mute), hojas, peso: hojas.reduce((s, h) => s + h.clips.reduce((q, c) => q + (h.tipo === 'audio' ? c.dur * A.P.bpm / 60 : c.len), 0), 0) }; }
function movilUnidades() {
  const P = A.P, uni = [];
  if (P.movil?.elige) { // de la 0.11.1, cuando se elegía en una ventana
    const e = P.movil.elige; delete P.movil.elige;
    for (const t of P.pistas) if (t.tipo === 'carpeta') t.movil = e[t.id] === 'p' || e[t.id] === 'r'; else if (t.id in e) t.movil = e[t.id] !== 'n'; else if (movilHoja(t) && P.pistas.some((c) => c.tipo === 'carpeta' && e[c.id] === 'n' && dentroDe(t, c))) t.movil = false;
  }
  const orden = new Map(P.pistas.map((t, k) => [t.id, k]));
  if (P.pistas.some((t) => t.movil !== undefined)) {
    const junta = new Map();
    for (const t of P.pistas.filter(movilHoja)) { if (t.movil === false) continue; const c = t.movil ? null : movilTapa(t); if (c) junta.set(c, [...(junta.get(c) || []), t]); else if (t.movil || !t.mute) uni.push(movilUnidad(t, [t], false)); }
    for (const [c, l] of junta) uni.push(movilUnidad(c, l.some((t) => !t.mute) ? l.filter((t) => !t.mute) : l, true));   // si toda la carpeta está en silencio, viaja en silencio
  } else {
    for (const t of P.pistas) { if (t.carpeta && P.pistas.some((x) => x.id === t.carpeta)) continue; const hojas = (t.tipo === 'carpeta' ? descendientes(t) : [t]).filter((h) => movilHoja(h) && !h.mute); if (hojas.length) uni.push(movilUnidad(t, hojas, t.tipo === 'carpeta')); }
    // Si caben, las pistas de una carpeta viajan sueltas; primero las carpetas más pequeñas
    for (const u of uni.filter((x) => x.carpeta).sort((a, b) => a.hojas.length - b.hojas.length)) if (uni.length - 1 + u.hojas.length <= MOVIL_MAX) uni.splice(uni.indexOf(u), 1, ...u.hojas.map((h) => movilUnidad(h, [h], false)));
  }
  return uni.sort((a, b) => orden.get(a.id) - orden.get(b.id));
}
/** Pistas del móvil: hasta 8. Si hay más, las que menos suenan viajan juntas en «Resto». como: id → 'p' sola | 'c' con su carpeta | 'r' en «Resto». */
function movilPlan() {
  const uni = movilUnidades(), vivas = uni.filter((u) => !u.muda), mudas = uni.filter((u) => u.muda).slice(0, MOVIL_MAX - (vivas.length ? 1 : 0)), hueco = MOVIL_MAX - mudas.length;
  const solas = new Set([...mudas, ...(vivas.length <= hueco ? vivas : [...vivas].sort((a, b) => b.carpeta - a.carpeta || b.peso - a.peso).slice(0, hueco - 1))]), resto = vivas.filter((u) => !solas.has(u)), como = new Map();
  for (const u of uni) { const v = solas.has(u) ? 'p' : u.muda ? null : 'r'; if (!v) continue; if (u.carpeta) como.set(u.id, v); for (const h of u.hojas) como.set(h.id, u.carpeta && v === 'p' ? 'c' : v); }
  const pistas = uni.filter((u) => solas.has(u)).map((u) => ({ id: u.id, nombre: u.nombre, color: u.color, mute: u.muda, ids: new Set(u.hojas.map((h) => h.id)) }));
  if (resto.length) pistas.push({ id: 'resto', nombre: 'Resto', color: resto[0].color, ids: new Set(resto.flatMap((u) => u.hojas.map((h) => h.id))) });
  return { uni, como, pistas };
}
/** Lo automático pasa a quedar escrito en cada pista, para poder cambiar una sin mover las demás. */
function movilFijar() {
  if (A.P.pistas.some((t) => t.movil !== undefined)) return; const { uni, como } = movilPlan(), juntas = new Set(uni.filter((u) => u.carpeta).map((u) => u.id));
  for (const t of A.P.pistas) if (t.tipo === 'carpeta') t.movil = juntas.has(t.id); else if (movilHoja(t)) { if (como.has(t.id) && movilTapaDe(t, juntas)) delete t.movil; else t.movil = como.has(t.id); }
}
const movilTapaDe = (t, ids) => A.P.pistas.some((c) => ids.has(c.id) && dentroDe(t, c));
/** on: viaja · medio: carpeta con algunas pistas que viajan sueltas · vacia: no hay nada que mandar */
function movilEstado(t, como = movilPlan().como) {
  if (t.tipo !== 'carpeta') { if (!movilHoja(t)) return { vacia: true, txt: 'La pista está vacía: no hay nada que enviar al móvil' }; const c = como.get(t.id); return { on: !!c, txt: c ? 'Viaja al móvil' + (c === 'c' ? ', junta con las de su carpeta' : c === 'r' ? ', en la pista «Resto»' : '') + '. Clic: no enviarla' : 'No viaja al móvil. Clic: enviarla' }; }
  const hs = descendientes(t).filter(movilHoja), n = hs.filter((h) => como.has(h.id)).length; if (!hs.length) return { vacia: true, txt: 'La carpeta está vacía: no hay nada que enviar al móvil' };
  if (como.has(t.id)) return { on: true, txt: 'La carpeta viaja al móvil como una sola pista. Clic: no enviarla' }; return { on: false, medio: n > 0, txt: (n ? `Viajan sueltas ${n} de sus ${hs.length} pistas. ` : 'No viaja al móvil. ') + 'Clic: enviar la carpeta como una sola pista' };
}
function movilConmutar(t) {
  if (movilEstado(t).vacia) return aviso(movilEstado(t).txt + '.', 4000); const on = !movilEstado(t).on, ts = (hayVarias() && A.selPistas.has(t.id) ? pistasSel() : [t]).filter((x) => x.tipo === 'carpeta' || movilHoja(x)); antes(); movilFijar(); let sin = 0;
  const lleno = (x) => { const u = movilUnidades(); if (!on || u.length <= MOVIL_MAX || !u.find((q) => q.id === x.id)?.muda) return 0; x.movil = false; return 1; };   // una pista en silencio no puede ir en «Resto»: sonaría
  for (const x of ts) {
    if (x.tipo === 'carpeta') { x.movil = on; for (const h of A.P.pistas) if (h !== x && dentroDe(h, x) && !ts.includes(h)) { if (on && h.tipo !== 'carpeta') delete h.movil; else h.movil = false; } sin += lleno(x); continue; }
    if (!on) { x.movil = false; continue; }
    if (movilTapa(x) && !x.mute) { delete x.movil; continue; }
    x.movil = true; sin += lleno(x);
  }
  pintarCabeceras(); pintarInspector(); const { pistas } = movilPlan();
  if (sin) aviso(`Al móvil viajan ${MOVIL_MAX} pistas como máximo. Apaga antes el 📱 de otra.`, 5000); else if (on && pistas.some((p) => p.id === 'resto')) aviso(`Hay más de ${MOVIL_MAX}: las que menos suenan viajan juntas en la pista «Resto».`, 5000); else aviso(movilCuantas(pistas) + ' Guarda para actualizar el móvil.', 3000);
}
const movilCuantas = (l) => (!l.length ? 'No viaja ninguna pista al móvil.' : l.length === 1 ? 'Viaja 1 pista al móvil.' : `Viajan ${l.length} pistas al móvil.`);
/** Botón del inspector */
const movilBoton = (t) => { const e = movilEstado(t), b = el('button', { class: 'bViaja' + (e.on ? ' on' : e.medio ? ' medio' : '') + (e.vacia ? ' vacia' : ''), title: e.txt, 'aria-label': e.txt, 'aria-pressed': String(!!e.on), onclick: () => movilConmutar(t) }); b.append(icono('movil')); return b; };
/** Marca pequeña en la lista de pistas: solo en las que viajan */
const movilMarca = (t, como) => { const e = movilEstado(t, como); if (!e.on) return null; const s = icono('movil'); s.classList.add('viaja'); s.title = e.txt.replace(/ Clic:.*/, ''); return s; };

/** Copia del proyecto en la que solo suenan esas pistas. Con instrumentos del rack, callan las demás pistas que tocan el mismo. */
function movilSolo(ids, base = A.P) {
  const P = JSON.parse(JSON.stringify(base)); P.metronomo = false; const racks = new Set(P.pistas.filter((t) => ids.has(t.id) && t.rack).map((t) => t.rack));
  for (const t of P.pistas) { t.solo = ids.has(t.id); if (t.solo) t.mute = false; if (!ids.has(t.id) && t.rack && racks.has(t.rack)) t.mute = true; }
  for (const r of P.rack || []) r.solo = racks.has(r.id);
  return P;
}
// Lo que no cambia el sonido: así, cambiar un color o un nombre no obliga a preparar otra vez la pista
const MOVIL_MUDO = new Set(['nombre', 'autoVis', 'color', 'alto', 'carpeta', 'monitor', 'entrada', 'autoCarriles', 'cerrada', 'capas', 'congelado', 'escribir', 'vista', 'loc', 'nube', 'movil', 'metronomo', 'asistente', 'ia']);
/** Huella de lo que suena en esas pistas (o en toda la mezcla, sin ids). Si no cambia, su audio sirve tal cual. */
async function movilFirma(P, ids, extra) {
  const Q = ids ? movilSolo(ids, P) : P; let pistas = Q.pistas.filter((t) => t.tipo !== 'carpeta'), rack = Q.rack || [];
  if (ids) { pistas = pistas.filter((t) => ids.has(t.id) || (t.tipo !== 'audio' && t.tipo !== 'inst')); const usa = new Set(pistas.map((t) => t.rack).filter(Boolean)); rack = rack.filter((r) => usa.has(r.id)); }
  const j = JSON.stringify([extra, Q.bpm, Q.compas, pistas, rack, Q.master], (k, v) => (MOVIL_MUDO.has(k) ? undefined : k === 'id' && typeof v === 'string' ? v.replace(/^([^-]+-.*-)[0-9a-f]+(-[0-9a-f]+)$/i, '$1*$2') : v));
  return movilHex(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(j)));
}
const movilHex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const movilB64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
function movilPicos(ch, sr) { const paso = Math.floor(sr / 20), n = Math.ceil(ch[0].length / paso), o = new Uint8Array(n); for (let i = 0; i < n; i++) { let m = 0; for (const d of ch) { const f = Math.min(d.length, (i + 1) * paso); for (let j = i * paso; j < f; j += 3) { const v = Math.abs(d[j]); if (v > m) m = v; } } o[i] = Math.min(255, Math.round(Math.sqrt(m) * 255)); } return movilB64(o); }   // raíz: se ven mejor los sonidos suaves
async function movilRemuestrear(buf, sr, largo) { const c = new OfflineAudioContext(2, largo, sr), s = c.createBufferSource(); s.buffer = buf; s.connect(c.destination); s.start(); const b = await c.startRendering(); return [b.getChannelData(0), b.getChannelData(1)]; }
const respiro = () => new Promise((r) => setTimeout(r, 0));

/** Preparar la copia ahora, sin esperar al reposo ni al cierre. */
async function movilEnviar() {
  if (A.grab || !A.P) return; if (!movilPlan().pistas.length) return aviso('No viaja ninguna pista. Enciende el 📱 de alguna en el inspector, a la izquierda.', 6000);
  if (!(await movilSesion())) return; if (A.motor.sonando) stop(); A.P.movil ||= { id: crypto.randomUUID(), traidas: [] };
  // Antes se guarda: al terminar se quitan de la nube las tomas que ya están en el proyecto, así que tienen que estar en el disco
  if (!(await guardar())) return aviso('Para prepararlo para el móvil, guarda antes el proyecto.'); NUBE.guardados.add(A.archivo);
  for (;;) {
    MOVIL.parar = true; if (MOVIL.corre) await MOVIL.corre; MOVIL.parar = false; const archivo = A.archivo, nombre = A.P.nombre;
    try { const r = await movilSubir(movilPlan().pistas, { sigue: () => A.archivo === archivo }); MOVIL.pend.delete(archivo); aviso(`«${nombre}» ya está en tu móvil: ${r.pistas} pistas${r.subidos ? ', ' + (r.bytes / 1048576).toFixed(1) + ' MB' : ' (sin cambios de audio)'}. Ábrelo en ${MOVIL_WEB}`, 10000); }
    catch (e) { if (e.sesion) { estado(''); if (await movilEntrar(e.message)) continue; } else if (!e.parado) aviso('No se pudo preparar: ' + e.message, 9000); }
    finally { estado(''); if (motorEsNativo()) A.motor.enviar(); } break;
  }
  nubeTrasGuardar();
}
/** Prepara y sube la copia del móvil. Solo mezcla las pistas que cambiaron desde la última vez, en este ordenador o en otro. sigue(): si devuelve false, se deja donde esté. */
async function movilSubir(pistas, { sigue = () => true, avance } = {}) {
  const P = JSON.parse(JSON.stringify(A.P)), archivo = A.archivo, dir = P.movil.id, version = NUBE.vers[P.nube?.id] || P.nube?.version || null, para = () => { if (!sigue()) throw Object.assign(new Error('Interrumpido.'), { parado: true }); };
  const di = (i, t) => { estado('📱 ' + t); avance?.(i, pistas.length + 1, t); }; di(0, 'Mirando qué cambió para el móvil…');
  const ant = (await movilNube({ op: 'leer', ruta: dir + '/proyecto.json' })).datos, prev = ant ? JSON.parse(new TextDecoder().decode(ant)) : null, hay = new Set((await movilNube({ op: 'listar', ruta: dir + '/audio' })).lista);
  const sr = prev?.sr || Math.min(48000, A.ctx.sampleRate), neg = 60 / P.bpm, fin = finProyecto(P), largo = Math.ceil((fin * neg + 3) * sr), finCola = fin + 3 / neg, usados = new Set(), hechos = MOVIL.hechos.get(dir) || new Map(); MOVIL.hechos.set(dir, hechos);
  let subidos = 0, bytes = 0, cola = [], mezclas = 0;
  const subir = async (nombre, datos) => { usados.add(nombre); if (hay.has(nombre)) return; hay.add(nombre); subidos++; bytes += datos.length; const p = movilNube({ op: 'subir', ruta: dir + '/audio/' + nombre, datos }); p.catch(() => {}); cola.push(p); if (cola.length >= 4) await cola.shift(); };
  const sumar = async (d) => movilHex(await crypto.subtle.digest('SHA-1', d)), salida = [], nombres = (x) => (x.archivo ? [x.archivo] : x.segs.filter(Boolean).map((h) => h + '.flac'));
  const deAntes = (id, firma) => { const x = [hechos.get(id), id === 'mezcla' ? prev?.mezcla : prev?.pistas.find((q) => q.id === id)].find((q) => q?.firma === firma && nombres(q).every((n) => hay.has(n))); if (x) for (const n of nombres(x)) usados.add(n); return x; };
  let mezcla = null;
  for (const [i, p] of [...pistas, null].entries()) {
    para(); const id = p ? p.id : 'mezcla', firma = await movilFirma(P, p?.ids, [sr, largo]), ya = deAntes(id, firma);
    if (ya) { if (!p) mezcla = ya; else if (ya.segs.some(Boolean)) salida.push({ ...ya, nombre: p.nombre, color: p.color, mute: !!p.mute, ids: [...p.ids] }); continue; }
    di(i, p ? `Preparando «${p.nombre}» para el móvil (${i + 1} de ${pistas.length})…` : 'Preparando la mezcla para el móvil…');
    // La mezcla se oye tal como está en el ordenador (con sus solos y enmudecidos)
    mezclas++; const buf = await iaMezclar(p ? movilSolo(p.ids, P) : { ...JSON.parse(JSON.stringify(P)), metronomo: false }, 0, finCola, sigue); para();   // si alguien tocó algo mientras tanto, esta mezcla no es de fiar
    const ch = await movilRemuestrear(buf, sr, largo); let x;
    if (!p) { const d = flacDe(ch, sr), n = 'mezcla-' + (await sumar(d)) + '.flac'; await subir(n, d); mezcla = x = { archivo: n, bytes: d.length, picos: movilPicos(ch, sr), firma }; }
    else {
      const tam = MOVIL_TRAMO * sr, segs = []; let peso = 0;
      for (let a = 0; a < largo; a += tam) {
        const t = ch.map((c) => c.subarray(a, Math.min(largo, a + tam))); let pico = 0; for (const c of t) for (let k = 0; k < c.length; k += 2) { const v = Math.abs(c[k]); if (v > pico) pico = v; }
        if (pico < 3e-5) { segs.push(null); continue; }   // tramo en silencio: no se sube
        const d = flacDe(t, sr), h = await sumar(d); await subir(h + '.flac', d); peso += d.length; segs.push(h); await respiro();
      }
      x = { id: p.id, nombre: p.nombre, color: p.color, mute: !!p.mute, ids: [...p.ids], firma, bytes: peso, segs, picos: movilPicos(ch, sr) }; if (segs.some(Boolean)) salida.push(x);
    }
    await Promise.all(cola); cola = []; hechos.set(id, x);   // si se interrumpe, esto ya está hecho
  }
  await Promise.all(cola); para();
  const man = { v: 1, id: dir, nombre: P.nombre, bpm: P.bpm, compas: P.compas, sr, tramo: MOVIL_TRAMO, muestras: largo, bytes: salida.reduce((s, x) => s + (x.bytes || 0), 0), nube: version, pistas: salida, mezcla, traidas: P.movil.traidas, mezclaAplicada: P.movil.mezcla || null };
  const igual = prev && JSON.stringify({ ...prev, actualizado: 0 }) === JSON.stringify({ ...man, actualizado: 0 });
  if (!igual) await movilNube({ op: 'subir', ruta: dir + '/proyecto.json', tipo: 'json', datos: JSON.stringify({ ...man, actualizado: new Date().toISOString() }) });
  // Limpieza: tramos que ya no usa nadie y tomas que ya están en el proyecto
  const sobra = [...hay].filter((n) => !usados.has(n)).map((n) => dir + '/audio/' + n), tomas = (await movilNube({ op: 'listar', ruta: dir + '/tomas' })).lista.filter((n) => P.movil.traidas.includes(n.replace(/\.\w+$/, ''))).map((n) => dir + '/tomas/' + n);
  if (sobra.length + tomas.length) await movilNube({ op: 'borrar', rutas: [...sobra, ...tomas] });
  return { pistas: salida.length, subidos, bytes, mezclas, archivo };
}

// ---------- la copia del móvil se prepara sola ----------
// El motor solo hace una cosa a la vez, así que se prepara cuando nadie está usando Studio, o al cerrar. En cuanto alguien toca algo, se aparta y sigue más tarde.
const MOVIL = { hechos: new Map(), pend: new Set(), corre: null, parar: false, acto: performance.now(), tras: 0, reposo: 45000 };
function movilActivo() { MOVIL.acto = performance.now(); }
function movilVigilar(d) { for (const e of ['pointerdown', 'pointermove', 'keydown', 'wheel']) d.addEventListener(e, movilActivo, { capture: true, passive: true }); }
movilVigilar(document);
const movilAuto = () => A.aj?.movilAuto !== false;
/** ¿Este ordenador puede mezclar bien el proyecto? Si le falta un plugin o el motor es antiguo, no se pisa la copia buena que hizo otro. */
function movilPuede() { if (!movilPlan().pistas.length) return false; const vst = plugsDe(A.P).some((x) => !x.callado); if (motorEsNativo() && verMenor(A.motorVersion, '0.8.0')) return false; return !vst || (motorEsNativo() && !A.faltanPlugins?.length); }
/** Devuelve ok | no | parado | error. */
async function movilPreparar({ cerrando, avance } = {}) {
  if (MOVIL.corre) { MOVIL.parar = true; await MOVIL.corre; } MOVIL.parar = false;
  if (!A.P?.movil || A.P.nubeNo || !A.archivo || A.sucio || A.grab || !movilPuede()) return 'no'; const pistas = movilPlan().pistas; if (!pistas.length) return 'no';
  const archivo = A.archivo, acto = MOVIL.acto, motor = A.motor, sigue = () => A.archivo === archivo && !A.sucio && !A.grab && !A.motor.sonando && !MOVIL.parar && (cerrando || MOVIL.acto === acto); let mezclo = false;
  return (MOVIL.corre = (async () => {
    try { const r = await movilSubir(pistas, { sigue, avance }); mezclo = r.mezclas > 0; MOVIL.pend.delete(archivo); return 'ok'; }
    catch (e) { mezclo = true; if (!e.parado) MOVIL.tras = performance.now() + 5 * 60000; return e.parado ? 'parado' : 'error'; }
    finally { MOVIL.corre = null; estado(''); if (mezclo && motorEsNativo() && A.motor === motor) { if (A.motor.sonando) A.motor.play(A.motor.b0); else A.motor.enviar(); } }   // el motor vuelve a tener el proyecto entero
  })());
}
setInterval(async () => {
  if (!A.archivo || !MOVIL.pend.has(A.archivo) || !movilAuto() || !nubeAuto() || MOVIL.corre || NUBE.fin || A.saliendo || performance.now() < MOVIL.tras || performance.now() - MOVIL.acto < MOVIL.reposo || A.sucio || A.grab || A.motor?.sonando || document.querySelector('.velo')) return;
  if (await nubeCuenta()) movilPreparar();
}, 4000);

async function movilNuevas() { const m = A.P?.movil; if (!m) return []; return (await movilNube({ op: 'listar', ruta: m.id + '/tomas' })).lista.filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).filter((id) => !m.traidas.includes(id)); }
/** Trae las tomas como pistas nuevas. solo: al abrir el proyecto, sin preguntas ni avisos si no hay nada. */
async function movilTraer(solo) {
  if (A.grab) return; const m = A.P?.movil, archivo = A.archivo; if (!m) return solo ? null : aviso('Este proyecto aún no ha pasado por el móvil.');
  if (!solo && !(await movilSesion())) return; estado('Buscando tomas del móvil…');
  try {
    const ids = await movilNuevas(); if (!ids.length) return solo ? null : aviso('No hay tomas nuevas en el móvil.'); const listas = [];
    for (const [i, id] of ids.entries()) {
      estado(`Trayendo toma ${i + 1} de ${ids.length}…`); const j = (await movilNube({ op: 'leer', ruta: m.id + '/tomas/' + id + '.json' })).datos, a = (await movilNube({ op: 'leer', ruta: m.id + '/tomas/' + id + '.flac' })).datos; if (!j || !a) continue;   // aún se está subiendo
      const d = JSON.parse(new TextDecoder().decode(j)), buf = await A.ctx.decodeAudioData(a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength)); listas.push({ id, d, buf });
    }
    if (A.archivo !== archivo || A.P.movil?.id !== m.id || A.grab) return; if (!listas.length) return solo ? null : aviso('Las tomas todavía se están subiendo desde el móvil. Prueba en un momento.');
    antes(); let ult = null;
    for (const { id, d, buf } of listas.sort((x, y) => String(x.d.creada).localeCompare(String(y.d.creada)))) {
      const nombre = String(d.nombre || 'Toma').slice(0, 60), archivo = await window.est.escribirAudio(A.dir, 'Móvil ' + nombre + '.wav', aWav(buf, 24)); A.bufs.set(archivo, buf);
      // El inicio llega en segundos desde el principio; si cae antes del cero, se recorta
      const ini = Number(d.ini) || 0, off = Math.max(0, -ini), t = nuevaPista('audio', '📱 ' + nombre); t.vol = clamp(Number(d.vol) || 0, -60, 6);
      t.clips.push({ id: uid(), archivo, nombre, ini: Math.max(0, ini) * A.P.bpm / 60, off, dur: buf.duration - off, gan: 0 }); A.P.pistas.push(t); A.P.movil.traidas.push(id); ult = t;
    }
    A.selPista = ult.id; A.selPistas = null; estructura(); aviso((listas.length === 1 ? 'Añadí una toma del móvil como pista nueva.' : `Añadí ${listas.length} tomas del móvil como pistas nuevas.`) + ' Guarda para conservarla' + (listas.length === 1 ? '.' : 's.'), 9000);
  } catch (e) { if (solo) return; if (e.sesion) { if (await movilEntrar(e.message)) return movilTraer(); return; } aviso('No se pudo traer: ' + e.message, 9000); }
  finally { estado(''); }
}
$('bMovil').onclick = async (e) => { const b = e.currentTarget, c = await window.est.movilCuenta(); menuFlotante(b, [['Preparar ahora', () => movilEnviar()], ['Qué pistas viajan', () => { const { pistas } = movilPlan(); aviso(movilCuantas(pistas) + (pistas.length ? ' ' + pistas.map((p) => p.nombre + (p.mute ? ' (en silencio)' : '')).join(' · ') + '.' : '') + ' Cámbialo con el 📱 del inspector, a la izquierda.', 12000); }], ['Traer lo grabado en el móvil', async () => { await movilTraer(); await movilMezcla(true); }], [(movilAuto() ? '✓ ' : '') + 'Preparar la copia del móvil automáticamente', async () => { A.aj = await window.est.ajustes({ movilAuto: !movilAuto() }); aviso(movilAuto() ? 'Studio preparará la copia del móvil en los ratos de reposo y al cerrar.' : 'La copia del móvil solo se prepara cuando la pidas aquí.', 6000); }], [c.email ? 'Salir de ' + c.email : 'Entrar en mi cuenta…', async () => { if (c.email) { await window.est.movilCuenta({ salir: true }); aviso('Has salido de la cuenta en este ordenador.'); } else if (await movilEntrar()) aviso('Ya estás dentro.'); }]]); };
const movilLee = async (ruta) => { const d = (await movilNube({ op: 'leer', ruta })).datos; try { return d ? JSON.parse(new TextDecoder().decode(d)) : null; } catch { return null; } };
/** El volumen y el mute que tocaste en el móvil llegan como propuesta. Son cambios sobre lo que hay aquí: +3 dB sube 3 dB la pista. */
async function movilMezcla(pedida) {
  const m = A.P?.movil, archivo = A.archivo; if (!m) return; const z = await movilLee(m.id + '/mezcla.json'); if (!z?.pistas || z.sello === m.mezcla) return;
  // El móvil cuenta desde la copia que tiene. Si esa copia aún no lleva la última mezcla aplicada, se descuenta lo que ya se aplicó.
  const base = z.base || null; let resta = {}; if (base !== (m.mezcla || null)) { if (base !== (m.mezBase || null) || !m.mezAj) return; resta = m.mezAj; }
  const man = await movilLee(m.id + '/proyecto.json'); if (!man || A.archivo !== archivo) return; const por = new Map(A.P.pistas.map((t) => [t.id, t])), cambios = [];
  for (const p of man.pistas) {
    const a = z.pistas[p.id] || { vol: 0, mute: p.mute }, b = resta[p.id] || { vol: 0, mute: !!(z.pistas[p.id] ? a.m0 : p.mute) }, calla = (x) => !!x.mute || x.vol <= -40, dv = calla(a) || calla(b) ? 0 : (+a.vol || 0) - (+b.vol || 0), mute = calla(a) !== calla(b) ? calla(a) : null, u = por.get(p.id);
    const hojas = (p.ids || (u ? (u.tipo === 'carpeta' ? descendientes(u).map((t) => t.id) : [u.id]) : [])).map((id) => por.get(id)).filter((t) => t && (t.tipo === 'audio' || t.tipo === 'inst'));
    if (hojas.length && (Math.abs(dv) > 0.05 || mute !== null)) cambios.push({ nombre: p.nombre, dv, mute, hojas, de: u });
  }
  const hecho = () => { A.P.movil.mezBase = base; A.P.movil.mezcla = z.sello; A.P.movil.mezAj = z.pistas; }; if (!cambios.length) return;
  const q = await window.est.confirmar('Cambiaste la mezcla en el móvil', cambios.map((c) => `${c.nombre}: ${c.mute === true ? 'en silencio' : (c.mute === false ? 'suena otra vez' : '') + (c.mute === false && c.dv ? ', ' : '') + (c.dv ? (c.dv > 0 ? '+' : '−') + Math.abs(c.dv).toFixed(1).replace('.', ',') + ' dB' : '')}`).join('\n') + '\n\n¿La aplico aquí? Se puede deshacer.', ['Aplicar', 'Descartar', 'Ahora no']);
  if (q === 2 || A.archivo !== archivo) return; antes(); hecho(); if (q === 0 && cambios.some((c) => c.mute)) { movilFijar(); for (const c of cambios) if (c.mute && c.de?.tipo === 'carpeta') for (const h of descendientes(pista(c.de.id))) if (h.movil === undefined && !c.hojas.some((x) => x.id === h.id)) h.movil = false; } if (q === 1) return aviso('Descartada. El móvil volverá a la mezcla de este ordenador cuando guardes.', 6000);
  for (const c of cambios) for (const { id } of c.hojas) { const t = A.P.pistas.find((x) => x.id === id); if (c.mute !== null) t.mute = c.mute; if (c.dv) { t.vol = clamp(t.vol + c.dv, -60, 6); const a = t.auto?.vol; if (a?.puntos?.length) for (const p of a.puntos) p.v = clamp(p.v + c.dv, -60, 6); } }
  estructura(); aviso('Mezcla del móvil aplicada. Guarda para conservarla.', 7000);
}
/** Al abrir un proyecto: primero, si otro ordenador subió algo más nuevo; después, lo que llegó del móvil. En silencio si no hay conexión o cuenta. */
async function movilAlAbrir() {
  const archivo = A.archivo, sinMirar = NUBE.sinMirar === archivo; NUBE.sinMirar = null;
  try {
    if (!A.P.nube && !A.P.movil) return; if (!(await nubeCuenta())) return; const n = A.P.nube;
    if (n?.version && !sinMirar) {
      const r = await nubePide('mirar', n); if (A.archivo !== archivo) return;
      if (r.nueva) { if ((await window.est.confirmar(`Hay una versión más nueva de «${A.P.nombre}»`, `Se subió ${nubeDe(r.nueva)}.`, ['Abrir la nueva', 'Seguir con esta'])) === 0 && A.archivo === archivo) return nubeBajar(n.id); return; }   // con una versión vieja no se traen tomas: puede que la nueva ya las tenga
    }
    if (!A.P.movil) return; await movilTraer(true); if (A.archivo !== archivo) return; await movilMezcla();
    if (n?.version && A.archivo === archivo && !A.sucio && !(await nubePide('pendiente', { id: n.id, archivo })).pendiente) MOVIL.pend.add(archivo);   // se comprobará en un rato de reposo; si está al día, no hace nada
  } catch {}
}
// Al volver a Studio, avisa de las tomas que hayan llegado mientras tanto
let movilFoco = 0; addEventListener('focus', async () => {
  if (performance.now() - movilFoco < 120000 || !A.P?.movil || A.grab) return; movilFoco = performance.now();
  try { if (!(await nubeCuenta())) return; const n = (await movilNuevas()).length; if (n) aviso(`Tienes ${n === 1 ? 'una toma nueva' : n + ' tomas nuevas'} en el móvil. Pulsa 📱 Móvil → «Traer lo grabado en el móvil».`, 10000); } catch {}
});
