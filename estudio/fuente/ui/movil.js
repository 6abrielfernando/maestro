// Studio en el móvil (avimusica.com/studio). El ordenador manda una «versión de viaje» del proyecto: cada pista ya grabada con sus plugins,
// en FLAC de 16 bits (sin pérdidas), troceada en tramos de 15 s. Los tramos se nombran por su contenido: al reenviar, solo suben los que cambiaron.
// Lo que se graba en el móvil vuelve como pistas de audio nuevas. El proyecto original no se toca.
const MOVIL_WEB = 'avimusica.com/studio', MOVIL_TRAMO = 15, MOVIL_MAX = 48;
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
// Cada pista tiene un 📱 en el inspector: encendido, viaja al móvil en su propia pista; apagado, no viaja. El de una carpeta cambia el de todas sus pistas.
// t.movil: true | false | sin valor. Sin valor, viaja si suena: así entran solas las pistas nuevas.
const movilHoja = (t) => (t.tipo === 'audio' || t.tipo === 'inst') && t.clips.some((c) => !c.mute);
function movilMigrar() {
  const P = A.P, e = P.movil?.elige; // 0.11.1: se elegía en una ventana. 0.11.2: una carpeta podía viajar como una sola pista
  if (e) { delete P.movil.elige; for (const t of P.pistas) if (t.tipo !== 'carpeta') { if (t.id in e) t.movil = e[t.id] !== 'n'; else if (movilHoja(t) && P.pistas.some((c) => c.tipo === 'carpeta' && e[c.id] === 'n' && dentroDe(t, c))) t.movil = false; } }
  for (const t of P.pistas) if (t.tipo === 'carpeta' && 'movil' in t) delete t.movil;
}
const movilViaja = (t) => movilHoja(t) && (t.movil ?? !t.mute);
/** Las pistas que van al móvil, en su orden, cada una por separado. */
function movilPlan() {
  movilMigrar(); const grupo = (t) => { const c = t.carpeta && A.P.pistas.find((x) => x.id === t.carpeta); return c ? c.nombre : ''; };
  return A.P.pistas.filter(movilViaja).slice(0, MOVIL_MAX).map((t) => ({ id: t.id, nombre: t.nombre, color: t.color, mute: !!t.mute, grupo: grupo(t), sonido: JSON.parse(JSON.stringify({ ...movilSonido(t), midi: t.tipo === 'inst' ? true : undefined, evs: movilEventos(t), evh: movilHuellaEv([t]) })), ids: new Set([t.id]) }));
}
function movilEstado(t) {
  if (t.tipo !== 'carpeta') { if (!movilHoja(t)) return { vacia: true, txt: 'La pista está vacía: no hay nada que enviar al móvil' }; const on = movilViaja(t); return { on, txt: on ? 'Viaja al móvil. Clic: no enviarla' : 'No viaja al móvil. Clic: enviarla' }; }
  const hs = descendientes(t).filter(movilHoja), n = hs.filter(movilViaja).length; if (!hs.length) return { vacia: true, txt: 'La carpeta está vacía: no hay nada que enviar al móvil' };
  return { on: n === hs.length, medio: n > 0 && n < hs.length, txt: n === hs.length ? 'Todas sus pistas viajan al móvil. Clic: no enviar ninguna' : `Viajan ${n} de sus ${hs.length} pistas al móvil. Clic: enviarlas todas` };
}
function movilConmutar(t) {
  movilMigrar(); const e = movilEstado(t); if (e.vacia) return aviso(e.txt + '.', 4000); const on = !e.on, ts = new Set((hayVarias() && A.selPistas.has(t.id) ? pistasSel() : [t]).flatMap((x) => (x.tipo === 'carpeta' ? descendientes(x) : [x])).filter(movilHoja));
  antes(); for (const x of A.P.pistas) if (movilHoja(x)) { if (ts.has(x)) x.movil = on; else x.movil ??= movilViaja(x); }   // las demás se quedan como están, aunque luego cambie su mute
  pintarCabeceras(); pintarInspector(); const n = A.P.pistas.filter(movilViaja).length; aviso(n > MOVIL_MAX ? `Al móvil viajan ${MOVIL_MAX} pistas como máximo. Tienes ${n} encendidas: apaga alguna.` : movilCuantas(n) + ' Guarda para actualizar el móvil.', 4000);
}
const movilCuantas = (n) => (!n ? 'No viaja ninguna pista al móvil.' : n === 1 ? 'Viaja 1 pista al móvil.' : `Viajan ${n} pistas al móvil, cada una por separado.`);
/** Botón del inspector */
const movilBoton = (t) => { const e = movilEstado(t), b = el('button', { class: 'bViaja' + (e.on ? ' on' : e.medio ? ' medio' : '') + (e.vacia ? ' vacia' : ''), title: e.txt, 'aria-label': e.txt, 'aria-pressed': String(!!e.on), onclick: () => movilConmutar(t) }); b.append(icono('movil')); return b; };
/** Marca pequeña en la lista de pistas: solo en las que viajan */
const movilMarca = (t) => { const e = movilEstado(t); if (!e.on) return null; const s = icono('movil'); s.classList.add('viaja'); s.title = e.txt.replace(/ Clic:.*/, ''); return s; };

