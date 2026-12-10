// Captura la entrada de audio en bloques y los manda al hilo principal con su instante exacto.
class Grabador extends AudioWorkletProcessor {
  constructor() { super(); this.activo = false; this.n = 0; this.buf = [new Float32Array(4096), new Float32Array(4096)]; this.t = 0; this.port.onmessage = (e) => { if (e.data === 'on') { this.activo = true; this.n = 0; } else if (e.data === 'off') { this.vaciar(); this.activo = false; this.port.postMessage({ fin: true }); } }; }
  vaciar() { if (this.n) { this.port.postMessage({ t: this.t, ch: [this.buf[0].slice(0, this.n), this.buf[1].slice(0, this.n)] }); this.n = 0; } }
  process(entradas) {
    const e = entradas[0]; if (!this.activo || !e || !e[0]) return true;
    if (this.n === 0) this.t = currentTime;
    const l = e[0], r = e[1] || e[0]; this.buf[0].set(l, this.n); this.buf[1].set(r, this.n); this.n += l.length;
    if (this.n + 128 > 4096) this.vaciar();
    return true;
  }
}
registerProcessor('grabador', Grabador);
