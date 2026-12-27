// Motor de audio de Estudio (Web Audio). Sirve igual en tiempo real (AudioContext) y para exportar (OfflineAudioContext).
// Canales: pistas de audio e instrumento, grupos, canales FX y la salida estéreo; ruteo libre, envíos pre/post, inserts, EQ y automatización.

// ---------- efectos de inserción ----------
const FX = {
  comp: { nombre: 'Compresor', p: { umbral: [-60, 0, -18, 'dB'], ratio: [1, 20, 4, ':1'], ataque: [0.001, 0.2, 0.01, 's'], relajacion: [0.02, 1, 0.2, 's'], ganancia: [0, 24, 0, 'dB'] } },
  reverb: { nombre: 'Reverb', p: { mezcla: [0, 1, 0.25, ''], decaimiento: [0.2, 8, 2.2, 's'], predelay: [0, 0.15, 0.02, 's'], brillo: [1000, 16000, 7000, 'Hz'] } },
  delay: { nombre: 'Delay', p: { mezcla: [0, 1, 0.3, ''], tiempo: [0.125, 2, 0.5, 'negras'], realim: [0, 0.9, 0.35, ''], tono: [500, 16000, 5000, 'Hz'] } },
  sat: { nombre: 'Saturación', p: { cantidad: [0, 1, 0.3, ''], salida: [-24, 12, 0, 'dB'] } },
  filtro: { nombre: 'Filtro', p: { corte: [30, 18000, 2000, 'Hz'], reson: [0.3, 15, 1, 'Q'], tipo: [0, 2, 0, 'LP/HP/BP'] } },
  gan: { nombre: 'Ganancia', p: { ganancia: [-24, 24, 0, 'dB'] } },
};
// EQ dinámico: los mismos ajustes para cada una de sus cuatro bandas, con el número detrás (f1, q1…). «fijo»: al móvil viaja ya aplicado.
{ const p = {}; [[0, 280, 1.2, -4, 0.6, 5, 0.015, 0.18], [0, 3200, 1.6, -6, 0.6, 5, 0.004, 0.12], [1, 7000, 1.2, -9, 0.8, 8, 0.001, 0.06], [0, 11000, 1, -14, 0.6, 6, 0.001, 0.06]].forEach(([on, f, q, u, int, r, at, re], i) => {
  for (const [k, v] of Object.entries({ on: [0, 1, on, ''], tipo: [0, 2, i === 3 ? 1 : 0, ''], f: [20, 20000, f, 'Hz'], q: [0.2, 12, q, 'Q'], umbral: [-60, 0, u, 'dB'], int: [0, 1, int, ''], rango: [0, 24, r, 'dB'], ataque: [0.0002, 0.2, at, 's'], relajacion: [0.005, 1, re, 's'], rel: [0, 1, 1, ''] })) p[k + (i + 1)] = v; });
FX.dineq = { nombre: 'EQ dinámico', fijo: true, p }; }
/** Ajustes de un efecto para el motor. Si la ventana del EQ dinámico está oyendo una zona, se le dice cuál (no se guarda en el proyecto). */
const pMotor = (ins) => (typeof A !== 'undefined' && A.dqEscucha?.ins === ins ? { ...ins.p, escucha: A.dqEscucha.b } : ins.p);
const fxDefecto = (tipo) => ({ tipo, on: true, p: Object.fromEntries(Object.entries(FX[tipo].p).map(([k, v]) => [k, v[2]])) });
const irCache = new Map();
function respuestaImpulso(c, dec, brillo) {
  const k = `${c.sampleRate}|${dec.toFixed(2)}|${Math.round(brillo / 500)}`; if (irCache.has(k)) return irCache.get(k);
  const n = Math.floor(c.sampleRate * dec), b = c.createBuffer(2, n, c.sampleRate), a = Math.exp(-2 * Math.PI * brillo / c.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); let y = 0, s = 12345 + ch * 999; for (let i = 0; i < n; i++) { s = (s * 1664525 + 1013904223) >>> 0; const r = s / 2147483648 - 1; y = y * a + r * (1 - a); d[i] = y * Math.pow(1 - i / n, 2.2) * 3; } }
  irCache.set(k, b); return b;
}
function crearFx(c, ins, P) {
  const e = c.createGain(), s = c.createGain(); let poner, extra = {};
  if (ins.tipo === 'vst') { e.connect(s); return { in: e, out: s, poner() {} }; }   // los plugins VST solo suenan en el motor nativo
  if (ins.tipo === 'comp') { const d = c.createDynamicsCompressor(), g = c.createGain(); e.connect(d); d.connect(g); g.connect(s); const anE = c.createAnalyser(), anS = c.createAnalyser(); anE.fftSize = anS.fftSize = 1024; e.connect(anE); s.connect(anS); extra = { comp: d, anE, anS }; poner = (p) => { d.threshold.value = p.umbral; d.ratio.value = p.ratio; d.attack.value = p.ataque; d.release.value = p.relajacion; d.knee.value = 6; g.gain.value = dbAGan(p.ganancia); }; }
  else if (ins.tipo === 'reverb') { const seco = c.createGain(), moj = c.createGain(), pre = c.createDelay(0.2), cv = c.createConvolver(); e.connect(seco); seco.connect(s); e.connect(pre); pre.connect(cv); cv.connect(moj); moj.connect(s); let clave = ''; poner = (p) => { seco.gain.value = Math.cos(p.mezcla * Math.PI / 2); moj.gain.value = Math.sin(p.mezcla * Math.PI / 2); pre.delayTime.value = p.predelay; const k = p.decaimiento + '|' + p.brillo; if (k !== clave) { clave = k; cv.buffer = respuestaImpulso(c, p.decaimiento, p.brillo); } }; }
  else if (ins.tipo === 'delay') { const seco = c.createGain(), moj = c.createGain(), d = c.createDelay(4), fb = c.createGain(), f = c.createBiquadFilter(); f.type = 'lowpass'; e.connect(seco); seco.connect(s); e.connect(d); d.connect(f); f.connect(fb); fb.connect(d); f.connect(moj); moj.connect(s); poner = (p) => { seco.gain.value = 1; moj.gain.value = p.mezcla; d.delayTime.value = clamp(p.tiempo * 60 / P.bpm, 0.01, 4); fb.gain.value = p.realim; f.frequency.value = p.tono; }; }
  else if (ins.tipo === 'sat') { const w = c.createWaveShaper(), g = c.createGain(); w.oversample = '2x'; e.connect(w); w.connect(g); g.connect(s); poner = (p) => { const k = 1 + p.cantidad * 30, cu = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; cu[i] = Math.tanh(k * x) / Math.tanh(k); } w.curve = cu; g.gain.value = dbAGan(p.salida) / (1 + p.cantidad * 0.8); }; }
  else if (ins.tipo === 'filtro') { const f = c.createBiquadFilter(); e.connect(f); f.connect(s); poner = (p) => { f.type = ['lowpass', 'highpass', 'bandpass'][Math.round(p.tipo)] || 'lowpass'; f.frequency.value = p.corte; f.Q.value = p.reson; }; }
  else if (ins.tipo === 'dineq') {
    let n = null; const mudo = !!c.startRendering; try { n = new AudioWorkletNode(c, 'dineq', { processorOptions: { p: pMotor(ins), mudo } }); } catch (err) { console.warn('EQ dinámico', err); }
    if (!n) { e.connect(s); return { in: e, out: s, poner() {} }; } e.connect(n); n.connect(s); const din = { datos: null, an: null };
    if (!mudo) { n.port.onmessage = (m) => { din.datos = m.data; }; din.an = c.createAnalyser(); din.an.fftSize = 4096; din.an.smoothingTimeConstant = 0.6; e.connect(din.an); }
    return { in: e, out: s, poner: (p) => n.port.postMessage(p), din };
  }
  else { e.connect(s); poner = (p) => { s.gain.value = dbAGan(p.ganancia ?? 0); }; }
  poner(ins.p); return { in: e, out: s, poner, ...extra };
}

