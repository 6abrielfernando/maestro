// Procesos sobre clips de audio: AudioWarp (estirar con marcadores), afinación por notas (tipo VariAudio) y hitpoints.
// El estirado y el cambio de tono los hace Signalsmith Stretch (MIT), fuera de tiempo real, y el resultado se guarda en memoria por clip.

/** Mapa de warp: puntos (src, dst) en segundos, ordenados. Fuera de los marcadores la velocidad es 1. */
function mapaWarp(cl, durSrc) {
  const m = [...(cl.warp || [])].sort((a, b) => a.src - b.src), pts = [{ src: 0, dst: m.length && m[0].src <= 0 ? m[0].dst : 0 }];
  for (const x of m) if (x.src > pts[pts.length - 1].src + 1e-4 && x.dst > pts[pts.length - 1].dst + 1e-3) pts.push({ src: x.src, dst: x.dst });
  const u = pts[pts.length - 1]; if (durSrc > u.src + 1e-4) pts.push({ src: durSrc, dst: u.dst + (durSrc - u.src) });
  return pts;
}
const interp = (pts, x, de, a) => { if (x <= pts[0][de]) return pts[0][a] + (x - pts[0][de]); for (let i = 1; i < pts.length; i++) if (x <= pts[i][de]) { const p = pts[i - 1], q = pts[i]; return p[a] + (x - p[de]) * (q[a] - p[a]) / (q[de] - p[de]); } const u = pts[pts.length - 1]; return u[a] + (x - u[de]); };
const srcADst = (pts, s) => interp(pts, s, 'src', 'dst');
const dstASrc = (pts, d) => interp(pts, d, 'dst', 'src');
const tieneProceso = (cl) => (cl.warp && cl.warp.length > 0) || (cl.afin && cl.afin.notas.some((n) => n.des || n.recto));