// ---------- el sonido del canal viaja «en vivo» ----------
// El ecualizador y los efectos propios de Studio no van dentro del audio: viajan como valores y el móvil los aplica al sonar. Así se pueden tocar allí.
// Los plugins VST sí van dentro, y con ellos los efectos que haya antes (el orden importa).
const movilCorte = (t) => { const l = t.inserts || []; let k = l.length; while (k > 0 && (!l[k - 1] || (FX[l[k - 1].tipo] && !FX[l[k - 1].tipo].fijo))) k--; return k; };
const movilVivo = (t) => !(t.tipo === 'inst' && t.rack && (A.P.rack || []).some((r) => r.id === t.rack));   // varias pistas comparten el instrumento: su canal es del rack
/** El panorama ya va puesto en el audio. El móvil recibe el valor para poder cambiarlo. Con automatización no hay un valor único: allí se mueve desde el centro. */
const movilPanDe = (t) => (t.auto?.pan?.puntos?.length ? undefined : t.pan);
function movilSonido(t) {
  const k = movilCorte(t), l = t.inserts || []; if (!movilVivo(t)) return { vivo: false, eq: eqDefecto(), ins: [], fijos: [], nivel: t.vol, pan: movilPanDe(t) };
  return { eq: t.eq, ins: l.slice(k).filter(Boolean).map((x) => ({ tipo: x.tipo, ...(x.lim ? { lim: true } : {}), on: x.on !== false, p: x.p })), fijos: l.slice(0, k).filter(Boolean).map((x) => x.nombre || FX[x.tipo]?.nombre || 'Plugin'), nivel: t.vol, pan: movilPanDe(t) };
}
const movilNum = (v, a, b, d) => (Number.isFinite(+v) ? clamp(+v, a, b) : d);
/** Lo que llega del móvil se comprueba valor por valor. */
function movilEq(e) { const d = eqDefecto(); if (!Array.isArray(e?.bandas)) return d; return { on: e.on !== false, bandas: d.bandas.map((b, i) => { const x = e.bandas[i] || {}; return { ...b, tipo: ['highpass', 'lowpass', 'peaking', 'lowshelf', 'highshelf', 'notch', 'bandpass'].includes(x.tipo) ? x.tipo : b.tipo, f: movilNum(x.f, 20, 20000, b.f), g: movilNum(x.g, -24, 24, 0), q: movilNum(x.q, 0.1, 20, b.q), on: x.on === undefined ? b.on : !!x.on }; }) }; }
const movilIns = (l) => (Array.isArray(l) ? l : []).filter((x) => x && Object.hasOwn(FX, x.tipo) && !FX[x.tipo].fijo).slice(0, 4).map((x) => ({ tipo: x.tipo, ...(x.lim ? { lim: true } : {}), on: x.on !== false, p: Object.fromEntries(Object.entries(FX[x.tipo].p).map(([k, [a, b, d]]) => [k, movilNum(x.p?.[k], a, b, d)])) }));
function movilPonerSonido(t, eq, ins) { t.eq = movilEq(eq); const k = movilCorte(t), n = Math.max(4, t.inserts.length); t.inserts = [...t.inserts.slice(0, k), ...movilIns(ins).slice(0, n - k)]; while (t.inserts.length < n) t.inserts.push(null); }

