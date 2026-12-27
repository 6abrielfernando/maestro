// Tempo de un audio importado: dónde caen sus golpes, a qué velocidad va y si se mantiene. Corre en otro hilo (trabajos.js).
/** Curva de ataques, 200 por segundo: cuánto crece cada banda de frecuencias. Oye golpes, pero también acordes y notas nuevas. */
function tempoAtaques(x, sr, avisa) {
  const N = 1024, H = N / 2, salto = sr / 200, n = Math.max(0, Math.floor((x.length - N) / salto)), NB = 36, rev = new Uint16Array(N), C = new Float32Array(H), S = new Float32Array(H), ven = new Float32Array(N), re = new Float32Array(N), im = new Float32Array(N), env = new Float32Array(n), niv = new Float32Array(n), hist = [0, 1, 2].map(() => new Float32Array(NB));
  for (let i = 0; i < N; i++) { let a = i, b = 0; for (let k = 0; k < 10; k++) { b = (b << 1) | (a & 1); a >>= 1; } rev[i] = b; ven[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N); } for (let i = 0; i < H; i++) { C[i] = Math.cos(2 * Math.PI * i / N); S[i] = -Math.sin(2 * Math.PI * i / N); }
  const lim = Array.from({ length: NB + 1 }, (_, k) => Math.max(k + 1, Math.round(30 * (10000 / 30) ** (k / NB) / sr * N))); let tope = 0; for (let i = 0; i < x.length; i += 7) tope = Math.max(tope, Math.abs(x[i])); const g = 1 / (tope || 1);
  for (let f = 0; f < n; f++) {
    const o = Math.round(f * salto); for (let i = 0; i < N; i++) { re[rev[i]] = x[o + i] * ven[i] * g; im[i] = 0; }
    for (let m = 2; m <= N; m *= 2) { const h = m / 2, q = N / m; for (let a = 0; a < N; a += m) for (let k = 0; k < h; k++) { const i = a + k, j = i + h, c = C[k * q], s = S[k * q], u = re[j] * c - im[j] * s, v = re[j] * s + im[j] * c; re[j] = re[i] - u; im[j] = im[i] - v; re[i] += u; im[i] += v; } }
    const B = hist[f % 3], A = hist[(f + 1) % 3]; let s = 0, e = 0; for (let b = 0; b < NB; b++) { let p = 0; const z = Math.min(H, Math.max(lim[b] + 1, lim[b + 1])); for (let k = lim[b]; k < z; k++) p += re[k] * re[k] + im[k] * im[k]; e += p; B[b] = Math.log(1 + 30 * Math.sqrt(p / (z - lim[b]))); if (f > 1) { const d = B[b] - A[b]; if (d > 0) s += d; } } env[f] = s; niv[f] = e; if (avisa && f % 4000 === 0) avisa(f / n);
  }
  // Se quita la media de alrededor: un estribillo denso no debe pesar más que una estrofa suave
  const w = 100, ac = new Float64Array(n + 1), a2 = new Float64Array(n + 1), out = new Float32Array(n); for (let i = 0; i < n; i++) { ac[i + 1] = ac[i] + env[i]; a2[i + 1] = a2[i] + env[i] * env[i]; } const gen = Math.sqrt(Math.max(1e-9, a2[n] / (n || 1) - (ac[n] / (n || 1)) ** 2));
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - w), b = Math.min(n, i + w), m = (ac[b] - ac[a]) / (b - a), sd = Math.sqrt(Math.max(0, (a2[b] - a2[a]) / (b - a) - m * m)); out[i] = Math.max(0, env[i] - m) / (sd * 0.7 + gen * 0.3); } return { env: out, bruto: env, niv, fr: 200, n };
}
/** Periodo del pulso en cuadros, o 0. pista: si se sabe el tempo, solo se afina a su alrededor */
function tempoPeriodo({ env, fr, n }, pista) {
  let m = 0; for (const v of env) m += v; m /= n || 1; const e = Float32Array.from(env, (v) => v - m), T = Math.min(n, fr * 180), memo = new Map(), ac = (d) => { if (d >= T - 8) return 0; let s = memo.get(d); if (s === undefined) { s = 0; for (let i = 0; i + d < T; i++) s += e[i] * e[i + d]; s /= T - d; memo.set(d, s); } return s; }, acI = (x) => { const k = Math.floor(x), f = x - k; return ac(k) * (1 - f) + ac(k + 1) * f; };
  const e0 = ac(0); if (!(e0 > 0)) return [0, 0]; let mejor = -Infinity, P = 0; const b0 = pista ? pista * 0.97 : 55, b1 = pista ? pista * 1.03 : 210;
  for (let b = b0; b <= b1; b *= 1.0025) { const p = 60 * fr / b, peso = pista ? 1 : Math.exp(-0.5 * (Math.log2(b / 115) / 1.1) ** 2); let v = 0, q = 0, peor = Infinity; for (const [k, w] of [[1, 1], [2, 1], [3, 0.6], [4, 1], [8, 0.8]]) if (p * k < T * 0.7) { const z = acI(p * k); v += w * z; q += w; if (k !== 3 && z < peor) peor = z; } v = (v / (q || 1) * 0.5 + peor * 0.5) * peso; if (v > mejor) { mejor = v; P = p; } }
  return [P, Math.max(acI(P), acI(P * 2), acI(P * 4)) / e0];
}
/** Golpes uno a uno: el camino que mejor junta ataques fuertes con distancias parecidas al periodo */
function tempoGolpes({ env, n }, P) {
  const s = new Float32Array(n), g = Math.max(1, P / 40), r = Math.ceil(g * 3), ker = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / g) ** 2)); for (let i = 0; i < n; i++) { let v = 0; for (let k = -r; k <= r; k++) if (env[i + k] > 0) v += env[i + k] * ker[k + r]; s[i] = v; }
  let sd = 0; for (const v of s) sd += v * v; sd = Math.sqrt(sd / n) || 1; const a = Math.round(P * 0.6), b = Math.round(P * 1.6), pen = Array.from({ length: b + 1 }, (_, d) => (d < a ? 0 : -90 * Math.log(d / P) ** 2)), c = new Float32Array(n), de = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) { let m = -Infinity, q = -1; for (let d = a; d <= b && d <= i; d++) { const v = c[i - d] + pen[d]; if (v > m) { m = v; q = i - d; } } c[i] = s[i] / sd + (q >= 0 && m > 0 ? m : 0); if (q >= 0 && m > 0) de[i] = q; }
  let u = n - 1, m = -Infinity; for (let i = Math.max(0, Math.floor(n - P * 1.2)); i < n; i++) if (c[i] > m) { m = c[i]; u = i; } const l = []; for (let i = u; i >= 0; i = de[i]) l.push(i); l.reverse();
  return l.map((i) => { let k = i; for (let j = Math.max(1, i - 6); j <= Math.min(n - 2, i + 6); j++) if (env[j] > env[k]) k = j; const y0 = env[k - 1] || 0, y1 = env[k], y2 = env[k + 1] || 0, q = y0 - 2 * y1 + y2; return { t: k + (q < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / q)) : 0), f: env[k] }; });
}
/** Fase de una subdivisión del tiempo (m partes) a lo largo de la canción, con periodo b en cuadros. Un contratiempo cambia qué parte suena, pero no la fase de la subdivisión:
 *  por eso distingue un tempo fijo con síncopas de un tempo que respira. → C: 1 si todos los tramos coinciden; E: cuánto pesa esa subdivisión; ang: su fase */