/** Devuelve el AudioBuffer del clip ya estirado y afinado (o null si no tiene nada que procesar). */
async function procesarClip(cl, buf) {
  if (!tieneProceso(cl)) return null;
  const sr = buf.sampleRate, ch = Math.min(2, buf.numberOfChannels), pts = mapaWarp(cl, buf.duration), total = pts[pts.length - 1].dst, PAD = 0.4;
  const c = new OfflineAudioContext(ch, Math.ceil((total + PAD + 0.25) * sr), sr);
  const nodo = await SignalsmithStretch(c, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [ch] });
  const canales = []; for (let i = 0; i < ch; i++) canales.push(buf.getChannelData(i).slice());
  await nodo.addBuffers(canales); nodo.connect(c.destination);
  // Sucesos en tiempo de salida: cambios de velocidad (marcadores) y de tono (notas, y su enderezado cada 20 ms)
  const ev = new Map(), poner = (d, o) => { d = Math.round(d * 1000) / 1000; ev.set(d, { ...(ev.get(d) || {}), ...o }); };
  for (let i = 0; i < pts.length - 1; i++) poner(pts[i].dst, { input: pts[i].src, rate: (pts[i + 1].src - pts[i].src) / (pts[i + 1].dst - pts[i].dst) });
  poner(total, { rate: 1 });
  const af = cl.afin;
  if (af) for (const n of af.notas) {
    if (!n.des && !n.recto) continue; const d0 = srcADst(pts, n.a), d1 = srcADst(pts, n.b);
    if (n.recto && af.curva) { for (let d = d0; d < d1; d += 0.02) { const m = af.curva[Math.round(dstASrc(pts, d) / af.paso)]; poner(d, { semitones: (n.des || 0) + (m ? n.recto * (n.tono - m) : 0) }); } }
    else poner(d0, { semitones: n.des });
    poner(d1, { semitones: 0 });
  }
  let rate = 1, semis = 0;
  for (const d of [...ev.keys()].sort((a, b) => a - b)) {
    const e = ev.get(d); if (e.rate != null) rate = e.rate; if (e.semitones != null) semis = e.semitones;
    // «outputTime» = «output»: así la librería solo descarta lo programado después de este suceso (no todo lo futuro)
    const o = { outputTime: PAD + d, output: PAD + d, active: true, rate, semitones: semis, formantCompensation: semis !== 0 }; if (e.input != null) o.input = e.input; await nodo.schedule(o);
  }
  const r = await c.startRendering(), n0 = Math.round(PAD * sr), n = Math.ceil(total * sr), fuera = new AudioBuffer({ numberOfChannels: buf.numberOfChannels, length: n, sampleRate: sr });
  for (let i = 0; i < buf.numberOfChannels; i++) fuera.copyToChannel(r.getChannelData(Math.min(i, ch - 1)).subarray(n0, n0 + n), i);
  if (cl.warp?.length) ponerAtaques(fuera, buf, pts, cl.afin);
  return fuera;
}
/** El estirado reparte la energía de un golpe unos milisegundos a cada lado. Aquí se vuelve a poner el ataque original, sin estirar, justo en su sitio: el golpe suena seco y cae exacto. */
function ponerAtaques(fuera, buf, pts, afin) {
  const sr = buf.sampleRate, N = fuera.length, M = buf.length, nc = buf.numberOfChannels, ch = [...Array(nc)].map((_, i) => [buf.getChannelData(i), fuera.getChannelData(i)]), at = ataquesExactos(buf);
  const PRE = 0.004, SUBE = 0.003, CUERPO = 0.022, BAJA = 0.014;
  for (let q = 0; q < at.length; q++) {
    const s = at[q], d = srcADst(pts, s); if (afin?.notas.some((n) => (n.des || n.recto) && s > n.a - 0.03 && s < n.b)) continue;   // con el tono corregido no vale el original
    const hueco = q + 1 < at.length ? srcADst(pts, at[q + 1]) - d : 1, k = Math.min(1, (hueco - PRE - SUBE) / (CUERPO + BAJA)); if (k < 0.3) continue;
    const s0 = Math.round((s - PRE - SUBE) * sr), d0 = Math.round((d - PRE - SUBE) * sr), nS = Math.round(SUBE * sr), nC = nS + Math.round((PRE + CUERPO * k) * sr), nB = Math.max(8, Math.round(BAJA * k * sr)), n = nC + nB; if (s0 < 0 || d0 < 0 || s0 + n >= M || d0 + n >= N) continue;
    // Lo que el estirado adelantó del golpe (hasta 30 ms antes) se baja al nivel que tenía el original en ese hueco
    const nA = Math.min(Math.round(0.03 * sr), d0, s0); let eo = 1e-9, ef = 1e-9; for (const [o, f] of ch) for (let i = 1; i <= nA; i++) { eo += o[s0 - i] ** 2; ef += f[d0 - i] ** 2; } const baja = Math.min(1, Math.sqrt(eo / ef));
    // Si debajo del golpe hay algo que sigue sonando (un bajo, un acorde), solo se cambia la parte aguda: cambiar los graves les rompería la fase
    let ea = 1e-9; const nD = Math.round(0.02 * sr), iA = s0 + nS; for (const [o] of ch) for (let i = 0; i < nD; i++) ea += o[iA + Math.round(PRE * sr) + i] ** 2; const sosten = (eo / Math.max(1, nA)) / (ea / nD) > 0.02;
    for (const [o, f] of ch) {
      if (baja < 0.9 && !sosten) for (let i = 1; i <= nA; i++) f[d0 - i] *= baja + (1 - baja) * (i / nA) ** 2;
      const P = Math.min(Math.round(0.012 * sr), s0, d0, M - s0 - n, N - d0 - n), L = n + 2 * P, dif = new Float32Array(L); for (let i = 0; i < L; i++) dif[i] = o[s0 - P + i] - f[d0 - P + i];
      if (sosten) { const k = 1 - Math.exp(-2 * Math.PI * 2500 / sr), lp = Float32Array.from(dif); for (let v = 0; v < 2; v++) { let y = lp[0]; for (let i = 0; i < L; i++) lp[i] = y += k * (lp[i] - y); y = lp[L - 1]; for (let i = L - 1; i >= 0; i--) lp[i] = y += k * (lp[i] - y); } for (let i = 0; i < L; i++) dif[i] -= lp[i]; }
      for (let i = 0; i < n; i++) { const w = i < nS ? 0.5 - 0.5 * Math.cos(Math.PI * i / nS) : i < nC ? 1 : 0.5 + 0.5 * Math.cos(Math.PI * (i - nC) / nB); f[d0 + i] += w * dif[P + i]; }
    }
  }
}
/** Golpes claros del audio, con precisión de una muestra o poco más: dónde salta la energía en 1 ms frente a los 20 ms anteriores */
function ataquesExactos(buf) {
  const sr = buf.sampleRate, h = Math.max(1, Math.round(sr / 1000)), n = Math.floor(buf.length / h), e = new Float32Array(n), nc = buf.numberOfChannels; let tope = 0;
  for (let c = 0; c < nc; c++) { const x = buf.getChannelData(c); for (let i = 0; i < n; i++) { let s = 0; for (let j = i * h, z = j + h; j < z; j++) { const v = x[j] - 0.6 * (j ? x[j - 1] : 0); s += v * v; } e[i] += s; } } for (let i = 0; i < n; i++) { e[i] = Math.sqrt(e[i] / h / nc); if (e[i] > tope) tope = e[i]; } if (tope < 1e-4) return [];
  const res = [], piso = tope * 0.02, sube = (i) => { let a = 0; for (let j = i - 20; j < i; j++) a = Math.max(a, j >= 0 ? e[j] : 0); let b = 0; for (let j = i; j < Math.min(n, i + 4); j++) b = Math.max(b, e[j]); return b > piso ? b / (a + piso * 0.5) : 0; };
  for (let i = 1; i < n - 5; i++) { if (e[i] < piso || e[i] < e[i - 1] * 1.25) continue; if (sube(i) < 2.2) continue; res.push(i * h / sr); i += 45; }
  return res;
}

