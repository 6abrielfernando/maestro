// Utilidades comunes de Estudio
// Documentos de la app: la ventana principal y las ventanas aparte (MixConsole, editor)
const DOCS = [document];
const $ = (id) => { for (const d of DOCS) { const e = d.getElementById(id); if (e) return e; } return null; };
const $$ = (sel) => DOCS.flatMap((d) => [...d.querySelectorAll(sel)]);
const docActivo = () => DOCS.find((d) => d.hasFocus()) || document;
const el = (tag, attrs = {}, ...hijos) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') e.style.cssText = v; else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const h of hijos.flat()) if (h != null) e.append(h);
  return e;
};
const uid = () => Math.random().toString(36).slice(2, 10);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dbAGan = (db) => (db <= -60 ? 0 : Math.pow(10, db / 20));
const ganADb = (g) => (g <= 0.001 ? -60 : 20 * Math.log10(g));
// Recorrido del fader (0..1) ↔ dB, con más resolución cerca de 0 dB, como en una mesa
const faderADb = (x) => (x <= 0 ? -60 : x >= 1 ? 6 : x > 0.75 ? (x - 0.75) / 0.25 * 6 : x > 0.25 ? -24 + (x - 0.25) / 0.5 * 24 : -60 + x / 0.25 * 36);
const dbAFader = (db) => (db <= -60 ? 0 : db >= 6 ? 1 : db > 0 ? 0.75 + db / 6 * 0.25 : db > -24 ? 0.25 + (db + 24) / 24 * 0.5 : (db + 60) / 36 * 0.25);
const fmtDb = (db) => (db <= -60 ? '-∞' : (db > 0 ? '+' : '') + db.toFixed(1));
const COLORES = ['#f472b6', '#fbbf24', '#60a5fa', '#fb923c', '#a78bfa', '#34d399', '#f87171', '#22d3ee', '#a3e635', '#e879f9'];
const NOTAS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const nombreNota = (n) => NOTAS[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 2);   // C3 = 60, como en Cubase
const hzANota = (hz) => 69 + 12 * Math.log2(hz / 440);

/** Curva de un fundido. x: avance de 0 a 1. Igual que en el motor nativo. */
const CURVAS_FUNDIDO = ['Lineal', 'Lenta (exponencial)', 'Rápida (logarítmica)', 'En S'];
const curvaFundido = (tipo, x) => { x = x < 0 ? 0 : x > 1 ? 1 : x; return tipo === 1 ? x * x : tipo === 2 ? 1 - (1 - x) * (1 - x) : tipo === 3 ? x * x * (3 - 2 * x) : x; };

/** Picos para dibujar una forma de onda: `porSeg` valores por segundo (máximo absoluto de todos los canales). */
function calcularPicos(buf, porSeg = 200) {
  const paso = Math.max(1, Math.floor(buf.sampleRate / porSeg)), n = Math.ceil(buf.length / paso), p = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) { let m = p[i]; const fin = Math.min(d.length, (i + 1) * paso); for (let j = i * paso; j < fin; j += 4) { const v = d[j] < 0 ? -d[j] : d[j]; if (v > m) m = v; } p[i] = m; }
  }
  return { datos: p, porSeg: buf.sampleRate / paso };
}

/** AudioBuffer → WAV (16, 24 bits o 32 flotante). */
function aWav(buf, bits = 24) {
  const ch = buf.numberOfChannels, n = buf.length, bps = bits / 8, datos = n * ch * bps, ab = new ArrayBuffer(44 + datos), v = new DataView(ab);
  const txt = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  txt(0, 'RIFF'); v.setUint32(4, 36 + datos, true); txt(8, 'WAVE'); txt(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, bits === 32 ? 3 : 1, true);
  v.setUint16(22, ch, true); v.setUint32(24, buf.sampleRate, true); v.setUint32(28, buf.sampleRate * ch * bps, true); v.setUint16(32, ch * bps, true); v.setUint16(34, bits, true);
  txt(36, 'data'); v.setUint32(40, datos, true);
  const can = []; for (let c = 0; c < ch; c++) can.push(buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
    const s = clamp(can[c][i], -1, 1);
    if (bits === 16) { v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); } else if (bits === 24) { const x = Math.round(s < 0 ? s * 0x800000 : s * 0x7fffff); v.setUint8(o, x & 255); v.setUint8(o + 1, (x >> 8) & 255); v.setUint8(o + 2, (x >> 16) & 255); } else v.setFloat32(o, s, true);
    o += bps;
  }
  return ab;
}

