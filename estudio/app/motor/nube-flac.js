// FLAC de enteros (16 o 24 bits, mono o estéreo) para guardar en la nube el audio original, bit a bit.
// codificar(bytes PCM, { canales, bits, sr }) → Buffer FLAC · descodificar(FLAC) → los mismos bytes PCM.
// Es pariente de ui/flac.js, que parte de audio en flotante y solo hace 16 bits. Aquí nada se redondea.
const CRC8 = new Uint8Array(256), CRC16 = new Uint16Array(256), N = 4096;
for (let i = 0; i < 256; i++) { let a = i, b = i << 8; for (let k = 0; k < 8; k++) { a = a & 128 ? (a << 1) ^ 7 : a << 1; b = b & 32768 ? (b << 1) ^ 0x8005 : b << 1; } CRC8[i] = a; CRC16[i] = b; }

class Escritor {
  constructor(n) { this.b = new Uint8Array(n); this.p = 0; this.ac = 0; this.n = 0; }
  crecer(m) { if (this.p + m < this.b.length) return; const x = new Uint8Array(Math.max(this.b.length * 2, this.p + m + 1024)); x.set(this.b); this.b = x; }
  pon(v, n) { if (n > 16) { this.corto(v >>> 16, n - 16); this.corto(v & 65535, 16); } else if (n) this.corto(v, n); }
  corto(v, n) { this.ac = (this.ac << n) | (v & ((1 << n) - 1)); this.n += n; while (this.n >= 8) { this.n -= 8; this.b[this.p++] = (this.ac >>> this.n) & 255; } this.ac &= (1 << this.n) - 1; }
  ceros(q) { while (q >= 16) { this.corto(0, 16); q -= 16; } if (q) this.corto(0, q); }
  alinear() { if (this.n) this.corto(0, 8 - this.n); }
}
const res = [0, 1, 2, 3, 4].map(() => new Int32Array(N));
/** Elige cómo guardar un canal del bloque: constante, tal cual o con predictor. bps ya descuenta los bits bajos vacíos. */
function analizar(x, n, bps, dest) {
  let junta = 0, igual = true; for (let i = 0; i < n; i++) { junta |= x[i]; if (x[i] !== x[0]) igual = false; }
  if (igual) return { tipo: 'fijo', bits: 8 + bps, bps, vacios: 0, x };
  let vacios = 0; while (!((junta >> vacios) & 1)) vacios++;
  if (vacios) { const y = new Int32Array(n); for (let i = 0; i < n; i++) y[i] = x[i] >> vacios; x = y; bps -= vacios; }   // p. ej. audio de 16 bits dentro de un WAV de 24
  let orden = 0, menor = Infinity; const maxO = n > 8 ? 4 : 0;
  for (let o = 0; o <= maxO; o++) {
    const r = res[o]; let s = 0;
    if (!o) for (let i = 0; i < n; i++) r[i] = x[i]; else { const q = res[o - 1]; for (let i = n - 1; i >= o; i--) r[i] = q[i] - q[i - 1]; }
    for (let i = 4; i < n; i++) s += r[i] < 0 ? -r[i] : r[i];
    if (s < menor) { menor = s; orden = o; }
  }
  const r = res[orden], part = n === N ? 4 : 0, np = 1 << part, tam = n / np, ks = []; let bits = 8 + vacios + orden * bps + 6;
  for (let p = 0; p < np; p++) {
    const a = p ? p * tam : orden, b = (p + 1) * tam; let s = 0; for (let i = a; i < b; i++) s += r[i] < 0 ? -2 * r[i] - 1 : 2 * r[i];
    const m = s / Math.max(1, b - a); let k = 0; while (k < 28 && 2 ** (k + 1) < m * 1.386 + 1) k++;
    let bk = Infinity, el = k;
    for (let t = Math.max(0, k - 1); t <= k + 1; t++) { let z = (b - a) * (t + 1); for (let i = a; i < b; i++) z += (r[i] < 0 ? -2 * r[i] - 1 : 2 * r[i]) >>> t; if (z < bk) { bk = z; el = t; } }
    ks.push(el); bits += 5 + bk;
  }
  if (bits >= 8 + vacios + n * bps) return { tipo: 'tal', bits: 8 + vacios + n * bps, bps, vacios, x };
  dest.set(r.subarray(0, n)); return { tipo: 'pred', orden, ks, part, bits, bps, vacios, x, r: dest };
}
function escribir(w, a, n) {
  w.crecer((a.bits >> 3) + 64); const { x, bps, vacios } = a;
  const cab = (tipo) => { w.corto((tipo << 1) | (vacios ? 1 : 0), 8); if (vacios) { w.ceros(vacios - 1); w.corto(1, 1); } };
  if (a.tipo === 'fijo') { cab(0); w.pon(x[0], bps); return; }
  if (a.tipo === 'tal') { cab(1); for (let i = 0; i < n; i++) w.pon(x[i], bps); return; }
  cab(8 | a.orden); for (let i = 0; i < a.orden; i++) w.pon(x[i], bps);
  const largo = a.ks.some((k) => k > 14) ? 5 : 4; w.corto(largo - 4, 2); w.corto(a.part, 4); const np = 1 << a.part, tam = n / np, r = a.r;
  for (let p = 0; p < np; p++) {
    const k = a.ks[p], ini = p ? p * tam : a.orden, fin = (p + 1) * tam; w.corto(k, largo);
    for (let i = ini; i < fin; i++) { const u = r[i] < 0 ? -2 * r[i] - 1 : 2 * r[i], q = u >>> k; if (q) w.ceros(q); w.corto(1, 1); w.pon(k ? u & ((1 << k) - 1) : 0, k); }
  }
}
function codificar(pcm, { canales, bits, sr }) {
  const bm = bits >> 3, total = pcm.length / (bm * canales), w = new Escritor(Math.max(4096, Math.round(pcm.length * 0.7)));
  const v = [0, 1, 2, 3].map(() => new Int32Array(N)), dest = [0, 1, 2, 3].map(() => new Int32Array(N)), nivel = bits === 24 ? 6 : 4;
  for (const c of 'fLaC') w.corto(c.charCodeAt(0), 8);
  w.corto(0x80, 8); w.corto(0, 8); w.corto(0, 8); w.corto(34, 8); w.corto(N, 16); w.corto(N, 16); w.pon(0, 24); w.pon(0, 24);
  w.corto(sr >> 4, 16); w.corto(sr & 15, 4); w.corto(canales - 1, 3); w.corto(bits - 1, 5); w.corto(0, 4); w.corto(total >>> 16, 16); w.corto(total & 65535, 16); for (let i = 0; i < 16; i++) w.corto(0, 8);
  for (let f = 0, ini = 0; ini < total; f++, ini += N) {
    const n = Math.min(N, total - ini); let q = ini * bm * canales;
    for (let i = 0; i < n; i++) for (let c = 0; c < canales; c++) { v[c][i] = bm === 2 ? (pcm[q] | (pcm[q + 1] << 8)) << 16 >> 16 : (pcm[q] << 8 | pcm[q + 1] << 16 | pcm[q + 2] << 24) >> 8; q += bm; }
    const de = (j, bps) => analizar(v[j].subarray(0, n), n, bps, dest[j]); let modo = 0, pares;
    if (canales === 1) pares = [de(0, bits)];
    else {
      const [L, R, M, S] = v; for (let i = 0; i < n; i++) { M[i] = (L[i] + R[i]) >> 1; S[i] = L[i] - R[i]; }
      const a = de(0, bits), b = de(1, bits), m = de(2, bits), s = de(3, bits + 1);
      [, modo, pares] = [[a.bits + b.bits, 1, [a, b]], [a.bits + s.bits, 8, [a, s]], [s.bits + b.bits, 9, [s, b]], [m.bits + s.bits, 10, [m, s]]].sort((x, y) => x[0] - y[0])[0];
    }
    w.crecer(64); const p0 = w.p; w.corto(0xfff8, 16); w.corto(n === N ? 12 : 7, 4); w.corto(0, 4); w.corto(modo, 4); w.corto(nivel << 1, 4);
    if (f < 128) w.corto(f, 8); else if (f < 2048) { w.corto(0xc0 | (f >> 6), 8); w.corto(0x80 | (f & 63), 8); } else { w.corto(0xe0 | (f >> 12), 8); w.corto(0x80 | ((f >> 6) & 63), 8); w.corto(0x80 | (f & 63), 8); }
    if (n !== N) w.corto(n - 1, 16);
    let c8 = 0; for (let i = p0; i < w.p; i++) c8 = CRC8[c8 ^ w.b[i]]; w.corto(c8, 8);
    for (const a of pares) escribir(w, a, n);
    w.alinear(); let c16 = 0; for (let i = p0; i < w.p; i++) c16 = ((c16 << 8) ^ CRC16[(c16 >> 8) ^ w.b[i]]) & 65535; w.crecer(8); w.corto(c16, 16);
  }
  return Buffer.from(w.b.buffer, 0, w.p);
}

