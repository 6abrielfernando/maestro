// Hace las cuentas de kit-audio.js aparte, para que la pantalla no se pare. Lo usan Studio en el ordenador y en el móvil.
importScripts('bateria.js', 'kit-audio.js');
onmessage = async ({ data: d }) => {
  const avisa = (texto) => postMessage({ texto });
  try {
    let piezas = d.piezas; if (!piezas) { const n = d.ch[0].length, corto = n < d.sr * 8, v = corto ? Math.ceil(d.sr * 12 / n) : 1, largo = d.ch.map((c) => { if (v < 2) return c; const y = new Float32Array(n * v); for (let i = 0; i < v; i++) y.set(c, i * n); return y; }); piezas = await KIT.partir(largo, d.sr, d.tipo, avisa, v > 1 ? [n, 2 * n] : null); if (v > 1) piezas = piezas.map((p) => ({ ...p, ch: p.ch.map((c) => c.slice(n, 2 * n)) })); }   // un bucle corto se escucha repetido: así se aprende mejor cada sonido
    const r = await KIT.analizar(piezas, d.sr, avisa, d.piezas ? '' : d.tipo), t = new Set(); for (const p of r.pads) if (p) for (const m of [...p.muestras, ...p.otros]) for (const c of m.ch) t.add(c.buffer); r.sr = d.sr; postMessage({ listo: r }, [...t]);
  } catch (e) { postMessage({ error: e.message }); }
};