// ---------- solo por encima del mute ----------
/** Canales que suenan aunque tengan el mute puesto: los que están en solo y los grupos o instrumentos por los que salen. El mute no se toca: vuelve al quitar el solo. */
function sinMute(P) {
  const por = new Map([...P.pistas, ...(P.rack || [])].map((t) => [t.id, t])), libres = new Set();
  for (const t of por.values()) if (t.solo) for (let k = t; k && !libres.has(k.id); k = por.get(k.rack && por.has(k.rack) ? k.rack : k.out)) libres.add(k.id);
  return libres;
}

// ---------- EQ de canal: corte de graves, 4 bandas y corte de agudos (como el canal de Cubase) ----------
const eqDefecto = () => ({ on: true, bandas: [
  { tipo: 'highpass', f: 40, g: 0, q: 0.7, on: false }, { tipo: 'lowshelf', f: 100, g: 0, q: 0.7, on: true }, { tipo: 'peaking', f: 800, g: 0, q: 1, on: true },
  { tipo: 'peaking', f: 2500, g: 0, q: 1, on: true }, { tipo: 'highshelf', f: 8000, g: 0, q: 0.7, on: true }, { tipo: 'lowpass', f: 18000, g: 0, q: 0.7, on: false }] });
function ponerBanda(f, b, eqOn) {
  if (!eqOn || !b.on) { f.type = 'peaking'; f.gain.value = 0; f.frequency.value = 1000; f.Q.value = 1; return; }
  f.type = b.tipo; f.frequency.value = b.f; f.Q.value = b.q; f.gain.value = b.g;
}

