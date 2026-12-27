// EQ dinámico para el motor interno (Web Audio). Es el mismo cálculo que «DinEq» en motor-nativo/Internos.h: si se cambia uno, se cambia el otro.
const DQ_BANDAS = 4, DQ_PASO = 16, dqLim = (v, a, b) => Math.min(b, Math.max(a, v));
class DinEq {
  constructor(sr) { this.sr = sr; this.cuenta = 0; this.escucha = -1; this.b = [...Array(DQ_BANDAS)].map(() => ({ on: false, d: [0, 0, 0, 0, 0], dz: [0, 0, 0, 0], c: [1, 0, 0, 0, 0], z: [0, 0, 0, 0], ms: 0, msT: 0, env: 0, puesto: 99, red: 0, nivel: -100 })); }
  poner(p) {
    const sr = this.sr; this.escucha = Number.isInteger(p.escucha) ? p.escucha : -1;
    this.b.forEach((x, i) => { const k = i + 1, v = (n, d) => (Number.isFinite(p[n + k]) ? p[n + k] : d), antes = x.on; x.on = v('on', 0) >= 0.5; if (x.on && !antes) { x.dz.fill(0); x.z.fill(0); x.ms = x.msT = x.env = 0; }
      x.tipo = dqLim(Math.round(v('tipo', 0)), 0, 2); x.f = dqLim(v('f', 1000), 20, sr * 0.45); x.q = dqLim(v('q', 1), 0.2, 12); x.umbral = v('umbral', -12); x.inten = dqLim(v('int', 0.7), 0, 1); x.rango = dqLim(v('rango', 10), 0, 24); x.rel = v('rel', 1) >= 0.5;
      const at = dqLim(v('ataque', 0.001), 0.0002, 1), re = dqLim(v('relajacion', 0.06), 0.005, 3), w = 2 * Math.PI * x.f / sr, cw = (x.cw = Math.cos(w)), sw = (x.sw = Math.sin(w)); x.puesto = 99;
      const al = x.tipo === 0 ? sw / (2 * x.q) : sw / (2 * Math.pow(10, -3 / 20)), a0 = 1 + al, B = x.tipo === 1 ? [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2] : x.tipo === 2 ? [(1 - cw) / 2, 1 - cw, (1 - cw) / 2] : [al, 0, -al];
      x.d = [B[0] / a0, B[1] / a0, B[2] / a0, -2 * cw / a0, (1 - al) / a0]; x.am = 1 - Math.exp(-1 / (dqLim(2 / x.f, 0.002, 0.02) * sr)); x.ca = Math.exp(-DQ_PASO / (at * sr)); x.cr = Math.exp(-DQ_PASO / (re * sr)); if (!x.on) { x.red = 0; x.nivel = -100; } });
  }
  coef(x, g) {
    const A = Math.pow(10, g / 40), cw = x.cw; let B0, B1, B2, A0, A1, A2;
    if (x.tipo === 0) { const al = x.sw / (2 * x.q); B0 = 1 + al * A; B1 = -2 * cw; B2 = 1 - al * A; A0 = 1 + al / A; A1 = -2 * cw; A2 = 1 - al / A; }
    else { const s = x.tipo === 1 ? 1 : -1, r = Math.sqrt(2 * A) * x.sw, m = A - 1, t = A + 1; B0 = A * (t + s * m * cw + r); B1 = -2 * s * A * (m + s * t * cw); B2 = A * (t + s * m * cw - r); A0 = t - s * m * cw + r; A1 = 2 * s * (m - s * t * cw); A2 = t - s * m * cw - r; }
    x.c = [B0 / A0, B1 / A0, B2 / A0, A1 / A0, A2 / A0];
  }
  procesar(L, R, oL, oR) {
    const n = L.length, E = this.escucha; for (const x of this.b) { x.pr = 0; x.al = -100; }
    for (let i = 0; i < n; i++) {
      const l = L[i], r = R[i], tot = Math.max(l * l, r * r), toca = this.cuenta === 0; if (++this.cuenta >= DQ_PASO) this.cuenta = 0; let yl = l, yr = r, el = 0, er = 0;
      for (let k = 0; k < DQ_BANDAS; k++) { const x = this.b[k]; if (!x.on && E !== k) continue; const d = x.d, z = x.dz;
        const dl = d[0] * l + z[0]; z[0] = d[1] * l - d[3] * dl + z[1]; z[1] = d[2] * l - d[4] * dl; const dr = d[0] * r + z[2]; z[2] = d[1] * r - d[3] * dr + z[3]; z[3] = d[2] * r - d[4] * dr;
        if (E === k) { el = dl; er = dr; } if (!x.on) continue;
        x.ms += x.am * (Math.max(dl * dl, dr * dr) - x.ms); x.msT += x.am * (tot - x.msT);
        if (toca) { const nt = 10 * Math.log10(2 * x.msT + 1e-12), nb = 10 * Math.log10(2 * x.ms + 1e-12), med = x.rel ? (nt < -55 ? -100 : nb - nt) : nb, q = med - x.umbral, ex = q <= -3 ? 0 : q >= 3 ? q : (q + 3) * (q + 3) / 12, obj = -Math.min(x.rango, ex * x.inten);
          x.env = obj + (x.env - obj) * (obj < x.env ? x.ca : x.cr); if (x.env > -1e-4) x.env = 0; if (Math.abs(x.env - x.puesto) > 0.01) { this.coef(x, x.env); x.puesto = x.env; } if (x.env < x.pr) x.pr = x.env; if (med > x.al) x.al = med; }
        const c = x.c, w = x.z, a = c[0] * yl + w[0]; w[0] = c[1] * yl - c[3] * a + w[1]; w[1] = c[2] * yl - c[4] * a; yl = a; const b = c[0] * yr + w[2]; w[2] = c[1] * yr - c[3] * b + w[3]; w[3] = c[2] * yr - c[4] * b; yr = b; }
      if (E >= 0) { yl = el; yr = er; } oL[i] = yl; oR[i] = yr;
    }
    for (const x of this.b) if (x.on) { x.red = x.pr; x.nivel = x.al; }
  }
}
if (typeof registerProcessor === 'function') registerProcessor('dineq', class extends AudioWorkletProcessor {
  constructor(o) { super(); this.d = new DinEq(sampleRate); this.d.poner(o.processorOptions?.p || {}); this.mudo = !!o.processorOptions?.mudo; this.t = 0; this.pe = this.ps = 0; this.ac = [...Array(DQ_BANDAS)].map(() => [0, -100]); this.port.onmessage = (e) => this.d.poner(e.data); }
  process(ent, sal) {
    const e = ent[0], s = sal[0]; if (!e.length) return true; this.d.procesar(e[0], e[1] || e[0], s[0], s[1] || s[0]); if (this.mudo) return true;
    for (let i = 0; i < e[0].length; i++) { this.pe = Math.max(this.pe, Math.abs(e[0][i])); this.ps = Math.max(this.ps, Math.abs(s[0][i])); } this.d.b.forEach((x, i) => { this.ac[i][0] = Math.min(this.ac[i][0], x.red); this.ac[i][1] = Math.max(this.ac[i][1], x.nivel); });
    if (++this.t >= 12) { this.port.postMessage([0, this.pe, this.ps, ...this.ac.flat()]); this.t = 0; this.pe = this.ps = 0; this.ac.forEach((a) => { a[0] = 0; a[1] = -100; }); } return true;
  }
});
if (typeof module !== 'undefined') module.exports = { DinEq };
