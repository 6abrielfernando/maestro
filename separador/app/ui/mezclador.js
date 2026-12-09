// Mezclador por canción, al estilo de Logic: un canal por pista con su forma de onda, mute / solo / volumen,
// transporte común y un cabezal que recorre todos los canales a la vez.
// Los grupos (Voz → voz principal y coros; Batería → piezas) se despliegan: al abrir un grupo se escuchan sus
// partes y se silencia la pista completa; al cerrarlo, al revés.
(function () {
  const COLORES = { Voz: '#f472b6', Bateria: '#fbbf24', Bajo: '#60a5fa', Guitarra: '#fb923c', Piano: '#a78bfa', Otros: '#34d399' };
  const PADRE = (n) => (n === 'Voz principal' || n === 'Coros' ? 'Voz' : n.startsWith('Bateria - ') ? 'Bateria' : null);
  const NOMBRE = (n) => n.replace('Bateria - ', '').replace(/^Bateria$/, 'Batería');
  const urlDe = (ruta) => 'file:///' + ruta.replace(/\\/g, '/').replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/').replace(/^([A-Za-z])%3A/, '$1:');
  const reloj = (s) => { s = Math.max(0, s || 0); return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
  const todos = new Set();

  class Mezclador {
    constructor(info, api) {
      this.info = info; this.api = api; this.sonando = false; this.dur = info.duracion || 0;
      this.canales = info.pistas.map((p) => ({
        ...p, padre: PADRE(p.nombre), color: COLORES[PADRE(p.nombre) || p.nombre] || '#94a3b8',
        mute: !!PADRE(p.nombre), solo: false, vol: 0.85,
      }));
      for (const c of this.canales) c.hijos = this.canales.filter((h) => h.padre === c.nombre);
      this.abiertos = new Set();
      this.el = this._dom();
      todos.add(this);
    }

    // ---------- interfaz ----------
    _dom() {
      const el = document.createElement('div'); el.className = 'bloque mezcla';
      el.innerHTML = `
        <div class="grupo"><button class="pl" title="Plegar / desplegar">▾</button><h3></h3>
          <button class="prim" data-arr title="Mantén pulsado y suelta en Cubase: entran todas las pistas, con las partes de voz y batería">⇣ Arrastrar a Cubase</button>
          <button data-carpeta>Carpeta</button><button data-archivar title="Guardarla en el archivo: desaparece de aquí y se puede restaurar">Archivar</button><button class="peligro" data-borrar title="Borrar para siempre">Borrar</button></div>
        <div class="cuerpo">
          <div class="transporte"><button class="tp" data-play title="Reproducir / pausa (espacio)">▶</button><button class="tp" data-stop title="Al principio">■</button>
            <span class="tiempo-m"><b data-t>0:00</b> / <span data-d>0:00</span></span><span class="pista-ayuda">Clic en una onda para saltar · arrastra el nombre de un canal a Cubase</span></div>
          <div class="canales"><div class="cabezal"></div></div>
        </div>`;
      el.querySelector('h3').innerHTML = `<span class="tit"></span><span class="meta"></span>`;
      el.querySelector('.tit').textContent = this.info.titulo;
      el.querySelector('.meta').textContent = `  ·  ${reloj(this.dur)}  ·  ${this.canales.length} pistas`;
      const ren = document.createElement('button'); ren.className = 'ren'; ren.title = 'Renombrar'; ren.textContent = '✎';
      el.querySelector('h3').after(ren);
      const bpm = document.createElement('span'); bpm.className = 'bpm'; ren.after(bpm); this.bpmEl = bpm;
      bpm.innerHTML = `<b></b><button data-x="0.5" title="Mitad">/2</button><button data-x="2" title="Doble">×2</button>`;
      bpm.querySelector('b').title = 'Tempo detectado. Clic para escribirlo a mano';
      bpm.querySelector('b').onclick = () => { // Electron no tiene prompt(): se edita en el sitio
        const b = bpm.querySelector('b'), inp = document.createElement('input');
        inp.className = 'bpm-in'; inp.value = this.info.bpm || ''; b.replaceWith(inp); inp.focus(); inp.select();
        let hecho = false;
        const fin = (ok) => { if (hecho) return; hecho = true; const n = parseFloat(inp.value.replace(',', '.')); inp.replaceWith(b); if (ok && n > 20 && n < 400) this.ponerBpm(n); };
        inp.onkeydown = (e) => { if (e.key === 'Enter') fin(true); if (e.key === 'Escape') fin(false); };
        inp.onblur = () => fin(true);
      };
      for (const b of bpm.querySelectorAll('button')) b.onclick = () => this.info.bpm && this.ponerBpm(this.info.bpm * +b.dataset.x);
      this._pintarBpm();
      if (!this.info.bpm) this.api.pedirBpm?.(this.info.carpeta);
      ren.onclick = (e) => { e.stopPropagation(); this.renombrar(); };
      el.querySelector('.tit').ondblclick = (e) => { e.stopPropagation(); this.renombrar(); };
      el.querySelector('[data-d]').textContent = reloj(this.dur);
      const plegar = () => { el.classList.toggle('cerrado'); if (el.classList.contains('cerrado')) this.pausa(); else this._dibujar(); };
      el.querySelector('.pl').onclick = plegar; el.querySelector('h3').onclick = plegar;
      el.querySelector('[data-carpeta]').onclick = () => this.api.abrirCarpeta(this.info.carpeta);
      // Windows no deja mover ni borrar archivos abiertos: se sueltan los audios antes
      const soltar = () => { this.pausa(); for (const c of this.canales) { c.audio.removeAttribute('src'); c.audio.load(); } };
      const recargar = () => { for (const c of this.canales) c.audio.src = urlDe(this._fuente(c)); };
      el.querySelector('[data-borrar]').onclick = async () => { soltar(); const r = await this.api.borrarDef(this.info.carpeta); if (r.ok) this.destruir(); else { recargar(); if (r.error) this.api.aviso(r.error); } };
      el.querySelector('[data-archivar]').onclick = async () => { soltar(); const r = await this.api.archivar(this.info.carpeta); if (r.ok) { this.destruir(); this.api.cambio?.(); } else { recargar(); if (r.error) this.api.aviso(r.error); } };
      const arr = el.querySelector('[data-arr]'); arr.draggable = true;
      arr.addEventListener('dragstart', (e) => { e.preventDefault(); this.api.arrastrar(this.canales.map((c) => this._fuente(c))); });
      arr.onclick = () => this.api.info('Mantén pulsado «Arrastrar a Cubase» y suéltalo en el proyecto: entran todas las pistas, también las partes de la voz y de la batería. Cada canal suelto se arrastra por su nombre.');
      el.querySelector('[data-play]').onclick = () => (this.sonando ? this.pausa() : this.play());
      el.querySelector('[data-stop]').onclick = () => { this.pausa(); this.ir(0); };

      const cont = el.querySelector('.canales');
      for (const c of this.canales) {
        const f = document.createElement('div'); f.className = 'canal' + (c.padre ? ' hijo' : ''); c.fila = f;
        f.innerHTML = `<div class="tira"><span class="color"></span>
            <button class="abrir" title="Ver sus partes">▸</button>
            <span class="nombre" draggable="true" title="Arrastra a Cubase"></span>
            <button class="limpiar" title="Quitar reverb, eco y ruido">✧ Limpiar</button>
            <button class="midi" title="Pasar a MIDI">→ MIDI</button>
            <button class="ms m" title="Silenciar">M</button><button class="ms s" title="Solo">S</button>
            <input type="range" min="0" max="1" step="0.01" title="Volumen">
            <button class="tirar" title="Borrar este canal">🗑</button></div>
          <div class="onda"><canvas></canvas></div>`;
        f.querySelector('.color').style.background = c.color;
        f.querySelector('.nombre').textContent = NOMBRE(c.nombre);
        const ab = f.querySelector('.abrir');
        if (c.hijos.length) ab.onclick = () => this.alternarGrupo(c); else ab.style.visibility = 'hidden';
        f.querySelector('.nombre').addEventListener('dragstart', (e) => { e.preventDefault(); this.api.arrastrar(this._fuente(c)); });
        f.querySelector('.midi').onclick = () => {
          if (c.midiEstado === 'procesando') return;
          if (c.midi) return this.api.info('Arrastra el botón «MIDI» del canal a una pista MIDI de Cubase. Pon el proyecto a ' + (this.info.bpm || 'su') + ' BPM para que las notas caigan en su sitio.');
          c.midiEstado = 'procesando'; this._pintarMidi(c); this.api.midi(c.archivo);
        };
        // Limpiar: la primera vez la genera; después alterna entre la versión limpia y la original
        f.querySelector('.limpiar').onclick = () => {
          if (c.limpEstado === 'procesando') return;
          if (c.limpia) { c.usarLimpia = !c.usarLimpia; this._cambiarFuente(c); return; }
          c.limpEstado = 'procesando'; this._pintarLimpia(c); this.api.limpiar(c.archivo);
        };
        c.usarLimpia = !!c.limpia;
        const bm = f.querySelector('.midi'); bm.draggable = true;
        bm.addEventListener('dragstart', (e) => { e.preventDefault(); if (c.midi) this.api.arrastrar(c.midi); });
        this._pintarMidi(c); this._pintarLimpia(c);
        f.querySelector('.tirar').title = c.hijos.length ? 'Borrar el grupo entero (con sus partes)' : 'Borrar este canal';
        f.querySelector('.tirar').onclick = () => this.borrarCanal(c);
        if (Math.max(0, ...(c.picos || [0])) < 0.02) f.classList.add('vacio-c');  // casi en silencio
        f.querySelector('.m').onclick = () => { c.mute = !c.mute; this._aplicar(); };
        f.querySelector('.s').onclick = () => { c.solo = !c.solo; this._aplicar(); };
        const r = f.querySelector('input'); r.value = c.vol; r.oninput = () => { c.vol = +r.value; this._aplicar(); };
        const onda = f.querySelector('.onda');
        onda.addEventListener('pointerdown', (e) => {
          const ir = (ev) => { const b = onda.getBoundingClientRect(); this.ir(((ev.clientX - b.left) / b.width) * this.dur); };
          ir(e); onda.setPointerCapture(e.pointerId);
          onda.onpointermove = (ev) => { if (ev.buttons) ir(ev); };
        });
        c.audio = new Audio(); c.audio.preload = 'auto'; c.audio.src = urlDe(this._fuente(c));
        c.audio.addEventListener('loadedmetadata', () => { if (!this.dur && c.audio.duration) { this.dur = c.audio.duration; el.querySelector('[data-d]').textContent = reloj(this.dur); } });
        c.audio.addEventListener('ended', () => { if (c === this._maestro()) { this.pausa(); this.ir(0); } });
        cont.appendChild(f);
      }
      this.cabezal = cont.querySelector('.cabezal');
      new ResizeObserver(() => this._dibujar()).observe(cont);
      this._aplicar();
      return el;
    }

    _pintarBpm() {
      if (!this.bpmEl) return;
      this.bpmEl.querySelector('b').textContent = this.info.bpm ? `♩ ${this.info.bpm} BPM` : '♩ … BPM';
      this.bpmEl.classList.toggle('sin', !this.info.bpm);
    }
    async ponerBpm(n) {
      const r = await this.api.ponerBpm(this.info.carpeta, n);
      if (r.ok) { this.info.bpm = r.bpm; this._pintarBpm(); for (const c of this.canales) this._pintarMidi(c); }
    }
    bpmEvento(e) { if (e.carpeta !== this.info.carpeta) return; if (e.bpm) { this.info.bpm = e.bpm; this._pintarBpm(); } }

    async borrarCanal(c) {
      const grupo = [c, ...c.hijos];
      // Windows no deja borrar archivos abiertos: se sueltan antes
      const sonaba = this.sonando; this.pausa();
      for (const x of grupo) { x.audio.removeAttribute('src'); x.audio.load(); }
      const r = await this.api.borrarPistas(this.info.carpeta, grupo.map((x) => x.archivo), grupo.map((x) => NOMBRE(x.nombre)));
      if (!r.ok) { for (const x of grupo) x.audio.src = urlDe(this._fuente(x)); if (r.error) this.api.aviso(r.error); return; }
      for (const x of grupo) { x.fila.remove(); this.canales.splice(this.canales.indexOf(x), 1); }
      for (const x of this.canales) x.hijos = x.hijos.filter((h) => !grupo.includes(h));
      if (!this.canales.length) return this.destruir();
      this.el.querySelector('.meta').textContent = `  ·  ${reloj(this.dur)}  ·  ${this.canales.length} pistas`;
      this._aplicar(); this._dibujar(); if (sonaba) this.play();
    }

    _fuente(c) { return c.usarLimpia && c.limpia ? c.limpia : c.archivo; }
    _cambiarFuente(c, inicial) {
      const t = this.tiempo(), sonaba = this.sonando;
      c.audio.src = urlDe(this._fuente(c));
      if (!inicial) { c.audio.currentTime = t; if (sonaba) c.audio.play().catch(() => {}); }
      this._pintarLimpia(c); this._dibujar();
    }
    _pintarLimpia(c) {
      const b = c.fila.querySelector('.limpiar');
      b.classList.toggle('trabajando', c.limpEstado === 'procesando');
      b.classList.toggle('on', !!(c.limpia && c.usarLimpia));
      b.textContent = c.limpEstado === 'procesando' ? (c.limpTexto || '…') : !c.limpia ? '✧ Limpiar' : c.usarLimpia ? '✧ Limpia' : 'Original';
      b.title = !c.limpia ? 'Quitar reverb, eco y ruido' : 'Clic para comparar la versión limpia con la original. Al arrastrar se lleva la que suena.';
    }
    limpiarEvento(e) {
      const c = this.canales.find((x) => x.archivo === e.archivo); if (!c) return false;
      if (e.estado === 'procesando') { c.limpEstado = 'procesando'; c.limpTexto = e.texto === 'Quitando ruido' ? 'Ruido…' : 'Reverb…'; }
      if (e.estado === 'hecho') { c.limpEstado = null; c.limpia = e.limpia; c.picos_limpia = e.picos; c.usarLimpia = true; this._cambiarFuente(c);
        this.api.info(`${NOMBRE(c.nombre)} limpia. Pulsa «✧ Limpia» para compararla con la original.`); }
      if (e.estado === 'error') { c.limpEstado = null; this.api.aviso('No se pudo limpiar: ' + e.texto); }
      this._pintarLimpia(c); return true;
    }

    _pintarMidi(c) {
      const b = c.fila.querySelector('.midi');
      b.classList.toggle('listo', !!c.midi); b.classList.toggle('trabajando', c.midiEstado === 'procesando');
      b.textContent = c.midiEstado === 'procesando' ? (c.midiTexto || '…') : c.midi ? '♪ MIDI' : '→ MIDI';
      b.title = c.midi ? `Arrastra a una pista MIDI de Cubase${this.info.bpm ? ` · ${this.info.bpm} BPM` : ''}` : 'Pasar a MIDI (mejor en piano, bajo, guitarra o voz)';
    }

    midiEvento(e) {
      const c = this.canales.find((x) => x.archivo === e.archivo); if (!c) return false;
      if (e.estado === 'procesando') { c.midiEstado = 'procesando'; c.midiTexto = e.texto === 'Detectando tempo' ? 'Tempo…' : 'Notas…'; }
      if (e.estado === 'hecho') { c.midiEstado = null; c.midi = e.midi; this.info.bpm = e.bpm; this._pintarBpm();
        this.api.info(`MIDI de ${NOMBRE(c.nombre)} listo: ${e.notas} notas a ${e.bpm} BPM. Arrástralo desde «♪ MIDI» a Cubase (proyecto a ${e.bpm} BPM).`); }
      if (e.estado === 'error') { c.midiEstado = null; this.api.aviso('No se pudo pasar a MIDI: ' + e.texto); }
      this._pintarMidi(c); return true;
    }

    alternarGrupo(c) {
      const abrir = !this.abiertos.has(c.nombre);
      if (abrir) this.abiertos.add(c.nombre); else this.abiertos.delete(c.nombre);
      // Abrir = escuchar las partes; cerrar = escuchar la pista completa
      c.mute = abrir; for (const h of c.hijos) h.mute = !abrir;
      this._aplicar(); this._dibujar();
    }

    _suena(c) {
      const haySolo = this.canales.some((x) => x.solo);
      return !c.mute && (!haySolo || c.solo);
    }

    _aplicar() {
      for (const c of this.canales) {
        const visible = !c.padre || this.abiertos.has(c.padre);
        c.fila.classList.toggle('oculto', !visible);
        c.fila.querySelector('.abrir').classList.toggle('on', this.abiertos.has(c.nombre));
        c.fila.querySelector('.abrir').style.visibility = c.hijos.length ? '' : 'hidden';
        c.fila.querySelector('.m').classList.toggle('on', c.mute);
        c.fila.querySelector('.s').classList.toggle('on', c.solo);
        const suena = this._suena(c);
        c.fila.classList.toggle('apagado', !suena);
        c.audio.volume = c.vol; c.audio.muted = !suena;
      }
    }

    _dibujar() {
      if (this.el.classList.contains('cerrado')) return;
      for (const c of this.canales) {
        if (c.fila.classList.contains('oculto')) continue;
        const cv = c.fila.querySelector('canvas'), w = cv.clientWidth, h = cv.clientHeight, dpr = window.devicePixelRatio || 1;
        if (!w || !h) continue;
        cv.width = w * dpr; cv.height = h * dpr;
        const g = cv.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, w, h);
        const p = (c.usarLimpia && c.picos_limpia) || c.picos || [], n = p.length, mid = h / 2;
        g.fillStyle = c.color; g.globalAlpha = 0.9;
        for (let x = 0; x < w; x++) {
          const a = Math.floor((x / w) * n), b = Math.max(a + 1, Math.floor(((x + 1) / w) * n));
          let m = 0; for (let i = a; i < b && i < n; i++) if (p[i] > m) m = p[i];
          const alto = Math.max(1, Math.sqrt(m) * (h / 2 - 2));
          g.fillRect(x, mid - alto, 1, alto * 2);
        }
      }
      this._cabezal();
    }

    _maestro() { return this.canales.find((c) => this._suena(c)) || this.canales[0]; }
    tiempo() { return this._maestro().audio.currentTime || 0; }

    _cabezal() {
      const fila = this.canales.find((c) => !c.fila.classList.contains('oculto'))?.fila; if (!fila) return;
      const onda = fila.querySelector('.onda'), cont = this.cabezal.parentElement;
      const x = onda.offsetLeft + (this.dur ? (this.tiempo() / this.dur) : 0) * onda.clientWidth;
      this.cabezal.style.left = x + 'px'; this.cabezal.style.height = cont.offsetHeight + 'px';
      this.el.querySelector('[data-t]').textContent = reloj(this.tiempo());
    }

    play() {
      for (const m of todos) if (m !== this) m.pausa();   // una canción cada vez
      const t = this.tiempo();
      for (const c of this.canales) { c.audio.currentTime = t; }
      Promise.all(this.canales.map((c) => c.audio.play().catch(() => {}))).then(() => {});
      this.sonando = true; this.el.querySelector('[data-play]').textContent = '❚❚'; this.el.classList.add('sonando');
      const bucle = () => {
        if (!this.sonando) return;
        // Corrige la deriva: todos los canales siguen al primero que suena
        const t0 = this.tiempo();
        for (const c of this.canales) if (Math.abs(c.audio.currentTime - t0) > 0.06) c.audio.currentTime = t0;
        this._cabezal(); this.raf = requestAnimationFrame(bucle);
      };
      this.raf = requestAnimationFrame(bucle);
    }

    pausa() {
      if (!this.sonando) return;
      this.sonando = false; cancelAnimationFrame(this.raf);
      const t = this.tiempo();
      for (const c of this.canales) { c.audio.pause(); c.audio.currentTime = t; }
      this.el.querySelector('[data-play]').textContent = '▶'; this.el.classList.remove('sonando'); this._cabezal();
    }

    ir(s) {
      s = Math.max(0, Math.min(this.dur || 0, s));
      for (const c of this.canales) c.audio.currentTime = s;
      this._cabezal();
    }

    renombrar() {
      const h3 = this.el.querySelector('h3'), tit = h3.querySelector('.tit');
      if (h3.querySelector('input')) return;
      const inp = document.createElement('input'); inp.className = 'ren-in'; inp.value = this.info.titulo;
      tit.replaceWith(inp); inp.focus(); inp.select();
      inp.onclick = (e) => e.stopPropagation();
      let hecho = false;
      const acabar = async (guardar) => {
        if (hecho) return; hecho = true;
        const nuevo = inp.value.trim();
        if (!guardar || !nuevo || nuevo === this.info.titulo) { inp.replaceWith(tit); return; }
        // Windows no deja renombrar archivos abiertos: se sueltan los audios antes
        this.pausa(); for (const c of this.canales) { c.audio.removeAttribute('src'); c.audio.load(); }
        const r = await this.api.renombrar(this.info.carpeta, nuevo);
        if (!r.ok) { this.api.aviso(r.error); for (const c of this.canales) c.audio.src = urlDe(this._fuente(c)); inp.replaceWith(tit); return; }
        const abierto = !this.el.classList.contains('cerrado');
        const otro = new Mezclador(r.info, this.api);
        if (!abierto) otro.el.classList.add('cerrado');
        this.el.replaceWith(otro.el); todos.delete(this);
      };
      inp.onkeydown = (e) => { if (e.key === 'Enter') acabar(true); if (e.key === 'Escape') acabar(false); };
      inp.onblur = () => acabar(true);
    }

    destruir() { this.pausa(); for (const c of this.canales) { c.audio.src = ''; } todos.delete(this); this.el.remove(); }
  }

  // Espacio: reproduce / pausa la canción desplegada más arriba
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || /INPUT|SELECT|TEXTAREA|BUTTON/.test(document.activeElement?.tagName)) return;
    const m = [...todos].find((x) => x.sonando) || [...todos].find((x) => !x.el.classList.contains('cerrado'));
    if (m) { e.preventDefault(); m.sonando ? m.pausa() : m.play(); }
  });

  Mezclador.limpiarEvento = (e) => { for (const m of todos) if (m.limpiarEvento(e)) return; };
  Mezclador.bpmEvento = (e) => { for (const m of todos) m.bpmEvento(e); };
  Mezclador.midiEvento = (e) => { for (const m of todos) if (m.midiEvento(e)) return; };
  window.Mezclador = Mezclador;
})();