// ---------- los eventos, para poder cortarlos en el móvil ----------
// El móvil ve cada evento como un trozo y manda una lista: qué parte del canal suena y dónde. Aquí se repite sobre los eventos de verdad, de audio o MIDI.
const movilResumen = (o) => { const j = JSON.stringify(o); let h = 2166136261; for (let i = 0; i < j.length; i++) h = Math.imul(h ^ j.charCodeAt(i), 16777619); return (h >>> 0).toString(36) + j.length.toString(36); };
const movilHuellaEv = (l) => movilResumen([A.P.bpm, l.map((t) => [t.id, t.clips.map((c) => ({ ...c, nombre: undefined, color: undefined, sel: undefined }))])]);
function movilEventos(t) { const s = 60 / A.P.bpm, l = []; for (const [a, b] of t.clips.filter((c) => !c.mute).map((c) => [c.ini, c.ini + largoClip(t, c)]).sort((x, y) => x[0] - y[0])) { const u = l.at(-1); if (u && a < u[1] - 0.005) u[1] = Math.max(u[1], b); else l.push([a, b]); } return l.map(([a, b]) => [Math.round(a * s * 1e5) / 1e5, Math.round(b * s * 1e5) / 1e5]); }
const movilFuera = () => { const van = new Set(movilPlan().map((p) => p.id)); return A.P.pistas.filter((t) => (t.tipo === 'audio' || t.tipo === 'inst') && t.clips.length && !van.has(t.id)); };
const movilRegs = (l) => (Array.isArray(l) ? l : []).slice(0, 4000).filter((r) => Array.isArray(r) && r.slice(0, 7).every(Number.isFinite) && r[2] > 0.004 && r[0] >= -0.01).map(([i, o, d, , g, e, s]) => ({ i, o, d, g: clamp(g, -60, 24), e: Math.max(0, e), s: Math.max(0, s) }));
/** El móvil siguió editando sobre una versión (b) que aquí ya se aplicó: lo nuevo (a) se pasa a los eventos de ahora. */
function movilRebasa(a, b) { const out = []; for (const r of a) { const c = b.filter((q) => r[1] >= q[1] - 0.002 && r[1] + r[2] <= q[1] + q[2] + 0.002).sort((x, y) => Math.abs(x[0] - r[0]) - Math.abs(y[0] - r[0]))[0]; if (c) { const n = [...r]; n[1] = c[0] + r[1] - c[1]; n[4] = r[4] - c[4]; out.push(n); } } return out; }
/** Lista de trozos que hay que aplicar: null si no hay nada nuevo, 'viejo' si los eventos cambiaron aquí después */
function movilCortes(mon, resta, evh, tras) { if (!mon?.r || (resta?.r && JSON.stringify(mon.r) === JSON.stringify(resta.r))) return null; if (mon.de === evh) return movilRegs(mon.r); return resta?.r && tras === evh && movilRegs(mon.r).length === mon.r.length ? movilRegs(movilRebasa(mon.r, resta.r)) : 'viejo'; }
/** Rehace los eventos de una pista según la lista del móvil. cuales: qué eventos entran (los demás se quedan como están). */
function movilRemontar(t, regs, cuales = () => true) {
  const k = A.P.bpm / 60, orig = t.clips.filter(cuales), resto = t.clips.filter((c) => !cuales(c)), sale = [], usados = new Set(), clona = (c) => { const d = JSON.parse(JSON.stringify(c)); d.id = uid(); if (A.proc.has(c.id)) A.proc.set(d.id, A.proc.get(c.id)); return d; };
  for (const r of regs) { const a = r.o * k, b = (r.o + r.d) * k, dif = (r.i - r.o) * k;
    for (const c of orig) {
      const fin = c.ini + largoClip(t, c); if (fin <= a + 0.003 || c.ini >= b - 0.003) continue; const corta0 = c.ini < a - 0.003, corta1 = fin > b + 0.003; let x = c;
      if (corta0 || corta1 || Math.abs(dif) > 1e-4 || r.g || r.e || r.s || usados.has(c)) { x = clona(c); const tmp = { ...t, clips: [x] }; if (corta0) x = dividirClip(tmp, x, a) || x; if (corta1) dividirClip(tmp, x, b); } usados.add(c);
      if (x !== c) { x.ini = Math.max(0, x.ini + dif); if (t.tipo === 'audio') { if (r.g) x.gan = clamp((x.gan || 0) + r.g, -60, 24); if (r.e && c.ini <= a + 0.003) x.fin = Math.min(r.e, x.dur); if (r.s && fin >= b - 0.003) x.fout = Math.min(r.s, x.dur); } } sale.push(x);
    } }
  t.clips = [...resto, ...sale].sort((a, b) => a.ini - b.ini);
}

