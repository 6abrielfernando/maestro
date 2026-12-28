// Batería desde un audio: de una toma ya separada en piezas saca los golpes, los agrupa por sonido, los ordena por fuerza y arma los 16 pads.
// Solo cuentas: no depende de la pantalla ni del proyecto. Lo usan Studio en el ordenador y en el móvil, igual que bateria.js. Necesita RITMO.
'use strict';
const KIT = (() => {
  const lim = (v, a, b) => Math.max(a, Math.min(b, v)), dB = (x) => 20 * Math.log10(x + 1e-9), med = (l) => { const s = [...l].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0; };
  const FUERZAS = 4, VARIAS = 2, HASTA = RITMO.reparte(FUERZAS), OTROS = 8;   // cuatro fuerzas, dos muestras por fuerza, y hasta ocho golpes más para cambiar
  const respira = () => new Promise((q) => setTimeout(q, 0));

  // ---------- espectro ----------
  /** FFT compleja en el sitio, de 2^k puntos */
  const giros = new Map(); function fft(re, im, inv) {
    const n = re.length; let g = giros.get(n); if (!g) { g = { c: new Float64Array(n / 2), s: new Float64Array(n / 2) }; for (let i = 0; i < n / 2; i++) { g.c[i] = Math.cos(2 * Math.PI * i / n); g.s[i] = -Math.sin(2 * Math.PI * i / n); } giros.set(n, g); }
    for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let L = 2; L <= n; L <<= 1) { const h = L >> 1, p = n / L; for (let i = 0; i < n; i += L) for (let k = 0; k < h; k++) { const wr = g.c[k * p], wi = inv ? -g.s[k * p] : g.s[k * p], a = i + k, b = a + h, xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; } }
    if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }
  const BORDES = [25, 65, 110, 180, 300, 500, 850, 1500, 2600, 4500, 7500, 11500, 19000], NB = BORDES.length - 1;
  /** Energía por bandas de un tramo mono, de a a a+n muestras (con caída suave al final) */
  function bandas(x, a, n, sr, tam = 2048) {
    const re = new Float64Array(tam), im = new Float64Array(tam); n = Math.min(n, tam); for (let i = 0; i < n; i++) { const p = a + i; if (p >= 0 && p < x.length) re[i] = x[p] * (i < 32 ? i / 32 : 1) * (0.5 + 0.5 * Math.cos(Math.PI * i / n)); } fft(re, im);
    const e = new Float64Array(NB); let k = 0; for (let i = 1; i < tam / 2; i++) { const f = i * sr / tam; if (f < BORDES[0]) continue; while (k < NB && f >= BORDES[k + 1]) k++; if (k >= NB) break; e[k] += re[i] * re[i] + im[i] * im[i]; } return e;
  }
  /** Nota más grave y clara de un tramo: { f, claro } claro: 0 a 1 */
  function nota(x, a, n, sr) {
    const tam = 16384, re = new Float64Array(tam), im = new Float64Array(tam); n = Math.min(n, tam, x.length - a); if (n < sr * 0.03) return { f: 0, claro: 0 }; for (let i = 0; i < n; i++) re[i] = x[a + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)); fft(re, im);
    let m = 0, km = 0, tot = 0; const P = (i) => re[i] * re[i] + im[i] * im[i], i0 = Math.ceil(38 * tam / sr), i1 = Math.floor(900 * tam / sr), top = Math.floor(9000 * tam / sr); for (let i = i0; i < top; i++) { const p = P(i); tot += p; if (i < i1 && p > m) { m = p; km = i; } }
    let cerca = 0; const an = Math.ceil(2.5 * tam / n); for (let i = Math.max(i0, km - an); i <= km + an; i++) cerca += P(i); return { f: km * sr / tam, claro: tot ? cerca / tot : 0 };
  }

  // ---------- golpes de una pieza ----------
  const mono = (ch) => { const n = ch[0].length, m = new Float32Array(n); for (const c of ch) for (let i = 0; i < n; i++) m[i] += c[i] / ch.length; return m; };
  /** Envolvente a 1 ms: el pico, que baja despacio (así un bombo grave no parece varios golpes) */
  function envuelve(x, sr, baja) { const h = sr / 1000, n = Math.floor(x.length / h), e = new Float32Array(n), k = Math.exp(-1 / baja); let v = 0; for (let i = 0; i < n; i++) { let m = 0; const b = Math.floor((i + 1) * h); for (let j = Math.floor(i * h); j < b; j++) { const q = x[j] < 0 ? -x[j] : x[j]; if (q > m) m = q; } v = Math.max(m, v * k); e[i] = v; } return e; }
  function ataques(x, sr) {
    const y = new Float32Array(x.length); for (let i = 1; i < x.length; i++) y[i] = x[i] - 0.95 * x[i - 1];
    const res = new Map(); for (const [s, baja, sube] of [[x, 30, 1.7], [y, 12, 2.1]]) {
      const e = envuelve(s, sr, baja), n = e.length; let mx = 0; for (const v of e) if (v > mx) mx = v; if (mx < 1e-4) continue; const piso = mx * 0.006; let ult = -99;
      for (let i = 1; i < n - 2; i++) { if (i - ult < 45) continue; const a = e[Math.max(0, i - 8)], b = Math.max(e[i], e[Math.min(n - 1, i + 4)]); if (b > piso && b > (a + piso * 0.4) * sube && e[i] > e[i - 1] * 1.08) { res.set(i, b / (a + piso * 0.4)); ult = i; } } }
    const l = [...res.keys()].sort((a, b) => a - b), out = []; for (const i of l) if (!out.length || i - out.at(-1) > 32) out.push(i);
    // El principio exacto: donde la señal deja de ser lo que había antes
    return out.map((i) => { const c = Math.floor(i * sr / 1000), z = Math.floor(sr * 0.014); let p = 0; for (let j = Math.max(0, c - (z >> 2)); j < Math.min(y.length, c + z); j++) p = Math.max(p, Math.abs(y[j])); let j = Math.max(0, c - (z >> 1)); while (j < c + z && j < y.length && Math.abs(y[j]) < p * 0.12) j++; return Math.max(0, j); });
  }
  const rms = (x, a, b) => { a = Math.max(0, a | 0); b = Math.min(x.length, b | 0); let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, b - a)); };

  /** Todos los golpes que de verdad son de cada pieza. Lo que se cuela de otra se reconoce porque no manda en ninguna zona de agudos o graves. */
  function buscar(piezas, sr) {
    const N = Math.round(sr * 0.046), ant = Math.round(sr * 0.003), l = piezas.flatMap((p, k) => ataques(p.m, sr).map((a) => ({ k, a }))).sort((x, y) => x.a - y.a), inst = [];
    for (const g of l) { const u = inst.at(-1); if (u && g.a - u.a < sr * 0.028 && !u.de.has(g.k)) { u.de.set(g.k, g.a); u.a = Math.min(u.a, g.a); } else inst.push({ a: g.a, de: new Map([[g.k, g.a]]) }); }
    const topes = new Float64Array(NB); for (const s of inst) { s.e = piezas.map((p, k) => { const a = s.de.get(k) ?? s.a, d = bandas(p.m, a, N, sr), v = bandas(p.m, a - N - ant, N, sr); d.salto = new Float64Array(NB); for (let b = 0; b < NB; b++) { d.salto[b] = d[b] / (v[b] + 1e-9); d[b] = Math.max(0, d[b] - v[b] * 0.8); } return d; }); s.tot = new Float64Array(NB); for (const e of s.e) for (let b = 0; b < NB; b++) s.tot[b] += e[b]; for (let b = 0; b < NB; b++) topes[b] = Math.max(topes[b], s.tot[b]); }
    const out = []; for (const s of inst) for (const [k, a] of s.de) { let suya = 0, salto = 0; for (let b = 0; b < NB; b++) if (s.tot[b] > topes[b] * 2e-5) { const q = s.e[k][b] / s.tot[b] * Math.min(1, 0.55 + (10 * Math.log10(s.tot[b] / topes[b]) + 47) / 40); if (q > suya) suya = q; if (s.e[k][b] > s.tot[b] * 0.4) salto = Math.max(salto, s.e[k].salto[b]); } out.push({ k, a, manda: suya, salto, inst: s, w: Array.from(s.e[k], (v, b) => (s.tot[b] > topes[b] * 2e-5 ? v / s.tot[b] : 0.5)) }); }
    return out.filter((g) => g.manda > 0.5 && g.salto > (piezas[g.k].nombre === 'Crash' ? 12 : 4));   // un plato que ya venía sonando tiembla: eso no es un golpe
  }
  /** Cómo suena un golpe: bandas, nota, caída y ataque */
  function rasgos(g, m, sr, sig) {
    const n = Math.min(sig - g.a, Math.round(sr * 0.09)), e = bandas(m, g.a, Math.min(n, 4096), sr, 4096), t = e.reduce((s, v) => s + v, 0) || 1e-12; g.db = dB(rms(m, g.a, g.a + Math.min(n, sr * 0.05))); g.b = Array.from(e, (v) => Math.max(-38, 10 * Math.log10(v / t + 1e-9)));
    let c = 0; for (let b = 0; b < NB; b++) c += e[b] / t * Math.log2(Math.sqrt(BORDES[b] * BORDES[b + 1])); g.cen = 2 ** c; g.grave = (e[0] + e[1]) / t; g.agudo = (e[9] + e[10] + e[11] + e[8]) / t;
    const f = nota(m, g.a + Math.round(sr * 0.006), Math.min(sig - g.a - Math.round(sr * 0.006), Math.round(sr * 0.22)), sr); g.f = f.f; g.claro = f.claro;
    const h = Math.round(sr * 0.006), tope = Math.min(sig, g.a + 5 * sr); let mx = 0, im = g.a; for (let i = g.a; i < Math.min(tope, g.a + sr * 0.06); i += h) { const v = rms(m, i, i + h); if (v > mx) { mx = v; im = i; } } g.sube = (im - g.a) / sr;
    let i = im; while (i + h < tope && rms(m, i, i + h * 2) > mx * 0.1) i += h; g.cae = (i - g.a) / sr; g.cortado = i + h >= tope && tope < m.length; let j = i; while (j + h < tope && rms(m, j, j + h * 2) > mx * 0.018) j += h; g.muere = j + h >= tope && tope < m.length ? 9 : (j - g.a) / sr; g.largo = tope - g.a;
  }
  /** Cuánto se diferencian dos golpes: 0 iguales, 1 sonidos distintos. Las zonas que tapa otro instrumento casi no cuentan (w: qué parte del total es suya). */
  const dista = (p, q) => {
    const dn = Math.min(18, Math.abs(p.db - q.db)), z = p._z || (p._z = new Float64Array(NB)); let s = 0, w = 0, m = 0; for (let b = 0; b < NB; b++) { z[b] = (Math.max(p.b[b], q.b[b]) > -24 ? 1 : 0.2) * (0.04 + Math.min(p.w[b], q.w[b]) ** 1.5); w += z[b]; m += z[b] * (p.b[b] - q.b[b]); } m /= w; for (let b = 0; b < NB; b++) s += z[b] * (p.b[b] - q.b[b] - m) ** 2; let d = Math.sqrt(s / w) / 7 / (1 + dn / 22);
    const c = Math.abs(Math.log2(Math.max(p.cae, 0.05) / Math.max(q.cae, 0.05))), corto = p.cae < q.cae ? p : q; if (!corto.cortado) d += Math.max(0, c - 0.7) * 0.5;
    if (p.claro > 0.3 && q.claro > 0.3 && p.cen < 900 && q.cen < 900) d += Math.max(0, Math.abs(12 * Math.log2(p.f / q.f)) - 1) * 0.45 * Math.min(p.claro, q.claro); return d;
  };
  /** Junta los golpes que suenan igual (enlace medio) */
  function agrupa(l, corte) {
    // Con muchos golpes se agrupa una muestra de ellos y el resto va al grupo más parecido
    const orden = [...l].sort((a, b) => b.manda - a.manda || b.db - a.db), base = orden.slice(0, 160), resto = orden.slice(160), n = base.length, D = base.map((a) => base.map((b) => dista(a, b))); let G = base.map((_, i) => [i]);
    const M = D.map((r) => [...r]); while (G.length > 1) { let m = Infinity, a = 0, b = 0; for (let i = 0; i < G.length; i++) for (let j = i + 1; j < G.length; j++) if (M[i][j] < m) { m = M[i][j]; a = i; b = j; } if (m > corte) break; const na = G[a].length, nb = G[b].length; for (let i = 0; i < G.length; i++) M[i][a] = M[a][i] = (M[a][i] * na + M[b][i] * nb) / (na + nb); G[a].push(...G[b]); G.splice(b, 1); M.splice(b, 1); for (const r of M) r.splice(b, 1); }
    const out = G.map((g) => g.map((i) => base[i])); for (const x of resto) { let m = Infinity, w = out[0]; for (const g of out) { let s = 0; const q = Math.min(8, g.length); for (let i = 0; i < q; i++) s += dista(x, g[i]) / q; if (s < m) { m = s; w = g; } } w.push(x); }
    // Un golpe suelto, en una pieza con muchos, suele ser uno de siempre con otro encima
    if (l.length > 11) for (const g of out.filter((g) => g.length === 1)) { if (out.length < 2) break; let m = 2, w = null; for (const o of out) if (o !== g && o.length > 1) { const d = med(o.map((x) => dista(g[0], x))); if (d < m) { m = d; w = o; } } if (w) { w.push(g[0]); out.splice(out.indexOf(g), 1); } } return out.filter((g) => g.length && n);
  }
  const resumen = (g) => { const f = [...g].sort((a, b) => b.db - a.db).slice(0, Math.max(3, Math.ceil(g.length * 0.6))), r = {}; for (const k of ['db', 'cen', 'grave', 'agudo', 'f', 'claro', 'sube']) r[k] = med(f.map((x) => x[k])); const li = f.filter((x) => !x.cortado); r.cae = li.length ? med(li.map((x) => x.cae)) : Math.max(...f.map((x) => x.cae)); r.cortado = !li.length; r.muere = med(f.map((x) => x.muere)); r.b = g[0].b.map((_, b) => med(f.map((x) => x.b[b]))); return r; };

  // ---------- separador ligero ----------
  // Sin inteligencia artificial: explica la toma como una suma de golpes conocidos y ajusta esos golpes a lo que oye. Tarda segundos, también en un teléfono.
  // Solo sirve si el audio es rítmico. En una canción entera hace falta el separador del ordenador.
  const DIC = { bateria: { Bombo: ['bombo', 'bombo_acustico', 'bombo_house'], Caja: ['caja', 'caja_acustica', 'caja_808'], Toms: ['tom_grave', 'tom_medio', 'tom_agudo'], 'Hi-hat': ['hihat', 'hihat_abierto'], Ride: ['ride'], Crash: ['crash'], Palmas: ['palmas'], Percusión: ['conga_aguda', 'cencerro'] },
    percusion: { 'Cajón grave': ['cajon_grave'], 'Conga grave': ['conga_grave', 'tom_medio'], 'Conga aguda': ['conga_aguda'], Bongó: ['bongo'], Cajón: ['cajon_agudo'], Cencerro: ['cencerro'], Claves: ['claves'], Palmas: ['palmas'], Shaker: ['shaker', 'maraca'], Pandereta: ['pandereta', 'hihat'], Triángulo: ['triangulo'] } };
  const TAM = 2048, PASO = 512, NM = 72;
  const mel = (sr) => { const f0 = 30, f1 = Math.min(18000, sr * 0.47), l = []; for (let i = 0; i <= NM + 1; i++) l.push(f0 * (f1 / f0) ** (i / (NM + 1))); const de = new Float32Array(TAM / 2 + 1); for (let i = 0; i <= TAM / 2; i++) de[i] = lim(Math.log(Math.max(i, 0.5) * sr / TAM / f0) / Math.log(f1 / f0) * (NM + 1) - 1, 0, NM - 1.001); return de; };
  const HANN = Float32Array.from({ length: TAM }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / TAM));
  /** Espectrograma por bandas de una señal mono: [tramo][banda] */
  function dibuja(x, de, N) { const V = Array.from({ length: N }, () => new Float32Array(NM)), re = new Float64Array(TAM), im = new Float64Array(TAM), nb = new Float32Array(NM); for (let i = 1; i < TAM / 2; i++) nb[Math.round(de[i])]++; for (let t = 0; t < N; t++) { const a = t * PASO - TAM / 2; re.fill(0); im.fill(0); for (let i = 0; i < TAM; i++) { const p = a + i; if (p >= 0 && p < x.length) re[i] = x[p] * HANN[i]; } fft(re, im); const v = V[t]; for (let i = 1; i < TAM / 2; i++) v[Math.round(de[i])] += Math.sqrt(re[i] * re[i] + im[i] * im[i]); for (let b = 0; b < NM; b++) v[b] = nb[b] ? v[b] / Math.sqrt(nb[b]) : 0; for (let b = 1; b < NM; b++) if (!nb[b]) v[b] = v[b - 1]; } return V; }
  async function partir(ch, sr, tipo = 'bateria', avisa = () => {}, solo) {
    const x = mono(ch), n = x.length, N = Math.ceil(n / PASO) + 2, de = mel(sr), V = dibuja(x, de, N), at = ataques(x, sr), T = Math.min(N, Math.round((tipo === 'bateria' ? 0.8 : 0.5) * sr / PASO)); if (!at.length) return []; avisa('Separando los sonidos'); await respira();
    // Los agudos y los graves pesan parecido: cada banda, según su propio nivel
    const peso = new Float32Array(NM); for (let b = 0; b < NM; b++) { let s = 0; for (const v of V) s += v[b] * v[b]; peso[b] = 1 / (Math.sqrt(s / N) + 1e-6); } { const m = med([...peso]); for (let b = 0; b < NM; b++) peso[b] = Math.min(peso[b], m * 60); } const X = V.map((v) => v.map((q, b) => Math.sqrt(q * peso[b]))), ev = at.map((a) => Math.round(a / PASO)).filter((e, i, l) => i === 0 || e !== l[i - 1]), E = ev.length;
    let AT = []; for (const [pieza, l] of Object.entries(DIC[tipo] || DIC.bateria)) for (const base of l) { const y = RITMO.hacer(RITMO.limpia({ base }), sr), m = mono(y), W = dibuja(Float32Array.from({ length: Math.min(m.length, T * PASO) + 64 }, (_, i) => m[i - 64] || 0), de, T).map((v) => v.map((q, b) => Math.sqrt(q * peso[b]))); let s = 0; for (const w of W) for (const q of w) s += q * q; s = Math.sqrt(s) || 1; for (const w of W) for (let b = 0; b < NM; b++) w[b] = w[b] / s + 1e-5; AT.push({ pieza, base, W, h: new Float32Array(E).fill(0.3) }); }
    const modelo = () => { const Y = Array.from({ length: N }, () => new Float32Array(NM).fill(1e-4)); for (const a of AT) for (let e = 0; e < E; e++) { const h = a.h[e]; if (h < 1e-4) continue; for (let t = 0; t < T && ev[e] + t < N; t++) { const y = Y[ev[e] + t], w = a.W[t]; for (let b = 0; b < NM; b++) y[b] += h * w[b]; } } return Y; };
    const pasoH = (sparse) => { const Y = modelo(); for (const a of AT) for (let e = 0; e < E; e++) { if (a.h[e] < 1e-4) continue; let p = 0, q = 0; for (let t = 0; t < T && ev[e] + t < N; t++) { const y = Y[ev[e] + t], v = X[ev[e] + t], w = a.W[t]; for (let b = 0; b < NM; b++) { p += w[b] * v[b]; q += w[b] * y[b]; } } a.h[e] *= p / (q + sparse); } };
    const pasoW = (atado) => { const Y = modelo(); for (const a of AT) for (let t = 0; t < T; t++) { const w = a.W[t], p = new Float64Array(NM), q = new Float64Array(NM); for (let e = 0; e < E; e++) { const h = a.h[e], i = ev[e] + t; if (h < 1e-4 || i >= N) continue; const y = Y[i], v = X[i]; for (let b = 0; b < NM; b++) { p[b] += h * v[b]; q[b] += h * y[b]; } } for (let b = 0; b < NM; b++) if (q[b] > 1e-9) w[b] *= lim(p[b] / q[b], 0.2, 5) ** (1 - atado); } };
    const mide = () => { for (const a of AT) { let s = 0; for (const w of a.W) for (const q of w) s += q * q; a.e = Math.sqrt(s) * Math.sqrt(a.h.reduce((z, h) => z + h * h, 0)); } const m = Math.max(...AT.map((a) => a.e)); for (const a of AT) a.e /= m || 1; };
    for (let i = 0; i < 14; i++) pasoH(0.02); await respira(); mide();
    // De cada instrumento queda el modelo que mejor encaja; los que apenas se usan, fuera
    const porP = new Map(); for (const a of AT) { const o = porP.get(a.pieza); if (!o || a.e > o.e) porP.set(a.pieza, a); } AT = AT.filter((a) => a.e > 0.05 && (porP.get(a.pieza) === a || a.pieza === 'Hi-hat' || a.pieza === 'Toms')); for (const a of AT) for (let e = 0; e < E; e++) a.h[e] = Math.max(a.h[e], 0.05);
    const poda = (q) => { for (const a of AT) { const m = Math.max(...a.h) * q; for (let e = 0; e < E; e++) if (a.h[e] < m) a.h[e] = 0; } }, cos = (u, v) => { let p = 0, a = 0, b = 0; for (let i = 0; i < u.length; i++) { p += u[i] * v[i]; a += u[i] * u[i]; b += v[i] * v[i]; } return p / Math.sqrt(a * b + 1e-12); }, plano = (a) => { const o = []; for (let t = 0; t < Math.min(T, 16); t++) o.push(...a.W[t]); return o; };
    const resta = (h) => { let m = 0; for (const v of h) m += v / E; return h.map((v) => v - m); };   // sin la media: solo cuenta que suban y bajen a la vez
    // Dos modelos que siempre suenan juntos, o que han acabado sonando igual, son el mismo instrumento
    const une = (juntos, igual) => { for (let hubo = true; hubo;) { hubo = false; fuera: for (let i = 0; i < AT.length; i++) for (let j = i + 1; j < AT.length; j++) { const a = AT[i], b = AT[j], cj = cos(resta(a.h), resta(b.h)); if (cj < juntos && !(cos(plano(a), plano(b)) > igual)) continue; const [p, q] = a.e >= b.e ? [a, b] : [b, a], sp = p.h.reduce((s, v) => s + v, 0) || 1, sq = q.h.reduce((s, v) => s + v, 0), k = cj >= juntos ? sq / sp : 0; for (let e = 0; e < E; e++) p.h[e] = cj >= juntos ? p.h[e] : p.h[e] + q.h[e]; if (k) for (let t = 0; t < T; t++) for (let b2 = 0; b2 < NM; b2++) p.W[t][b2] += q.W[t][b2] * k; AT.splice(AT.indexOf(q), 1); hubo = true; break fuera; } } };
    for (let i = 0; i < 34; i++) { pasoH(0.04); if (i > 3) pasoW(i < 12 ? 0.8 : 0.5); if (i === 9) poda(0.015); if (i === 15 || i === 23) { mide(); une(0.93, 0.97); poda(0.03); } if (i % 5 === 4) await respira(); } mide(); AT = AT.filter((a) => a.e > 0.04); une(0.93, 0.97); poda(0.05); for (let i = 0; i < 6; i++) pasoH(0.05);
    // Cada pieza se lleva, en cada momento y zona, la parte del sonido que le toca
    const nombres = [...new Set(AT.map((a) => a.pieza))], P = nombres.map(() => Array.from({ length: N }, () => new Float32Array(NM).fill(1e-9))); for (const a of AT) { const Z = P[nombres.indexOf(a.pieza)]; for (let e = 0; e < E; e++) { const h = a.h[e]; if (h < 1e-4) continue; for (let t = 0; t < T && ev[e] + t < N; t++) { const z = Z[ev[e] + t], w = a.W[t]; for (let b = 0; b < NM; b++) z[b] += h * w[b]; } } }
    for (let t = 0; t < N; t++) for (let b = 0; b < NM; b++) { let s = 0; for (const Z of P) s += Z[t][b] ** 6; s = s || 1; for (const Z of P) Z[t][b] = Z[t][b] ** 6 / s; }
    avisa('Rearmando cada pieza'); const out = nombres.map((nombre) => ({ nombre, ch: ch.map(() => new Float32Array(n)) })), re = new Float64Array(TAM), im = new Float64Array(TAM), r2 = new Float64Array(TAM), i2 = new Float64Array(TAM), HOP = PASO, k0 = 1 / 1.5;
    const t0 = solo ? Math.max(0, Math.floor(solo[0] / HOP) - 3) : 0, t1 = solo ? Math.min(N, Math.ceil(solo[1] / HOP) + 3) : N; for (let c = 0; c < ch.length; c++) for (let t = t0; t < t1; t++) { const a = t * HOP - TAM / 2; im.fill(0); for (let i = 0; i < TAM; i++) { const p = a + i; re[i] = p >= 0 && p < n ? ch[c][p] * HANN[i] : 0; } fft(re, im);
      for (const [k, Z] of P.entries()) { const z = Z[t]; r2.fill(0); i2.fill(0); for (let i = 0; i <= TAM / 2; i++) { const q = de[i], b = q | 0, f = q - b, g = z[b] * (1 - f) + z[Math.min(NM - 1, b + 1)] * f; r2[i] = re[i] * g; i2[i] = im[i] * g; if (i && i < TAM / 2) { r2[TAM - i] = re[TAM - i] * g; i2[TAM - i] = im[TAM - i] * g; } } fft(r2, i2, true); const y = out[k].ch[c]; for (let i = 0; i < TAM; i++) { const p = a + i; if (p >= 0 && p < n) y[p] += r2[i] * HANN[i] * k0; } } if (t % 60 === 59) await respira(); }
    return out;
  }

  // ---------- de los grupos a los pads ----------
  /** ligero: 'bateria' o 'percusion' si las piezas vienen de partir(); nada si vienen del separador del ordenador.
      piezas: [{ nombre: 'Bombo' | 'Caja' | 'Toms' | 'Hi-hat' | 'Ride' | 'Crash' | 'Resto', ch }]. Devuelve { pads: 16 huecos, notas: [{ t: segundos, p, v }] } */
  async function analizar(piezas, sr, avisa = () => {}, ligero = '') {
    piezas = piezas.map((p) => ({ ...p, m: mono(p.ch) })); let mx = 0; for (const p of piezas) for (const v of p.m) { const q = Math.abs(v); if (q > mx) mx = q; } if (mx < 1e-3) return { pads: Array(16).fill(null), notas: [], grupos: [] };
    avisa('Buscando los golpes'); await respira(); const todos = buscar(piezas, sr); await respira();
    let grupos = []; for (const [k, p] of piezas.entries()) { const l = todos.filter((g) => g.k === k).sort((a, b) => a.a - b.a); if (!l.length) continue; l.forEach((g, i) => { g.i = i; rasgos(g, p.m, sr, l[i + 1]?.a ?? p.m.length); }); avisa('Comparando los sonidos'); await respira(); for (const g of agrupa(l, k === 0 ? 1.35 : 1)) grupos.push({ ks: [k], g, r: resumen(g) }); }
    // Un mismo sonido puede salir repartido en dos piezas a la vez (una conga entre «caja» y «toms»): si siempre coinciden, son uno
    const cerca = (x, l) => l.find((y) => Math.abs(y.a - x.a) < sr * 0.045), comunes = (a, b) => a.g.filter((x) => cerca(x, b.g)).length, plato = (x) => x.r.agudo > 0.6 || /^(Hi-hat|Ride|Crash)$/.test(piezas[x.ks[0]].nombre);
    for (let hubo = true; hubo;) { hubo = false; fuera: for (let i = 0; i < grupos.length; i++) for (let j = i + 1; j < grupos.length; j++) { const A = grupos[i], B = grupos[j]; if (A.ks.some((k) => B.ks.includes(k)) || plato(A) !== plato(B)) continue; const c = comunes(A, B); const parte = c / Math.min(A.g.length, B.g.length), nota = A.r.claro > 0.4 && B.r.claro > 0.4 && Math.abs(12 * Math.log2(A.r.f / B.r.f)) < 1.5; if (c < 2 || !(c / (A.g.length + B.g.length - c) >= 0.8 || (parte > 0.85 && nota))) continue; const [P, Q] = A.r.db >= B.r.db ? [A, B] : [B, A]; for (const x of P.g) { const y = cerca(x, Q.g); if (y) (x.mas ||= []).push({ k: y.k, a: y.a, sig: y.largo }, ...(y.mas || [])); } P.ks.push(...Q.ks); grupos.splice(grupos.indexOf(Q), 1); hubo = true; break fuera; } }
    // Y al revés: la misma pieza puede ir unas veces a un sitio y otras a otro
    for (let hubo = true; hubo;) { hubo = false; fuera2: for (let i = 0; i < grupos.length; i++) for (let j = i + 1; j < grupos.length; j++) { const A = grupos[i], B = grupos[j]; if (comunes(A, B) || A.ks[0] === B.ks[0] || plato(A) !== plato(B) || Math.abs(A.r.db - B.r.db) > 15) continue; let d = 0, n = 0; for (const x of A.g.slice(0, 12)) for (const y of B.g.slice(0, 12)) { d += dista(x, y); n++; } if (d / n > (plato(A) ? 0.4 : 0.8)) continue; const [P, Q] = A.g.length >= B.g.length ? [A, B] : [B, A]; P.g.push(...Q.g); P.ks.push(...Q.ks); P.r = resumen(P.g); grupos.splice(grupos.indexOf(Q), 1); hubo = true; break fuera2; } }
    // Fuera los grupos que solo son restos: pocos golpes, flojos y siempre debajo de otro
    const fuerte = Math.max(...grupos.map((x) => x.r.db)); grupos = grupos.filter((x) => { const solo = x.g.filter((g) => g.inst.de.size === 1 || g.manda > 0.85).length / x.g.length, claro = med(x.g.map((g) => g.manda)); return x.r.db > fuerte - (plato(x) ? 45 : 30) && (x.g.length > 2 ? solo > 0.2 || claro > 0.7 : claro > 0.7 && x.r.db > fuerte - (plato(x) ? 40 : 18)); });
    // El separador ligero reparte a veces un sonido en varios: si casi todos sus golpes van debajo de otro más fuerte y de color parecido, es el mismo
    if (ligero) for (const x of [...grupos].sort((a, b) => a.r.db - b.r.db)) { const o = grupos.find((o) => o !== x && o.r.db >= x.r.db && Math.abs(Math.log2(o.r.cen / x.r.cen)) < 1 && comunes(x, o) >= x.g.length * 0.5); if (o) grupos.splice(grupos.indexOf(x), 1); }
    for (const x of grupos) { x.g.sort((a, b) => a.a - b.a); x.peso = x.g.length * 10 ** ((x.r.db - fuerte) / 40); } if (ligero) grupos = grupos.sort((a, b) => b.peso - a.peso).slice(0, ligero === 'percusion' ? 8 : 12);
    nombra(grupos, piezas);
    const pads = Array(16).fill(null); reparte(grupos, pads); const notas = []; for (const [i, x] of pads.entries()) { if (!x) continue; avisa(`Cortando «${x.nombre}»`); await respira(); fuerzas(x, piezas, sr); for (const g of x.g) notas.push({ t: g.a / sr, p: i, v: g.v }); }
    notas.sort((a, b) => a.t - b.t); return { pads: pads.map((x) => x && { nombre: x.nombre, gan: x.sube, grupo: x.corte || 0, familia: x.fam, cuantos: x.g.length, muestras: x.muestras, otros: x.otros }), notas };
  }
  /** Pone nombre a cada grupo por cómo suena; la pieza de la que viene solo orienta */
  function nombra(l, piezas) {
    const de = (x) => piezas[x.ks[0]].nombre; for (const x of l) { const r = x.r, p = de(x); x.fam = p === 'Crash' && r.cae > 0.4 ? 'crash' : r.agudo > 0.6 && p !== 'Caja' ? (r.sube > 0.032 && r.cae < 0.25 ? 'shaker' : p === 'Crash' ? 'crash' : p === 'Ride' ? (r.muere > 0.7 ? 'ride' : 'charles') : p === 'Hi-hat' ? 'charles' : 'perc') : p === 'Bombo' ? 'bombo' : p === 'Caja' ? (r.claro > 0.6 ? 'perc' : r.claro > 0.4 && r.cae < 0.12 && r.cen > 600 ? 'aro' : 'caja') : p === 'Toms' ? (r.claro < 0.5 && r.cen > 200 ? 'caja' : 'tom') : 'perc'; }
    const mejor = (f) => l.filter((x) => x.fam === f).sort((a, b) => b.peso - a.peso); { const o = mejor('bombo')[0], b = l.filter((x) => (x.fam === 'tom' || x.fam === 'perc') && x.r.f < 105 && x.r.grave > 0.35).sort((a, b) => b.peso - a.peso)[0]; if (b && (!o || (b.r.db > o.r.db + 8 && b.g.length >= o.g.length))) { b.fam = 'bombo'; if (o) l.splice(l.indexOf(o), 1); } }   // los bombos de jazz salen a menudo entre los toms
    const num = (f, base) => mejor(f).forEach((x, i) => { x.nombre = i ? `${base} ${i + 1}` : base; }); num('bombo', 'Bombo'); num('caja', 'Caja'); num('aro', 'Aro'); num('shaker', 'Shaker'); num('ride', 'Ride'); num('crash', 'Crash'); const NP = {}; for (const x of mejor('perc')) { const b = 'Percusión ' + (x.r.cen < 350 ? 'grave' : x.r.cen < 1600 ? 'media' : 'aguda'); NP[b] = (NP[b] || 0) + 1; x.nombre = NP[b] > 1 ? `${b} ${NP[b]}` : b; }
    const T = l.filter((x) => x.fam === 'tom').sort((a, b) => a.r.f - b.r.f), NT = { 1: ['Tom'], 2: ['Tom grave', 'Tom agudo'], 3: ['Tom grave', 'Tom medio', 'Tom agudo'] }[T.length]; T.forEach((x, i) => { x.nombre = NT ? NT[i] : `Tom ${i + 1}`; });
    // Charles: el que más tarda en apagarse es el abierto, y se corta con el cerrado
    const H = l.filter((x) => x.fam === 'charles').sort((a, b) => a.r.cae - b.r.cae); const H0 = H[0]; let ab = 0, ce = 0; H.sort((a, b) => b.peso - a.peso).forEach((x) => { const abre = x.r.cae > Math.max(0.16, (H0 === x ? 0.16 : H0.r.cae * 1.7)); if (abre) { x.fam = 'charles abierto'; x.nombre = ab++ ? `Hi-hat abierto ${ab}` : 'Hi-hat abierto'; } else x.nombre = ce++ ? `Hi-hat ${ce}` : 'Hi-hat'; }); if (ab) for (const x of H) x.corte = 1;
  }
  /** Sitio de cada sonido, según General MIDI: así cualquier ritmo escrito para batería suena bien */
  const SITIOS = { bombo: [0, 4], caja: [2, 4, 3], aro: [1, 3], tom: [5, 9, 12, 7, 11, 14], charles: [6, 8], 'charles abierto': [10, 8], crash: [13, 14], ride: [15, 14], shaker: [8, 11], perc: [3, 8, 11, 14, 7, 1, 4] };
  function reparte(l, pads) {
    const T = l.filter((x) => x.fam === 'tom').sort((a, b) => a.r.f - b.r.f), st = T.length === 1 ? [9] : T.length === 2 ? [5, 12] : T.length === 3 ? [5, 9, 12] : [5, 7, 9, 11, 12, 14]; T.slice(0, 6).forEach((x, i) => { pads[st[i]] = x; });
    for (const x of l.filter((x) => !pads.includes(x)).sort((a, b) => b.peso - a.peso)) { const i = [...SITIOS[x.fam], 3, 8, 11, 14, 7, 1, 4, 9, 5, 12, 15, 13, 10, 6, 2, 0].find((q) => !pads[q]); if (i != null) pads[i] = x; }
  }
  const junta = (g, piezas) => { const src = [{ k: g.k, a: g.a, sig: g.largo }, ...(g.mas || [])]; return src.map((s) => ({ ch: piezas[s.k].ch, a: s.a, sig: s.sig })); };
  /** Recorta un golpe: hasta que se apaga o llega el siguiente. Si otro lo tapó, le presta la cola el más largo del grupo. */
  function corta(g, piezas, sr, cola) {
    const src = junta(g, piezas), pre = Math.round(sr * 0.002), a0 = Math.min(...src.map((s) => s.a)) - pre, n = Math.min(Math.round(sr * 5), Math.min(...src.map((s) => s.a + s.sig)) - a0 - Math.round(sr * 0.004)), C = src[0].ch.length; let ch = Array.from({ length: C }, (_, c) => { const y = new Float32Array(Math.max(64, n)); for (const s of src) { const x = s.ch[c] || s.ch[0]; for (let i = 0; i < n; i++) y[i] += x[a0 + i] || 0; } return y; });
    // Casi mono: se guarda en mono, que ocupa la mitad y viaja antes al móvil
    if (C > 1) { let s = 0, d = 0; for (let i = 0; i < ch[0].length; i++) { s += (ch[0][i] + ch[1][i]) ** 2; d += (ch[0][i] - ch[1][i]) ** 2; } if (d < s * 1e-4) ch = [mono(ch)]; }
    const m = mono(ch), h = Math.round(sr * 0.01), e = []; for (let i = 0; i + h <= m.length; i += h) e.push(rms(m, i, i + h)); const top = Math.max(...e), piso = top * 0.0018; let u = e.length; { let bajo = Infinity, it = e.indexOf(top); for (let i = Math.max(it, 2); i < u - 2; i++) { const v = (e[i] + e[i + 1] + e[i + 2]) / 3; if (v < bajo) bajo = v; else if (v > bajo * 2.8 && v > top * 0.015) { u = Math.max(4, i - 1); break; } } }   // si vuelve a subir, ya es otro sonido que se coló
    const cola0 = u; while (u > 3 && e[u - 1] < piso) u--; const apagado = u < cola0 || g.largo >= sr * 5; let L = Math.min(m.length, u * h);
    if (!apagado && cola && cola.n > L + sr * 0.05 && cola.ch.length === ch.length) { const x = Math.min(Math.round(sr * 0.02), L >> 2), c = mono(cola.ch), k = lim(rms(m, L - 2 * x, L) / (rms(c, L - 2 * x, L) + 1e-9), 0.05, 4); ch = ch.map((y, q) => { const z = new Float32Array(cola.n), v = cola.ch[q]; for (let i = 0; i < cola.n; i++) { const p = i < L - x ? 0 : i >= L ? 1 : (i - L + x) / x; z[i] = (p < 1 ? y[i] * Math.sqrt(1 - p) : 0) + (p > 0 ? v[i] * k * Math.sqrt(p) : 0); } return z; }); L = cola.n; g.prestada = true; }
    const fi = Math.round(sr * 0.0006), fo = Math.min(L >> 1, Math.round(sr * (apagado || g.prestada ? 0.02 : lim(L / sr * 0.35, 0.012, 0.09)))); ch = ch.map((y) => { const z = y.slice(0, L); for (let i = 0; i < fi; i++) z[i] *= i / fi; for (let i = 0; i < fo; i++) z[L - 1 - i] *= (i / fo) ** (apagado ? 1 : 1.6); return z; }); return { ch, n: L, apagado };
  }
  /** Si dos golpes son la misma muestra (baterías electrónicas), alternarlos no serviría de nada */
  function iguales(a, b, sr) { const x = mono(a.ch), y = mono(b.ch), n = Math.min(x.length, y.length, Math.round(sr * 0.06)); let mejor = 0; for (let d = -60; d <= 60; d += 1) { let s = 0, p = 0, q = 0; for (let i = 64; i < n - 64; i += 2) { const u = x[i], v = y[i + d] || 0; s += u * v; p += u * u; q += v * v; } mejor = Math.max(mejor, s / Math.sqrt(p * q + 1e-12)); } return mejor > 0.985; }
  /** Reparte los golpes del grupo en cuatro fuerzas, con dos muestras en cada una. Lo que la toma no trae se crea desde el golpe real más cercano. */
  function fuerzas(x, piezas, sr) {
    const dbs = x.g.map((g) => g.db).sort((a, b) => a - b), ref = dbs[Math.min(dbs.length - 1, Math.floor(dbs.length * 0.92))]; for (const g of x.g) { g.v = Math.round(lim(120 * 10 ** ((g.db - ref) / 30), 6, 127)); g.f0 = HASTA.findIndex((h) => g.v <= h); }
    // El mejor golpe es el que suena solo, sin nada encima y con la cola entera
    const lmax = Math.max(...x.g.map((g) => Math.min(g.largo, g.cae * 2.2 * sr))) || 1; for (const g of x.g) g.nota = g.manda + (g.inst.de.size === 1 ? 0.5 : 0) + 0.7 * Math.min(1, g.largo / lmax) - (g.a < sr * 0.004 ? 0.3 : 0);
    const orden = [...x.g].sort((a, b) => b.nota - a.nota), largo = [...x.g].filter((g) => !g.mas === !orden[0].mas).sort((a, b) => Math.min(b.largo, lmax) * (b.manda + 0.3) - Math.min(a.largo, lmax) * (a.manda + 0.3))[0], cola = corta(largo, piezas, sr), hechos = new Map(), da = (g) => { let r = hechos.get(g); if (!r) { r = corta(g, piezas, sr, g === largo ? null : cola); r.g = g; r.gan = Math.round(lim(-30 * Math.log10(g.v / 127), -24, 24) * 10) / 10; hechos.set(g, r); } return r; };
    const elegidos = HASTA.map(() => []), usados = new Set(); for (let f = 0; f < FUERZAS; f++) for (const g of orden.filter((g) => g.f0 === f)) { if (elegidos[f].length >= VARIAS) break; const r = da(g); if (elegidos[f].some((o) => iguales(o, r, sr))) { if (usados.size > 40) break; continue; } elegidos[f].push(r); usados.add(g); }
    // Falta la segunda: vale un golpe real de la fuerza de al lado si se parece en volumen
    for (let f = 0; f < FUERZAS; f++) if (elegidos[f].length === 1) { const v = elegidos[f][0].g.v, g = orden.filter((g) => !usados.has(g) && Math.abs(g.v - v) <= 15).slice(0, 6).find((g) => !iguales(da(g), elegidos[f][0], sr)); if (g) { elegidos[f].push(da(g)); usados.add(g); } }
    const resp = RITMO.respuesta({ base: x.fam === 'bombo' ? 'bombo' : /charles|shaker/.test(x.fam) ? 'hihat' : /crash|ride/.test(x.fam) ? 'crash' : x.fam === 'caja' ? 'caja' : 'conga_grave' }), reales = elegidos.map((e) => [...e]); x.muestras = [];
    HASTA.forEach((hasta, f) => { const l = [...reales[f]]; if (l.length < VARIAS) { let de = f; if (!l.length) for (let d = 1; d < FUERZAS; d++) { if (reales[f + d]?.length) { de = f + d; break; } if (reales[f - d]?.length) { de = f - d; break; } } const s = reales[de]; for (let k = l.length; k < VARIAS; k++) { const o = s[k % s.length], rel = Math.round((f - de) / (FUERZAS - 1) * 100) / 100; l.push({ ch: RITMO.derivar(o.ch, sr, { ...resp, rel, v: s.length > k && rel ? 0 : k + f }), gan: o.gan, creada: rel < 0 ? 'más suave' : rel > 0 ? 'más fuerte' : 'variación' }); } } for (const r of l) x.muestras.push({ ch: r.ch, gan: r.gan, hasta, ...(r.creada ? { creada: r.creada } : { v: r.g.v, t: r.g.a / sr }) }); });
    x.otros = orden.filter((g) => !usados.has(g)).slice(0, OTROS * 2).map(da).filter((r, i, l) => !l.slice(0, i).some((o) => iguales(o, r, sr)) && ![...usados].some((g) => iguales(da(g), r, sr))).slice(0, OTROS).map((r) => ({ ch: r.ch, gan: r.gan, v: r.g.v, t: r.g.a / sr }));
    // Los sonidos flojos de la toma (un charles, un ride) se guardan más fuertes y el volumen del pad lo compensa: no pierden calidad y se ven en pantalla
    const cs = new Set([...x.muestras, ...x.otros].flatMap((m) => m.ch)); let pico = 1e-6; for (const c of cs) for (const v of c) { const q = Math.abs(v); if (q > pico) pico = q; } const k = lim(0.9 / pico, 0.1, 10); for (const c of cs) for (let i = 0; i < c.length; i++) c[i] *= k; x.sube = Math.round(-20 * Math.log10(k) * 100) / 100;
  }
  return { analizar, partir, fft, HASTA, FUERZAS, VARIAS, mono };
})();
