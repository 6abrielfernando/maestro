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
/** Unidades que se pueden mandar: carpetas de primer nivel y pistas sueltas que suenan. */
function movilUnidades() {
  const P = A.P, uni = [], suena = (t) => (t.tipo === 'audio' || t.tipo === 'inst') && !t.mute && t.clips.some((c) => !c.mute);
  for (const t of P.pistas) {
    if (t.carpeta && P.pistas.some((x) => x.id === t.carpeta)) continue;
    const hojas = (t.tipo === 'carpeta' ? descendientes(t) : [t]).filter(suena); if (!hojas.length) continue;
    uni.push({ id: t.id, nombre: t.nombre, color: t.color || hojas[0].color, carpeta: t.tipo === 'carpeta', hojas, peso: hojas.reduce((s, h) => s + h.clips.reduce((q, c) => q + (h.tipo === 'audio' ? c.dur * P.bpm / 60 : c.len), 0), 0) });
  }
  return uni;
}
/** Copia del proyecto en la que solo suenan esas pistas. Con instrumentos del rack, callan las demás pistas que tocan el mismo. */
function movilSolo(ids) {
  const P = JSON.parse(JSON.stringify(A.P)); P.metronomo = false; const racks = new Set(P.pistas.filter((t) => ids.has(t.id) && t.rack).map((t) => t.rack));
  for (const t of P.pistas) { t.solo = ids.has(t.id); if (!ids.has(t.id) && t.rack && racks.has(t.rack)) t.mute = true; }
  for (const r of P.rack || []) r.solo = racks.has(r.id);
  return P;
}
const movilHex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const movilB64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
function movilPicos(ch, sr) { const paso = Math.floor(sr / 20), n = Math.ceil(ch[0].length / paso), o = new Uint8Array(n); for (let i = 0; i < n; i++) { let m = 0; for (const d of ch) { const f = Math.min(d.length, (i + 1) * paso); for (let j = i * paso; j < f; j += 3) { const v = Math.abs(d[j]); if (v > m) m = v; } } o[i] = Math.min(255, Math.round(Math.sqrt(m) * 255)); } return movilB64(o); }   // raíz: se ven mejor los sonidos suaves
async function movilRemuestrear(buf, sr, largo) { const c = new OfflineAudioContext(2, largo, sr), s = c.createBufferSource(); s.buffer = buf; s.connect(c.destination); s.start(); const b = await c.startRendering(); return [b.getChannelData(0), b.getChannelData(1)]; }
const respiro = () => new Promise((r) => setTimeout(r, 0));