// ---------- instrumentos incluidos ----------
const SINTES = {
  'Piano eléctrico': { osc: [['sine', 0, 1], ['triangle', 12, 0.25]], a: 0.004, d: 1.6, s: 0.15, r: 0.35, corte: 3200, envF: 2500 },
  'Bajo': { osc: [['sawtooth', -12, 0.8], ['square', -12, 0.4]], a: 0.004, d: 0.3, s: 0.6, r: 0.12, corte: 500, envF: 1800 },
  'Pad': { osc: [['sawtooth', 0, 0.5, -7], ['sawtooth', 0, 0.5, 7]], a: 0.5, d: 1, s: 0.8, r: 1.2, corte: 1800, envF: 600 },
  'Solista': { osc: [['square', 0, 0.6], ['sawtooth', 0, 0.5, 6]], a: 0.01, d: 0.2, s: 0.7, r: 0.2, corte: 2600, envF: 2200 },
  'Órgano': { osc: [['sine', 0, 0.7], ['sine', 12, 0.5], ['sine', 19, 0.3]], a: 0.008, d: 0.05, s: 1, r: 0.08, corte: 6000, envF: 0 },
  'Cuerdas': { osc: [['sawtooth', 0, 0.45, -9], ['sawtooth', 0, 0.45, 9], ['sawtooth', 12, 0.15]], a: 0.18, d: 0.6, s: 0.85, r: 0.5, corte: 3000, envF: 800 },
  'Batería': { bateria: true },
  'Pads': { bateria: true, pads: true },   // 16 muestras propias: ver pads.js
};
let ruidoBuf = null;
class Sinte {
  constructor(c, destino, preset) { this.c = c; this.dest = destino; this.p = SINTES[preset] || SINTES['Piano eléctrico']; this.vivas = new Set();
    // Controladores: expresión (ganancia), modulación (vibrato), pitch bend y brillo (filtro), automatizables
    this.expr = c.createGain(); this.expr.connect(destino); this.dest = this.expr;
    this.lfo = c.createOscillator(); this.lfo.frequency.value = 5.5; this.modGan = c.createGain(); this.modGan.gain.value = 0; this.lfo.connect(this.modGan); this.lfo.start();
    this.bend = c.createConstantSource(); this.bend.offset.value = 0; this.bend.start();
    this.brillo = c.createConstantSource(); this.brillo.offset.value = 0; this.brillo.start();
  }
  reposo() { this.expr.gain.value = 1; this.modGan.gain.value = 0; this.bend.offset.value = 0; this.brillo.offset.value = 0; }
  /** Empieza una nota; devuelve { off(t) }. */
  on(n, v, t) {
    const c = this.c, p = this.p, vel = (v / 127) ** 1.5 * 0.35;
    if (p.bateria) { this.golpe(n, vel * 2.2, t); return { off() {} }; }
    const vca = c.createGain(), f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.8;
    f.frequency.setValueAtTime(Math.min(18000, p.corte + p.envF * (v / 127)), t); f.frequency.setTargetAtTime(p.corte, t + p.a, p.d / 3);
    vca.gain.setValueAtTime(0, t); vca.gain.linearRampToValueAtTime(vel, t + p.a); vca.gain.setTargetAtTime(vel * p.s, t + p.a, p.d / 3);
    const oscs = p.osc.map(([tipo, semis, g, det]) => { const o = c.createOscillator(), og = c.createGain(); o.type = tipo; o.frequency.value = 440 * Math.pow(2, (n + semis - 69) / 12); if (det) o.detune.value = det; og.gain.value = g; this.modGan.connect(o.detune); this.bend.connect(o.detune); o.connect(og); og.connect(f); o.start(t); return o; });
    this.brillo.connect(f.detune); f.connect(vca); vca.connect(this.dest);
    const voz = { oscs, vca, fin: Infinity }; this.vivas.add(voz);
    return { off: (t2) => { t2 = Math.max(t2, t + 0.01); vca.gain.cancelScheduledValues(t2); vca.gain.setTargetAtTime(0, t2, p.r / 4); oscs.forEach((o) => o.stop(t2 + p.r * 1.5 + 0.05)); oscs[0].onended = () => { vca.disconnect(); this.vivas.delete(voz); }; } };
  }
  nota(n, v, t, d) { this.on(n, v, t).off(t + d); }
  golpe(n, g, t) { // batería sintetizada según la nota General MIDI
    const c = this.c, out = c.createGain(); out.connect(this.dest);
    const ruido = (dur, tipo, fr, gan) => { if (!ruidoBuf || ruidoBuf.sampleRate !== c.sampleRate) { ruidoBuf = c.createBuffer(1, c.sampleRate, c.sampleRate); const d = ruidoBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; } const s = c.createBufferSource(), f = c.createBiquadFilter(), e = c.createGain(); s.buffer = ruidoBuf; f.type = tipo; f.frequency.value = fr; e.gain.setValueAtTime(gan * g, t); e.gain.exponentialRampToValueAtTime(0.0008, t + dur); s.connect(f); f.connect(e); e.connect(out); s.start(t); s.stop(t + dur + 0.02); };
    const tono = (f0, f1, dur, gan, tipo = 'sine') => { const o = c.createOscillator(), e = c.createGain(); o.type = tipo; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.6); e.gain.setValueAtTime(gan * g, t); e.gain.exponentialRampToValueAtTime(0.0008, t + dur); o.connect(e); e.connect(out); o.start(t); o.stop(t + dur + 0.02); };
    if (n === 35 || n === 36) tono(150, 45, 0.35, 1.2);
    else if (n === 38 || n === 40) { tono(220, 160, 0.12, 0.5, 'triangle'); ruido(0.2, 'highpass', 1500, 0.7); }
    else if (n === 37 || n === 39) ruido(0.08, 'bandpass', 1800, 0.9);
    else if (n === 42 || n === 44) ruido(0.05, 'highpass', 7000, 0.5);
    else if (n === 46) ruido(0.35, 'highpass', 6500, 0.5);
    else if (n === 49 || n === 57 || n === 55) ruido(1.2, 'highpass', 5000, 0.45);
    else if (n === 51 || n === 59 || n === 53) ruido(0.6, 'bandpass', 8000, 0.35);
    else if (n >= 41 && n <= 50) tono(90 + (n - 41) * 18, 60 + (n - 41) * 12, 0.3, 0.9);
    else ruido(0.1, 'bandpass', 3000, 0.4);
    setTimeout(() => { try { out.disconnect(); } catch {} }, Math.max(0, (t - c.currentTime) * 1000) + 2500);
  }
  callar() { const t = this.c.currentTime; for (const v of this.vivas) { try { v.vca.gain.cancelScheduledValues(t); v.vca.gain.setTargetAtTime(0, t, 0.01); v.oscs.forEach((o) => o.stop(t + 0.08)); } catch {} } }
}

