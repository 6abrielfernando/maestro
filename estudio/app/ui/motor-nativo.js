// Motor nativo: la mezcla corre en el programa studio-motor (carga plugins VST3 / AU y saca el audio por la tarjeta).
// Tiene la misma interfaz que Motor (motor-audio.js), así el resto de Studio no cambia.
// Hace: audio, notas, ruteo, envíos, EQ de canal, automatización (también controladores MIDI), metrónomo, warp y afinación, y exportar.
// Fundidos de los eventos con cuatro curvas. Al grabar manda el nivel de la entrada y los picos de la toma.
// También graba la entrada de la tarjeta, recibe notas en directo y trae los efectos e instrumentos propios de Studio. Todavía no hace: monitorizar la entrada.
// Es el motor por defecto. Si no está instalado, Studio usa el motor interno (Web Audio).
class MotorNativo {
  constructor(P) { this.P = P; this.nativo = true; this.tiras = new Map(); this.sonando = false; this.b0 = 0; this.t0 = 0; this.niveles = {}; this.fxDatos = {}; this.ultimo = { beat: 0, t: performance.now() }; this.enviar(); }
  orden(o) { return window.est.motorOrden(o); }
  construir() { this.enviar(); }
  enviar() { clearTimeout(this.tEnv); this.tEnv = setTimeout(() => this.enviarYa(), 80); }
  // Los eventos con warp o afinación se procesan en Studio y el motor lee el resultado de un archivo
  async archivoProcesado(c) {
    // Si se está recalculando, se espera: antes se guardaba el audio viejo con la firma del ajuste nuevo, y sonaba distinto de lo que se veía
    for (let k = 0; A.obras.has(c.id) && k < 50; k++) { await A.obras.get(c.id).obra.catch(() => {}); await 0; }
    const buf = A.proc.get(c.id); if (!buf) return null; const ya = MotorNativo.escritos.get(buf); if (ya && ya.dir === A.dir) return ya.nombre;
    const dir = A.dir, nombre = window.est.escribirAudio(dir, `_proc-${c.id}.wav`, aWav(buf, 24)); MotorNativo.escritos.set(buf, { nombre, dir }); nombre.catch(() => MotorNativo.escritos.delete(buf)); return nombre;
  }
  async enviarYa() {
    clearTimeout(this.tEnv); if (!A.dir) return; const plan = plugPlan(this.P), fuera = (id) => plan.fuera.has(id), pistas = [], libres = sinMute(this.P), conP = (l) => (l || []).map((x) => (x?.tipo === 'vst' && fuera(x.id) ? null : x && A.dqEscucha?.ins === x ? { ...x, p: pMotor(x) } : x));
    for (const t of this.P.pistas) {
      let clips = []; const libre = libres.has(t.id);
      if (t.tipo === 'audio') for (const c of t.clips) { const o = { archivo: c.archivo, ini: c.ini, off: c.off, dur: c.dur, gan: c.gan, mute: c.mute, fin: c.fin, fout: c.fout, cin: c.cin | 0, cout: c.cout | 0 }; const pr = await this.archivoProcesado(c); if (pr) o.archivoMotor = pr; clips.push(o); }
      else if (t.tipo === 'inst') clips = t.clips.map((c) => ({ ini: c.ini, len: c.len, notas: c.notas, mute: c.mute }));
      const enRack = t.tipo === 'inst' && t.rack && (this.P.rack || []).some((r) => r.id === t.rack);
      pistas.push({ id: t.id, tipo: t.tipo, vol: t.vol, pan: t.pan, mute: !!t.mute && !libre, solo: t.solo, out: t.out, envios: t.envios, inserts: conP(t.inserts), vsti: enRack ? undefined : t.vsti && fuera(t.vsti.id) ? { id: '' } : t.vsti, inst: t.tipo === 'inst' ? t.inst : undefined, pads: esPads(t) ? padsDe(t).map((p, i) => (p && p.proc ? { i, archivo: p.proc, gan: p.gan, pan: p.pan, tono: p.tono, grupo: p.grupo, mantener: p.modo === 'mantener', sens: p.sens ?? 1, ...(p.capas?.length ? { capas: p.capas.filter((c) => c.proc).map((c) => ({ archivo: c.proc, hasta: c.hasta, gan: c.gan || 0 })) } : {}) } : null)).filter(Boolean) : undefined, monitor: t.tipo === 'audio' && !!t.monitor, entrada: t.entrada, rack: enRack ? t.rack : undefined, canal: t.canal || 1, eq: t.eq, auto: t.auto, clips });
    }
    // Instrumentos del rack (F11): cada uno es un canal de mezcla que recibe las notas de las pistas asignadas
    for (const r of this.P.rack || []) pistas.push({ id: r.id, tipo: 'rack', vol: r.vol, pan: r.pan, mute: !!r.mute && !libres.has(r.id), solo: r.solo, out: r.out, envios: r.envios, inserts: conP(r.inserts), vsti: r.on === false ? undefined : r.vsti && fuera(r.vsti.id) ? { id: '' } : r.vsti, eq: r.eq, auto: r.auto, clips: [] });
    plugEspera(plan.nuevos); await this.orden({ cmd: 'proyecto', dir: A.dir, p: { bpm: this.P.bpm, compas: this.P.compas, metronomo: !!this.P.metronomo, master: { vol: this.P.master.vol }, pistas } }); if (this.an) this.orden({ cmd: 'analizar', ...this.an });
  }
  posBeat() { return this.sonando ? this.ultimo.beat + (performance.now() - this.ultimo.t) / 1000 * this.P.bpm / 60 : this.b0; }
  play(b) { this.b0 = Math.max(0, b); this.sonando = true; this.ultimo = { beat: this.b0, t: performance.now() }; const turno = (this.turno = (this.turno || 0) + 1); this.enviarYa().then(() => { if (this.sonando && turno === this.turno) this.orden({ cmd: 'play', beat: this.b0 }); }); }
  stop() { if (!this.sonando) return; this.b0 = this.posBeat(); this.sonando = false; this.niveles = {}; this.fxDatos = {}; this.orden({ cmd: 'stop' }); }
  // Parado, los niveles valen cero: el último aviso del motor trae los del último bloque que sonó y los vúmetros se quedaban congelados.
  alPos(e) { const vivo = this.sonando && e.sonando; this.niveles = vivo ? (e.niveles || {}) : {}; this.fxDatos = vivo ? (e.fx || {}) : {}; this.espectro = vivo && e.espectro ? { de: e.espectroDe, b: e.espectro } : null;
    // Mientras graba, el motor manda el nivel de la entrada y los picos de lo grabado (100 por segundo)
    if (vivo && A.grab && e.entrada) { A.grab.nivel = e.entrada; if (e.picos?.length) for (const v of e.picos) A.grab.picos.push(v); }
    if (this.sonando && e.sonando) this.ultimo = { beat: e.beat, t: performance.now() }; }
  nivel(id) { return this.niveles[id] || [0, 0]; }
  aplicarMute() { const libres = sinMute(this.P); for (const t of [...this.P.pistas, ...(this.P.rack || [])]) if (t.tipo !== 'carpeta') this.orden({ cmd: 'mezcla', id: t.id, mute: !!t.mute && !libres.has(t.id), solo: !!t.solo }); }
  ponerVol(t) { this.orden({ cmd: 'mezcla', id: t.id, vol: t.vol }); }
  ponerPan(t) { this.orden({ cmd: 'mezcla', id: t.id, pan: t.pan }); }
  ponerEnvio() { this.enviar(); } ponerEq(t) { if (t.id !== 'master') this.orden({ cmd: 'mezcla', id: t.id, eq: t.eq }); } ponerFx(t, i) { const ins = t.inserts[i]; if (ins && ins.tipo !== 'vst') this.orden({ cmd: 'mezcla', id: t.id, ranura: i, fx: { tipo: ins.tipo, p: pMotor(ins), on: ins.on !== false } }); }
  /** Pide el espectro de un canal (ranura -1: tras el EQ; 0 a 3: lo que entra en esa inserción). Sin id, lo quita. Necesita el motor 0.10.0. */
  analizar(id, ranura = -1) { this.an = id ? { id, ranura } : null; this.espectro = null; this.orden({ cmd: 'analizar', id: id || '', ranura }); }
  // Datos en vivo de un compresor interno: [reducción dB, pico de entrada, pico de salida]. El EQ dinámico añade, por banda, reducción y nivel.
  datosFx(t, i) { return this.fxDatos[t.id + '/' + i] || null; }
  ponerMetronomo() { this.orden({ cmd: 'mezcla', id: 'master', metronomo: !!this.P.metronomo }); }
  // Mezcla a un archivo sin pasar por la tarjeta
  exportar(desde, hasta, archivo) { A.dqEscucha = null; const r = MotorNativo.cola.then(() => new Promise((res) => { MotorNativo.alBounce = (e) => { MotorNativo.alBounce = null; res(e); }; this.enviarYa().then(() => this.orden({ cmd: 'bounce', desde, hasta, archivo })); })); MotorNativo.cola = r.catch(() => {}); return r; }
  alcanza(...a) { return Motor.prototype.alcanza.apply(this, a); }
  // Parámetros de un plugin VST: aplica los cambios (si hay) y devuelve cómo quedan. ranura -1: el instrumento. Necesita el motor 0.6.1.
  parametros(idPista, ranura, cambios, filtro) { return new Promise((res) => { const fin = (v) => { if (MotorNativo.alParametros === fin) MotorNativo.alParametros = null; res(v); }; MotorNativo.alParametros = fin; this.orden({ cmd: 'parametros', pista: idPista, ranura, cambios: cambios || [], filtro: filtro || '' }); setTimeout(() => fin(null), 4000); }); }
  // Pide al motor el estado de cada plugin y lo guarda en el proyecto, para que se abra igual la próxima vez
  estados() { return new Promise((res) => { MotorNativo.alEstados = (l) => { for (const x of l) { const t = this.P.pistas.find((q) => q.id === x.pista) || (this.P.rack || []).find((q) => q.id === x.pista); if (!t) continue; if (x.ranura < 0) { if (t.vsti) t.vsti.estado = x.estado; } else if (t.inserts[x.ranura]?.tipo === 'vst') t.inserts[x.ranura].estado = x.estado; } MotorNativo.alEstados = null; res(true); }; this.orden({ cmd: 'estados' }); setTimeout(() => { if (MotorNativo.alEstados) { MotorNativo.alEstados = null; res(false); } }, 2500); }); }
}
MotorNativo.escritos = new WeakMap(); MotorNativo.cola = Promise.resolve();
const motorEsNativo = () => !!A.motor?.nativo;
// El motor nativo se usa siempre que esté instalado. Sin él (o con uno antiguo, sin los efectos internos) queda el motor interno.
const MOTOR_MIN = '0.3.0';
const verMenor = (a, b) => { const x = String(a || '0').split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); return false; };
async function comprobarMotor() { const r = await window.est.motorOrden(null); A.motorVersion = r.version || null; A.motorAntiguo = !!r.ok && verMenor(r.version, MOTOR_MIN); A.motorDisponible = !!r.ok && A.aj?.motor !== 'interno' && (!A.motorAntiguo || A.aj?.motor === 'nativo'); return r; }
function crearMotor(P) { return A.motorDisponible ? new MotorNativo(P) : new Motor(A.ctx, P, A.bufs, A.proc); }
function pintarMotor() { const v = $('ver'); v.textContent = v.textContent.replace(/ · (nativo|motor interno)$/, '') + (motorEsNativo() ? '' : ' · motor interno'); v.title = motorEsNativo() ? 'Motor nativo ' + (A.motorVersion || '') : 'Motor interno: los plugins VST no suenan. El motor nativo se descarga solo cuando hay conexión.'; }
// Elegir un plugin de la lista del motor. Devuelve { id, nombre } o null.
async function elegirPlugin(instrumentos) {
  const r = await window.est.motorOrden(null); if (!r.ok) { aviso(r.falta ? 'El motor nativo no está instalado y no se pudo descargar. Comprueba la conexión a internet.' : 'El motor nativo no arranca.', 8000); return null; }
  if (!PLUG.lista.length) { await window.est.motorOrden({ cmd: 'lista' }); await new Promise((q) => setTimeout(q, 500)); }
  const lista = PLUG.lista.filter((p) => !!p.instrumento === !!instrumentos);
  if (!lista.length) { aviso('No hay plugins en la lista. Abre Estudio → Plugins VST y pulsa «Buscar plugins instalados».', 8000); return null; }
  return new Promise((res) => {
    const filtro = el('input', { type: 'text', placeholder: 'Filtrar…' }), caja = el('div', { class: 'plLista' }), cerrar = (v) => { velo.remove(); res(v); };
    const pintarL = () => { caja.innerHTML = ''; const q = filtro.value.trim().toLowerCase(); for (const p of lista) { if (q && !(p.nombre + ' ' + p.fabricante).toLowerCase().includes(q)) continue; caja.append(el('div', { class: 'plFila elegir', onclick: () => cerrar({ id: p.id, nombre: p.nombre }) }, icono(instrumentos ? 'inst' : 'fx'), el('b', { text: p.nombre }), el('span', { class: 'nota', text: p.fabricante }), el('span', { class: 'plFmt', text: p.formato }), el('span'))); } };
    filtro.oninput = pintarL;
    const velo = el('div', { class: 'velo', onclick: (e) => { if (e.target === velo) cerrar(null); } }, el('div', { class: 'dlg' }, el('h3', { text: instrumentos ? 'Elegir instrumento VST' : 'Elegir efecto VST' }), filtro, caja, el('div', { class: 'bots' }, el('button', { text: 'Cancelar', onclick: () => cerrar(null) }))));
    velo.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape') cerrar(null); };
    docActivo().body.append(velo); pintarL(); filtro.focus();
  });
}
async function abrirVst(t, ranura) {
  if (!motorEsNativo()) return aviso('Los plugins VST suenan con el motor nativo, y ahora no está disponible. Studio lo descarga solo cuando hay conexión.', 8000);
  const x = ranura < 0 ? t.vsti : t.inserts[ranura]; if (!x) return; const nombre = x.nombre || 'El plugin';
  if (PLUG.apartados.has(x.id)) { if ((await window.est.confirmar(`«${nombre}» está apartado`, PLUG.apartados.get(x.id) + ' Mientras siga apartado, el resto del proyecto suena.', ['Probar otra vez', 'Cancelar'])) !== 0) return; PLUG.apartados.delete(x.id); todo(); }
  await A.motor.enviarYa(); PLUG.ventana = { nombre, desde: Date.now() }; plugVigila(); await window.est.motorOrden({ cmd: 'editor', pista: t.id, ranura }); window.est.motorOrden({ cmd: 'lista' });   // la lista llega después de abrir la ventana: es la señal de que respondió
}