// Lee solo lo que escribe codificar(): predictores fijos, bloques de 4096 y los cuatro modos de estéreo.
function descodificar(flac) {
  const b = new Uint8Array(flac.length + 8); b.set(flac); let p = 42 * 8;
  if (flac.length < 42 || b[0] !== 0x66 || b[1] !== 0x4c || b[2] !== 0x61 || b[3] !== 0x43) throw new Error('El trozo de audio no es FLAC.');
  const canales = ((b[20] >> 1) & 7) + 1, bits = (((b[20] & 1) << 4) | (b[21] >> 4)) + 1, total = b[22] * 16777216 + (b[23] << 16) + (b[24] << 8) + b[25], bm = bits >> 3, out = Buffer.allocUnsafe(total * canales * bm);
  const ver = () => { const i = p >> 3; return ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) << (p & 7); };
  const lee = (n) => { if (!n) return 0; if (n > 16) { const a = lee(n - 16); return a * 65536 + lee(16); } const r = ver() >>> (32 - n); p += n; return r; };
  const conSigno = (n) => { const r = lee(n); return r >= 2 ** (n - 1) ? r - 2 ** n : r; };
  const unos = () => { let q = 0; for (;;) { const z = ver(), h = 24; if (z >>> (32 - h)) { const c = Math.clz32(z); p += c + 1; return q + c; } q += h; p += h; if (p >> 3 >= flac.length) throw new Error('Trozo de audio cortado.'); } };
  const v = [new Int32Array(N), new Int32Array(N)]; let hecho = 0;
  while (hecho < total) {
    if (lee(16) !== 0xfff8) throw new Error('Trozo de audio dañado.'); const tam = lee(4); lee(4); const modo = lee(4); lee(4);
    const u = lee(8); if (u >= 0xe0) lee(16); else if (u >= 0xc0) lee(8); const n = tam === 12 ? N : lee(16) + 1; lee(8);
    for (let c = 0; c < canales; c++) {
      const x = v[c]; let bps = bits + ((modo === 8 && c === 1) || (modo === 9 && c === 0) || (modo === 10 && c === 1) ? 1 : 0); const h = lee(8), tipo = h >> 1; let vacios = 0; if (h & 1) { vacios = unos() + 1; bps -= vacios; }
      if (tipo === 0) x.fill(conSigno(bps), 0, n);
      else if (tipo === 1) for (let i = 0; i < n; i++) x[i] = conSigno(bps);
      else {
        const o = tipo & 7; for (let i = 0; i < o; i++) x[i] = conSigno(bps);
        const largo = lee(2) + 4, np = 1 << lee(4), t = n / np;
        for (let q = 0; q < np; q++) { const k = lee(largo), fin = (q + 1) * t; for (let i = q ? q * t : o; i < fin; i++) { const z = unos() * 2 ** k + lee(k); x[i] = z & 1 ? -(z >>> 1) - 1 : z >>> 1; } }
        if (o === 1) for (let i = 1; i < n; i++) x[i] += x[i - 1];
        else if (o === 2) for (let i = 2; i < n; i++) x[i] += 2 * x[i - 1] - x[i - 2];
        else if (o === 3) for (let i = 3; i < n; i++) x[i] += 3 * x[i - 1] - 3 * x[i - 2] + x[i - 3];
        else if (o === 4) for (let i = 4; i < n; i++) x[i] += 4 * x[i - 1] - 6 * x[i - 2] + 4 * x[i - 3] - x[i - 4];
      }
      if (vacios) for (let i = 0; i < n; i++) x[i] <<= vacios;
    }
    p = (p + 7) & ~7; p += 16; const [L, R] = v;
    if (modo === 8) for (let i = 0; i < n; i++) R[i] = L[i] - R[i];
    else if (modo === 9) for (let i = 0; i < n; i++) L[i] += R[i];
    else if (modo === 10) for (let i = 0; i < n; i++) { const s = R[i], m = (L[i] << 1) | (s & 1); L[i] = (m + s) >> 1; R[i] = (m - s) >> 1; }
    let q = hecho * canales * bm; for (let i = 0; i < n; i++) for (let c = 0; c < canales; c++) { const z = v[c][i]; out[q++] = z; out[q++] = z >> 8; if (bm === 3) out[q++] = z >> 16; }
    hecho += n;
  }
  return out;
}
module.exports = { codificar, descodificar };