async function movilEnviar() {
  if (A.grab || !A.P) return;
  const uni = movilUnidades(); if (!uni.length) return aviso('No suena ninguna pista: no hay nada que enviar.');
  if (!(await movilSesion())) return;
  // De entrada: hasta 8 pistas. Si hay más, van solas las carpetas y las que más suenan; el resto viaja junto.
  const propias = new Set((uni.length <= MOVIL_MAX ? uni : [...uni].sort((a, b) => b.carpeta - a.carpeta || b.peso - a.peso).slice(0, MOVIL_MAX - 1)).map((u) => u.id));
  const v = await dialogo('Enviar al móvil', [{ tipo: 'nota', etiqueta: 'Cada pista viaja ya grabada, con sus plugins y efectos. Un iPhone va bien con unas ' + MOVIL_MAX + ' pistas.' },
    ...uni.map((u) => ({ id: u.id, etiqueta: (u.carpeta ? '📁 ' : '') + u.nombre + (u.hojas.length > 1 ? ' (' + u.hojas.length + ' pistas)' : ''), tipo: 'sel', valor: propias.has(u.id) ? 'p' : 'r', opciones: [{ v: 'p', t: 'En su propia pista' }, { v: 'r', t: 'Junta con el resto' }, { v: 'n', t: 'No enviar' }] }))], 'Enviar');
  if (!v) return;
  const pistas = uni.filter((u) => v[u.id] === 'p').map((u) => ({ id: u.id, nombre: u.nombre, color: u.color, ids: new Set(u.hojas.map((h) => h.id)) })), resto = uni.filter((u) => v[u.id] === 'r');
  if (resto.length) pistas.push({ id: 'resto', nombre: resto.length === 1 ? resto[0].nombre : 'Resto', color: resto[0].color, ids: new Set(resto.flatMap((u) => u.hojas.map((h) => h.id))) });
  if (!pistas.length) return aviso('No has elegido ninguna pista.'); if (A.motor.sonando) stop();
  // Guardado antes y después: al enviar se quitan de la nube las tomas que ya están en el proyecto, así que el proyecto tiene que estar en el disco
  if ((A.sucio || !A.archivo) && !(await guardar())) return aviso('Para enviarlo al móvil, guarda antes el proyecto.');
  try { const r = await movilSubir(pistas); await guardar(); aviso(`«${A.P.nombre}» ya está en tu móvil: ${r.pistas} pistas${r.subidos ? ', ' + (r.bytes / 1048576).toFixed(1) + ' MB' : ' (sin cambios de audio)'}. Ábrelo en ${MOVIL_WEB}`, 10000); }
  catch (e) { if (e.sesion) { estado(''); if (await movilEntrar(e.message)) return movilEnviar(); return; } aviso('No se pudo enviar: ' + e.message, 9000); }
  finally { estado(''); if (motorEsNativo()) A.motor.enviar(); }
}
async function movilSubir(pistas) {
  const P = A.P, sr = A.ctx.sampleRate > 48000 ? 48000 : A.ctx.sampleRate, neg = 60 / P.bpm, fin = finProyecto(P), largo = Math.ceil((fin * neg + 3) * sr), finCola = fin + 3 / neg;
  if (!P.movil) { P.movil = { id: crypto.randomUUID(), traidas: [] }; A.sucio = true; await guardar(); } const dir = P.movil.id;
  estado('Conectando con la nube…'); const hay = new Set((await movilNube({ op: 'listar', ruta: dir + '/audio' })).lista), usados = new Set(); let subidos = 0, bytes = 0, peso = 0, cola = [];
  const subir = async (nombre, datos) => { usados.add(nombre); if (hay.has(nombre)) return; hay.add(nombre); subidos++; bytes += datos.length; const p = movilNube({ op: 'subir', ruta: dir + '/audio/' + nombre, datos }); p.catch(() => {}); cola.push(p); if (cola.length >= 4) await cola.shift(); };
  const sumar = async (d) => movilHex(await crypto.subtle.digest('SHA-1', d)), salida = [];
  for (const [i, p] of [...pistas, null].entries()) {
    const rotulo = p ? `Móvil: «${p.nombre}» (${i + 1} de ${pistas.length})…` : 'Móvil: la mezcla…'; estado(rotulo);
    // La mezcla se oye tal como está en el ordenador (con sus solos y enmudecidos)
    const buf = await iaMezclar(p ? movilSolo(p.ids) : { ...JSON.parse(JSON.stringify(P)), metronomo: false }, 0, finCola), ch = await movilRemuestrear(buf, sr, largo);
    if (!p) { const d = flacDe(ch, sr), n = 'mezcla-' + (await sumar(d)) + '.flac'; await subir(n, d); salida.mezcla = { archivo: n, bytes: d.length, picos: movilPicos(ch, sr) }; break; }
    const tam = MOVIL_TRAMO * sr, segs = [];
    for (let a = 0; a < largo; a += tam) {
      const t = ch.map((c) => c.subarray(a, Math.min(largo, a + tam))); let pico = 0; for (const c of t) for (let k = 0; k < c.length; k += 2) { const x = Math.abs(c[k]); if (x > pico) pico = x; }
      if (pico < 3e-5) { segs.push(null); continue; }   // tramo en silencio: no se sube
      const d = flacDe(t, sr), h = await sumar(d); await subir(h + '.flac', d); peso += d.length; segs.push(h); await respiro();
    }
    if (segs.some(Boolean)) salida.push({ id: p.id, nombre: p.nombre, color: p.color, segs, picos: movilPicos(ch, sr) });
  }
  await Promise.all(cola); estado('Móvil: terminando…');
  const man = { v: 1, id: dir, nombre: P.nombre, bpm: P.bpm, compas: P.compas, sr, tramo: MOVIL_TRAMO, muestras: largo, bytes: peso, actualizado: new Date().toISOString(), pistas: [...salida], mezcla: salida.mezcla, traidas: P.movil.traidas };
  await movilNube({ op: 'subir', ruta: dir + '/proyecto.json', tipo: 'json', datos: JSON.stringify(man) });
  // Limpieza: tramos que ya no usa nadie y tomas que ya están en el proyecto
  const sobra = [...hay].filter((n) => !usados.has(n)).map((n) => dir + '/audio/' + n), tomas = (await movilNube({ op: 'listar', ruta: dir + '/tomas' })).lista.filter((n) => P.movil.traidas.includes(n.replace(/\.\w+$/, ''))).map((n) => dir + '/tomas/' + n);
  if (sobra.length + tomas.length) await movilNube({ op: 'borrar', rutas: [...sobra, ...tomas] });
  marcarSucio(); return { pistas: salida.length, subidos, bytes };
}
async function movilNuevas() { const m = A.P?.movil; if (!m) return []; return (await movilNube({ op: 'listar', ruta: m.id + '/tomas' })).lista.filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).filter((id) => !m.traidas.includes(id)); }
async function movilTraer() {
  if (A.grab) return; const m = A.P?.movil; if (!m) return aviso('Este proyecto aún no se ha enviado al móvil.');
  if (!(await movilSesion())) return; estado('Buscando tomas del móvil…');
  try {
    const ids = await movilNuevas(); if (!ids.length) return aviso('No hay tomas nuevas en el móvil.'); const listas = [];
    for (const [i, id] of ids.entries()) {
      estado(`Trayendo toma ${i + 1} de ${ids.length}…`); const j = (await movilNube({ op: 'leer', ruta: m.id + '/tomas/' + id + '.json' })).datos, a = (await movilNube({ op: 'leer', ruta: m.id + '/tomas/' + id + '.flac' })).datos; if (!j || !a) continue;   // aún se está subiendo
      const d = JSON.parse(new TextDecoder().decode(j)), buf = await A.ctx.decodeAudioData(a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength)); listas.push({ id, d, buf });
    }
    if (!listas.length) return aviso('Las tomas todavía se están subiendo desde el móvil. Prueba en un momento.');
    antes(); let ult = null;
    for (const { id, d, buf } of listas.sort((x, y) => String(x.d.creada).localeCompare(String(y.d.creada)))) {
      const nombre = String(d.nombre || 'Toma').slice(0, 60), archivo = await window.est.escribirAudio(A.dir, 'Móvil ' + nombre + '.wav', aWav(buf, 24)); A.bufs.set(archivo, buf);
      // El inicio llega en segundos desde el principio; si cae antes del cero, se recorta
      const ini = Number(d.ini) || 0, off = Math.max(0, -ini), t = nuevaPista('audio', '📱 ' + nombre); t.vol = clamp(Number(d.vol) || 0, -60, 6);
      t.clips.push({ id: uid(), archivo, nombre, ini: Math.max(0, ini) * A.P.bpm / 60, off, dur: buf.duration - off, gan: 0 }); A.P.pistas.push(t); m.traidas.push(id); ult = t;
    }
    A.selPista = ult.id; A.selPistas = null; estructura(); aviso(listas.length === 1 ? 'Toma añadida como pista nueva.' : listas.length + ' tomas añadidas como pistas nuevas.');
  } catch (e) { if (e.sesion) { if (await movilEntrar(e.message)) return movilTraer(); return; } aviso('No se pudo traer: ' + e.message, 9000); }
  finally { estado(''); }
}
$('bMovil').onclick = async (e) => { const b = e.currentTarget, c = await window.est.movilCuenta(); menuFlotante(b, [['Enviar este proyecto al móvil…', () => movilEnviar()], ['Traer lo grabado en el móvil', () => movilTraer()], [c.email ? 'Salir de ' + c.email : 'Entrar en mi cuenta…', async () => { if (c.email) { await window.est.movilCuenta({ salir: true }); aviso('Has salido de la cuenta en este ordenador.'); } else if (await movilEntrar()) aviso('Ya estás dentro.'); }]]); };
/** Al abrir un proyecto que viajó al móvil, avisa si hay tomas nuevas (en silencio si no hay conexión o sesión). */
async function movilAvisar() { try { if (!A.P?.movil || !(await window.est.movilCuenta()).email) return; const n = (await movilNuevas()).length; if (n) aviso(`Tienes ${n === 1 ? 'una toma nueva' : n + ' tomas nuevas'} en el móvil. Pulsa 📱 Móvil → «Traer lo grabado en el móvil».`, 10000); } catch {} }