// ---------- automatización ----------
const AUTO = { vol: { nombre: 'Volumen', min: -60, max: 6 }, pan: { nombre: 'Panorama', min: -1, max: 1 },
  // Controladores MIDI de las pistas de instrumento (lin: escala lineal; def: valor sin automatización)
  cc11: { nombre: 'Expresión (CC 11)', min: 0, max: 127, def: 127, lin: true, inst: true },
  cc64: { nombre: 'Pedal de sustain (CC 64)', min: 0, max: 127, def: 0, lin: true, inst: true, escalon: true },
  cc1: { nombre: 'Modulación (CC 1)', min: 0, max: 127, def: 0, lin: true, inst: true },
  cc74: { nombre: 'Brillo / filtro (CC 74)', min: 0, max: 127, def: 64, lin: true, inst: true },
  pb: { nombre: 'Pitch bend (±2 semitonos)', min: -2, max: 2, def: 0, lin: true, inst: true } };
const CC_INST = ['cc11', 'cc64', 'cc1', 'cc74', 'pb'];
/** Con el pedal pisado al acabar la nota, la nota dura hasta que se suelta (negras). */
function finConPedal(t, fin) {
  const a = t.auto?.cc64; if (!a?.leer || !a.puntos.length || valorAuto(a.puntos, fin) < 64) return fin;
  let prev = { t: fin, v: valorAuto(a.puntos, fin) };
  for (const p of a.puntos) { if (p.t <= fin) continue; if (p.v < 64) return prev.t + (p.t - prev.t) * (prev.v - 64) / Math.max(1e-9, prev.v - p.v); prev = p; }
  return fin + 16;
}
const autoInfo = (param) => AUTO[param] || (param.startsWith('env') ? { nombre: 'Envío ' + (+param.slice(3) + 1) + ': nivel', min: -60, max: 6 } : null);
/** Valor de una curva de automatización en el tiempo t (negras). */
function valorAuto(puntos, t) {
  if (!puntos.length) return null; if (t <= puntos[0].t) return puntos[0].v; const u = puntos[puntos.length - 1]; if (t >= u.t) return u.v;
  let i = 1; while (puntos[i].t < t) i++; const a = puntos[i - 1], b = puntos[i]; return a.v + (b.v - a.v) * (t - a.t) / Math.max(1e-9, b.t - a.t);
}