/** Mezcla a mono y reduce la frecuencia de muestreo (para analizar más rápido). */
function monoReducido(buf, srObjetivo) {
  const k = Math.max(1, Math.round(buf.sampleRate / srObjetivo)), n = Math.floor(buf.length / k), m = new Float32Array(n), nc = buf.numberOfChannels;
  for (let c = 0; c < nc; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < k; j++) s += d[i * k + j]; m[i] += s / (k * nc); } }
  return { m, sr: buf.sampleRate / k };
}

/** Analiza la afinación (YIN): curva de tono cada 10 ms y notas segmentadas. Pensado para voces e instrumentos monofónicos. */
async function analizarAfinacion(buf, progreso) {
  const { m, sr } = monoReducido(buf, 16000), W = Math.round(sr * 0.04), tMin = Math.floor(sr / 1000), tMax = Math.min(W - 2, Math.floor(sr / 65)), paso = 0.01, hop = Math.round(sr * paso);
  const nF = Math.max(0, Math.floor((m.length - W - tMax) / hop)), curva = new Array(nF + 1).fill(0), d = new Float32Array(tMax + 2);
  for (let f = 0; f < nF; f++) {
    const o = f * hop; let en = 0; for (let i = 0; i < W; i += 2) en += m[o + i] * m[o + i];
    if (en / (W / 2) > 2e-5) {
      let suma = 0, mejor = -1; d[0] = 1;
      for (let tau = 1; tau <= tMax; tau++) { let s = 0; for (let i = 0; i < W; i += 2) { const x = m[o + i] - m[o + i + tau]; s += x * x; } suma += s; d[tau] = s * tau / (suma || 1); }
      for (let tau = tMin; tau < tMax; tau++) if (d[tau] < 0.15 && d[tau] < d[tau + 1]) { mejor = tau; break; }
      if (mejor < 0) { let mn = 1; for (let tau = tMin; tau < tMax; tau++) if (d[tau] < mn) { mn = d[tau]; mejor = tau; } if (mn > 0.3) mejor = -1; }
      if (mejor > 0) { const a = d[mejor - 1], b = d[mejor], c = d[mejor + 1], den = a - 2 * b + c, fino = mejor + (den ? (a - c) / (2 * den) : 0); curva[f] = Math.round(hzANota(sr / fino) * 100) / 100; }
    }
    if (f % 400 === 0) { progreso?.(f / nF); await new Promise((r) => setTimeout(r)); }
  }
  // Notas: tramos sonoros seguidos cuyo tono se mantiene cerca de su mediana
  const notas = []; let ini = -1, vals = [];
  const cerrar = (fin) => { if (ini >= 0 && fin - ini >= 6) { const o = [...vals].sort((a, b) => a - b); notas.push({ a: ini * paso, b: fin * paso, tono: o[o.length >> 1], des: 0, recto: 0 }); } ini = -1; vals = []; };
  let huecos = 0;
  for (let f = 0; f <= nF; f++) {
    const v = curva[f];
    if (!v) { if (ini >= 0 && ++huecos > 3) cerrar(f - huecos + 1); continue; }
    if (ini < 0) { ini = f; vals = [v]; huecos = 0; continue; }
    huecos = 0; const o = [...vals].sort((a, b) => a - b), med = o[o.length >> 1];
    if (Math.abs(v - med) > 0.8 && vals.length >= 6 && curva[f + 1] && Math.abs(curva[f + 1] - med) > 0.8) { cerrar(f); ini = f; vals = [v]; } else vals.push(v);
  }
  cerrar(nF);
  return { paso, curva, notas };
}