// ---------- vigilancia de los plugins ----------
// Un plugin puede cerrar el motor o dejarlo parado al cargarse. Studio sabe cuáles está cargando: si pasa algo, lo dice, aparta al culpable y el resto vuelve a sonar.
/** Qué plugins del proyecto se cargan ahora y cuáles se quedan fuera (los apartados y, si se busca al culpable, todos menos el siguiente) */
function plugPlan(P) {
  const vistos = new Map(); for (const { o, callado } of plugsDe(P)) if (!callado) vistos.set(o.id, o.nombre || 'Plugin'); for (const id of PLUG.listos) if (!vistos.has(id)) PLUG.listos.delete(id); const fuera = new Set([...vistos.keys()].filter((id) => PLUG.apartados.has(id)));
  let nuevos = [...vistos].filter(([id]) => !fuera.has(id) && !PLUG.listos.has(id)); if (PLUG.uno && nuevos.length > 1) { nuevos.slice(1).forEach(([id]) => fuera.add(id)); nuevos = nuevos.slice(0, 1); } return { fuera, nuevos };
}
function plugEspera(nuevos) { PLUG.cola.push({ nuevos, desde: Date.now() }); if (nuevos.length) plugVigila(); }
const plugNombres = (l) => [...new Set(l.map(([, n]) => n))].map((n) => `«${n}»`).join(', ');
/** El motor terminó de cargar un proyecto: los plugins que iban dentro están bien */
function plugCargado() {
  const c = PLUG.cola.shift(); if (PLUG.cola[0]) PLUG.cola[0].desde = Date.now(); if (!c) return; c.nuevos.forEach(([id]) => PLUG.listos.add(id));
  if (PLUG.uno && !PLUG.cola.length) { const quedan = plugsDe(A.P).some(({ o, callado }) => !callado && !PLUG.apartados.has(o.id) && !PLUG.listos.has(o.id)); if (quedan) A.motor.enviar?.(); else PLUG.uno = false; }
}
/** Si tarda, avisa; si tarda mucho, ofrece apartarlo */
function plugVigila() {
  if (PLUG.reloj) return; PLUG.reloj = setInterval(async () => {
    const c = PLUG.cola.find((q) => q.nuevos.length), w = PLUG.ventana, q = c && c === PLUG.cola[0] ? c : w; if (!c && !w) { clearInterval(PLUG.reloj); PLUG.reloj = 0; return; } if (!q || q.pregunta || PLUG.buscando) return;
    const seg = (Date.now() - q.desde) / 1000, n = q.nuevos ? plugNombres(q.nuevos) : `«${q.nombre}»`;
    if (seg > 10 && !q.avisado) { q.avisado = true; window.est.motorDiag('Tarda en cargar: ' + n); aviso(`${n} sigue cargando. Si está preguntando algo, su ventana puede estar detrás de Studio.`, 12000); }
    if (seg > 60) { q.pregunta = true; const r = await window.est.confirmar(`${n} lleva un minuto sin responder`, 'Puedes esperar, o apartarlo para que el resto del proyecto vuelva a sonar. Mira antes si hay una ventana suya detrás de Studio.', ['Seguir esperando', 'Apartarlo']); q.pregunta = false; q.desde = Date.now(); if (r === 1 && (PLUG.cola.includes(q) || PLUG.ventana === q)) { q.colgado = true; window.est.motorMatar(); } }
  }, 1000);
}
/** El motor se cerró sin que nadie se lo pidiera */
function plugCaida(e) {
  const c = PLUG.cola.find((q) => q.nuevos.length), l = c?.nuevos || [], w = PLUG.ventana, probando = PLUG.probando, codigo = e.codigo && !e.bien ? ` (código ${e.codigo})` : ''; PLUG.cola = []; PLUG.ventana = PLUG.probando = null; PLUG.listos.clear(); if (A.saliendo || !A.motor?.nativo) return;
  if (A.motor.sonando) { A.motor.sonando = false; A.motor.niveles = {}; pintarTransporte(); } PLUG.caidas = [...PLUG.caidas.filter((t) => Date.now() - t < 60000), Date.now()]; const nota = ' El detalle está en Descargas, en «Studio-motor-diagnostico.txt».';
  if (l.length === 1) { const [id, n] = l[0], txt = c.colgado ? `«${n}» se quedó sin responder al cargarse.` : `«${n}» cerró el motor de audio al cargarse${codigo}.`; PLUG.apartados.set(id, txt); aviso(txt + ' Lo aparto para que el resto suene.' + nota, 14000); }
  else if (l.length) { PLUG.uno = true; aviso('Un plugin cerró el motor de audio. Los cargo de uno en uno para saber cuál es.', 8000); }
  else aviso((w || probando ? `«${(w || probando).nombre}» ${w?.colgado ? 'se quedó sin responder' : 'cerró el motor de audio' + codigo} al abrir su ventana.` + nota : `El motor de audio se cerró${codigo}.`) + ' Lo arranco otra vez.', 12000);
  if (PLUG.caidas.length > 8) return aviso('El motor de audio se cierra una y otra vez. Guarda el proyecto y reinicia Studio.' + nota, 15000); todo(); setTimeout(() => A.motor?.enviar?.(), 500);
}