/** Copia del proyecto en la que solo suenan esas pistas. Con instrumentos del rack, callan las demás pistas que tocan el mismo. */
function movilSolo(ids, base = A.P) {
  const P = JSON.parse(JSON.stringify(base)); P.metronomo = false; const racks = new Set(P.pistas.filter((t) => ids.has(t.id) && t.rack).map((t) => t.rack));
  for (const t of P.pistas) { t.solo = ids.has(t.id); if (t.solo) { t.mute = false; if (movilVivo(t)) { const k = movilCorte(t); t.eq = { ...eqDefecto(), on: false }; t.inserts = (t.inserts || []).map((x, i) => (i < k ? x : null)); } } if (!ids.has(t.id) && t.rack && racks.has(t.rack)) t.mute = true; }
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
  if (A.grab || !A.P) return; if (!movilPlan().length) return aviso('No viaja ninguna pista. Enciende el 📱 de alguna en el inspector, a la izquierda.', 6000);
  if (!(await movilSesion())) return; if (A.motor.sonando) stop(); A.P.movil ||= { id: crypto.randomUUID(), traidas: [] };
  // Antes se guarda: al terminar se quitan de la nube las tomas que ya están en el proyecto, así que tienen que estar en el disco
  if (!(await guardar())) return aviso('Para prepararlo para el móvil, guarda antes el proyecto.'); NUBE.guardados.add(A.archivo);
  for (;;) {
    MOVIL.parar = true; if (MOVIL.corre) await MOVIL.corre; MOVIL.parar = false; const archivo = A.archivo, nombre = A.P.nombre;
    try { const r = await movilSubir(movilPlan(), { sigue: () => A.archivo === archivo }); MOVIL.pend.delete(archivo); aviso(`«${nombre}» ya está en tu móvil: ${r.pistas} pistas${r.subidos ? ', ' + (r.bytes / 1048576).toFixed(1) + ' MB' : ' (sin cambios de audio)'}. Ábrelo en ${MOVIL_WEB}`, 10000); }
    catch (e) { if (e.sesion) { estado(''); if (await movilEntrar(e.message)) continue; } else if (!e.parado) aviso('No se pudo preparar: ' + e.message, 9000); }
    finally { estado(''); if (motorEsNativo()) A.motor.enviar(); } break;
  }
  nubeTrasGuardar();
}
/** Prepara y sube la copia del móvil. Solo mezcla las pistas que cambiaron desde la última vez, en este ordenador o en otro. sigue(): si devuelve false, se deja donde esté. */
async function movilSubir(pistas, { sigue = () => true, avance } = {}) {
  const P = JSON.parse(JSON.stringify(A.P)), archivo = A.archivo, dir = P.movil.id, version = NUBE.vers[P.nube?.id] || P.nube?.version || null, evhG = movilHuellaEv(movilFuera()), para = () => { if (!sigue()) throw Object.assign(new Error('Interrumpido.'), { parado: true }); };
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
    if (ya) { if (!p) mezcla = ya; else if (ya.segs.some(Boolean)) salida.push({ ...ya, nombre: p.nombre, color: p.color, mute: !!p.mute, grupo: p.grupo || '', vivo: undefined, ...p.sonido, ids: [...p.ids] }); continue; }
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
      x = { id: p.id, nombre: p.nombre, color: p.color, mute: !!p.mute, grupo: p.grupo || '', ...p.sonido, ids: [...p.ids], firma, bytes: peso, segs, picos: movilPicos(ch, sr) }; if (segs.some(Boolean)) salida.push(x);
    }
    await Promise.all(cola); cola = []; hechos.set(id, x);   // si se interrumpe, esto ya está hecho
  }
  const kits = await movilKits(P, subir, sumar); await Promise.all(cola); para();
  const man = { v: 1, id: dir, nombre: P.nombre, bpm: P.bpm, compas: P.compas, sr, tramo: MOVIL_TRAMO, muestras: largo, bytes: salida.reduce((s, x) => s + (x.bytes || 0), 0), nube: version, pistas: salida, mezcla, ...(kits.length ? { kits } : {}), traidas: P.movil.traidas, mezclaAplicada: P.movil.mezcla || null, evhG };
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
function movilPuede() { if (!movilPlan().length) return false; const vst = plugsDe(A.P).some((x) => !x.callado); if (motorEsNativo() && verMenor(A.motorVersion, '0.8.0')) return false; return !vst || (motorEsNativo() && !A.faltanPlugins?.length); }
/** Devuelve ok | no | parado | error. */
async function movilPreparar({ cerrando, avance } = {}) {
  if (MOVIL.corre) { MOVIL.parar = true; await MOVIL.corre; } MOVIL.parar = false;
  if (!A.P?.movil || A.P.nubeNo || !A.archivo || A.sucio || A.grab || !movilPuede()) return 'no'; const pistas = movilPlan(); if (!pistas.length) return 'no';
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
/** Notas tarareadas en el móvil, comprobadas una a una */
const movilNotas = (m) => { const l = (Array.isArray(m?.notas) ? m.notas : []).slice(0, 5000).map((x) => ({ t: movilNum(x.t, 0, 1e5, 0), d: movilNum(x.d, 0.02, 1e4, 0.25), n: Math.round(movilNum(x.n, 0, 127, 60)), v: Math.round(movilNum(x.v, 1, 127, 90)) })); return l.length ? { notas: l, inst: Object.hasOwn(SINTES, m.inst) ? m.inst : 'Piano eléctrico' } : null; };
// ---------- proyectos que empezaron en el móvil ----------
/** Los que aún no ha abierto ningún ordenador. lista: los proyectos completos de la nube */
async function movilNacidos(lista) {
  const ya = new Set(lista.map((p) => p.movil).filter(Boolean)), ids = (await movilNube({ op: 'listar', ruta: '' })).lista.filter((n) => /^[0-9a-f-]{36}$/.test(n) && !ya.has(n)), out = [];
  await Promise.all(ids.map(async (id) => { const p = await movilLee(id + '/proyecto.json'); if (p?.v !== 1 || p.desde !== 'movil') return; const canales = (await movilNube({ op: 'listar', ruta: id + '/tomas' })).lista.filter((n) => n.endsWith('.json')).length; out.push({ id, nombre: String(p.nombre || 'Proyecto del móvil').slice(0, 80), bpm: movilNum(p.bpm, 20, 400, 120), compas: Array.isArray(p.compas) && p.compas[0] >= 1 && p.compas[0] <= 16 && [2, 4, 8, 16].includes(p.compas[1]) ? [Math.round(p.compas[0]), p.compas[1]] : [4, 4], fecha: isNaN(Date.parse(p.actualizado)) ? new Date().toISOString() : p.actualizado, canales }); }));
  return out.sort((a, b) => b.fecha.localeCompare(a.fecha));
}
/** Lo abre como proyecto nuevo, con sus canales. Desde que se guarda, los dos siguen el mismo proyecto. */
async function movilAbrirNacido(p) {
  if (A.grab || !(await confirmarCambios())) return; if (A.motor?.sonando) stop(); const r = await window.est.nuevo(); await ponerProyecto({ ...proyectoVacio(), nombre: p.nombre, bpm: p.bpm, compas: p.compas, movil: { id: p.id, traidas: [] } }, r.dir, null); if (p.canales) await movilTraer(); marcarSucio();
  const n = A.P.movil?.traidas.length || 0; aviso(`«${p.nombre}» abierto${n ? ` con ${n === 1 ? 'un canal' : n + ' canales'}` : ''}. Guárdalo para seguir en los dos sitios.`, 9000);
}
/** Un ritmo hecho en el móvil: pista de Pads con sus sonidos, y un evento por cada vuelta del patrón. */
async function movilCaja(t, c, ini, dir) {
  Object.assign(t, { tipo: 'inst', inst: 'Pads', pads: Array(16).fill(null) }); delete t.entrada; const baja = async (ruta, esc) => { const d = (await movilNube({ op: 'leer', ruta })).datos; if (!d) return null; const b = await A.ctx.decodeAudioData(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)), ch = Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, k) => b.getChannelData(k).slice()); if (esc) for (const x of ch) for (let i = 0; i < x.length; i++) x[i] *= esc; return { ch, sr: b.sampleRate }; };
  for (const [i, p] of (Array.isArray(c.pads) ? c.pads : []).slice(0, 16).entries()) { if (!p) continue; const nombre = String(p.nombre || 'Pad').slice(0, 24), aj = { gan: movilNum(p.gan, -40, 12, 0), pan: movilNum(p.pan, -1, 1, 0), tono: Math.round(movilNum(p.tono, -24, 24, 0)), grupo: Math.round(movilNum(p.grupo, 0, 4, 0)), sens: movilNum(p.sens, 0, 2, 1) }, o = p.de && !p.tocado && A.P.pistas.find((x) => x.id === p.de && esPads(x))?.pads[p.n];
    try { if (o) { t.pads[i] = { ...JSON.parse(JSON.stringify(o)), ...aj, proc: undefined }; await refrescarPad(t, i, true); } else if (typeof p.h === 'string' && /^[0-9a-f]{40}$/.test(p.h)) { const x = await baja(`${dir}/${p.aqui ? 'muestras' : 'audio'}/${p.h}.flac`, movilNum(p.esc, 0.01, 50, 0)); if (x) await padPonerAudio(t, i, x.ch, x.sr, nombre, aj); } else if (p.receta) { const r = RITMO.limpia(p.receta), sr = A.ctx.sampleRate; await padPonerAudio(t, i, RITMO.hacer(r, sr), sr, nombre, { ...aj, receta: r }); }
      if (!o && t.pads[i] && p.capas?.length) { const capas = RITMO.limpiaCapas(p.capas, (c) => (typeof c.h === 'string' && /^[0-9a-f]{40}$/.test(c.h) ? { h: c.h, aqui: !!c.aqui, esc: movilNum(c.esc, 0.01, 50, 0), nombre: String(c.nombre || '').slice(0, 40) } : null)), l = []; for (const q of capas || []) { if (q.deriva) { l.push(q); continue; } const x = await baja(`${dir}/${q.aqui ? 'muestras' : 'audio'}/${q.h}.flac`, q.esc); if (!x) continue; const b = new AudioBuffer({ length: x.ch[0].length, numberOfChannels: x.ch.length, sampleRate: x.sr }); x.ch.forEach((c, k) => b.copyToChannel(c, k)); const archivo = await window.est.escribirAudio(A.dir, 'Pad ' + nombre.replace(/[^\p{L}\p{N} _-]/gu, '').trim() + '.wav', aWav(b, 24)); A.bufs.set(archivo, b); l.push({ archivo, nombre: q.nombre || nombre, ini: 0, fin: b.duration, hasta: q.hasta, gan: q.gan }); } if (l.length) { t.pads[i].capas = l; await refrescarPad(t, i, true); }
        // Los otros golpes de la misma toma, para poder cambiarlos también aquí
        const otros = []; for (const q of (Array.isArray(p.golpes) ? p.golpes : []).slice(0, 8)) { if (typeof q?.h !== 'string' || !/^[0-9a-f]{40}$/.test(q.h)) continue; const x = await baja(`${dir}/${q.aqui ? 'muestras' : 'audio'}/${q.h}.flac`, movilNum(q.esc, 0.01, 50, 0)); if (!x) continue; const b = new AudioBuffer({ length: x.ch[0].length, numberOfChannels: x.ch.length, sampleRate: x.sr }); x.ch.forEach((c, k) => b.copyToChannel(c, k)); const archivo = await window.est.escribirAudio(A.dir, 'Pad ' + nombre.replace(/[^\p{L}\p{N} _-]/gu, '').trim() + '.wav', aWav(b, 24)); A.bufs.set(archivo, b); otros.push({ archivo, nombre: String(q.nombre || nombre).slice(0, 40), ini: 0, fin: b.duration, gan: movilNum(q.gan, -40, 40, 0), v: Math.round(movilNum(q.v, 1, 127, 64)) }); } if (otros.length && t.pads[i].capas) t.pads[i].golpes = otros; } } catch (e) { console.warn('pad del móvil', e); } }
  const L = Math.round(movilNum(c.comp, 1, 64, 1)) * compas(), cu = movilNum(c.cuant, 0, 4, 0), sw = movilNum(c.swing, 0, 1, 0), notas = (Array.isArray(c.notas) ? c.notas : []).slice(0, 5000).filter((n) => n && n.p >= 0 && n.p < 16).map((n) => ({ t: Math.round((((RITMO.encaja(movilNum(n.t, 0, 1e4, 0), cu, sw) % L) + L) % L) * 1e4) / 1e4, d: 0.2, n: PAD_NOTA0 + Math.round(n.p), v: Math.round(movilNum(n.v, 1, 127, 100)) })).sort((a, b) => a.t - b.t);
  for (let k = 0; k < Math.round(movilNum(c.veces, 1, 400, 1)); k++) t.clips.push({ id: uid(), nombre: 'Ritmo', ini: Math.round((ini * A.P.bpm / 60 + k * L) * 1e4) / 1e4, len: L, notas: notas.map((n) => ({ ...n })) });
}
/** Los sets del proyecto (pistas de Pads) viajan con sus sonidos ya procesados, para tocarlos en el móvil */
const movilPadHecho = new WeakMap(); async function movilKits(P, subir, sumar) {
  const pon = async (b) => { if (!b || b.duration > 12) return null; let x = movilPadHecho.get(b); if (!x) { const ch = Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, k) => b.getChannelData(k).slice()); let m = 0; for (const c of ch) for (const v of c) if (Math.abs(v) > m) m = Math.abs(v); const esc = m > 1 ? m : 0; if (esc) for (const c of ch) for (let k = 0; k < c.length; k++) c[k] /= esc; const d = flacDe(ch, b.sampleRate); x = { d, h: await sumar(d), esc }; movilPadHecho.set(b, x); } await subir(x.h + '.flac', x.d); return { h: x.h, ...(x.esc ? { esc: x.esc } : {}) }; };
  const out = []; for (const t of A.P.pistas.filter((x) => esPads(x) && padsDe(x).some(Boolean)).slice(0, 8)) { const pads = []; for (const [i, p] of padsDe(t).entries()) { const clave = t.id + '/' + i, x = p && await pon(A.padBufs.get(clave)); if (!x) { pads.push(null); continue; }
      const capas = []; for (const [k, c] of (p.capas || []).entries()) { if (c.deriva) { capas.push({ hasta: c.hasta, gan: c.gan || 0, deriva: c.deriva }); continue; } const y = await pon(A.padBufs.get(clave + '/' + k)); if (y) capas.push({ ...y, hasta: c.hasta, gan: c.gan || 0, nombre: c.nombre }); }
      pads.push({ ...x, nombre: p.nombre, gan: p.gan || 0, pan: p.pan || 0, tono: p.tono || 0, grupo: p.grupo || 0, ...(p.sens != null ? { sens: p.sens } : {}), ...(capas.length ? { capas } : {}) }); } if (pads.some(Boolean)) out.push({ id: t.id, nombre: t.nombre, pads }); } return out;
}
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
      const nombre = String(d.nombre || 'Toma').slice(0, 60), archivo = d.mid || d.caja ? null : await window.est.escribirAudio(A.dir, 'Móvil ' + nombre + '.wav', aWav(buf, 24)); if (archivo) A.bufs.set(archivo, buf);
      // El inicio llega en segundos desde el principio; si cae antes del cero, se recorta
      const ini = Number(d.ini) || 0, off = Math.max(0, -ini), t = nuevaPista('audio', (d.gen || d.mid || d.imp || d.caja ? '' : '📱 ') + nombre), nivel = clamp(Number(d.nivel) || 0, -40, 6); t.vol = clamp((Number(d.vol) || 0) + nivel, -60, 6); t.mute = !!d.mute; t.pan = movilNum(d.pan, -1, 1, 0); if (d.eq || d.ins) movilPonerSonido(t, d.eq, d.ins);
      const mid = movilNotas(d.mid); if (d.caja) await movilCaja(t, d.caja, Math.max(0, ini), m.id); else if (mid) { const u = Math.max(...mid.notas.map((x) => x.t + x.d)); Object.assign(t, { tipo: 'inst', inst: mid.inst }); delete t.entrada; t.clips.push({ id: uid(), nombre, ini: Math.max(0, ini) * A.P.bpm / 60, len: Math.max(compas(), Math.ceil(u / compas() - 0.01) * compas()), notas: mid.notas }); }   // tarareado: entra como MIDI
      else t.clips.push({ id: uid(), archivo, nombre, ini: Math.max(0, ini) * A.P.bpm / 60, off, dur: buf.duration - off, gan: -nivel || 0 });
      if (d.mon) movilRemontar(t, movilRegs(d.mon.map?.((r) => (Array.isArray(r) ? [r[0] + Math.max(0, ini), r[1] + Math.max(0, ini), ...r.slice(2)] : null))));
      // Un cambio hecho con Lyria ocupa el sitio de otra pista en ese tramo: allí sus eventos quedan en silencio, no se borran
      const o = d.tapa && A.P.pistas.find((x) => x.id === d.tapa.id || (x.toma && x.toma === d.tapa.id)); t.toma = id; if (o) { const quienes = [o, ...A.P.pistas.filter((x) => x.tapaDe === d.tapa.id && x !== o)]; t.tapaDe = d.tapa.id; t.carpeta = o.carpeta; if (!t.mute) for (const o of quienes) { const s = A.P.bpm / 60, a = Math.max(0, Number(d.tapa.a) * s || 0), b = Number(d.tapa.b) * s || 0; for (const q of [a, b]) for (const c of [...o.clips]) dividirClip(o, c, q); for (const c of o.clips) if (c.ini >= a - 0.001 && c.ini + largoClip(o, c) <= b + 0.001) c.mute = true; } A.P.pistas.splice(A.P.pistas.indexOf(quienes.at(-1)) + 1, 0, t); } else A.P.pistas.push(t); A.P.movil.traidas.push(id); ult = t;
    }
    A.selPista = ult.id; A.selPistas = null; estructura(); aviso((listas.length === 1 ? 'Añadí una toma del móvil como pista nueva.' : `Añadí ${listas.length} tomas del móvil como pistas nuevas.`) + ' Guarda para conservarla' + (listas.length === 1 ? '.' : 's.'), 9000);
  } catch (e) { if (solo) return; if (e.sesion) { if (await movilEntrar(e.message)) return movilTraer(); return; } aviso('No se pudo traer: ' + e.message, 9000); }
  finally { estado(''); }
}
$('bMovil').onclick = async (e) => { const b = e.currentTarget, c = await window.est.movilCuenta(); menuFlotante(b, [['Preparar ahora', () => movilEnviar()], ['Qué pistas viajan', () => { const pistas = movilPlan(); aviso(movilCuantas(pistas.length) + (pistas.length ? ' ' + pistas.map((p) => p.nombre + (p.mute ? ' (en silencio)' : '')).join(' · ') + '.' : '') + ' Cámbialo con el 📱 del inspector, a la izquierda.', 12000); }], ['Traer lo grabado en el móvil', async () => { await movilTraer(); await movilMezcla(true); }], [(movilAuto() ? '✓ ' : '') + 'Preparar la copia del móvil automáticamente', async () => { A.aj = await window.est.ajustes({ movilAuto: !movilAuto() }); aviso(movilAuto() ? 'Studio preparará la copia del móvil en los ratos de reposo y al cerrar.' : 'La copia del móvil solo se prepara cuando la pidas aquí.', 6000); }], [c.email ? 'Salir de ' + c.email : 'Entrar en mi cuenta…', async () => { if (c.email) { await window.est.movilCuenta({ salir: true }); aviso('Has salido de la cuenta en este ordenador.'); } else if (await movilEntrar()) aviso('Ya estás dentro.'); }]]); };
const movilLee = async (ruta) => { const d = (await movilNube({ op: 'leer', ruta })).datos; try { return d ? JSON.parse(new TextDecoder().decode(d)) : null; } catch { return null; } };
/** Panorama que deja el móvil en esa pista, o null si no hay nada que hacer. a: lo que llega; b: lo que ya se aplicó. Si cambió aquí después, manda este ordenador. */
function movilPan(t, a, b) {
  const n = (v) => (Number.isFinite(v) ? clamp(v, -1, 1) : null), va = n(a.pan), vb = n(b.pan), cerca = (x) => x !== null && Math.abs(t.pan - x) < 1e-3; if (va === vb) return null;
  if (n(a.pan0) === null && n(b.pan0) === null) { const v = clamp(t.pan + (va || 0) - (vb || 0), -1, 1); return Math.abs(v - t.pan) < 0.005 ? null : v; }   // copia sin valor de partida: se suma
  const v = va ?? n(b.pan0); return v === null || cerca(v) || !(cerca(n(a.pan0)) || cerca(vb)) ? null : v;
}
/** El volumen y el mute que tocaste en el móvil llegan como propuesta. Son cambios sobre lo que hay aquí: +3 dB sube 3 dB la pista. */
async function movilMezcla(pedida) {
  const m = A.P?.movil, archivo = A.archivo; if (!m) return; const z = await movilLee(m.id + '/mezcla.json'); if (!z?.pistas || z.sello === m.mezcla) return;
  // El móvil cuenta desde la copia que tiene. Si esa copia aún no lleva la última mezcla aplicada, se descuenta lo que ya se aplicó.
  const base = z.base || null; let resta = {}; if (base !== (m.mezcla || null)) { if (base !== (m.mezBase || null) || !m.mezAj) return; resta = m.mezAj; }
  const man = await movilLee(m.id + '/proyecto.json'); if (!man || A.archivo !== archivo) return; const por = new Map(A.P.pistas.map((t) => [t.id, t])), cambios = [], viejos = [], guiaZ = z.pistas['*']?.mon, fuera = guiaZ ? movilFuera() : [], regsV = guiaZ ? movilCortes(guiaZ, resta['*']?.mon, movilHuellaEv(fuera), m.mezEv?.['*']) : null, guia = regsV, sigueGuia = Array.isArray(regsV) && fuera.length > 0, regsG = Array.isArray(regsV) ? regsV : [];
  for (const p of man.pistas) {
    const a = z.pistas[p.id] || { vol: 0, mute: p.mute }, b = resta[p.id] || { vol: 0, mute: !!(z.pistas[p.id] ? a.m0 : p.mute) }, calla = (x) => !!x.mute || x.vol <= -40, dv = calla(a) || calla(b) ? 0 : (+a.vol || 0) - (+b.vol || 0), mute = calla(a) !== calla(b) ? calla(a) : null, u = por.get(p.id);
    const hojas = (p.ids || (u ? (u.tipo === 'carpeta' ? descendientes(u).map((t) => t.id) : [u.id]) : [])).map((id) => por.get(id)).filter((t) => t && (t.tipo === 'audio' || t.tipo === 'inst'));
    const fx = hojas.length === 1 && a.fx && movilVivo(hojas[0]) ? a.fx : null, ahora = fx && movilSonido(hojas[0]), eq = !!fx && JSON.stringify(movilEq(fx.eq)) !== JSON.stringify(movilEq(ahora.eq)), ins = !!fx && JSON.stringify(movilIns(fx.ins)) !== JSON.stringify(movilIns(ahora.ins));
    const pan = hojas.length === 1 ? movilPan(hojas[0], a, b) : null;
    if (hojas.length && (Math.abs(dv) > 0.05 || mute !== null || eq || ins || pan !== null)) cambios.push({ nombre: p.nombre, dv, mute, pan, hojas, fx: eq || ins ? fx : null, eq, ins });
    const regs = hojas.length === 1 ? movilCortes(a.mon, resta[p.id]?.mon, movilHuellaEv([hojas[0]]), m.mezEv?.[p.id]) : null; if (regs) { if (regs === 'viejo') viejos.push(p.nombre); else { let c = cambios.find((x) => x.hojas[0] === hojas[0]); if (!c) cambios.push((c = { nombre: p.nombre, dv: 0, mute: null, hojas })); c.regs = regs; } }
  }
  const hecho = () => { A.P.movil.mezBase = base; A.P.movil.mezcla = z.sello; A.P.movil.mezAj = z.pistas; }; if (!cambios.length) { if (viejos.length && pedida) aviso(`Los cortes hechos en el móvil en ${viejos.join(', ')} no se aplican: esos eventos cambiaron después en este ordenador.`, 9000); return; }
  const q = await preguntar(cambios.some((c) => c.regs) ? 'Hiciste cambios en el móvil' : 'Cambiaste la mezcla en el móvil', cambios.map((c) => `${c.nombre}: ${c.mute === true ? 'en silencio' : (c.mute === false ? 'suena otra vez' : '') + (c.mute === false && c.dv ? ', ' : '') + (c.dv ? (c.dv > 0 ? '+' : '−') + Math.abs(c.dv).toFixed(1).replace('.', ',') + ' dB' : '')}${(c.mute !== null || c.dv) && (c.fx || c.pan != null) ? ', ' : ''}${[c.pan != null && 'panorama ' + fmtPan(c.pan), c.eq && 'ecualizador', c.ins && (c.fx.ins?.length ? 'efectos (' + movilIns(c.fx.ins).map((x) => (x.lim ? 'Limitador' : FX[x.tipo].nombre)).join(', ') + ')' : 'sin efectos')].filter(Boolean).join(', ')}${c.regs ? (c.mute !== null || c.dv || c.fx || c.pan != null ? ', ' : '') + 'cortes y movimientos' : ''}`).join('\n') + (sigueGuia ? '\nLos canales que no viajan al móvil siguen los cambios hechos con «Todos».' : guia && fuera.length ? '\nOjo: los canales que no viajan al móvil no siguen los cambios de estructura, porque sus eventos cambiaron aquí.' : '') + (viejos.length ? `\nNo se aplican los cortes de ${viejos.join(', ')}: esos eventos cambiaron después en este ordenador.` : '') + '\n\n¿La aplico aquí? Se puede deshacer.', ['Aplicar', 'Descartar', 'Ahora no']);
  if (q === 2 || A.archivo !== archivo) return; antes(); hecho(); if (q === 0) for (const c of cambios) if (c.mute) for (const h of c.hojas) h.movil ??= true; if (q === 1) return aviso('Descartada. El móvil volverá a la mezcla de este ordenador cuando guardes.', 6000);
  for (const c of cambios) for (const { id } of c.hojas) { const t = A.P.pistas.find((x) => x.id === id); if (c.mute !== null) t.mute = c.mute; if (c.fx) movilPonerSonido(t, c.fx.eq, c.fx.ins); if (c.pan != null) { const d = c.pan - t.pan; t.pan = c.pan; for (const p of t.auto?.pan?.puntos || []) p.v = clamp(p.v + d, -1, 1); } if (c.dv) { t.vol = clamp(t.vol + c.dv, -60, 6); const a = t.auto?.vol; if (a?.puntos?.length) for (const p of a.puntos) p.v = clamp(p.v + c.dv, -60, 6); } }
  for (const c of cambios) if (c.regs) { const t = A.P.pistas.find((x) => x.id === c.hojas[0].id); movilRemontar(t, c.regs, (e) => !e.mute); if (regsG.length) movilRemontar(t, regsG, (e) => !!e.mute); } if (sigueGuia) for (const t of fuera) movilRemontar(t, regsG);
  { const ev = {}; for (const p of man.pistas) { const t = A.P.pistas.find((x) => x.id === p.id); if (t) ev[p.id] = movilHuellaEv([t]); } ev['*'] = movilHuellaEv(movilFuera()); A.P.movil.mezEv = ev; }
  A.selClips = new Set(); estructura(); aviso('Cambios del móvil aplicados. Guarda para conservarlos.', 7000);
}
/** Al abrir un proyecto: primero, si otro ordenador subió algo más nuevo; después, lo que llegó del móvil. En silencio si no hay conexión o cuenta. */
async function movilAlAbrir() {
  const archivo = A.archivo, sinMirar = NUBE.sinMirar === archivo; NUBE.sinMirar = null;
  try {
    if (!A.P.nube && !A.P.movil) return; if (!(await nubeCuenta())) return; const n = A.P.nube;
    if (n?.version && !sinMirar) {
      const r = await nubePide('mirar', { ...n, archivo }); if (A.archivo !== archivo) return; if (r.version) { NUBE.vers[n.id] = r.version; if (A.P.nube?.id === n.id) A.P.nube = { id: n.id, version: r.version }; }
      if (r.nueva) {   // de verdad es de otro ordenador: se enseñan las dos con su hora, para elegir sabiendo
        const las2 = r.aqui?.cambiado, q = await preguntar(las2 ? `«${A.P.nombre}» cambió en los dos ordenadores` : `Hay una versión más nueva de «${A.P.nombre}»`, nubeCompara(r.nueva, r.aqui, las2 ? 'La de la nube se abre en una carpeta aparte. La de este ordenador no se toca.' : 'La de este ordenador no tiene cambios sin subir.'), [las2 ? 'Abrir la de la nube aparte' : 'Abrir la de la nube', 'Seguir con esta']);
        if (q === 0 && A.archivo === archivo) return nubeBajar(n.id, las2 ? { copia: true } : {}); return; }   // con una versión vieja no se traen tomas: puede que la nueva ya las tenga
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
