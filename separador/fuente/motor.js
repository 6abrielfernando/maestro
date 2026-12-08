// Prepara y maneja el motor de Python (Windows y Mac).
// La primera vez instala «uv» (gestor de Python de un solo archivo) en la carpeta de la app y, con él, Python 3.12,
// PyTorch (CUDA en Windows; Metal/MPS en Mac) y audio-separator. No toca el Python del sistema.
const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const { EventEmitter } = require('events');

const WIN = process.platform === 'win32';
const VERSION_MOTOR = '3'; // súbela si cambian las dependencias para forzar una reinstalación

class Motor extends EventEmitter {
  constructor(datos, codigo) {
    super();
    this.dir = path.join(datos, 'motor');     // uv, entorno de Python y marca de versión
    this.codigo = codigo;                      // carpeta con motor.py
    this.uv = path.join(this.dir, 'uv', WIN ? 'uv.exe' : 'uv');
    const enBin = path.join(this.dir, 'uv', 'bin', WIN ? 'uv.exe' : 'uv');
    if (!fs.existsSync(this.uv) && fs.existsSync(enBin)) this.uv = enBin;
    this.venv = path.join(this.dir, 'venv');
    this.py = WIN ? path.join(this.venv, 'Scripts', 'python.exe') : path.join(this.venv, 'bin', 'python');
    this.proc = null; this.resto = '';
  }

  parcial() { return !this.listo() && fs.existsSync(this.py); }
  listo() {
    try { return fs.readFileSync(path.join(this.dir, 'version.txt'), 'utf8').trim() === VERSION_MOTOR && fs.existsSync(this.py); } catch { return false; }
  }

  _correr(cmd, args, env = {}) {
    return new Promise((resolve, reject) => {
      const p = spawn(cmd, args, { env: { ...process.env, ...env }, windowsHide: true });
      let err = '';
      const linea = (d) => { const t = d.toString(); err = (err + t).slice(-4000); const u = t.trim().split(/\r?\n|\r/).pop(); if (u) this.emit('instalando', u.slice(0, 160)); };
      p.stdout.on('data', linea); p.stderr.on('data', linea);
      p.on('error', reject);
      p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(err.split('\n').slice(-6).join('\n') || 'código ' + c))));
    });
  }

  async instalar() {
    fs.mkdirSync(this.dir, { recursive: true });
    const env = { UV_INSTALL_DIR: path.dirname(this.uv), UV_NO_MODIFY_PATH: '1', INSTALLER_NO_MODIFY_PATH: '1' };
    if (!fs.existsSync(this.uv)) {
      this.emit('instalando', 'Descargando el gestor de Python (uv)…');
      if (WIN) await this._correr('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://astral.sh/uv/install.ps1 | iex'], env);
      else await this._correr('/bin/sh', ['-c', 'curl -LsSf https://astral.sh/uv/install.sh | sh'], env);
    }
    if (!fs.existsSync(this.uv)) { // según la versión del instalador, uv puede quedar en una subcarpeta «bin»
      const otro = path.join(path.dirname(this.uv), 'bin', path.basename(this.uv));
      if (fs.existsSync(otro)) this.uv = otro; else throw new Error('No encuentro uv después de instalarlo');
    }
    const uvEnv = { UV_PYTHON_INSTALL_DIR: path.join(this.dir, 'python'), UV_CACHE_DIR: path.join(this.dir, 'cache') };
    // Si el entorno ya existe (actualización de componentes), no se reinstala Python ni PyTorch: solo lo que falte
    const yaHay = fs.existsSync(this.py);
    if (!yaHay) {
      this.emit('instalando', 'Instalando Python 3.12…');
      await this._correr(this.uv, ['venv', '--python', '3.12', '--seed', this.venv], uvEnv);
    }
    const pip = (args) => this._correr(this.uv, ['pip', 'install', '--python', this.py, ...args], uvEnv);
    if (WIN) {
      if (!yaHay) {
        this.emit('instalando', 'Instalando PyTorch con CUDA (unos 3 GB, tarda un rato)…');
        await pip(['torch', 'torchaudio', '--index-url', 'https://download.pytorch.org/whl/cu128']);
      }
      this.emit('instalando', 'Instalando los componentes de separación…');
      await pip(['audio-separator[gpu]', 'audioread', 'sounddevice', 'soundfile', 'imageio-ffmpeg']);
      this.emit('instalando', 'Instalando la transcripción a MIDI…');
      await pip(['--no-deps', 'basic-pitch']); await pip(['pretty_midi', 'mir_eval', 'resampy', 'onnxruntime']);
    } else {
      if (!yaHay) { this.emit('instalando', 'Instalando PyTorch para Mac…'); await pip(['torch', 'torchaudio']); }
      this.emit('instalando', 'Instalando los modelos de separación…');
      await pip(['audio-separator[cpu]', 'audioread', 'sounddevice', 'soundfile', 'imageio-ffmpeg']);
      this.emit('instalando', 'Instalando la transcripción a MIDI…');
      await pip(['--no-deps', 'basic-pitch']); await pip(['pretty_midi', 'mir_eval', 'resampy', 'onnxruntime']);
    }
    fs.writeFileSync(path.join(this.dir, 'version.txt'), VERSION_MOTOR);
  }

  arrancar() {
    if (this.proc) return;
    const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', SEPARADOR_MODELOS: path.join(this.dir, 'modelos') };
    this.proc = spawn(this.py, ['-u', path.join(this.codigo, 'motor.py')], { env, windowsHide: true });
    const log = fs.createWriteStream(path.join(this.dir, 'motor.log'), { flags: 'w' });
    this.proc.stdout.on('data', (d) => {
      this.resto += d.toString('utf8'); let i;
      while ((i = this.resto.indexOf('\n')) >= 0) {
        const l = this.resto.slice(0, i).trim(); this.resto = this.resto.slice(i + 1);
        if (!l) continue;
        log.write('» ' + l + '\n');
        try { this.emit('evento', JSON.parse(l)); } catch { /* línea que no es JSON */ }
      }
    });
    let err = '';
    // (el registro del motor, motor.log, se rehace en cada arranque)
    this.proc.stderr.on('data', (d) => {
      log.write(d);
      err = (err + d.toString()).slice(-3000);
      // barras de progreso de la separación: «37%|███   | 5/14»
      const m = d.toString().match(/(\d+)%\|[^|]*\|\s*(\d+)\/(\d+)/g);
      if (m) { const u = m[m.length - 1].match(/(\d+)%/); if (u) this.emit('evento', { evento: 'porcentaje', valor: +u[1] }); }
    });
    this.proc.on('exit', (c) => { this.proc = null; this.emit('evento', { evento: 'caido', codigo: c, detalle: err.split('\n').slice(-5).join('\n') }); });
  }

  registro() { return path.join(this.dir, 'motor.log'); }
  mandar(o) { this.arrancar(); this.proc.stdin.write(JSON.stringify(o) + '\n'); }
  cerrar() { try { this.proc?.stdin.write('{"orden":"salir"}\n'); } catch {} setTimeout(() => { try { this.proc?.kill(); } catch {} }, 1500); }
}

module.exports = { Motor };