/** Hitpoints: instantes (segundos) donde empieza un golpe o una nota. `sens` 0..1 (más alto = más hitpoints). */
function detectarHitpoints(buf, sens = 0.5) {
  const { m, sr } = monoReducido(buf, 11025), hop = Math.round(sr * 0.004), n = Math.floor(m.length / hop), env = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < hop; j++) { const x = m[i * hop + j]; s += x * x; } env[i] = Math.log(1 + 300 * Math.sqrt(s / hop)); }
  const nov = new Float32Array(n); for (let i = 3; i < n; i++) nov[i] = Math.max(0, env[i] - Math.max(env[i - 3], env[i - 2]));
  const umbral = 0.9 - sens * 0.8, res = [], minDist = Math.round(0.06 / 0.004); let ult = -minDist;
  for (let i = 3; i < n - 1; i++) {
    if (nov[i] < nov[i - 1] || nov[i] < nov[i + 1]) continue;
    let media = 0, k = 0; for (let j = Math.max(0, i - 60); j < Math.min(n, i + 60); j++) { media += nov[j]; k++; }
    if (nov[i] > umbral * 0.35 + (media / k) * (1.5 + (1 - sens) * 3) && i - ult >= minDist) { res.push(Math.max(0, (i - 2) * hop / sr)); ult = i; }
  }
  return res;
}

// ---------- detección de tempo ----------
// Envolvente de ataques (200 por segundo) y autocorrelación entre 60 y 200 BPM; se afina con el múltiplo de 4 tiempos.
function detectarTempo(buf) {
  const sr = buf.sampleRate, salto = Math.round(sr / 200), fr = sr / salto, n = Math.floor(Math.min(buf.length, sr * 150) / salto); if (n < fr * 4) return null;
  const a = buf.getChannelData(0), b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null, env = new Float32Array(n); let prev = 0, media = 0;
  for (let i = 0; i < n; i++) { let s = 0; const o = i * salto; for (let j = 0; j < salto; j++) { const v = b ? (a[o + j] + b[o + j]) * 0.5 : a[o + j]; s += v * v; } const e = Math.sqrt(Math.sqrt(s / salto)); env[i] = Math.max(0, e - prev); prev = e; media += env[i]; }
  media /= n; if (media < 1e-5) return null;
  { const c = Float32Array.from(env); for (let i = 3; i < n - 3; i++) env[i] = (c[i - 3] + 2 * c[i - 2] + 3 * c[i - 1] + 4 * c[i] + 3 * c[i + 1] + 2 * c[i + 2] + c[i + 3]) / 16; }   // tolera ataques que caen entre dos muestras de la envolvente
  for (let i = 0; i < n; i++) env[i] -= media;
  const ac = (d) => { d = Math.round(d); if (d >= n - 8) return 0; let s = 0; for (let i = 0; i + d < n; i++) s += env[i] * env[i + d]; return s / (n - d); };
  const e0 = ac(0); let mejor = 0, dMejor = 0;
  for (let d = Math.floor(fr * 60 / 200); d <= Math.ceil(fr * 60 / 60); d++) {
    const bpm = 60 * fr / d, peso = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.6) ** 2), v = (ac(d) + ac(d * 2) + ac(d * 3) + ac(d * 4)) * peso;
    if (v > mejor) { mejor = v; dMejor = d; }
  }
  const fuerza = Math.max(ac(dMejor), ac(dMejor * 2)); if (!dMejor || fuerza < e0 * 0.03) return null;
  // Afinar: el pico cerca de 4 tiempos da cuatro veces más resolución; después, parábola entre vecinos
  let k = 4; while (k > 1 && dMejor * k >= n / 2) k--;
  let dp = dMejor * k, vp = -Infinity; for (let d = dMejor * k - k * 2; d <= dMejor * k + k * 2; d++) { const v = ac(d); if (v > vp) { vp = v; dp = d; } }
  const y0 = ac(dp - 1), y2 = ac(dp + 1), den = y0 - 2 * vp + y2, fino = dp + (den < 0 ? 0.5 * (y0 - y2) / den : 0);
  let bpm = 60 * fr * k / fino; bpm = Math.abs(bpm - Math.round(bpm)) < 0.04 ? Math.round(bpm) : Math.round(bpm * 100) / 100;   // dos decimales; solo redondea al entero si está pegado a él
  return { bpm, confianza: clamp(fuerza / e0 * 4, 0, 1) };
}