function tempoTramos({ env, n }, b, m) {
  const H = Math.max(1, Math.round(4 * b)), t = [], w = 2 * Math.PI * m / b, cw = Math.cos(w), sw = Math.sin(w);
  for (let o = 0; o < n; o += H) { let cr = 0, ci = 0, s = 0, c = Math.cos(w * o), q = Math.sin(w * o); const z = Math.min(n, o + H); for (let i = o; i < z; i++) { const e = env[i]; cr += e * c; ci -= e * q; s += e; const c2 = c * cw - q * sw; q = q * cw + c * sw; c = c2; } t.push([cr, ci, s]); }
  let R = 0, I = 0, S = 0, T = 0; const l = []; for (let i = 0; i + 1 < t.length; i++) { const x = t[i][0] + t[i + 1][0], y = t[i][1] + t[i + 1][1], h = Math.hypot(x, y); R += x; I += y; S += h; T += t[i][2] + t[i + 1][2]; l.push([Math.atan2(y, x), h]); }
  return { C: S ? Math.hypot(R, I) / S : 0, E: T ? S / T : 0, ang: Math.atan2(I, R), l };
}
/** ¿Tempo fijo? Busca el periodo exacto alrededor de b0 y mira si toda la canción cae en la misma rejilla. → { fijo, b, m, ang } */
function tempoFijo(A, b0) {
  let m = 1, E = 0; for (const k of [1, 2, 3, 4, 6]) { const r = tempoTramos(A, b0, k), v = r.E * (k === 1 ? 0.8 : k === 6 ? 0.9 : 1); if (v > E) { E = v; m = k; } }
  let mejor = { C: -1 }; const paso = b0 / (A.n * m) / 6, vale = (q) => { const b = b0 / (1 + q), r = tempoTramos(A, b, m); if (r.C > mejor.C) mejor = { ...r, b }; }; const lim = Math.min(0.012, paso * 160); for (let q = -lim; q <= lim; q += paso) vale(q); const c = b0 / mejor.b - 1; for (let j = -5; j <= 5; j++) vale(c + j * paso / 6);
  const T = 2 * Math.PI, d = mejor.l.map(([a, h]) => { let x = a - mejor.ang; x -= T * Math.round(x / T); return [Math.abs(x) / (T * m) * mejor.b / A.fr, h]; }).sort((x, y) => x[0] - y[0]); let tot = 0; for (const q of d) tot += q[1]; let ac = 0, p85 = 0; for (const q of d) { ac += q[1]; p85 = q[0]; if (ac > tot * 0.85) break; }
  return { fijo: mejor.C > 0.92 && mejor.E > 0.1 && p85 < 0.022, b: mejor.b, m, C: mejor.C, E: mejor.E, p85, ang: mejor.ang };
}
const tempoMediana = (l) => { const s = [...l].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
const TEMPO_ATAQUE = 0.008;   // el golpe se nota en la curva un poco antes de llegar al centro del cuadro (medido con golpes de prueba)
/** x: mono. dado: tempo escrito por la persona. → null si no hay pulso, o { bpm, fijo, golpes: [segundos], fuerza: [], confianza } */
function tempoDe(x, sr, dado, avisa) {
  const A = tempoAtaques(x, sr, avisa), dur = x.length / sr; if (A.n < 500) return null; const [P0, ac] = tempoPeriodo(A, dado); if (!P0) return null; let g = tempoGolpes(A, P0); if (g.length < 5) return null;
  // Golpes en tramos callados del principio y del final: no cuentan
  let mx = 0; for (const v of A.niv) if (v > mx) mx = v; const oye = (q) => { let m = 0; for (let k = Math.max(0, Math.round(q.t) - 10); k < Math.min(A.n, q.t + 40); k++) m = Math.max(m, A.niv[k]); return m > mx * 1e-5; }; while (g.length && !oye(g[0])) g.shift(); while (g.length && !oye(g.at(-1))) g.pop(); if (g.length < 4) return null;
  // A cada golpe, su número de orden: si falta uno por medio, se nota en la distancia
  const dist = g.slice(1).map((q, i) => q.t - g[i].t), P = tempoMediana(dist.filter((d) => Math.abs(d / P0 - 1) < 0.25)) || P0; let k = 0; g[0].k = 0; for (let i = 1; i < g.length; i++) { k += Math.max(1, Math.round((g[i].t - g[i - 1].t) / P)); g[i].k = k; }
  // Recta que mejor pasa por los golpes, sin hacer caso de los que se salen
  let ben = g, a = 0, b = P; for (let v = 0; v < 5; v++) { let sk = 0, st = 0, kk = 0, kt = 0, w = 0; for (const q of ben) { const p = 0.2 + q.f; w += p; sk += p * q.k; st += p * q.t; kk += p * q.k * q.k; kt += p * q.k * q.t; } b = (w * kt - sk * st) / (w * kk - sk * sk); a = (st - b * sk) / w; const res = g.map((q) => Math.abs(q.t - a - b * q.k)), t = Math.max(3, tempoMediana(res) * 3); const n2 = g.filter((_, i) => res[i] <= t); if (n2.length < 4) break; ben = n2; }
  // Un estribillo sincopado puede arrastrar los golpes a un contratiempo durante un rato: esos saltos son de una subdivisión justa. Se deshacen para no doblar la música
  const F = tempoFijo(A, b), sub = b / F.m; let desv = g.map((q) => q.t - a - b * q.k);
  const suave = (d) => d.map((_, i) => tempoMediana(d.slice(Math.max(0, i - 4), i + 5))), vaiven = (d) => { const u = suave(d); let q = 0; for (let i = 2; i < u.length; i++) q += Math.abs(u[i] - 2 * u[i - 1] + u[i - 2]); return q; };
  if (F.m > 1) { const n = [], ref = [], d2 = desv.map((d) => { const j = Math.round((d - (ref.length ? tempoMediana(ref.slice(-8)) : d)) / sub); ref.push(d - j * sub); n.push(j); return d - j * sub; });
    if (vaiven(d2) < vaiven(desv) * 0.9) { const cu = new Map(); n.forEach((j, i) => cu.set(j, (cu.get(j) || 0) + 0.2 + g[i].f)); const moda = [...cu].sort((x, y) => y[1] - x[1])[0][0]; desv = d2.map((d) => d + moda * sub); } }   // solo si así queda más continuo: un tempo que acelera de verdad no se toca
  const sua = suave(desv), fijo = F.fijo;
  let bpm = 60 * A.fr / (fijo ? F.b : b), fase = a / A.fr; const f0 = 512 / sr + TEMPO_ATAQUE; fase += f0;
  // ¿Los golpes caen de verdad sobre ataques? Se compara con mirar entre golpe y golpe
  let en = 0, entre = 0, c = 0; for (const q of g) { const m = (i) => { let v = 0; for (let j = Math.max(0, Math.round(i) - 3); j <= Math.min(A.n - 1, Math.round(i) + 3); j++) v = Math.max(v, A.env[j]); return v; }; en += m(q.t); entre += (m(q.t + b * 0.37) + m(q.t + b * 0.63)) / 2; c++; } const claro = en / (entre + 0.15 * c), orden = 1 - Math.min(1, tempoMediana(desv.map((d, i) => Math.abs(d - sua[i]))) / (b * 0.08)), brutos = tempoMediana(g.map((q) => { let v = 0; for (let j = Math.max(0, Math.round(q.t) - 3); j <= Math.min(A.n - 1, Math.round(q.t) + 3); j++) v = Math.max(v, A.bruto[j]); return v; })), cr = (v, a, b) => Math.max(0, Math.min(1, (v - a) / (b - a))), confianza = (cr(claro, 1, 2.5) * 0.4 + cr(ac, 0, 0.35) * 0.35 + orden * 0.25) * cr(ac, 0.08, 0.25) * cr(brutos, 3.5, 8);   // sin repetición, o sin ataques de verdad (una nota tenida, un habla), no hay tempo que valga
  if (fijo) {
    // Un bucle cortado a compás: su duración dice el tempo exacto
    const nb = Math.round(dur * bpm / 60), ex = nb * 60 / dur; if (dur < 70 && nb >= 4 && nb % 4 === 0 && Math.abs(ex / bpm - 1) < Math.min(0.006, 0.004 * (16 / g.length) ** 1.5)) bpm = ex; if (Math.abs(bpm - Math.round(bpm)) * dur / bpm < 0.015) bpm = Math.round(bpm); else bpm = Math.round(bpm * 1000) / 1000; // se redondea solo si al final del audio no se nota
    if (dado && Math.abs(bpm / dado - 1) < 0.004) bpm = dado;
    const p = 60 / bpm, med = tempoMediana(g.map((q, i) => (a + b * q.k + desv[i]) / A.fr + f0 - q.k * p)); fase = med; const l = [], fz = []; for (let i = Math.ceil((-fase - 1e-3) / p); fase + i * p < dur; i++) { l.push(fase + i * p); const j = Math.round((fase + i * p - f0) * A.fr); let v = 0; for (let z = Math.max(0, j - 3); z <= Math.min(A.n - 1, j + 3); z++) v = Math.max(v, A.env[z]); fz.push(v); } return { bpm, fijo, golpes: l, fuerza: fz, confianza };
  }
  // Tempo que respira: un golpe por número, con la curva suavizada para no copiar el temblor de la medida
  const l = [], fz = []; let i = 0; for (let q = 0; q <= g.at(-1).k; q++) { while (i + 1 < g.length && g[i + 1].k <= q) i++; const s0 = sua[i], n2 = g[i + 1], s1 = n2 ? sua[i + 1] : s0, w = n2 ? (q - g[i].k) / (n2.k - g[i].k) : 0; l.push((a + b * q + s0 * (1 - w) + s1 * w) / A.fr + f0); fz.push(g[i].k === q ? g[i].f : 0); }
  const med = 60 / tempoMediana(l.slice(1).map((t, j) => t - l[j])); return { bpm: Math.round(med * 10) / 10, fijo, golpes: l, fuerza: fz, confianza };
}

/** Qué golpe es el 1 del compás. n: golpes por compás. Mira cuándo cambia la armonía y cuándo entra el bombo. → { i, claro } */
function tempoUno(x, sr, golpes, n) {
  if (n < 2 || golpes.length < n * 3) return null; const N = 4096, H = N / 2, rev = new Uint16Array(N), ven = new Float32Array(N), C = new Float32Array(H), S = new Float32Array(H); for (let i = 0; i < N; i++) { let a = i, b = 0; for (let k = 0; k < 12; k++) { b = (b << 1) | (a & 1); a >>= 1; } rev[i] = b; ven[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N); } for (let i = 0; i < H; i++) { C[i] = Math.cos(2 * Math.PI * i / N); S[i] = -Math.sin(2 * Math.PI * i / N); }
  const croma = new Int8Array(H).fill(-1); for (let k = Math.ceil(110 * N / sr); k < Math.min(H, 2200 * N / sr); k++) croma[k] = ((Math.round(12 * Math.log2(k * sr / N / 440)) % 12) + 12) % 12; const re = new Float32Array(N), im = new Float32Array(N), kg = Math.round(150 * N / sr);
  const mira = (t) => { const o = Math.round(t * sr), c = new Float32Array(12); let g = 0; for (let i = 0; i < N; i++) { re[rev[i]] = (x[o + i] || 0) * ven[i]; im[i] = 0; } for (let m = 2; m <= N; m *= 2) { const h = m / 2, q = N / m; for (let a = 0; a < N; a += m) for (let k = 0; k < h; k++) { const i = a + k, j = i + h, u = re[j] * C[k * q] - im[j] * S[k * q], v = re[j] * S[k * q] + im[j] * C[k * q]; re[j] = re[i] - u; im[j] = im[i] - v; re[i] += u; im[i] += v; } }
    for (let k = 1; k < H; k++) { const p = Math.hypot(re[k], im[k]); if (k <= kg) g += p; if (croma[k] >= 0) c[croma[k]] += Math.sqrt(p); } const m = c.reduce((a, b) => a + b, 0) / 12, d = Math.hypot(...c.map((v) => v - m)) || 1; return { c: c.map((v) => (v - m) / d), g }; };
  const paso = tempoMediana(golpes.slice(1).map((t, i) => t - golpes[i])), l = golpes.map((t) => { const a = mira(t - 0.01), b = mira(t + Math.max(0, paso - N / sr) * 0.6); return { c: a.c.map((v, i) => v + b.c[i]), g: a.g }; }), dist = (a, b) => { let p = 0, q = 0, r = 0; for (let i = 0; i < 12; i++) { p += a[i] * b[i]; q += a[i] * a[i]; r += b[i] * b[i]; } return 1 - p / (Math.sqrt(q * r) || 1); };
  const nov = l.map((q, i) => (i ? dist(q.c, l[i - 1].c) : 0)), gr = tempoMediana(l.map((q) => q.g)) || 1, val = (de, a) => { const u = Array.from({ length: n }, () => [0, 0, 0]); for (let i = Math.max(1, de); i < a; i++) { const q = u[i % n]; q[0] += Math.min(1, nov[i]); q[1] += Math.min(3, l[i].g / gr); q[2]++; } const z = (k) => { const v = u.map((q) => q[k] / (q[2] || 1)), m = v.reduce((a, b) => a + b, 0) / n, d = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / n) || 1; return v.map((q) => (q - m) / d); }, A = z(0), B = z(1); return A.map((v, i) => v + 0.6 * B[i]); };
  const todo = val(0, l.length), i = todo.indexOf(Math.max(...todo)), P = 4; let votos = 0; for (let k = 0; k < P; k++) { const v = val(Math.floor(l.length * k / P), Math.floor(l.length * (k + 1) / P)); if (v.indexOf(Math.max(...v)) === i) votos++; }
  const ord = [...todo].sort((a, b) => b - a), med = (f) => { let q = 0, c = 0; nov.forEach((v, j) => { if (j && f(j % n === i)) { q += v; c++; } }); return q / (c || 1); }, contraste = med((v) => v) / (med((v) => !v) || 1);
  return { i, claro: contraste > 1.15 && (votos >= 3 || (votos >= 2 && ord[0] - ord[1] > 0.6)), votos, contraste, puntos: todo };
}