class Motor {
  /** @param ctx AudioContext u OfflineAudioContext  @param P proyecto  @param bufs Map(archivo → AudioBuffer)  @param proc Map(idClip → AudioBuffer procesado) */
  constructor(ctx, P, bufs, proc, opt = {}) { this.ctx = ctx; this.P = P; this.bufs = bufs; this.proc = proc; this.offline = !!opt.offline; this.tiras = new Map(); this.fuentes = new Set(); this.sonando = false; this.b0 = 0; this.t0 = 0; this.construir(); }
  seg(b) { return b * 60 / this.P.bpm; }
  beat(s) { return s * this.P.bpm / 60; }
  canales() { return [...this.P.pistas.filter((t) => t.tipo !== 'carpeta'), ...(this.P.rack || []), this.P.master]; }

  construir() {
    const c = this.ctx;
    for (const s of this.tiras.values()) for (const n of s.nodos) { try { n.disconnect(); } catch {} }
    this.tiras.clear();
    for (const t of this.canales()) {
      const s = { t, in: c.createGain(), pre: c.createGain(), fader: c.createGain(), pan: c.createStereoPanner(), mute: c.createGain(), post: c.createGain(), fx: [], eq: [], env: [] };
      s.nodos = [s.in, s.pre, s.fader, s.pan, s.mute, s.post];
      let n = s.in;
      for (const ins of t.inserts || []) { if (!ins) { s.fx.push(null); continue; } const fx = crearFx(c, ins, this.P); s.fx.push(fx); s.nodos.push(fx.in, fx.out); if (ins.on !== false) { n.connect(fx.in); n = fx.out; } }
      for (const b of t.eq.bandas) { const f = c.createBiquadFilter(); ponerBanda(f, b, t.eq.on); s.eq.push(f); s.nodos.push(f); n.connect(f); n = f; }
      n.connect(s.pre); s.pre.connect(s.fader); s.fader.connect(s.pan); s.pan.connect(s.mute); s.mute.connect(s.post);
      s.fader.gain.value = dbAGan(t.vol); s.pan.pan.value = t.pan;
      if (!this.offline) { const sp = c.createChannelSplitter(2); s.anL = c.createAnalyser(); s.anR = c.createAnalyser(); s.anL.fftSize = s.anR.fftSize = 512; s.post.connect(sp); sp.connect(s.anL, 0); sp.connect(s.anR, 1); s.nodos.push(sp, s.anL, s.anR); }
      if (t.tipo === 'inst') s.sinte = esPads(t) ? new PadsWeb(c, s.in, t) : new Sinte(c, s.in, t.inst);
      this.tiras.set(t.id, s);
    }
    for (const s of this.tiras.values()) {
      const t = s.t;
      if (t.id === 'master') s.post.connect(c.destination); else s.post.connect((this.tiras.get(t.out) || this.tiras.get('master')).in);
      (t.envios || []).forEach((e, i) => {
        const g = c.createGain(); g.gain.value = e && e.on && this.tiras.has(e.a) ? dbAGan(e.nivel) : 0; s.env[i] = g; s.nodos.push(g);
        if (e && this.tiras.has(e.a) && !this.alcanza(e.a, t.id)) { (e.pre ? s.pre : s.post).connect(g); g.connect(this.tiras.get(e.a).in); }
      });
    }
    this.aplicarMute();
  }
  /** ¿La señal del canal `de` llega al canal `a`? (para impedir bucles de ruteo) */
  alcanza(de, a, visto = new Set()) {
    if (de === a) return true; if (de === 'master' || visto.has(de)) return false; visto.add(de);
    const t = this.P.pistas.find((x) => x.id === de); if (!t) return false;
    return this.alcanza(t.out || 'master', a, visto) || (t.envios || []).some((e) => e && e.a && this.alcanza(e.a, a, visto));
  }
  aplicarMute() {
    const P = this.P, libres = sinMute(P), solos = P.pistas.filter((t) => t.solo), vivos = new Set();
    if (solos.length) {
      const bajar = (id) => { if (vivos.has(id) || id === 'master') return; vivos.add(id); const t = P.pistas.find((x) => x.id === id); if (!t) return; bajar(t.out || 'master'); (t.envios || []).forEach((e) => e && e.on && bajar(e.a)); };
      solos.forEach((t) => bajar(t.id));
      for (const t of P.pistas) if (!vivos.has(t.id) && solos.some((s) => (s.tipo === 'grupo' || s.tipo === 'fx') && this.alcanza(t.id, s.id))) vivos.add(t.id);
    }
    const ahora = this.ctx.currentTime;
    for (const s of this.tiras.values()) { const v = (s.t.mute && !libres.has(s.t.id)) || (solos.length && s.t.id !== 'master' && !vivos.has(s.t.id)) ? 0 : 1; if (this.offline) s.mute.gain.value = v; else s.mute.gain.setTargetAtTime(v, ahora, 0.008); }
  }
  // Cambios de parámetros en caliente (sin reconstruir el grafo)
  ponerVol(t) { const s = this.tiras.get(t.id); if (s) s.fader.gain.setTargetAtTime(dbAGan(t.vol), this.ctx.currentTime, 0.01); }
  ponerPan(t) { const s = this.tiras.get(t.id); if (s) s.pan.pan.setTargetAtTime(t.pan, this.ctx.currentTime, 0.01); }
  ponerEnvio(t, i) { const s = this.tiras.get(t.id), e = t.envios[i]; if (s && s.env[i]) s.env[i].gain.setTargetAtTime(e && e.on ? dbAGan(e.nivel) : 0, this.ctx.currentTime, 0.01); }
  ponerEq(t) { const s = this.tiras.get(t.id); if (s) t.eq.bandas.forEach((b, i) => ponerBanda(s.eq[i], b, t.eq.on)); }
  ponerFx(t, i) { const s = this.tiras.get(t.id); if (s && s.fx[i]) s.fx[i].poner(pMotor(t.inserts[i])); }
  datosFx(t, i) { return (this.sonando && this.tiras.get(t.id)?.fx[i]?.din?.datos) || null; }
  /** Pico actual (0..1+) de un canal, izquierda y derecha. */
  nivel(id) { const s = this.tiras.get(id); if (!s || !s.anL) return [0, 0]; this._m ||= new Float32Array(512); const pico = (an) => { an.getFloatTimeDomainData(this._m); let m = 0; for (let i = 0; i < 512; i += 2) { const v = Math.abs(this._m[i]); if (v > m) m = v; } return m; }; return [pico(s.anL), pico(s.anR)]; }

