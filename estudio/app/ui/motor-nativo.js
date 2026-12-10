// Motor nativo: la mezcla corre en el programa studio-motor (carga plugins VST3 / AU y saca el audio por la tarjeta).
// Tiene la misma interfaz que Motor (motor-audio.js), así el resto de Studio no cambia.
// Hace: audio, notas, ruteo, envíos, EQ de canal, automatización (también controladores MIDI), metrónomo, warp y afinación, y exportar.
// También graba la entrada de la tarjeta y recibe notas en directo. Todavía no hace: efectos e instrumentos internos ni monitorizar la entrada.
class MotorNativo {
  constructor(P) { this.P = P; this.nativo = true; this.tiras = new Map(); this.sonando = false; this.b0 = 0; this.t0 = 0; this.niveles = {}; this.ultimo = { beat: 0, t: performance.now() }; this.enviar(); }
  orden(o) { return window.est.motorOrden(o); }
  construir() { this.enviar(); }
  enviar() { clearTimeout(this.tEnv); this.tEnv = setTimeout(() => this.enviarYa(), 80); }
  // Los eventos con warp o afinación se procesan en Studio y el motor lee el resultado de un archivo
  async archivoProcesado(c) {
    const buf = A.proc.get(c.id); if (!buf) return null; const firma = firmaProc(c), ya = MotorNativo.procesados.get(c.id); if (ya && ya.firma === firma) return ya.nombre;
    const nombre = await window.est.escribirAudio(A.dir, `_proc-${c.id}.wav`, aWav(buf, 24)); MotorNativo.procesados.set(c.id, { firma, nombre }); return nombre;
  }
  async enviarYa() {
    clearTimeout(this.tEnv); if (!A.dir) return; const pistas = [];
    for (const t of this.P.pistas) {
      let clips = [];
      if (t.tipo === 'audio') for (const c of t.clips) { const o = { archivo: c.archivo, ini: c.ini, off: c.off, dur: c.dur, gan: c.gan, mute: c.mute, fin: c.fin, fout: c.fout }; const pr = await this.archivoProcesado(c); if (pr) o.archivoMotor = pr; clips.push(o); }
      else if (t.tipo === 'inst') clips = t.clips.map((c) => ({ ini: c.ini, len: c.len, notas: c.notas, mute: c.mute }));
      pistas.push({ id: t.id, tipo: t.tipo, vol: t.vol, pan: t.pan, mute: t.mute, solo: t.solo, out: t.out, envios: t.envios, inserts: t.inserts, vsti: t.vsti, eq: t.eq, auto: t.auto, clips });
    }
    await this.orden({ cmd: 'proyecto', dir: A.dir, p: { bpm: this.P.bpm, compas: this.P.compas, metronomo: !!this.P.metronomo, master: { vol: this.P.master.vol }, pistas } });
  }
  posBeat() { return this.sonando ? this.ultimo.beat + (performance.now() - this.ultimo.t) / 1000 * this.P.bpm / 60 : this.b0; }
  play(b) { this.b0 = Math.max(0, b); this.sonando = true; this.ultimo = { beat: this.b0, t: performance.now() }; const turno = (this.turno = (this.turno || 0) + 1); this.enviarYa().then(() => { if (this.sonando && turno === this.turno) this.orden({ cmd: 'play', beat: this.b0 }); }); }
  stop() { if (!this.sonando) return; this.b0 = this.posBeat(); this.sonando = false; this.orden({ cmd: 'stop' }); }
  alPos(e) { this.niveles = e.niveles || {}; if (this.sonando && e.sonando) this.ultimo = { beat: e.beat, t: performance.now() }; }
  nivel(id) { return this.niveles[id] || [0, 0]; }
  aplicarMute() { for (const t of this.P.pistas) if (t.tipo !== 'carpeta') this.orden({ cmd: 'mezcla', id: t.id, mute: !!t.mute, solo: !!t.solo }); }
  ponerVol(t) { this.orden({ cmd: 'mezcla', id: t.id, vol: t.vol }); }
  ponerPan(t) { this.orden({ cmd: 'mezcla', id: t.id, pan: t.pan }); }
  ponerEnvio() { this.enviar(); } ponerEq(t) { if (t.id !== 'master') this.orden({ cmd: 'mezcla', id: t.id, eq: t.eq }); } ponerFx() {}
  ponerMetronomo() { this.orden({ cmd: 'mezcla', id: 'master', metronomo: !!this.P.metronomo }); }
  // Mezcla a un archivo sin pasar por la tarjeta
  exportar(desde, hasta, archivo) { return new Promise((res) => { MotorNativo.alBounce = (e) => { MotorNativo.alBounce = null; res(e); }; this.enviarYa().then(() => this.orden({ cmd: 'bounce', desde, hasta, archivo })); }); }
  alcanza(...a) { return Motor.prototype.alcanza.apply(this, a); }
  // Pide al motor el estado de cada plugin y lo guarda en el proyecto, para que se abra igual la próxima vez
  estados() { return new Promise((res) => { MotorNativo.alEstados = (l) => { for (const x of l) { const t = this.P.pistas.find((q) => q.id === x.pista); if (!t) continue; if (x.ranura < 0) { if (t.vsti) t.vsti.estado = x.estado; } else if (t.inserts[x.ranura]?.tipo === 'vst') t.inserts[x.ranura].estado = x.estado; } MotorNativo.alEstados = null; res(true); }; this.orden({ cmd: 'estados' }); setTimeout(() => { if (MotorNativo.alEstados) { MotorNativo.alEstados = null; res(false); } }, 2500); }); }
}
MotorNativo.procesados = new Map();
const motorEsNativo = () => !!A.motor?.nativo;
function crearMotor(P) { return A.aj?.motor === 'nativo' && A.motorDisponible ? new MotorNativo(P) : new Motor(A.ctx, P, A.bufs, A.proc); }
async function alternarMotorNativo() {
  const quiere = !motorEsNativo();
  if (quiere) { const r = await window.est.motorOrden(null); if (!r.ok) return aviso(r.falta ? 'El motor nativo no está instalado en este equipo. Hay que compilarlo una vez (PC: «Compilar motor de Studio.bat»; Mac: el comando de Terminal).' : 'El motor nativo no arranca: ' + (r.error || ''), 9000); A.motorDisponible = true; }
  A.motor.stop(); A.aj = await window.est.ajustes({ motor: quiere ? 'nativo' : 'interno' }); A.motor = crearMotor(A.P); if (!quiere) window.est.motorOrden({ cmd: 'proyecto', dir: A.dir, p: { bpm: 120, master: { vol: 0 }, pistas: [] } });
  pintarMotor(); todo(); aviso(quiere ? 'Motor nativo activo: suenan el audio, las notas y tus plugins VST. Aún no: efectos e instrumentos internos.' : 'Motor interno activo.', 7000);
}
function pintarMotor() { const v = $('ver'); v.textContent = v.textContent.replace(/ · nativo$/, '') + (motorEsNativo() ? ' · nativo' : ''); }
// Elegir un plugin de la lista del motor. Devuelve { id, nombre } o null.
async function elegirPlugin(instrumentos) {
  const r = await window.est.motorOrden(null); if (!r.ok) { aviso(r.falta ? 'Para usar plugins VST hay que compilar antes el motor nativo en este equipo.' : 'El motor nativo no arranca.', 8000); return null; }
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
  if (!motorEsNativo()) return aviso('Los plugins VST suenan con el motor nativo. Actívalo en el menú Estudio → «Motor de audio nativo».', 8000);
  await A.motor.enviarYa(); window.est.motorOrden({ cmd: 'editor', pista: t.id, ranura });
}
