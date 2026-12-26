// Sonidos de la caja de ritmos, hechos con síntesis: no son grabaciones de nadie, así que se pueden usar en cualquier canción.
// Una receta dice de qué sonido se parte y cómo se cambia. La misma receta suena igual, muestra a muestra, en el móvil y en Studio en el ordenador.
// Lo usan los dos: no depende de la pantalla ni del proyecto.
'use strict';
const RITMO = (() => {
  const lim = (v, a, b) => Math.max(a, Math.min(b, v)), num = (v, a, b, d) => (Number.isFinite(+v) && v !== null && v !== '' ? lim(+v, a, b) : d);
  // Capas. tono: [onda, de Hz, a Hz, caída del tono s, ataque s, duración s, nivel dB, {fm:[relación, índice, caída], r: retraso}]
  //        ruido: [filtro, Hz, q, ataque, duración, nivel dB, {golpes, sep, r, hasta: Hz final del filtro}]
  //        metal: [Hz base, paso alto Hz, ataque, duración, nivel dB]   modo: [Hz, [[relación, nivel, duración]…], nivel dB, {r}]
  const T = (o, f0, f1, c, a, d, n, x = {}) => ({ t: 'tono', o, f0, f1, c, a, d, n, ...x }), R = (fil, f, q, a, d, n, x = {}) => ({ t: 'ruido', fil, f, q, a, d, n, ...x }), M = (f, hp, a, d, n, x = {}) => ({ t: 'metal', f, hp, a, d, n, ...x }), C = (f, p, n, x = {}) => ({ t: 'modo', f, p, n, ...x });
  const MEMB = [[1, 1, 1], [1.59, 0.5, 0.6], [2.14, 0.35, 0.45], [2.3, 0.25, 0.4], [2.65, 0.2, 0.3], [2.92, 0.15, 0.25]], MAD = [[1, 1, 1], [2.57, 0.45, 0.5], [4.2, 0.25, 0.3], [6.1, 0.12, 0.2]], CAMP = [[1, 1, 1], [1.483, 0.7, 0.8], [2.02, 0.4, 0.6], [2.9, 0.35, 0.5], [4.1, 0.2, 0.35]];
  // nombre, familia (qué hace en el ritmo), grupo de corte, capas, sala de serie
  const B = {
    bombo: ['Bombo', 'bombo', 0, [T('seno', 150, 52, 0.028, 0.001, 0.42, 0), T('seno', 310, 90, 0.008, 0.0005, 0.05, -8), R('bp', 3200, 0.8, 0.0003, 0.014, -14)], 0.02],
    bombo_acustico: ['Bombo acústico', 'bombo', 0, [T('seno', 118, 58, 0.03, 0.0015, 0.34, 0), C(62, MEMB, -7, { d: 0.3 }), R('bp', 2600, 1.1, 0.0004, 0.02, -9), R('lp', 420, 0.7, 0.002, 0.11, -13)], 0.1],
    bombo_808: ['Bombo 808', 'bombo', 0, [T('seno', 118, 46, 0.045, 0.001, 1.5, 0), R('bp', 1800, 0.9, 0.0003, 0.008, -20)], 0],
    bombo_house: ['Bombo house', 'bombo', 0, [T('seno', 230, 50, 0.022, 0.0005, 0.38, 0), T('tri', 900, 120, 0.006, 0.0003, 0.03, -9), R('hp', 4000, 0.7, 0.0003, 0.01, -15)], 0],
    bombo_corto: ['Bombo corto', 'bombo', 0, [T('seno', 170, 62, 0.018, 0.001, 0.17, 0), R('bp', 2400, 0.8, 0.0003, 0.012, -13)], 0.03],
    caja: ['Caja', 'caja', 0, [T('seno', 260, 185, 0.02, 0.0005, 0.13, -4), T('seno', 400, 330, 0.015, 0.0005, 0.07, -11), R('hp', 1400, 0.7, 0.0005, 0.2, 0), R('bp', 4200, 0.9, 0.0003, 0.05, -3)], 0.05],
    caja_acustica: ['Caja acústica', 'caja', 0, [C(196, MEMB, -5, { d: 0.17 }), R('bp', 2300, 0.5, 0.0006, 0.19, 0), R('hp', 5200, 0.7, 0.0008, 0.24, -5), R('bp', 1100, 1.4, 0.0003, 0.02, -7)], 0.14],
    caja_808: ['Caja 808', 'caja', 0, [T('seno', 240, 178, 0.012, 0.0005, 0.14, -2), T('seno', 370, 330, 0.01, 0.0005, 0.08, -8), R('hp', 2200, 0.7, 0.0008, 0.16, -6)], 0],
    caja_escobilla: ['Escobilla', 'caja', 0, [R('bp', 3400, 0.5, 0.018, 0.2, 0, { hasta: 2200 }), R('hp', 6500, 0.7, 0.01, 0.16, -8), C(190, MEMB, -20, { d: 0.12 })], 0.12],
    aro: ['Aro', 'aro', 0, [C(1720, MAD, 0, { d: 0.035 }), C(480, [[1, 1, 1]], -6, { d: 0.05 }), R('bp', 3800, 1.5, 0.0002, 0.008, -9)], 0.05],
    palmas: ['Palmada', 'palmas', 0, [R('bp', 1250, 1.3, 0.0005, 0.014, -2, { golpes: 3, sep: 0.0105 }), R('bp', 1350, 1.1, 0.0005, 0.17, 0, { r: 0.031 }), R('hp', 5000, 0.7, 0.0005, 0.06, -14, { r: 0.031 })], 0.08],
    palmas_flamencas: ['Palmas flamencas', 'palmas', 0, [R('bp', 1650, 2.2, 0.0003, 0.026, 0), R('bp', 2900, 1.4, 0.0002, 0.012, -3), C(960, [[1, 1, 1], [1.7, 0.5, 0.6]], -9, { d: 0.02 }), R('bp', 1500, 2, 0.0003, 0.02, -9, { r: 0.009 })], 0.2],
    palma_sorda: ['Palma sorda', 'palmas', 0, [R('bp', 620, 1.6, 0.0006, 0.04, 0), C(410, [[1, 1, 1]], -8, { d: 0.035 })], 0.16],
    chasquido: ['Chasquido', 'palmas', 0, [R('bp', 2500, 3, 0.0004, 0.03, 0), C(2350, [[1, 1, 1], [1.4, 0.4, 0.6]], -8, { d: 0.022 }), R('bp', 1700, 2, 0.0004, 0.05, -10, { r: 0.006 })], 0.2],
    hihat: ['Charles', 'charles', 1, [M(540, 7200, 0.0004, 0.055, 0), R('hp', 8500, 0.7, 0.0003, 0.045, -5)], 0.01],
    hihat_abierto: ['Charles abierto', 'charles abierto', 1, [M(540, 6200, 0.0008, 0.5, 0), R('hp', 7600, 0.7, 0.001, 0.42, -6)], 0.02],
    hihat_pedal: ['Charles pedal', 'charles', 1, [M(510, 5200, 0.002, 0.075, 0), R('bp', 3000, 0.8, 0.001, 0.03, -9)], 0.03],
    hihat_808: ['Charles 808', 'charles', 1, [M(400, 7000, 0.0003, 0.05, 0)], 0],
    hihat_abierto_808: ['Charles abierto 808', 'charles abierto', 1, [M(400, 6500, 0.0005, 0.42, 0)], 0],
    tom_grave: ['Timbal grave', 'timbal', 0, [T('seno', 118, 82, 0.05, 0.001, 0.52, 0), C(86, MEMB, -11, { d: 0.4 }), R('bp', 1500, 0.8, 0.0005, 0.02, -14)], 0.1],
    tom_medio: ['Timbal medio', 'timbal', 0, [T('seno', 168, 120, 0.045, 0.001, 0.42, 0), C(126, MEMB, -11, { d: 0.33 }), R('bp', 1800, 0.8, 0.0005, 0.02, -14)], 0.1],
    tom_agudo: ['Timbal agudo', 'timbal', 0, [T('seno', 240, 172, 0.04, 0.001, 0.34, 0), C(180, MEMB, -11, { d: 0.27 }), R('bp', 2200, 0.8, 0.0005, 0.018, -14)], 0.1],
    crash: ['Plato crash', 'plato', 0, [M(330, 2600, 0.002, 1.9, 0), M(487, 4200, 0.004, 1.5, -4), R('hp', 4200, 0.6, 0.002, 1.3, -7), R('bp', 2500, 0.6, 0.0005, 0.12, -8)], 0.1],
    ride: ['Plato ride', 'plato', 0, [M(612, 5200, 0.0005, 0.9, -8), C(3180, CAMP, -3, { d: 0.75 }), R('hp', 7000, 0.7, 0.0004, 0.06, -9)], 0.05],
    cencerro: ['Cencerro', 'percusión', 0, [T('cuad', 540, 540, 1, 0.0005, 0.2, -4), T('cuad', 800, 800, 1, 0.0005, 0.24, -4), R('bp', 2600, 1, 0.0003, 0.012, -12)], 0.04],
    claves: ['Claves', 'percusión', 0, [C(2480, [[1, 1, 1], [2.1, 0.12, 0.4]], 0, { d: 0.055 })], 0.1],
    bloque: ['Caja china', 'percusión', 0, [C(880, MAD, 0, { d: 0.07 }), R('bp', 2200, 1.4, 0.0002, 0.008, -12)], 0.08],
    triangulo: ['Triángulo', 'percusión', 0, [C(4300, [[1, 1, 1], [1.51, 0.8, 0.9], [2.27, 0.5, 0.7], [0.62, 0.25, 0.8]], 0, { d: 1.5 })], 0.05],
    shaker: ['Shaker', 'percusión', 0, [R('bp', 7200, 0.9, 0.016, 0.075, 0), R('hp', 9500, 0.7, 0.01, 0.05, -6)], 0.03],
    maraca: ['Maraca', 'percusión', 0, [R('bp', 5600, 1.1, 0.004, 0.045, 0)], 0.03],
    pandereta: ['Pandereta', 'percusión', 0, [M(1250, 6000, 0.001, 0.2, 0), M(1510, 7500, 0.001, 0.16, -3, { r: 0.012 }), R('bp', 1400, 0.9, 0.0004, 0.02, -10)], 0.05],
    guiro: ['Güiro', 'percusión', 0, [R('bp', 3300, 2.4, 0.001, 0.012, 0, { golpes: 16, sep: 0.0125, hasta: 4600 })], 0.05],
    conga_grave: ['Conga grave', 'percusión', 0, [T('seno', 205, 176, 0.02, 0.0008, 0.34, 0), C(178, MEMB, -10, { d: 0.22 }), R('bp', 1500, 1, 0.0003, 0.012, -11)], 0.08],
    conga_aguda: ['Conga aguda', 'percusión', 0, [T('seno', 305, 268, 0.016, 0.0008, 0.24, 0), C(272, MEMB, -10, { d: 0.16 }), R('bp', 2000, 1, 0.0003, 0.012, -10)], 0.08],
    conga_seca: ['Conga seca', 'percusión', 0, [R('bp', 1900, 1.2, 0.0003, 0.05, 0), C(420, MEMB, -5, { d: 0.05 }), T('seno', 330, 290, 0.01, 0.0005, 0.06, -5)], 0.08],
    bongo: ['Bongó', 'percusión', 0, [T('seno', 440, 398, 0.012, 0.0006, 0.16, 0), C(402, MEMB, -9, { d: 0.1 }), R('bp', 2800, 1, 0.0002, 0.01, -10)], 0.08],
    cajon_grave: ['Cajón grave', 'bombo', 0, [T('seno', 112, 74, 0.022, 0.001, 0.24, 0), C(132, [[1, 1, 1], [1.72, 0.5, 0.7], [2.9, 0.3, 0.5], [4.4, 0.16, 0.35]], -7, { d: 0.12 }), R('bp', 950, 0.8, 0.0008, 0.035, -12)], 0.14],
    cajon_agudo: ['Cajón agudo', 'caja', 0, [C(255, [[1, 1, 1], [1.9, 0.7, 0.7], [3.3, 0.5, 0.5], [5.2, 0.3, 0.4]], -5, { d: 0.06 }), R('bp', 2700, 0.6, 0.0004, 0.07, -1), R('hp', 5600, 0.7, 0.0008, 0.11, -9)], 0.14],
    castanuela: ['Castañuela', 'percusión', 0, [C(1980, [[1, 1, 1], [1.62, 0.7, 0.7], [2.71, 0.4, 0.5]], 0, { d: 0.024 }), R('bp', 3300, 1.6, 0.0002, 0.006, -5), C(2140, [[1, 1, 1], [1.62, 0.6, 0.7]], -7, { d: 0.02, r: 0.012 })], 0.16],
    sub: ['Sub grave', 'bombo', 0, [T('seno', 52, 46, 0.1, 0.006, 1.3, 0)], 0],
    laser: ['Láser', 'efecto', 0, [T('sierra', 3200, 90, 0.05, 0.0005, 0.26, 0)], 0.08],
    subida: ['Subida', 'efecto', 0, [R('bp', 500, 1.2, 1.1, 0.12, 0, { hasta: 7500, larga: 1.2 })], 0.2],
    impacto: ['Impacto', 'efecto', 0, [T('seno', 95, 34, 0.12, 0.002, 1.8, 0), R('lp', 1400, 0.7, 0.002, 1.1, -6, { hasta: 180 }), M(180, 900, 0.002, 1.1, -14)], 0.4],
  };
  // Orden de los 16 pads, el mismo de General MIDI (nota 36 en el pad 1): un ritmo escrito para batería suena bien en cualquier set
  const K = (...l) => l.map((x) => (typeof x === 'string' ? { base: x } : x)), s = (base, m = {}) => ({ base, ...m });
  const KITS = {
    'Acústica': K('bombo_acustico', 'aro', 'caja_acustica', 'palmas', s('caja_acustica', { tono: -3, largo: 1.3, nombre: 'Caja grave' }), 'tom_grave', 'hihat', s('tom_grave', { tono: 3, nombre: 'Timbal base' }), 'hihat_pedal', 'tom_medio', 'hihat_abierto', 'pandereta', 'tom_agudo', 'crash', 'shaker', 'ride'),
    'Rumba y flamenco': K('cajon_grave', 'cajon_agudo', s('cajon_agudo', { tono: -4, golpe: -0.4, nombre: 'Cajón medio' }), 'palmas_flamencas', 'palma_sorda', s('cajon_grave', { tono: 5, largo: 0.7, nombre: 'Cajón apagado' }), 'shaker', 'castanuela', s('castanuela', { tono: 4, nombre: 'Castañuela fina' }), 'conga_grave', 'pandereta', 'conga_aguda', 'conga_seca', s('palmas_flamencas', { tono: 2, sala: 0.35, nombre: 'Palmas lejos' }), 'chasquido', 'crash'),
    '808 y trap': K('bombo_808', 'aro', 'caja_808', 'palmas', 'chasquido', 'tom_grave', 'hihat_808', 'cencerro', s('hihat_808', { tono: 4, largo: 0.6, nombre: 'Charles fino' }), s('bombo_808', { tono: 5, largo: 0.5, nombre: 'Tom 808' }), 'hihat_abierto_808', 'claves', 'sub', 'crash', 'laser', 'subida'),
    House: K('bombo_house', 'aro', 'caja', 'palmas', s('palmas', { sala: 0.3, nombre: 'Palmada ancha', ancho: 0.8 }), 'tom_grave', 'hihat', 'conga_grave', 'shaker', 'conga_aguda', 'hihat_abierto', 'pandereta', 'bongo', 'crash', 'subida', 'ride'),
    'Lo-fi': K(s('bombo_corto', { lofi: 0.45, brillo: -0.3 }), s('aro', { lofi: 0.4 }), s('caja_acustica', { lofi: 0.5, tono: -2, brillo: -0.25 }), s('chasquido', { lofi: 0.4 }), s('caja_escobilla', { lofi: 0.3 }), s('tom_grave', { lofi: 0.4 }), s('hihat', { lofi: 0.5, brillo: -0.4 }), s('bloque', { lofi: 0.4 }), s('shaker', { lofi: 0.3 }), s('tom_medio', { lofi: 0.4 }), s('hihat_abierto', { lofi: 0.5, brillo: -0.4, largo: 0.6 }), s('conga_aguda', { lofi: 0.4 }), s('bongo', { lofi: 0.4 }), s('crash', { lofi: 0.5, brillo: -0.4 }), s('triangulo', { lofi: 0.4 }), s('ride', { lofi: 0.5, brillo: -0.3 })),
    'Reguetón y latino': K(s('bombo_corto', { cuerpo: 0.4, largo: 1.3 }), 'claves', s('caja', { tono: 3, largo: 0.6, nombre: 'Caja dembow' }), 'palmas', 'conga_seca', 'conga_grave', 'hihat', 'conga_aguda', 'guiro', 'bongo', 'hihat_abierto', 'cencerro', 'maraca', 'crash', 'bloque', 'triangulo'),
  };
  const NOTA0 = 36;

  // ---------- cálculo del sonido ----------
  const azar = (sem) => { let x = (sem * 2654435761) >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 2147483648 - 1; }; };
  /** Filtro de estado variable: aguanta que su frecuencia cambie a cada muestra */
  function filtro(sr) { let a = 0, b = 0; return (x, tipo, f, q) => { const g = Math.tan(Math.PI * Math.min(f, sr * 0.46) / sr), k = 1 / q, v0 = x - b, a1 = 1 / (1 + g * (g + k)), v1 = a1 * (a + g * v0), v2 = b + g * v1; a = 2 * v1 - a; b = 2 * v2 - b; return tipo === 'lp' ? v2 : tipo === 'bp' ? v1 * k : x - k * v1 - v2; }; }
  const env = (t, a, d) => (t < 0 ? 0 : t < a ? t / a : Math.exp(-6.9 * (t - a) / d)), dB = (n) => 10 ** (n / 20);
  function capa(c, m, x, sr, sem) {
    const pt = 2 ** (m.tono / 12), n = x.length, r = (c.r || 0), g = dB(c.n), rnd = azar(sem);
    if (c.t === 'tono') { let f = 0, fm = 0; const d = c.d * m.largo, o = Math.round(r * sr), cae = c.c * Math.sqrt(m.largo); for (let i = o; i < n; i++) { const t = (i - o) / sr, e = env(t, c.a, d); if (t > c.a && e < 1e-4) break; const hz = (c.f1 + (c.f0 - c.f1) * Math.exp(-t / cae)) * pt; f += hz / sr; if (c.fm) fm += hz * c.fm[0] / sr; const p = f + (c.fm ? c.fm[1] * Math.exp(-t / c.fm[2]) * Math.sin(2 * Math.PI * fm) / 6.2832 : 0), z = p - Math.floor(p), v = c.o === 'seno' ? Math.sin(2 * Math.PI * p) : c.o === 'tri' ? 1 - 4 * Math.abs(z - 0.5) : c.o === 'cuad' ? Math.tanh(6 * Math.sin(2 * Math.PI * p)) : 2 * z - 1; x[i] += v * e * g; } }
    else if (c.t === 'ruido') { const N = c.golpes || 1, d = c.d * m.largo; for (let k = 0; k < N; k++) { const o = Math.round((r + k * (c.sep || 0) * m.largo) * sr), F = filtro(sr), tot = c.larga ? c.larga * m.largo : d, f0 = c.f * (c.golpes && c.hasta ? 1 + (c.hasta / c.f - 1) * k / N : 1); for (let i = o; i < n; i++) { const t = (i - o) / sr, a = c.a * (c.larga ? m.largo : 1), e = c.larga ? (t < a ? (t / a) ** 2 : env(t - a + 1e-9, 1e-6, d)) : env(t, a, d); if (t > a && e < 1e-4) break; const f = c.hasta && !c.golpes ? f0 * (c.hasta / c.f) ** Math.min(1, t / tot) : f0; x[i] += F(rnd(), c.fil, f * (0.5 + pt / 2), c.q) * e * g * (N > 1 ? 0.75 + 0.25 * k / N : 1) * (c.fil === 'bp' ? 1.6 : 1); } } }
    else if (c.t === 'metal') { const o = Math.round(r * sr), d = c.d * m.largo, ra = [1, 1.3420, 1.2312, 1.6532, 1.9523, 2.1523], fa = ra.map(() => 0), F = filtro(sr), G = filtro(sr); for (let i = o; i < n; i++) { const t = (i - o) / sr, e = env(t, c.a, d); if (t > c.a && e < 1e-4) break; let v = 0; for (let k = 0; k < 6; k++) { fa[k] += c.f * ra[k] * pt * 1.6 / sr; v += (fa[k] - Math.floor(fa[k])) < 0.5 ? 1 : -1; } x[i] += G(F(v / 6, 'hp', c.hp, 0.8), 'hp', c.hp * 0.8, 0.7) * e * g * 2.2; } }
    else { const o = Math.round(r * sr); for (const [q, nv, du] of c.p) { const w = 2 * Math.PI * c.f * q * pt / sr, d = c.d * du * m.largo; if (w > Math.PI * 0.95) continue; const co = 2 * Math.cos(w), z = Math.exp(-6.9 / (d * sr)); let y1 = 0, y2 = -Math.sin(w); const N = Math.min(n - o, Math.round(d * sr * 1.4)); let e = nv * g; for (let i = 0; i < N; i++) { const y = co * y1 - y2; y2 = y1; y1 = y; x[o + i] += y * e; e *= z; } } }
  }
  /** Sala corta: seis rebotes con realimentación y dos difusores por lado */
  function sala(L, R, mez, dur, sr) {
    const lado = (x, dif) => { const y = new Float32Array(x.length); for (const [k, ms] of [23.1, 27.7, 31.9, 36.3, 40.7, 43.9].entries()) { const n = Math.round((ms + dif) * sr / 1000), b = new Float32Array(n), g = 10 ** (-3 * ms / 1000 / dur); let p = 0, lp = 0; for (let i = 0; i < x.length; i++) { const v = b[p]; lp += (v - lp) * 0.55; b[p] = x[i] + lp * g; p = (p + 1) % n; y[i] += v / 6 * (k % 2 ? -1 : 1); } }
      for (const ms of [5.1, 1.7]) { const n = Math.round((ms + dif / 4) * sr / 1000), b = new Float32Array(n); let p = 0; for (let i = 0; i < y.length; i++) { const v = b[p], q = y[i] + v * 0.6; y[i] = v - q * 0.6; b[p] = q; p = (p + 1) % n; } } return y; };
    const m = Float32Array.from(L, (v, i) => (v + R[i]) / 2), a = lado(m, 0), b = lado(m, 0.83); for (let i = 0; i < L.length; i++) { L[i] += a[i] * mez * 1.7; R[i] += b[i] * mez * 1.7; }
  }
  /** Valores permitidos. Lo que llega de fuera (la IA, la nube) se comprueba dato por dato. */
  function limpia(r) {
    const base = Object.hasOwn(B, r?.base) ? r.base : 'bombo', de = B[base], mas = (Array.isArray(r?.mas) ? r.mas : []).filter((q) => Object.hasOwn(B, q?.base)).slice(0, 3).map((q) => ({ base: q.base, tono: num(q.tono, -24, 24, 0), largo: num(q.largo, 0.2, 4, 1), nivel: num(q.nivel, -30, 6, -6) }));
    return { base, nombre: String(r?.nombre || de[0]).replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, 24) || de[0], tono: num(r?.tono, -24, 24, 0), largo: num(r?.largo, 0.2, 4, 1), brillo: num(r?.brillo, -1, 1, 0), golpe: num(r?.golpe, -1, 1, 0), cuerpo: num(r?.cuerpo, -1, 1, 0), sucio: num(r?.sucio, 0, 1, 0), sala: num(r?.sala, 0, 1, de[4]), lofi: num(r?.lofi, 0, 1, 0), ancho: num(r?.ancho, 0, 1, 0), nivel: num(r?.nivel, -18, 6, 0), mas };
  }
  /** Receta → [L] o [L, R], con el pico en −1 dB */
  function hacer(receta, sr) {
    const m = limpia(receta), capas = [...B[m.base][3].map((c) => [c, m, 0]), ...m.mas.flatMap((q) => B[q.base][3].map((c) => [c, { ...m, tono: m.tono + q.tono, largo: m.largo * q.largo }, q.nivel]))];
    let dur = 0; for (const [c, k] of capas) dur = Math.max(dur, (c.r || 0) + (c.larga ? c.larga * k.largo : 0) + (c.golpes || 1) * (c.sep || 0) * k.largo + (c.a || 0) + c.d * k.largo * (c.t === 'modo' ? 1.4 : 1.1)); const cola = m.sala > 0.01 ? 0.12 + m.sala * 1.1 : 0, n = Math.ceil(Math.min(6, dur + cola) * sr), x = new Float32Array(n);
    capas.forEach(([c, k, nv], i) => { const corta = c.t !== 'metal' && c.d <= 0.03 && !c.golpes, grave = c.t === 'tono' && c.f1 < 200; capa({ ...c, n: c.n + nv + (corta ? m.golpe * 10 : 0) + (grave ? m.cuerpo * 5 : c.t === 'ruido' && !corta ? -m.cuerpo * 3 : 0) }, k, x, sr, 11 + i * 7 + m.base.length * 131); });
    const aire = { caja: 10000, palmas: 9500, bombo: 8500, aro: 11000, timbal: 9000, 'percusión': 13500 }[B[m.base][1]]; if (aire) { const F = filtro(sr); for (let i = 0; i < n; i++) x[i] = F(x[i], 'lp', aire, 0.6); }   // el aire y la piel se comen los agudos: sin esto, el ruido suena a siseo
    if (m.cuerpo) { const F = filtro(sr), g = m.cuerpo * 0.9; for (let i = 0; i < n; i++) x[i] += F(x[i], 'lp', 140, 0.7) * g; }
    if (m.brillo) { const F = filtro(sr); if (m.brillo > 0) for (let i = 0; i < n; i++) x[i] += F(x[i], 'hp', 5000, 0.7) * m.brillo * 1.6; else { const f = 14000 * (900 / 14000) ** -m.brillo; for (let i = 0; i < n; i++) x[i] = F(x[i], 'lp', f, 0.7); } }
    const pico = (l) => { let p = 0; for (const c of l) for (let i = 0; i < c.length; i++) { const v = Math.abs(c[i]); if (v > p) p = v; } return p || 1; };
    if (m.sucio > 0.01) { const p = pico([x]), k = 1 + m.sucio * 14, t = Math.tanh(k); for (let i = 0; i < n; i++) x[i] = Math.tanh(k * x[i] / p) / t; }
    if (m.lofi > 0.01) { const p = pico([x]), paso = 2 ** (11 - m.lofi * 6), cada = 1 + m.lofi * 7 * sr / 48000, F = filtro(sr), rn = azar(77); let q = 0, v = 0; for (let i = 0; i < n; i++) { if (i >= q) { v = Math.round(x[i] / p * paso) / paso; q += cada; } x[i] = F(v, 'lp', 16000 - m.lofi * 9000, 0.7) + (i < n * 0.6 ? rn() * 0.0015 * m.lofi : 0); } }
    const L = x, R = Float32Array.from(x), st = m.sala > 0.01 || m.ancho > 0.01; if (m.sala > 0.01) sala(L, R, m.sala, 0.25 + m.sala * 1.6, sr);
    if (m.ancho > 0.01) { const d = Math.round(0.011 * sr), F = filtro(sr); for (let i = n - 1; i >= d; i--) R[i] = R[i] * (1 - m.ancho * 0.45) + L[i - d] * m.ancho * 0.55; let z = 0; for (let i = 0; i < n; i++) { z = F((L[i] - R[i]) / 2, 'lp', 160, 0.7); L[i] -= z; R[i] += z; } }   // los graves se quedan en el centro
    const g = 0.891 / pico([L, R]) * dB(m.nivel), f = Math.min(n, Math.round(0.006 * sr)); for (const c of [L, R]) for (let i = 0; i < n; i++) c[i] *= g * (i > n - f ? (n - i) / f : 1);
    let u = n - 1; while (u > sr * 0.02 && Math.abs(L[u]) < 1e-4 && Math.abs(R[u]) < 1e-4) u--; return (st ? [L, R] : [L]).map((c) => c.slice(0, u + 1));
  }

  // ---------- pedir sonidos con palabras ----------
  const plano = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const PAL = [['bombo_808', /808.*(bombo|kick)|(bombo|kick).*808/], ['bombo_house', /(bombo|kick).*(house|techno|909)|(house|techno|909).*(bombo|kick)/], ['bombo_acustico', /(bombo|kick).*(acustic|real|rock|jazz)/], ['cajon_grave', /cajon.*(grave|bajo|centro)/], ['cajon_agudo', /cajon/], ['caja_escobilla', /escobill|brush/], ['caja_808', /(caja|snare).*(808|trap)/], ['caja_acustica', /(caja|snare|redoblante|tarola).*(acustic|real|rock|jazz)/], ['aro', /\baro\b|rim|sidestick/], ['palma_sorda', /palmas? sorda/], ['palmas_flamencas', /palmas?\b(?!da)|flamenc.*palma/], ['palmas', /palmada|clap/], ['chasquido', /chasquido|chasquear|snap|dedos/], ['hihat_abierto_808', /(charles|hi.?hat|hat).*abiert.*(808|trap)/], ['hihat_abierto', /(charles|hi.?hat|hat|charly).*abiert|open.?hat/], ['hihat_pedal', /pedal/], ['hihat_808', /(charles|hi.?hat|hat).*(808|trap)/], ['hihat', /charles|hi.?hat|\bhat\b|charly/], ['tom_grave', /(tom|timbal|goliat).*(grave|bajo|base)|goliat/], ['tom_agudo', /(tom|timbal).*(agud|alto)/], ['tom_medio', /\btom\b|timbal/], ['ride', /ride/], ['crash', /crash|plato|platillo|splash|china/], ['cencerro', /cencerro|cowbell|campana/], ['claves', /\bclaves?\b/], ['bloque', /caja china|bloque|wood/], ['triangulo', /triangulo/], ['maraca', /maraca/], ['shaker', /shaker|huevo|cabasa/], ['pandereta', /pandereta|tambourine|sonaja/], ['guiro', /guiro/], ['conga_seca', /conga.*(sec|slap|tapad)/], ['conga_grave', /conga.*(grave|baj)|tumba/], ['conga_aguda', /conga|quinto/], ['bongo', /bongo/], ['castanuela', /castanuela/], ['sub', /\bsub\b/], ['laser', /laser|zap/], ['subida', /subida|riser/], ['impacto', /impacto|explosion|boom|trueno/], ['caja', /\bcaja\b|snare|redoblante|tarola/], ['bombo', /bombo|kick/]];
  const EST = [['Rumba y flamenco', /rumba|flamenc|buleria|tango|solea|gitan|cajon|castan/], ['808 y trap', /808|trap|drill|hip.?hop|rap/], ['House', /house|techno|electr|dance|disco|edm/], ['Lo-fi', /lo.?fi|cinta|vinilo|viej|vintage|retro/], ['Reguetón y latino', /regg?ueton|reggaeton|dembow|latin|salsa|cumbia|merengue|bachata|candombe|tropical/], ['Acústica', /acustic|rock|jazz|pop|real|natural|folk|indie|balada|blues/]];
  /** Cómo lo cambian las palabras: «más grave», «seca», «con mucha sala»… */
  function matiz(t) {
    const m = {}, mas = (k, v, a, b) => { m[k] = lim((m[k] ?? (k === 'largo' ? 1 : 0)) + v, a, b); }, muy = /\b(muy|mucho|mucha|super|bien|bastante)\b/.test(t) ? 1.6 : 1;
    if (/\b(grave|graves|hond|profund|gord)/.test(t)) { mas('tono', -3 * muy, -12, 12); mas('cuerpo', 0.4 * muy, -1, 1); } if (/\b(agud|fin[oa]s?\b|alt[oa]s?\b)/.test(t)) mas('tono', 4 * muy, -12, 12); if (/\b(larg|sosten|resonant)/.test(t)) m.largo = 1.6 * (muy > 1 ? 1.4 : 1); if (/\b(cort|apagad|muert)/.test(t)) m.largo = 0.55; if (/\b(sec[oa]s?)\b/.test(t)) { m.sala = 0; m.largo = Math.min(m.largo ?? 1, 0.75); }
    if (/\b(brillant|clar[oa]|cristalin)/.test(t)) mas('brillo', 0.5 * muy, -1, 1); if (/\b(oscur|sord[oa]|calid|calient|suave|blando)/.test(t)) mas('brillo', -0.4 * muy, -1, 1); if (/\b(suave|blando)/.test(t)) mas('golpe', -0.5, -1, 1); if (/\b(punch|pegad|golpe|ataque|fuerte|contundent|potent)/.test(t)) { mas('golpe', 0.6 * muy, -1, 1); mas('sucio', 0.12, 0, 1); }
    if (/\b(suci|distors|satur|agresiv|roto|industrial)/.test(t)) mas('sucio', 0.45 * muy, 0, 1); if (/\b(sala|reverb|eco|ambient|espaci|lejan|lejos|grande|gigant|enorme)/.test(t)) mas('sala', 0.32 * muy, 0, 1); if (/lo.?fi|cinta|vinilo|\bviej|vintage|retro|8 ?bits/.test(t)) mas('lofi', 0.45 * muy, 0, 1); if (/\b(ancha?|abierto en estereo|estereo)/.test(t)) mas('ancho', 0.6, 0, 1); return m;
  }
  /** Sin internet y sin clave: se entienden las palabras corrientes. que: 'set' o la receta que hay en ese pad. → { recetas: [...], kit } */
  function deTexto(texto, que) {
    const t = plano(texto), m = matiz(t); if (que === 'set') { const kit = (EST.find(([, r]) => r.test(t)) || ['Acústica'])[0]; if (kit === 'Lo-fi') delete m.lofi; return { kit, recetas: KITS[kit].map((r) => limpia({ ...r, ...sumar(r, m) })) }; }
    const b = PAL.find(([, r]) => r.test(t)), r = b ? { base: b[0] } : { ...(que || { base: 'bombo' }) }; return { recetas: [limpia({ ...r, ...sumar(r, m) })], entiende: !!b || Object.keys(m).length > 0 };
  }
  function sumar(r, m) { const o = { ...m }; for (const k of Object.keys(m)) if (r[k] !== undefined && k !== 'sala') o[k] = k === 'largo' ? r[k] * m[k] : r[k] + m[k]; return o; }
  /** Lo que se le explica a la IA (Gemini en el móvil, el asistente en el ordenador) */
  const GUIA = `Cada sonido es una receta JSON: {"base", "nombre", "tono", "largo", "brillo", "golpe", "cuerpo", "sucio", "sala", "lofi", "ancho", "nivel", "mas"}.
base: de qué sonido se parte. Una de: ${Object.entries(B).map(([k, v]) => `${k} (${v[0]})`).join(', ')}.
nombre: en español, hasta 24 letras. tono: semitonos, -24 a 24. largo: multiplica la duración, 0.2 a 4 (1 = igual). brillo: -1 oscuro a 1 brillante. golpe: -1 ataque blando a 1 ataque fuerte. cuerpo: -1 delgado a 1 con mucho grave. sucio: 0 a 1, distorsión. sala: 0 seco a 1 sala enorme; lo normal es 0 a 0.3. lofi: 0 a 1, muestreador viejo. ancho: 0 a 1, estéreo. nivel: dB, -18 a 6.
mas: hasta 3 capas añadidas, [{"base", "tono", "largo", "nivel"}], para sonidos nuevos: por ejemplo una caja con palmada, o un bombo con sub.
Omite los campos que se queden en su valor normal.`;
  const ORDEN = 'Orden de los 16 pads (posiciones de General MIDI): 1 bombo, 2 aro, 3 caja, 4 palmada, 5 segunda caja, 6 timbal grave, 7 charles cerrado, 8 timbal o percusión, 9 charles pedal o percusión fina, 10 timbal medio, 11 charles abierto, 12 percusión, 13 timbal agudo o percusión, 14 plato crash, 15 percusión o efecto, 16 ride o efecto. Si el estilo no usa un timbal o un plato, pon otra percusión propia del estilo en ese sitio.';

  // ---------- capas de fuerza ----------
  // Un pad puede tener varias muestras. Cada capa dice hasta qué fuerza suena (1 a 127). Si dos capas comparten ese número, son variaciones: se turnan.
  // Todas se igualan de volumen y el volumen lo pone la fuerza del toque: así no hay saltos al pasar de una a otra.
  const CAPAS = 8, VARIAS = 4, CURVA = 1.5, reparte = (n) => Array.from({ length: n }, (_, i) => Math.round(127 * (i + 1) / n));
  const nivelG = (v, sens = 1) => (v / 127) ** (CURVA * sens);
  /** Qué capa suena con esa fuerza. turno: cuántas veces se tocó ya */
  function elige(capas, v, turno = 0) { let h = Infinity, mx = 0; for (const c of capas) { if (c.hasta >= v && c.hasta < h) h = c.hasta; if (c.hasta > mx) mx = c.hasta; } if (h === Infinity) h = mx; const l = []; capas.forEach((c, i) => { if (c.hasta === h) l.push(i); }); return l[turno % l.length]; }
  const rmsIni = (ch, sr, seg = 0.12) => { let a = 0; const n = ch[0].length, p = pico1(ch) * 0.05; while (a < n && Math.max(...ch.map((c) => Math.abs(c[a]))) < p) a++; const b = Math.min(n, a + Math.round(seg * sr)); let s = 0; for (const c of ch) for (let i = a; i < b; i++) s += c[i] * c[i]; return Math.sqrt(s / Math.max(1, (b - a) * ch.length)) || 1e-9; };
  const pico1 = (ch) => { let p = 0; for (const c of ch) for (let i = 0; i < c.length; i++) { const v = Math.abs(c[i]); if (v > p) p = v; } return p; };
  const claridad = (ch, sr) => { const c = ch[0], n = Math.min(c.length, Math.round(sr * 0.15)); let d = 0, e = 0; for (let i = 1; i < n; i++) { d += (c[i] - c[i - 1]) ** 2; e += c[i] * c[i]; } return Math.sqrt(d / (e || 1)) * sr / 6.2832; };   // Hz: más alto, más brillante
  /** Ajustes comprobados de una capa derivada */
  const limpiaDeriva = (x) => ({ rel: num(x?.rel, -1, 1, 0), v: Math.round(num(x?.v, 0, 15, 0)), brillo: num(x?.brillo, 0, 1, 0.65), ataque: num(x?.ataque, 0, 1, 0.55), cola: num(x?.cola, 0, 1, 0.35) });
  /** El mismo golpe dado con otra fuerza. rel: −1 mucho más suave, 0 igual, 1 más fuerte. v: número de variación.
      Un golpe suave pierde agudos y pegada, y se apaga antes. Uno fuerte gana brillo, pegada y algo de empuje. No sustituye a grabar cada fuerza. */
  function derivar(ch, sr, ajuste) {
    const m = limpiaDeriva(ajuste), k = m.rel, rn = azar(1 + m.v * 977), j = m.v ? [rn(), rn(), rn(), rn()] : [0, 0, 0, 0]; if (!k && !m.v) return ch.map((c) => c.slice());
    const paso = 2 ** ((k * 0.3 + j[0] * 0.22) / 12), n = Math.floor((ch[0].length - 2) / paso), out = ch.map((c) => { const y = new Float32Array(n); for (let i = 0; i < n; i++) { const p = i * paso, a = p | 0, f = p - a; y[i] = c[a] * (1 - f) + c[a + 1] * f; } return y; });
    const db = (k < 0 ? k * 17 : k * 8) * m.brillo + j[1] * 1.3, g = dB(db) - 1, tapa = k < 0 ? 20000 * (3200 / 20000) ** (-k * m.brillo) : 0; for (const c of out) { const A = filtro(sr), B1 = filtro(sr); for (let i = 0; i < n; i++) { let v = c[i]; v += A(v, 'hp', 2600, 0.6) * g; if (tapa) v = B1(v, 'lp', tapa, 0.6); c[i] = v; } }
    const e = k * m.ataque * (k < 0 ? 0.95 : 0.6) + j[2] * 0.07, co = (ms) => Math.exp(-1 / (ms * 0.001 * sr)), aR = co(0.4), rR = co(12), aL = co(18), rL = co(140); let r = 0, l = 0;
    for (let i = 0; i < n; i++) { let x = 0; for (const c of out) { const v = Math.abs(c[i]); if (v > x) x = v; } r = x > r ? x + (r - x) * aR : x + (r - x) * rR; l = x > l ? x + (l - x) * aL : x + (l - x) * rL; let q = lim(((r + 1e-4) / (l + 1e-4)) ** e, 0.15, 4); if (k < 0) q *= Math.exp(-(i / n) * -k * m.cola * 4.5); for (const c of out) c[i] *= q; }
    if (k > 0) { const p = pico1(out) || 1, d = 1 + k * 0.9, t = Math.tanh(d); for (const c of out) for (let i = 0; i < n; i++) c[i] = Math.tanh(d * c[i] / p) / t * p; }
    const p0 = pico1(ch), q = Math.min(rmsIni(ch, sr) / rmsIni(out, sr) * dB(j[3] * 0.5), Math.max(p0, 0.98) / (pico1(out) || 1)), fo = Math.min(n >> 1, Math.round(sr * 0.003)); for (const c of out) for (let i = 0; i < n; i++) c[i] *= q * (i > n - fo ? (n - i) / fo : 1); return out;
  }
  /** Capas hechas a partir de una sola muestra. origen: con qué fuerza se tocó la muestra (0,33 suave, 0,66 media, 1 fuerte) */
  function capasDe({ n = 4, varias = 2, origen = 1, brillo, ataque, cola } = {}) {
    n = Math.round(num(n, 1, CAPAS, 4)); varias = Math.round(num(varias, 1, VARIAS, 2)); const h = reparte(n), esc = n > 1 ? 1 - 1 / n : 1; return h.flatMap((hasta, i) => Array.from({ length: varias }, (_, v) => ({ hasta, gan: 0, deriva: limpiaDeriva({ rel: Math.round(lim(((i + 1) / n - num(origen, 0.1, 1, 1)) / esc, -1, 1) * 100) / 100, v, brillo, ataque, cola }) })));
  }
  /** Cómo responde cada tipo de sonido a la fuerza */
  const respuesta = (r) => { const f = B[r?.base]?.[1] || '', b = r?.base || ''; return /808|sub/.test(b) && f === 'bombo' ? { brillo: 0.3, ataque: 0.35, cola: 0.2 } : f === 'bombo' ? { brillo: 0.5, ataque: 0.55, cola: 0.25 } : /plato|charles/.test(f) ? { brillo: 0.55, ataque: 0.4, cola: 0.55 } : f === 'caja' ? { brillo: 0.7, ataque: 0.6, cola: 0.4 } : { brillo: 0.6, ataque: 0.5, cola: 0.35 }; };
  /** Lo mismo para una muestra cualquiera: se mira lo brillante que es y cuánto dura */
  const respuestaDe = (ch, sr) => { const c = claridad(ch, sr), d = ch[0].length / sr; return respuesta({ base: c < 420 ? 'bombo' : c > 7500 ? (d > 0.7 ? 'crash' : 'hihat') : c > 1400 ? 'caja' : 'conga_grave' }); };
  /** Capas que llegan de fuera, comprobadas. suyas(c): valida la muestra propia de una capa y la devuelve, o null */
  const limpiaCapas = (l, suyas) => { const out = (Array.isArray(l) ? l : []).slice(0, CAPAS * VARIAS).map((c) => { const b = { hasta: Math.round(num(c?.hasta, 1, 127, 127)), gan: num(c?.gan, -40, 40, 0) }; if (c?.deriva) return { ...b, deriva: limpiaDeriva(c.deriva) }; const x = c && suyas(c); return x ? { ...b, ...x } : null; }).filter(Boolean); return out.length ? out : null; };
  /** Los sonidos de la casa ya nacen sensibles a la fuerza */
  const capasBase = (r) => (B[r?.base]?.[1] === 'efecto' || r?.base === 'sub' ? null : capasDe({ n: 4, varias: 2, ...respuesta(r) }));

  /** Separa los golpes de una grabación: [{ ch, limpio }], en su orden. limpio: cuánto silencio hay antes y después */
  function golpes(ch, sr, tope = 4) {
    const n = ch[0].length, h = Math.round(sr / 400), N = Math.floor(n / h), e = new Float32Array(N); let mx = 0; for (let i = 0; i < N; i++) { let m = 0; for (const c of ch) for (let j = i * h; j < (i + 1) * h; j++) { const v = Math.abs(c[j]); if (v > m) m = v; } e[i] = m; if (m > mx) mx = m; } if (mx < 0.003) return [];
    const suelo = [...e].sort((a, b) => a - b)[Math.floor(N * 0.1)] || 0, um = Math.max(mx * 0.012, suelo * 3.5), ini = []; let alto = 0; for (let i = 0; i < N; i++) { const antes = Math.max(e[i - 1] || 0, e[i - 2] || 0); if (e[i] > um && e[i] > antes * 2 && e[i] > alto * 0.35 && (!ini.length || i - ini.at(-1) > 24)) { ini.push(i); alto = e[i]; } alto = Math.max(e[i], alto * 0.985); }
    return ini.map((i, k) => { const f = Math.min(N, ini[k + 1] ?? N, i + Math.round(tope * 400)); let p = 0; for (let j = i; j < Math.min(f, i + 20); j++) p = Math.max(p, e[j]); const corte = Math.max(p * 0.0015, suelo * 1.3); let u = i + 8, calla = 0; while (u < f && calla < 24) { calla = e[u] > corte ? 0 : calla + 1; u++; } u -= calla; let previo = 0; for (let j = Math.max(0, i - 30); j < i - 1; j++) previo = Math.max(previo, e[j]);
      const a = Math.max(0, i * h - Math.round(sr * 0.002)), b = Math.min(n, u * h), out = ch.map((c) => c.slice(a, b)), L = out[0].length, fi = Math.round(sr * 0.0008), fo = Math.min(L >> 1, Math.round(sr * 0.012)); for (const c of out) for (let q = 0; q < L; q++) c[q] *= Math.min(1, q / fi, (L - q) / fo); return { ch: out, ini: a / sr, fin: b / sr, pico: p, limpio: Math.min(1, (f - i) / 160) * 0.8 - previo / p * 2 - (u >= f - 1 && f < N ? e[Math.max(i, f - 2)] / p * 2 : 0) }; }).filter((g) => g.ch[0].length > sr * 0.01);
  }
  /** El golpe más limpio y fuerte, con el pico en −1 dB; o null */
  function mejorGolpe(ch, sr, tope = 2) { const l = golpes(ch, sr, tope); if (!l.length) return null; const mx = Math.max(...l.map((g) => g.pico)), g = l.reduce((a, b) => (b.pico / mx * 1.2 + b.limpio > a.pico / mx * 1.2 + a.limpio ? b : a)), p = pico1(g.ch); for (const c of g.ch) for (let i = 0; i < c.length; i++) c[i] *= 0.891 / p; return g.ch; }
  /** Ordena varias muestras de suave a fuerte y las reparte en capas. l: [{ nombre, ch, sr }] → [{ i, hasta, gan }]
      Primero mira el nombre (v1, vel 40, pp, soft, fuerte, rr2…); si no dice nada, el volumen; si están igualadas de volumen, el brillo. */
  function ordenar(l) {
    const PAL = [[/(^|[^a-z])(ppp|ghost|fantasma)([^a-z]|$)/, 1], [/(^|[^a-z])(pp|very ?soft|muy ?suave)([^a-z]|$)/, 2], [/(^|[^a-z])(p|soft|suave|quiet|low)([^a-z]|$)/, 3], [/(^|[^a-z])(mp)([^a-z]|$)/, 4], [/(^|[^a-z])(m|mf|med|medium|media|medio|mid)([^a-z]|$)/, 5], [/(^|[^a-z])(f|hard|loud|fuerte|high)([^a-z]|$)/, 6], [/(^|[^a-z])(ff|fff|very ?hard|muy ?fuerte|max|accent|acento)([^a-z]|$)/, 7]];
    const pista = (s) => { const t = plano(s).replace(/\.[a-z0-9]+$/, '').replace(/_/g, ' '), m = /(?:velocity|layer|capa|vel|v)[ -]?(\d{1,3})(?!\d)/.exec(t); if (m) return +m[1]; const q = PAL.filter(([r]) => r.test(t)).at(-1); return q ? q[1] / 10 : null; };
    const d = l.map((x, i) => ({ i, p: pista(x.nombre), db: 20 * Math.log10(rmsIni(x.ch, x.sr)), cl: claridad(x.ch, x.sr) })), dbs = d.map((x) => x.db), porNombre = d.every((x) => x.p !== null) && new Set(d.map((x) => x.p)).size > 1, porNivel = Math.max(...dbs) - Math.min(...dbs) > 2.5, clave = (x) => (porNombre ? x.p : porNivel ? x.db : x.cl); d.sort((a, b) => clave(a) - clave(b) || a.i - b.i);
    let g = d.map((x) => [x]); const cen = (q) => q.reduce((s, x) => s + clave(x), 0) / q.length, junta = (k) => { g[k] = [...g[k], ...g[k + 1]]; g.splice(k + 1, 1); }; if (porNombre) for (let k = 0; k < g.length - 1;) g[k][0].p === g[k + 1][0].p ? junta(k) : k++; else if (porNivel) for (let k = 0; k < g.length - 1;) cen(g[k + 1]) - cen(g[k]) < 1.2 && g[k].length < VARIAS ? junta(k) : k++;
    while (g.length > CAPAS) { let k = 0; for (let q = 1; q < g.length - 1; q++) if (cen(g[q + 1]) - cen(g[q]) < cen(g[k + 1]) - cen(g[k])) k = q; junta(k); } const h = reparte(g.length), ref = Math.max(...dbs); return { por: porNombre ? 'nombre' : porNivel ? 'volumen' : 'brillo', capas: g.flatMap((q, k) => q.slice(0, VARIAS).map((x) => ({ i: x.i, hasta: h[k], gan: Math.round(lim(ref - x.db, -12, 36) * 10) / 10 }))) };
  }
  /** Lo que se le explica a la IA para preparar capas desde una sola muestra */
  const GUIACAPAS = 'Capas de fuerza desde una sola muestra: {"n": capas, 2 a 8, "varias": variaciones por capa, 1 a 4, "origen": con qué fuerza se tocó la muestra (0.33 suave, 0.66 media, 1 fuerte), "brillo": 0 a 1, cuántos agudos pierde al tocar suave, "ataque": 0 a 1, cuánta pegada pierde, "cola": 0 a 1, cuánto se acorta, "sens": 0 a 2, cuánto cambia el volumen con la fuerza (1 = normal, 0 = nada)}. Guía: redoblante o caja acústica 6 capas, 3 variaciones, brillo 0.75, ataque 0.6, cola 0.4; bombo acústico brillo 0.5, ataque 0.55; charles y platos brillo 0.55, ataque 0.4, cola 0.55; conga y cajón brillo 0.65, ataque 0.5; un 808 casi no cambia: 2 o 3 capas, brillo 0.3, ataque 0.35, cola 0.2.';

  // ---------- patrones ----------
  const SWING = 0.17;
  /** Encaja un golpe: cu en tiempos (0 = libre). sw: 0 a 1, retrasa los pares */
  const encaja = (t, cu, sw = 0) => { if (!cu) return t; const k = Math.round(t / cu); return k * cu + (sw && k % 2 && cu < 0.6 && Math.abs(cu * 6 - Math.round(cu * 6)) > 0.01 ? cu * sw * SWING * 2 : 0); };
  /** Toca el patrón en silencio y devuelve [L, R]. pads: [{ ch, gan (dB), pan, tono, grupo, sens, capas: [{ ch, hasta, gan }] } | null]; notas: [{ t, p, v }] en tiempos ya encajados */
  function mezclar(pads, notas, largo, tiempo, veces, sr, cola = 2.5) {
    const n = Math.ceil((largo * veces * tiempo + cola) * sr), L = new Float32Array(n), R = new Float32Array(n), l = []; for (let k = 0; k < veces; k++) for (const q of notas) if (pads[q.p]) l.push({ ...q, s: Math.round((k * largo + q.t) * tiempo * sr) }); l.sort((a, b) => a.s - b.s); let fin = 0; const turno = new Map();
    l.forEach((q, i) => { const p = pads[q.p], tn = turno.get(q.p) || 0, cp = p.capas?.length ? p.capas[elige(p.capas, q.v, tn)] : p; turno.set(q.p, tn + 1); const g = nivelG(q.v, p.sens) * dB((p.gan || 0) + (cp === p ? 0 : cp.gan || 0)), v = 2 ** ((p.tono || 0) / 12), st = cp.ch.length > 1, [a, b] = [cp.ch[0], cp.ch[1] || cp.ch[0]], pan = p.pan || 0; let c = Infinity; for (let j = i + 1; j < l.length; j++) { const o = l[j]; if (o.s > q.s && (o.p === q.p || (p.grupo > 0 && pads[o.p].grupo === p.grupo))) { c = o.s; break; } if (o.s > q.s + a.length / v) break; }
      let k; const H = Math.PI / 2; if (!st) { const x = (pan + 1) * H / 2; k = [Math.cos(x), 0, 0, Math.sin(x)]; } else if (pan <= 0) { const x = (pan + 1) * H; k = [1, Math.cos(x), 0, Math.sin(x)]; } else { const x = pan * H; k = [Math.cos(x), 0, Math.sin(x), 1]; }
      const N = Math.floor((a.length - 1) / v); for (let j = 0; j < N && q.s + j < n; j++) { let e = g; if (q.s + j > c) { e *= Math.exp(-(q.s + j - c) / (0.004 * sr)); if (e < 1e-5) break; } const x = j * v, y = x | 0, f = x - y, A = a[y] * (1 - f) + a[y + 1] * f, D = b[y] * (1 - f) + b[y + 1] * f; L[q.s + j] += e * (k[0] * A + k[1] * D); R[q.s + j] += e * (k[2] * A + k[3] * D); } fin = Math.max(fin, q.s + Math.min(N, c - q.s + sr * 0.03)); });
    const f = Math.max(Math.min(n, fin), Math.min(n, Math.ceil(largo * veces * tiempo * sr))); return [L.slice(0, f), R.slice(0, f)];
  }
  return { B, KITS, NOTA0, GUIA, ORDEN, limpia, hacer, deTexto, mejorGolpe, golpes, ordenar, derivar, limpiaDeriva, capasDe, capasBase, respuesta, respuestaDe, limpiaCapas, elige, nivelG, reparte, CAPAS, VARIAS, GUIACAPAS, encaja, mezclar, nombre: (r) => r?.nombre || B[r?.base]?.[0] || 'Pad', grupo: (r) => B[r?.base]?.[2] || 0, familia: (r) => B[r?.base]?.[1] || '' };
})();