// ---------- Instrumentos VST (rack, F11): se cargan aquí y las pistas de instrumento les mandan sus notas por un canal MIDI ----------
function quitarDelRack(r) {
  antes(); for (const t of A.P.pistas) if (t.rack === r.id) { delete t.rack; delete t.canal; }
  A.P.rack = A.P.rack.filter((x) => x !== r); if (A.selPista === r.id) A.selPista = A.P.pistas[0]?.id || null; estructura(); pintarRack?.();
}
let pintarRack = null;
async function anadirAlRack() {
  const p = await elegirPlugin(true); if (!p) return;
  antes(); const r = nuevaPista('rack', p.nombre, { vsti: { id: p.id, nombre: p.nombre }, on: true, color: COLORES[(A.P.rack.length + 3) % COLORES.length] }); delete r.inst; A.P.rack.push(r);
  // Como en Cubase: se crea a la vez una pista asignada a este instrumento, por el canal 1
  const t = nuevaPista('inst', p.nombre); t.rack = r.id; t.canal = 1; A.P.pistas.push(t); A.selPista = t.id; estructura(); pintarRack?.();
  if (!motorEsNativo()) aviso('Instrumento añadido. Sonará cuando el motor nativo esté disponible.', 7000);
}
function abrirRack() {
  const lista = el('div', { class: 'rackLista' }), cuerpo = el('div', { class: 'rack' }, lista, el('div', { class: 'plBarra' }, el('button', { class: 'prim', text: '＋ Añadir instrumento…', onclick: anadirAlRack }), el('span', { class: 'nota', text: 'Cada pista de instrumento elige su salida y su canal MIDI en el inspector.' })));
  pintarRack = () => {
    lista.innerHTML = ''; if (!A.P.rack.length) lista.append(el('div', { class: 'vacio', text: 'Sin instrumentos. Añade uno: quedará cargado aquí y podrás mandarle varias pistas, cada una por su canal MIDI.' }));
    A.P.rack.forEach((r, i) => { const usan = A.P.pistas.filter((t) => t.rack === r.id);
      lista.append(el('div', { class: 'rackFila' + (r.on === false ? ' off' : '') }, el('span', { class: 'rackNum', text: String(i + 1) }),
        el('button', { class: 'pot' + (r.on === false ? '' : ' on'), text: '⏻', title: 'Activar o desactivar', onclick: () => { antes(); r.on = r.on === false; estructura(); pintarRack(); } }),
        icono('inst'), el('b', { text: r.nombre, title: 'Doble clic para renombrar', ondblclick: (e) => renombrar(e.target, r) }),
        el('span', { class: 'nota', text: usan.length ? usan.map((t) => `${t.nombre} (c. ${t.canal || 1})`).join(' · ') : 'ninguna pista asignada' }),
        el('button', { class: 'e', text: 'e', title: 'Abrir la ventana del instrumento', onclick: () => abrirVst(r, -1) }),
        el('button', { text: '＋ pista', title: 'Crear otra pista para este instrumento, en el siguiente canal MIDI', onclick: () => { antes(); const t = nuevaPista('inst', r.nombre + ' ' + (usan.length + 1)); t.rack = r.id; t.canal = Math.min(16, usan.length + 1); A.P.pistas.push(t); A.selPista = t.id; estructura(); pintarRack(); } }),
        el('button', { text: '✕', title: 'Quitar del rack', onclick: () => quitarDelRack(r) }))); });
  };
  panel('rack', 'Instrumentos VST', cuerpo, () => { pintarRack = null; }); pintarRack();
}