// ---------- encajar en la secuencia (lo usan el móvil y el ordenador) ----------
/** r: lo que devolvió tempoDe. proy: tempo de la secuencia. Un audio a 170 en una secuencia a 85 no se toca: va justo al doble.
 *  → { pts: [[origen, destino]] en segundos, razon: cuánto más largo queda, golpe: dónde cae en destino un golpe que debe ir sobre un tiempo, va: el tempo dicho en la misma escala que la secuencia } */
function tempoEncaje(r, dur, proy, k = Math.round(Math.log2(r.bpm / proy))) {
  const meta = proy * 2 ** k, razon = r.bpm / meta, g = r.golpes, paso = 60 / meta; let pts;
  if (r.fijo) pts = [[0, 0], [dur, dur * razon]]; else { const v0 = paso / (g[1] - g[0]), v1 = paso / (g.at(-1) - g.at(-2)); pts = g.map((t, i) => [t, i * paso]); if (g[0] > 0.001) pts.unshift([0, -g[0] * v0]); if (dur - g.at(-1) > 0.001) pts.push([dur, (g.length - 1) * paso + (dur - g.at(-1)) * v1]); const d0 = pts[0][1]; pts = pts.map(([a, b]) => [a, b - d0]); }
  let j0 = 0; if (k > 0) { let m = -1; const n = 2 ** k; for (let j = 0; j < n; j++) { let s = 0, c = 0; for (let i = j; i < g.length; i += n) { s += r.fuerza[i]; c++; } if (c && s / c > m) { m = s / c; j0 = j; } } }   // el doble de golpes que tiempos: mandan los más fuertes
  return { pts, razon, golpe: tempoPasa(pts, g[j0] || 0), va: r.bpm / 2 ** k, k };
}
/** De segundos del audio original a segundos del audio ya encajado */
function tempoPasa(pts, t) { let i = 1; while (i < pts.length - 1 && t > pts[i][0]) i++; const [a, b] = pts[i - 1], [c, d] = pts[i]; return b + (t - a) / (c - a) * (d - b); }
/** Dónde empieza para que los golpes caigan sobre los tiempos: lo más cerca posible de donde se pidió */
function tempoSitio(pos, golpe, tiempo, x, sr, razon = 1) {
  const q = (pos + golpe) / tiempo, ini = pos + (Math.round(q) - q) * tiempo; if (ini >= 0) return ini;
  // Quedaría antes del compás 1. Si ahí solo hay silencio o el soplo de un golpe, se recorta; si hay música, empieza un tiempo después
  const pico = (a, b) => { let m = 0; for (let i = Math.max(0, Math.floor(a * sr)); i < Math.min(x.length, b * sr); i++) m = Math.max(m, Math.abs(x[i])); return m; }, corta = -ini / razon; return corta > 0.03 && pico(0, corta - 0.015) > 0.03 * pico(corta, corta + 8) ? ini + tiempo : ini;
}
/** Archivos que duran lo mismo son partes de una misma canción: se miden y se mueven juntos. l: [{ dur }] → [[índices]] */
function tempoGrupos(l) { const out = []; l.forEach((x, i) => { const g = x.dur > 3 && out.find((q) => Math.abs(l[q[0]].dur - x.dur) < 0.1); if (g) g.push(i); else out.push([i]); }); return out; }
const tempoNombre = (s) => { const m = /(\d{2,3}(?:[.,]\d{1,2})?)\s*[-_ ]?bpm/i.exec(s) || /bpm\s*[-_ ]?(\d{2,3}(?:[.,]\d{1,2})?)/i.exec(s), v = m && +m[1].replace(',', '.'); return v >= 40 && v <= 250 ? v : 0; };
/** Mezcla a mono y baja a unos 24 kHz: para medir sobra. bufs: uno, o las partes de una misma canción */
function tempoMono(bufs) { const sr = bufs[0].sampleRate, k = Math.max(1, Math.round(sr / 24000)), n = Math.floor(Math.max(...bufs.map((b) => b.length)) / k), x = new Float32Array(n); for (const b of bufs) for (let c = 0; c < Math.min(2, b.numberOfChannels); c++) { const d = b.getChannelData(c), m = Math.min(n, Math.floor(d.length / k)); for (let i = 0; i < m; i++) { let s = 0; for (let j = 0; j < k; j++) s += d[i * k + j]; x[i] += s / k; } } return { x, sr: sr / k }; }
/** El tempo lo escribió la persona: se usan sus golpes si se encuentran a esa velocidad; si no, solo la velocidad */
const tempoDado = (r, dado) => (r && r.confianza > 0.3 && Math.abs(r.bpm / dado - 1) < 0.03 ? { ...r, dado } : { bpm: dado, fijo: true, golpes: [0], fuerza: [1], confianza: 1, dado, suelto: true });
const TEMPO_CLARO = 0.45, tempoCifra = (v) => String(Math.round(v * 100) / 100).replace('.', ',');
/** Una frase sobre lo que se oyó y otra sobre lo que cambiaría */
const tempoDice = (r) => (!r || r.confianza < 0.2 ? 'No oigo un tempo claro.' : (r.confianza < TEMPO_CLARO ? 'Creo que va a este tempo, pero no es muy claro.' : r.fijo ? 'El tempo es estable.' : 'El tempo varía un poco: sigo sus golpes uno a uno.'));
const tempoCambio = (razon, dur) => (Math.abs(razon - 1) * dur < 0.012 ? 'Ya va a ese tempo. Solo muevo el inicio para que caiga en la grilla.' : `Queda un ${Math.max(1, Math.round(Math.abs(1 / razon - 1) * 100))} % más ${razon > 1 ? 'lento' : 'rápido'}, con el mismo tono.${Math.abs(1 / razon - 1) > 0.25 ? ' Es mucho cambio: se puede notar.' : ''}`);