  posBeat() { return this.sonando ? this.b0 + this.beat(Math.max(0, this.ctx.currentTime - this.t0)) : this.b0; }

  play(desdeBeat) {
    if (this.sonando) this.stop();
    const c = this.ctx; this.b0 = Math.max(0, desdeBeat); this.t0 = c.currentTime + (this.offline ? 0 : 0.06); this.sonando = true;
    const ps = this.seg(this.b0);
    for (const t of this.P.pistas) { if (t.tipo === 'carpeta') continue;
      const s = this.tiras.get(t.id);
      if (t.tipo === 'audio') for (const cl of t.clips) {
        if (cl.mute) continue; const buf = this.proc.get(cl.id) || this.bufs.get(cl.archivo); if (!buf) continue;
        const cs = this.seg(cl.ini), salto = Math.max(0, ps - cs), dur = Math.min(cl.dur, buf.duration - cl.off) - salto; if (dur <= 0.001) continue;
        const src = c.createBufferSource(), g = c.createGain(), cuando = this.t0 + Math.max(0, cs - ps), gan = dbAGan(cl.gan || 0); src.buffer = buf;
        // Fundidos de entrada/salida y un microfundido para que los cortes no chasqueen
        // r: segundos desde el principio del evento. Cada fundido tiene su tipo de curva (cin, cout).
        const fi = Math.max(0.003, cl.fin || 0), fo = Math.max(0.003, cl.fout || 0), D = salto + dur;
        const env = (r) => gan * curvaFundido(cl.cin | 0, r / fi) * curvaFundido(cl.cout | 0, (D - r) / fo), tramo = (ra, rb, n) => Float32Array.from({ length: n }, (_, i) => env(ra + (rb - ra) * i / (n - 1)));
        if (fi + fo >= D - 0.001) g.gain.setValueCurveAtTime(tramo(salto, D, 128), cuando, dur);
        else { const ro = Math.max(salto, D - fo);
          if (salto < fi) g.gain.setValueCurveAtTime(tramo(salto, fi, 48), cuando, fi - salto); else if (ro > salto) g.gain.setValueAtTime(gan, cuando);
          g.gain.setValueCurveAtTime(tramo(ro, D, 48), cuando + ro - salto, D - ro); }
        src.connect(g); g.connect(s.in); src.start(cuando, cl.off + salto, dur); this.fuentes.add(src); src.onended = () => { this.fuentes.delete(src); try { g.disconnect(); } catch {} };
      }
    }
    this.programarAuto(ps);
    if (this.offline) this.programarMidi(ps, Infinity);
    else { this.hasta = ps; const tic = () => { if (!this.sonando) return; const ahora = ps + (c.currentTime - this.t0), fin = ahora + 0.25; if (fin > this.hasta) { this.programarMidi(this.hasta, fin); this.hasta = fin; } }; tic(); this.iv = setInterval(tic, 40); }
  }
  programarMidi(desde, hasta) { // segundos del proyecto
    const P = this.P, ps = this.seg(this.b0);
    for (const t of P.pistas) { if (t.tipo === 'carpeta') continue;
      if (t.tipo !== 'inst') continue; const s = this.tiras.get(t.id);
      for (const cl of t.clips) { if (cl.mute) continue; for (const n of cl.notas) { if (n.t < 0 || n.t >= cl.len) continue; const a = this.seg(cl.ini + n.t); if (a < desde || a >= hasta) continue; const b0 = cl.ini + n.t, b1 = b0 + Math.min(n.d, cl.len - n.t); s.sinte.nota(n.n, n.v, this.t0 + a - ps, this.seg(s.sinte.p.bateria ? b1 - b0 : finConPedal(t, b1) - b0)); } }
    }
    if (P.metronomo && !this.offline) { const neg = 60 / P.bpm; for (let k = Math.ceil(desde / neg - 1e-6); k * neg < hasta; k++) { const o = this.ctx.createOscillator(), g = this.ctx.createGain(), t = this.t0 + k * neg - ps; if (t < this.ctx.currentTime) continue; o.frequency.value = k % P.compas[0] === 0 ? 1600 : 1000; g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05); o.connect(g); g.connect(this.ctx.destination); o.start(t); o.stop(t + 0.06); } }
  }
  /** Parámetro de audio que corresponde a una curva de automatización. */
  paramDe(s, param) {
    if (AUTO[param]?.inst) { const z = s.sinte; if (!z) return [null]; return param === 'cc11' ? [z.expr.gain, (v) => (v / 127) ** 2] : param === 'cc1' ? [z.modGan.gain, (v) => v / 127 * 60] : param === 'pb' ? [z.bend.offset, (v) => v * 100] : param === 'cc74' ? [z.brillo.offset, (v) => (v - 64) / 64 * 2400] : [null]; }
    return param === 'vol' ? [s.fader.gain, dbAGan] : param === 'pan' ? [s.pan.pan, (v) => v] : param.startsWith('env') && s.env[+param.slice(3)] ? [s.env[+param.slice(3)].gain, dbAGan] : [null]; }
  programarAuto(ps) {
    for (const s of this.tiras.values()) for (const [param, a] of Object.entries(s.t.auto || {})) {
      if (!a.leer || !a.puntos.length) continue; const [ap, conv] = this.paramDe(s, param); if (!ap) continue;
      const bp = this.beat(ps); ap.cancelScheduledValues(0); ap.setValueAtTime(conv(valorAuto(a.puntos, bp)), this.t0);
      for (const p of a.puntos) if (p.t > bp) ap.linearRampToValueAtTime(conv(p.v), this.t0 + this.seg(p.t) - ps);
    }
  }
  stop() {
    if (!this.sonando) return; this.b0 = this.posBeat(); this.sonando = false; clearInterval(this.iv);
    for (const f of this.fuentes) { try { f.onended = null; f.stop(); f.disconnect(); } catch {} } this.fuentes.clear();
    for (const s of this.tiras.values()) { s.sinte?.callar(); s.sinte?.reposo(); for (const param of Object.keys(s.t.auto || {})) { const [ap] = this.paramDe(s, param); if (ap) ap.cancelScheduledValues(0); } s.fader.gain.value = dbAGan(s.t.vol); s.pan.pan.value = s.t.pan; (s.t.envios || []).forEach((e, i) => { if (s.env[i]) s.env[i].gain.value = e && e.on ? dbAGan(e.nivel) : 0; }); }
  }
}

/** Duración del proyecto en negras (final del último evento). */
function finProyecto(P) { let f = 0; for (const t of P.pistas) for (const c of t.clips || []) f = Math.max(f, c.ini + (t.tipo === 'audio' ? c.dur * P.bpm / 60 : c.len)); return f; }

/** Mezcla el proyecto entero (o de `ini` a `fin`, en negras) a un AudioBuffer. */
async function mezclar(P, bufs, proc, sr, ini = 0, fin = null) {
  fin = fin ?? finProyecto(P); const seg = (fin - ini) * 60 / P.bpm + 2.5;
  const c = new OfflineAudioContext(2, Math.ceil(seg * sr), sr), m = (await c.audioWorklet.addModule('dineq-worklet.js').catch(() => {}), new Motor(c, P, bufs, proc, { offline: true }));
  m.play(ini); return c.startRendering();
}