// Como hilo de trabajo: comprime o descomprime un trozo sin frenar la aplicación.
const { isMainThread, parentPort } = require('worker_threads');
if (!isMainThread && parentPort) {
  const fs = require('fs'), zlib = require('zlib'), sha = (b) => require('crypto').createHash('sha1').update(b).digest('hex');
  const crudo = (b) => Buffer.from(JSON.stringify({ z: zlib.deflateSync(b, { level: 6 }).toString('base64') }));
  parentPort.on('message', (m) => {
    try {
      let r;
      if (m.op === 'leer') { const f = fs.openSync(m.ruta, 'r'), b = Buffer.allocUnsafe(m.n); try { if (fs.readSync(f, b, 0, m.n, m.desde) !== m.n) throw new Error('El archivo cambió mientras se leía: ' + require('path').basename(m.ruta)); } finally { fs.closeSync(f); } r = { sha: sha(b) }; if (!m.soloSha) {
        // Lo que sube se descomprime aquí mismo y se compara: si no sale idéntico, viaja sin comprimir como audio
        let d = null; if (m.pcm) { d = codificar(b, m.pcm); if (!descodificar(d).equals(b)) throw new Error('Fallo interno al comprimir el audio.'); } r.datos = d || crudo(b); } }
      else if (m.op === 'abrir') { const b = Buffer.from(m.datos.buffer, m.datos.byteOffset, m.datos.byteLength), d = m.pcm ? descodificar(b) : zlib.inflateSync(Buffer.from(JSON.parse(b.toString('utf8')).z, 'base64')); if (sha(d) !== m.sha) throw new Error('Un trozo llegó dañado de la nube.'); r = { datos: d }; }
      parentPort.postMessage({ id: m.id, r });
    } catch (e) { parentPort.postMessage({ id: m.id, error: e.message }); }
  });
}