/** Lector mínimo de archivos MIDI (formato 0 y 1): devuelve { bpm, pistas: [{ nombre, notas: [{ t, d, n, v }] }] } en negras. */
function leerMidi(ab) {
  const d = new DataView(ab instanceof ArrayBuffer ? ab : ab.buffer.slice(ab.byteOffset, ab.byteOffset + ab.byteLength)); let p = 0;
  const u32 = () => { const x = d.getUint32(p); p += 4; return x; }, u16 = () => { const x = d.getUint16(p); p += 2; return x; }, u8 = () => d.getUint8(p++);
  const vlq = () => { let x = 0, b; do { b = u8(); x = (x << 7) | (b & 127); } while (b & 128); return x; };
  if (u32() !== 0x4d546864) throw new Error('No es un archivo MIDI'); u32(); u16(); const nt = u16(), div = u16();
  const res = { bpm: null, pistas: [] };
  for (let k = 0; k < nt && p < d.byteLength; k++) {
    if (u32() !== 0x4d54726b) break; const largo = u32(), finPista = p + largo; let t = 0, est = 0; const abiertas = {}, notas = []; let nombre = '';
    while (p < finPista) {
      t += vlq(); let b = u8();
      if (b === 0xff) { const tipo = u8(), len = vlq(); if (tipo === 0x51 && res.bpm == null) res.bpm = Math.round(60000000 / ((u8() << 16) | (u8() << 8) | u8()) * 10) / 10, p += len - 3; else if (tipo === 3) { nombre = new TextDecoder().decode(new Uint8Array(d.buffer, d.byteOffset + p, len)); p += len; } else p += len; continue; }
      if (b === 0xf0 || b === 0xf7) { p += vlq(); continue; }
      if (b < 0x80) { p--; b = est; } else est = b;
      const tipo = b & 0xf0;
      if (tipo === 0x90 || tipo === 0x80) { const n = u8(), v = u8(); if (tipo === 0x90 && v > 0) abiertas[n] = { t: t / div, v }; else if (abiertas[n]) { notas.push({ t: abiertas[n].t, d: Math.max(0.03, t / div - abiertas[n].t), n, v: abiertas[n].v }); delete abiertas[n]; } }
      else if (tipo === 0xc0 || tipo === 0xd0) p += 1; else p += 2;
    }
    p = finPista; if (notas.length) res.pistas.push({ nombre, notas });
  }
  return res;
}

// Iconos de tipo de pista (trazo, heredan el color del texto)
const SVG_TIPO = {
  audio: '<path d="M2 8h1.2M4.6 5.5v5M7.2 2.5v11M9.8 5v6M12.4 6.5v3M14.6 8h.4"/>',
  inst: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M6 8.5V13M10 8.5V13"/><path d="M5 3h2v5.5H5zM9 3h2v5.5H9z" fill="currentColor"/>',
  fx: '<circle cx="8" cy="8" r="5.5"/><path d="M8 8l2.8-2.8"/><circle cx="8" cy="8" r="1" fill="currentColor"/>',
  grupo: '<path d="M2 3.5h3c2.6 0 2.6 4.5 5.2 4.5H14M2 12.5h3c2.6 0 2.6-4.5 5.2-4.5M2 8h12M11.8 5.8L14 8l-2.2 2.2"/>',
  movil: '<rect x="4.5" y="1.5" width="7" height="13" rx="1.6"/><path d="M7.2 12.3h1.6"/>',
  carpeta: '<path d="M2 4.5a1 1 0 0 1 1-1h3.2l1.5 1.6H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/>',
  ia: '<path d="M8 2l1.5 4.5L14 8l-4.5 1.5L8 14l-1.5-4.5L2 8l4.500-1.500z"/>',
};
const icono = (tipo) => { const s = document.createElement('span'); s.className = 'ico'; s.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${SVG_TIPO[tipo] || SVG_TIPO.audio}</svg>`; return s; };
