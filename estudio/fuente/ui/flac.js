// Codificador FLAC de 16 bits (sin pérdidas), en JavaScript puro. Lo usan Studio en el ordenador y Studio en el móvil.
// flacDe([canalIzq, canalDer?], frecuencia) → Uint8Array. Las muestras entran en flotante (-1..1).
// Bloques de 4096, predictores fijos de orden 0 a 4, código Rice por particiones y estéreo izquierda/derecha/centro/lados.
const flacDe = (() => {
  const CRC8 = new Uint8Array(256), CRC16 = new Uint16Array(256);
  for (let i = 0; i < 256; i++) { let a = i, b = i << 8; for (let k = 0; k < 8; k++) { a = a & 128 ? (a << 1) ^ 7 : a << 1; b = b & 32768 ? (b << 1) ^ 0x8005 : b << 1; } CRC8[i] = a; CRC16[i] = b; }
  class Bits {
    constructor(n) { this.b = new Uint8Array(n); this.p = 0; this.ac = 0; this.n = 0; }
    crecer(m) { if (this.p + m < this.b.length) return; const x = new Uint8Array(Math.max(this.b.length * 2, this.p + m + 1024)); x.set(this.b); this.b = x; }
    pon(v, n) { // hasta 24 bits de una vez
      v &= n === 32 ? -1 : (1 << n) - 1; this.ac = (this.ac << n) | v; this.n += n;
      while (this.n >= 8) { this.n -= 8; this.b[this.p++] = (this.ac >>> this.n) & 255; }
      this.ac &= (1 << this.n) - 1;
    }
    ceros(q) { while (q >= 16) { this.pon(0, 16); q -= 16; } if (q) this.pon(0, q); }
    alinear() { if (this.n) this.pon(0, 8 - this.n); }
  }
  const N = 4096, res = [0, 1, 2, 3, 4].map(() => new Int32Array(N));
  /** Elige el mejor predictor de un canal: { bits, tipo, orden, r, k[], part } */
  function analizar(x, n, bps, dest) {
    let igual = true; for (let i = 1; i < n; i++) if (x[i] !== x[0]) { igual = false; break; }
    if (igual) return { tipo: 'fijo0', v: x[0], bits: 8 + bps };
    let mejor = 0, sumMejor = Infinity; const maxO = n > 8 ? 4 : 0;
    for (let o = 0; o <= maxO; o++) {
      const r = res[o]; let s = 0;
      if (o === 0) for (let i = 0; i < n; i++) { r[i] = x[i]; }
      else { const q = res[o - 1]; for (let i = n - 1; i >= o; i--) r[i] = q[i] - q[i - 1]; }
      for (let i = 4; i < n; i++) s += r[i] < 0 ? -r[i] : r[i];
      if (s < sumMejor) { sumMejor = s; mejor = o; }
    }
    const r = res[mejor], part = n === N ? 4 : 0, np = 1 << part, tam = n / np, ks = []; let bits = 8 + mejor * bps + 6;
    for (let p = 0; p < np; p++) {
      const a = p ? p * tam : mejor, b = (p + 1) * tam; let s = 0; for (let i = a; i < b; i++) s += r[i] < 0 ? -2 * r[i] - 1 : 2 * r[i];
      const m = s / Math.max(1, b - a); let k = 0; while (k < 14 && (1 << (k + 1)) < m * 1.386 + 1) k++;
      let bk = Infinity, el = k;
      for (let t = Math.max(0, k - 1); t <= Math.min(14, k + 1); t++) { let z = (b - a) * (t + 1); for (let i = a; i < b; i++) z += (r[i] < 0 ? -2 * r[i] - 1 : 2 * r[i]) >>> t; if (z < bk) { bk = z; el = t; } }
      ks.push(el); bits += 4 + bk;
    }
    if (bits >= 8 + n * bps) return { tipo: 'tal', bits: 8 + n * bps };
    dest.set(r.subarray(0, n)); return { tipo: 'pred', orden: mejor, ks, part, bits, r: dest };
  }
  const conSigno = (w, v, bps) => { if (bps > 16) { w.pon(v >> 16, bps - 16); w.pon(v, 16); } else w.pon(v, bps); };
  function escribir(w, a, x, n, bps) {
    w.crecer((a.bits >> 3) + 64);
    if (a.tipo === 'fijo0') { w.pon(0, 8); conSigno(w, a.v, bps); return; }
    if (a.tipo === 'tal') { w.pon(2, 8); for (let i = 0; i < n; i++) conSigno(w, x[i], bps); return; }
    w.pon((8 | a.orden) << 1, 8); for (let i = 0; i < a.orden; i++) conSigno(w, x[i], bps);
    w.pon(0, 2); w.pon(a.part, 4); const np = 1 << a.part, tam = n / np, r = a.r;
    for (let p = 0; p < np; p++) {
      const k = a.ks[p], ini = p ? p * tam : a.orden, fin = (p + 1) * tam; w.pon(k, 4);
      for (let i = ini; i < fin; i++) { const u = r[i] < 0 ? -2 * r[i] - 1 : 2 * r[i], q = u >>> k; if (q) w.ceros(q); w.pon(1, 1); if (k) w.pon(u, k); }
    }
  }
  return function flacDe(canales, sr) {
    const nc = canales.length > 1 ? 2 : 1, total = canales[0].length, w = new Bits(Math.max(4096, total * nc)), dest = [0, 1, 2, 3].map(() => new Int32Array(N)), v = [0, 1, 2, 3].map(() => new Int32Array(N));
    for (const c of 'fLaC') w.pon(c.charCodeAt(0), 8);
    w.pon(0x80, 8); w.pon(0, 8); w.pon(0, 8); w.pon(34, 8); // bloque de información (tipo 0, el último), 34 bytes
    w.pon(N, 16); w.pon(N, 16); w.pon(0, 24); w.pon(0, 24); w.pon(sr >> 4, 16); w.pon(sr & 15, 4); w.pon(nc - 1, 3); w.pon(15, 5); w.pon(Math.floor(total / 4294967296), 4); w.pon(total >>> 16, 16); w.pon(total & 65535, 16); for (let i = 0; i < 16; i++) w.pon(0, 8);
    const codSr = { 44100: 9, 48000: 10, 96000: 11, 88200: 1, 32000: 8 }[sr] || 0;
    for (let f = 0, ini = 0; ini < total; f++, ini += N) {
      const n = Math.min(N, total - ini), L = v[0], R = v[1];
      for (let c = 0; c < nc; c++) { const s = canales[c], d = v[c]; for (let i = 0; i < n; i++) { const z = s[ini + i]; d[i] = z >= 1 ? 32767 : z <= -1 ? -32768 : Math.round(z * 32767); } }
      let modo = nc - 1, pares;
      if (nc === 1) pares = [[analizar(L.subarray(0, n), n, 16, dest[0]), L, 16]];
      else {
        const M = v[2], S = v[3]; for (let i = 0; i < n; i++) { M[i] = (L[i] + R[i]) >> 1; S[i] = L[i] - R[i]; }
        const a = analizar(L.subarray(0, n), n, 16, dest[0]), b = analizar(R.subarray(0, n), n, 16, dest[1]), m = analizar(M.subarray(0, n), n, 16, dest[2]), s = analizar(S.subarray(0, n), n, 17, dest[3]);
        const ops = [[a.bits + b.bits, 1, [[a, L, 16], [b, R, 16]]], [a.bits + s.bits, 8, [[a, L, 16], [s, S, 17]]], [s.bits + b.bits, 9, [[s, S, 17], [b, R, 16]]], [m.bits + s.bits, 10, [[m, M, 16], [s, S, 17]]]].sort((x, y) => x[0] - y[0])[0];
        modo = ops[1]; pares = ops[2];
      }
      w.crecer(64); const p0 = w.p; w.pon(0xfff8, 16); w.pon(n === N ? 12 : 7, 4); w.pon(codSr, 4); w.pon(modo, 4); w.pon(4 << 1, 4);
      if (f < 128) w.pon(f, 8); else if (f < 2048) { w.pon(0xc0 | (f >> 6), 8); w.pon(0x80 | (f & 63), 8); } else { w.pon(0xe0 | (f >> 12), 8); w.pon(0x80 | ((f >> 6) & 63), 8); w.pon(0x80 | (f & 63), 8); }
      if (n !== N) w.pon(n - 1, 16);
      let c8 = 0; for (let i = p0; i < w.p; i++) c8 = CRC8[c8 ^ w.b[i]]; w.pon(c8, 8);
      for (const [a, x, bps] of pares) escribir(w, a, x, n, bps);
      w.alinear(); let c16 = 0; for (let i = p0; i < w.p; i++) c16 = ((c16 << 8) ^ CRC16[(c16 >> 8) ^ w.b[i]]) & 65535; w.crecer(8); w.pon(c16, 16);
    }
    return w.b.slice(0, w.p);
  };
})();
if (typeof module !== 'undefined') module.exports = flacDe;
