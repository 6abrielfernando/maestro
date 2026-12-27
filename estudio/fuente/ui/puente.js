// Puente con Respondo: la Consola (iPad o iPhone) maneja Studio a través de un servidor local que abre el proceso principal.
// Aquí llegan sus órdenes. Solo se aceptan las de esta lista: el puente no ejecuta código ni lee archivos.
const PUENTE = { canal: null, pads: null, cmds: null };
const puentePista = (id) => { const t = [...A.P.pistas, ...(A.P.rack || []), A.P.master].find((x) => x.id === id); if (!t) throw new Error('Esa pista ya no existe.'); return t; };
let puenteRepinta = 0; const puentePintar = () => { clearTimeout(puenteRepinta); puenteRepinta = setTimeout(() => { pintarCabeceras(); pintarInspector(); pintarMezclador(); }, 120); };
// Bounce: mezcla a una pista de audio nueva. Siempre pregunta qué mezclar: solo las pistas seleccionadas, o todo lo que se escucha.
// Entre localizadores si hay ciclo; si no, todo el proyecto.
async function bouncePista() {
  if (A.grab) return; const sel = pistasSel().filter((t) => t.tipo !== 'rack'), hojas = [...new Set(sel.flatMap((t) => (t.tipo === 'carpeta' ? descendientes(t) : [t])))];
  const ini = A.loc.ciclo && A.loc.r > A.loc.l ? A.loc.l : 0, fin = A.loc.ciclo && A.loc.r > A.loc.l ? A.loc.r : finProyecto(A.P); if (fin <= ini) return aviso('No hay nada que bouncear.');
  const nombres = hojas.slice(0, 3).map((t) => '«' + t.nombre + '»').join(', ') + (hojas.length > 3 ? ' y ' + (hojas.length - 3) + ' más' : '');
  const v = await dialogo('Bounce', [{ id: 'que', etiqueta: 'Qué quieres mezclar', tipo: 'sel', valor: hojas.length ? 'sel' : 'todo', opciones: [...(hojas.length ? [{ v: 'sel', t: (hojas.length === 1 ? 'Solo la pista seleccionada: ' : 'Solo las ' + hojas.length + ' pistas seleccionadas: ') + nombres }] : []), { v: 'todo', t: 'Todo lo que se escucha' }] },
    { id: 'tramo', etiqueta: 'Tramo', tipo: 'sel', valor: 'x', opciones: [{ v: 'x', t: A.loc.ciclo && A.loc.r > A.loc.l ? 'Entre los localizadores (el ciclo está activo)' : 'Todo el proyecto' }] }], 'Hacer el bounce'); if (!v) return;
  if (A.motor.sonando) stop(); const soloSel = v.que === 'sel', ids = new Set(hojas.map((t) => t.id)), rotulo = soloSel ? (hojas.length === 1 ? hojas[0].nombre : hojas.length + ' pistas') : 'Mezcla';
  estado('Bounce de ' + (soloSel ? rotulo : 'todo lo que se escucha') + '…');
  try {
    const P = JSON.parse(JSON.stringify(A.P)); if (soloSel) for (const x of [...P.pistas, ...(P.rack || [])]) { x.solo = ids.has(x.id); if (ids.has(x.id)) x.mute = false; }
    const buf = await iaMezclar(P, ini, fin); if (motorEsNativo()) A.motor.enviar();
    if (iaMedir(buf, 0, buf.duration).silencio) return aviso(soloSel ? 'Esas pistas están en silencio en ese tramo.' : 'No suena nada en ese tramo.');
    antes(); const archivo = await window.est.escribirAudio(A.dir, 'Bounce ' + rotulo + '.wav', aWav(buf, 24)); A.bufs.set(archivo, buf);
    const n = nuevaPista('audio', soloSel && hojas.length === 1 ? hojas[0].nombre + ' (bounce)' : soloSel ? 'Bounce de ' + hojas.length + ' pistas' : 'Bounce de la mezcla');
    const ult = soloSel ? hojas[hojas.length - 1] : null, i = ult ? A.P.pistas.indexOf(ult) : -1; A.P.pistas.splice(i < 0 ? A.P.pistas.length : i + 1, 0, n); if (ult?.carpeta) n.carpeta = ult.carpeta;
    n.clips.push({ id: uid(), archivo, nombre: n.nombre, ini, off: 0, dur: Math.min(buf.duration, (fin - ini) * 60 / A.P.bpm), gan: 0 });
    // Para no oír lo mismo dos veces: con una selección se enmudecen las originales; con toda la mezcla, la pista nueva entra enmudecida.
    if (soloSel) for (const t of hojas) t.mute = true; else n.mute = true;
    A.selPista = n.id; A.selPistas = null; estructura(); aviso(soloSel ? 'Bounce hecho. ' + (hojas.length === 1 ? 'La pista original queda enmudecida.' : 'Las pistas originales quedan enmudecidas.') : 'Bounce hecho. La pista nueva entra enmudecida, para no doblar la mezcla.', 6000);
  } finally { estado(''); }
}
// ---------- congelar instrumentos ----------
// Congelar una pista de instrumento: su sonido (instrumento + inserciones) se graba en un audio, la pista pasa a reproducir ese audio
// y el plugin se descarga del motor. Todo lo original (notas, instrumento con su estado, inserciones, automatización) queda guardado
// en la pista y vuelve tal cual al descongelar. Sirve para aligerar el ordenador y para abrir el proyecto donde no estén esos plugins.
// Lo que sigue vivo en la pista congelada: volumen, panorama, envíos, EQ de canal, salida y su automatización.
const CANAL_AUTO = /^(vol|pan|env\d)$/;
const enRack = (t) => t.tipo === 'inst' && !!t.rack && (A.P.rack || []).some((r) => r.id === t.rack);
const congelable = (t) => t.tipo === 'inst' && !t.congelado && !enRack(t);
async function congelarRender(t) {
  const neg = 60 / A.P.bpm; if (!t.clips.length) return null;
  const ini = Math.max(0, Math.min(...t.clips.map((c) => c.ini))), finNotas = Math.max(...t.clips.map((c) => c.ini + (c.len || 0))), fin = finNotas + Math.ceil(6 / neg);   // 6 s de cola: release y reverbs
  const P = JSON.parse(JSON.stringify(A.P)); P.master.vol = 0; if (P.master.eq) P.master.eq.on = false; if (Array.isArray(P.master.inserts)) P.master.inserts = P.master.inserts.map(() => null);
  for (const x of [...P.pistas, ...(P.rack || [])]) x.solo = x.id === t.id;
  // La pista se graba «antes del fader»: sin volumen, panorama, envíos ni EQ de canal, que siguen funcionando sobre el audio congelado
  const q = P.pistas.find((x) => x.id === t.id); q.mute = false; q.vol = 0; q.pan = 0; q.out = 'master'; q.envios = (q.envios || []).map(() => null); if (q.eq) q.eq.on = false;
  for (const k of Object.keys(q.auto || {})) if (CANAL_AUTO.test(k)) delete q.auto[k];
  iaObra([t.id], ini, finNotas);
  try { const buf = await iaMezclar(P, ini, fin); if (motorEsNativo()) A.motor.enviar();
    if (iaMedir(buf, 0, buf.duration).silencio) return { silencio: true };
    // Se quita el silencio del final, sin cortar antes de la última nota
    let ult = 0; for (let ch = 0; ch < buf.numberOfChannels; ch++) { const d = buf.getChannelData(ch); for (let i = d.length - 1; i > ult; i--) if (Math.abs(d[i]) > 1e-4) { ult = i; break; } }
    const dur = Math.min(buf.duration, Math.max((finNotas - ini) * neg, ult / buf.sampleRate + 0.05));
    return { buf, ini, dur };
  } finally { iaObra(); }
}
async function congelarPistas(ts) {
  if (A.grab) return; const rack = ts.filter((t) => enRack(t)).map((t) => t.nombre); ts = ts.filter(congelable);
  if (!ts.length) return aviso(rack.length ? 'Las pistas que tocan un instrumento del rack aún no se pueden congelar.' : 'No hay pistas de instrumento sin congelar en la selección.', 4000);
  if (A.motor.sonando) stop(); if (motorEsNativo()) await A.motor.estados?.();   // guarda el estado actual de cada plugin, para que vuelva igual
  const hechas = [], fallos = []; let paso = false;
  for (const [i, t] of ts.entries()) {
    estado(`Congelando «${t.nombre}»${ts.length > 1 ? ` (${i + 1} de ${ts.length})` : ''}…`);
    try {
      const r = await congelarRender(t); if (!r) { fallos.push(t.nombre + ' (no tiene eventos)'); continue; } if (r.silencio) { fallos.push(t.nombre + ' (no suena: ¿está cargado su instrumento?)'); continue; }
      const archivo = await window.est.escribirAudio(A.dir, 'Congelada ' + t.nombre + '.wav', aWav(r.buf, 24)); A.bufs.set(archivo, r.buf);
      if (!paso) { antes(); paso = true; }
      const orig = JSON.parse(JSON.stringify(t)); delete orig.capas;
      for (const c of t.clips) A.selClips.delete(c.id);
      t.congelado = { orig, archivo, fecha: new Date().toISOString() };
      t.tipo = 'audio'; t.clips = [{ id: uid(), archivo, nombre: '❄ ' + t.nombre, ini: r.ini, off: 0, dur: r.dur, gan: 0 }];
      t.inserts = (t.inserts || []).map(() => null); delete t.vsti; delete t.inst; delete t.pads; t.arm = false; t.monitor = false;
      t.auto = Object.fromEntries(Object.entries(t.auto || {}).filter(([k]) => CANAL_AUTO.test(k))); t.autoCarriles = (t.autoCarriles || []).filter((k) => CANAL_AUTO.test(k)); if (!t.autoCarriles.length) t.autoCarriles = ['vol'];
      hechas.push(t.nombre);
    } catch (e) { fallos.push(t.nombre + ' (' + e.message + ')'); }
  }
  estado(''); estructura();
  const txt = (hechas.length ? (hechas.length === 1 ? `«${hechas[0]}» congelada.` : hechas.length + ' pistas congeladas.') + ' Sus plugins se han descargado.' : 'No se ha congelado nada.') + (fallos.length ? ' Sin congelar: ' + fallos.join(', ') + '.' : '') + (rack.length ? ' Las pistas del rack no se congelan todavía.' : '');
  aviso(txt, fallos.length || rack.length ? 8000 : 4000); return hechas.length;
}
async function descongelarPistas(ts) {
  ts = ts.filter((t) => t.congelado); if (!ts.length) return aviso('No hay pistas congeladas en la selección.');
  if (A.motor.sonando) stop();
  // ¿Están en este equipo los plugins que hacen falta?
  const ids = (o) => [o.vsti?.id, ...(o.inserts || []).filter((x) => x?.tipo === 'vst').map((x) => x.id)].filter(Boolean), falta = [];
  if (PLUG.lista.length) for (const t of ts) for (const id of ids(t.congelado.orig)) if (!PLUG.lista.some((p) => p.id === id)) { const o = t.congelado.orig, n = o.vsti?.id === id ? o.vsti.nombre : (o.inserts.find((x) => x?.id === id) || {}).nombre; falta.push(`${n || id} (en «${t.nombre}»)`); }
  if (falta.length && (await window.est.confirmar('Faltan plugins en este ordenador', 'No están instalados: ' + [...new Set(falta)].join(', ') + '. Si descongelas, esas pistas no sonarán hasta que los instales. Mientras estén congeladas, suenan bien.', ['Descongelar igualmente', 'Cancelar'])) !== 0) return;
  antes();
  for (const t of ts) {
    const o = t.congelado.orig, vivo = { nombre: t.nombre, color: t.color, vol: t.vol, pan: t.pan, mute: t.mute, solo: t.solo, out: t.out, envios: t.envios, eq: t.eq, carpeta: t.carpeta, alto: t.alto, autoVis: t.autoVis };
    const autoCanal = Object.fromEntries(Object.entries(t.auto || {}).filter(([k]) => CANAL_AUTO.test(k))), autoResto = Object.fromEntries(Object.entries(o.auto || {}).filter(([k]) => !CANAL_AUTO.test(k)));
    for (const c of t.clips) A.selClips.delete(c.id);
    for (const k of Object.keys(t)) if (k !== 'id') delete t[k];
    Object.assign(t, o, vivo); if (vivo.carpeta === undefined) delete t.carpeta; t.auto = { ...autoResto, ...autoCanal };
    t.autoCarriles = [...new Set([...(o.autoCarriles || []), ...Object.keys(autoCanal)])];
  }
  estructura(); aviso(ts.length === 1 ? `«${ts[0].nombre}» descongelada: vuelven sus notas y sus plugins.` : ts.length + ' pistas descongeladas.', 4000);
}
/** Botón general: congela todos los instrumentos VST que aún suenan en vivo; si ya están todos congelados, ofrece descongelarlos. */
async function congelarTodo() {
  const vst = A.P.pistas.filter((t) => congelable(t) && t.vsti && t.clips.length);
  if (vst.length) return congelarPistas(vst);
  const cong = A.P.pistas.filter((t) => t.congelado); if (!cong.length) return aviso('No hay instrumentos VST que congelar.');
  if ((await window.est.confirmar('Todo está congelado', `¿Descongelar las ${cong.length} pistas congeladas?`, ['Descongelar', 'Cancelar'])) === 0) descongelarPistas(cong);
}
const congelarSel = () => { const ts = pistasSel(); if (ts.length && ts.every((t) => t.congelado)) return descongelarPistas(ts); return congelarPistas(ts.flatMap((t) => (t.tipo === 'carpeta' ? descendientes(t) : [t]))); };
// Transporta las notas de los eventos MIDI seleccionados (o de la selección del editor de teclas)
function transportar(semis) {
  semis = Math.round(semis) || 0; if (!semis) return 0; let n = 0; const tocar = [];
  for (const t of A.P.pistas) for (const c of t.clips) if (A.selClips.has(c.id) && c.notas) tocar.push(...c.notas);
  if (!tocar.length) { const t = pista(A.selPista); if (t?.tipo === 'inst') for (const c of t.clips) tocar.push(...(c.notas || [])); }
  if (!tocar.length) return 0; antes(); for (const x of tocar) { x.n = clamp(x.n + semis, 0, 127); n++; } estructura(); return n;
}
const PUENTE_ORDENES = {
  estado() {
    const P = A.P; if (!P) return { abierto: true, proyecto: null, pistas: [] };
    const cmp = compas(), b = A.motor.sonando ? A.motor.posBeat() : A.cursor, niv = (id) => { const v = A.motor.nivel?.(id); return Array.isArray(v) ? Math.max(v[0] || 0, v[1] || 0) : +v || 0; };
    const una = (t) => ({ id: t.id, nombre: t.nombre, tipo: t.tipo, color: t.color, vol: +(+t.vol).toFixed(1), pan: +(+t.pan).toFixed(2), mute: !!t.mute, solo: !!t.solo, arm: !!t.arm, monitor: !!t.monitor, nivel: +niv(t.id).toFixed(3) });
    return { abierto: true, proyecto: P.nombre, sonando: !!A.motor.sonando, grabando: !!A.grab, bpm: P.bpm, compas: P.compas.join('/'), posicion: `${Math.floor(b / cmp) + 1}.${Math.floor(b % cmp) + 1}`, ciclo: !!A.loc.ciclo, metronomo: !!P.metronomo, iman: !!A.rejilla.on,
      herramienta: A.herramienta, sel: A.selPista, canal: PUENTE.canal, pads: PUENTE.pads && esPads(pista(PUENTE.pads)) ? PUENTE.pads : null, hayPads: P.pistas.filter(esPads).map((t) => ({ id: t.id, nombre: t.nombre })), asistente: !!paneles.asistente, nativo: motorEsNativo(),
      pistas: [...P.pistas.filter((t) => t.tipo !== 'carpeta').map(una), ...(P.rack || []).map(una), { ...una(P.master), nombre: 'Salida', tipo: 'master' }] };
  },
  async cmd({ id }) {
    PUENTE.cmds = PUENTE.cmds || new Set([...ATAJOS.map((x) => x[1]), 'bounce']); if (!PUENTE.cmds.has(id)) throw new Error('Orden desconocida: ' + id);
    if (ACC[id]) ACC[id](); else comando(id);   // sin esperar: algunas abren diálogos en el ordenador
    return { ok: true };
  },
  pista({ id, vol, pan, mute, solo, arm, monitor, sel }) {
    const t = puentePista(id);
    if (Number.isFinite(+vol) && vol !== null && vol !== undefined) { t.vol = clamp(+vol, -60, 6); A.motor.ponerVol(t); }
    if (Number.isFinite(+pan) && pan !== null && pan !== undefined) { t.pan = clamp(+pan, -1, 1); A.motor.ponerPan(t); }
    if (typeof mute === 'boolean') { t.mute = mute; A.motor.aplicarMute(); } if (typeof solo === 'boolean') { t.solo = solo; A.motor.aplicarMute(); }
    if (typeof arm === 'boolean' && (t.tipo === 'audio' || t.tipo === 'inst')) { for (const x of A.P.pistas) if (x !== t && arm) x.arm = false; t.arm = arm; }
    if (typeof monitor === 'boolean' && t.tipo === 'audio') { t.monitor = monitor; A.ctx.resume(); conectarMonitores(); }
    if (sel && t.id !== 'master') { A.selPista = t.id; pintar(); }
    A.sucio = true; puentePintar(); return { ok: true };
  },
  // Mover el cursor desde la consola. «px» son píxeles de pantalla: con el zoom alejado, el mismo gesto recorre más música.
  mover({ dir, px, compases }) {
    if (A.grab) return { ok: false, error: 'No se mueve el cursor durante una grabación.' };
    const cmp = compas(), d = dir < 0 ? -1 : 1; let b = A.motor.sonando ? A.motor.posBeat() : A.cursor;
    if (compases) b = d < 0 ? (Math.ceil(b / cmp - 1e-6) - compases) * cmp : (Math.floor(b / cmp + 1e-6) + compases) * cmp;
    else b += d * clamp(+px || 40, 1, 2000) / A.zoom;
    b = Math.max(0, b); irA(b);
    const ancho = ($('lienzo')?.clientWidth || 800) / A.zoom; if (b < A.scrollX || b > A.scrollX + ancho * 0.95) { A.scrollX = Math.max(0, b - ancho * (d < 0 ? 0.8 : 0.2)); pintar(); }
    return { ok: true, pos: +b.toFixed(3) };
  },
  transportar({ semis }) { const n = transportar(+semis); return { ok: n > 0, notas: n, error: n ? undefined : 'Selecciona un evento MIDI o una pista de instrumento.' }; },
  herramienta({ id }) { if (!HERR.some((h) => h[0] === id)) throw new Error('Herramienta desconocida.'); A.herramienta = id; pintarHerramientas(); return { ok: true }; },
  // Editor de canal en la consola: EQ, inserciones propias y envíos
  canal({ id }) {
    const t = puentePista(id || PUENTE.canal || A.selPista), ds = [...A.P.pistas.filter((x) => x.tipo === 'fx' || x.tipo === 'grupo')];
    return { id: t.id, nombre: t.nombre, tipo: t.tipo, vol: t.vol, pan: t.pan, eq: { on: t.eq?.on !== false, bandas: (t.eq?.bandas || []).map((b) => ({ tipo: b.tipo, f: Math.round(b.f), g: +(+b.g).toFixed(1), q: +(+b.q).toFixed(2), on: !!b.on })) },
      inserts: (t.inserts || []).map((x, i) => (!x ? null : x.tipo === 'vst' ? { i, tipo: 'vst', nombre: x.nombre, on: x.on !== false } : { i, tipo: x.tipo, nombre: FX[x.tipo].nombre, on: x.on !== false, p: Object.entries(FX[x.tipo].p).filter(([k]) => x.tipo !== 'dineq' || (/^(f|umbral|int|rango)\d/.test(k) && x.p['on' + k.slice(-1)] >= 0.5)).map(([k, d]) => ({ k, unidad: d[3] || '', min: d[0], max: d[1], v: x.p[k] })) })).filter(Boolean),
      envios: (t.envios || []).map((e, i) => (e ? { i, a: e.a, nombre: ds.find((d) => d.id === e.a)?.nombre || '—', nivel: e.nivel, on: e.on !== false } : null)).filter(Boolean) };
  },
  canalPoner({ id, eq, insert, envio }) {
    const t = puentePista(id);
    if (eq) { const b = t.eq?.bandas?.[eq.i | 0]; if (!b) throw new Error('Banda no válida.'); if (Number.isFinite(+eq.f)) b.f = clamp(+eq.f, 20, 20000); if (Number.isFinite(+eq.g)) b.g = clamp(+eq.g, -24, 24); if (Number.isFinite(+eq.q)) b.q = clamp(+eq.q, 0.1, 18); if (typeof eq.on === 'boolean') b.on = eq.on; A.motor.ponerEq(t); }
    if (insert) { const x = t.inserts?.[insert.i | 0]; if (!x) throw new Error('Ranura vacía.'); if (typeof insert.on === 'boolean') { x.on = insert.on; estructura(); } if (insert.p && x.tipo !== 'vst') { for (const [k, v] of Object.entries(insert.p)) { const d = FX[x.tipo].p[k]; if (d && Number.isFinite(+v)) x.p[k] = clamp(+v, d[0], d[1]); } A.motor.ponerFx(t, insert.i | 0); } }
    if (envio) { const e = t.envios?.[envio.i | 0]; if (!e) throw new Error('Envío vacío.'); if (Number.isFinite(+envio.nivel)) { e.nivel = clamp(+envio.nivel, -60, 6); A.motor.ponerEnvio?.(t, envio.i | 0); } if (typeof envio.on === 'boolean') { e.on = envio.on; estructura(); } }
    A.sucio = true; puentePintar(); return { ok: true };
  },
  canalCerrar() { PUENTE.canal = null; return { ok: true }; },
  // Pads en la consola: lista de los 16 y toque en directo
  pads({ id }) { const t = pista(id || PUENTE.pads); if (!esPads(t)) throw new Error('Esa pista no es un instrumento Pads.'); return { id: t.id, nombre: t.nombre, pads: padsDe(t).map((p, i) => ({ i, nombre: p ? p.nombre : '', lleno: !!p, color: PAD_COLORES[i % 8] })) }; },
  pad({ id, i, on, v }) { const t = pista(id); if (!esPads(t) || !(i >= 0 && i < 16) || !t.pads[i | 0]) return { ok: false }; tocarPad(t, i | 0, !!on, clamp(Math.round(+v || 110), 1, 127)); return { ok: true }; },
  padsCerrar() { PUENTE.pads = null; return { ok: true }; },
};
window.est.al('puente', async ({ id, tipo, datos }) => { let r; try { const f = PUENTE_ORDENES[tipo]; if (!f) throw new Error('Petición desconocida.'); r = await f(datos || {}); } catch (e) { r = { error: e.message }; } window.est.puenteResp({ id, r }); });
// Botón del editor de canal: lo abre también en la consola de Respondo
async function canalAConsola(t) { if (!(await window.est.puenteRespondo())) return aviso('No veo la consola de Respondo. Ábrela en el iPad con Respondo en marcha en este ordenador.', 7000); PUENTE.canal = t.id; aviso('Canal «' + t.nombre + '» abierto en la consola de Respondo.', 4000); }
