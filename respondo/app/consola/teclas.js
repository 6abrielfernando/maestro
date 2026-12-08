// Pulsar y soltar teclas a distancia (para mantener pulsado el atajo de Handy mientras hablas).
// Mac: eventos de teclado de CoreGraphics vía JavaScript for Automation (necesita Accesibilidad).
// Windows: un PowerShell que se queda abierto y recibe órdenes por la entrada estándar.
const { execFile, spawn } = require('child_process');

const MAC = process.platform === 'darwin';
const WIN = process.platform === 'win32';

// Códigos de tecla de macOS (teclado ANSI/ISO)
const MAC_COD = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15, y: 16, t: 17,
  1: 18, 2: 19, 3: 20, 4: 21, 6: 22, 5: 23, '=': 24, 9: 25, 7: 26, '-': 27, 8: 28, 0: 29, ']': 30, o: 31, u: 32,
  '[': 33, i: 34, p: 35, enter: 36, return: 36, l: 37, j: 38, "'": 39, k: 40, ';': 41, '\\': 42, ',': 43, '/': 44,
  n: 45, m: 46, '.': 47, tab: 48, space: 49, espacio: 49, '`': 50, backspace: 51, delete: 51, borrar: 51, escape: 53, esc: 53,
  left: 123, izquierda: 123, right: 124, derecha: 124, down: 125, abajo: 125, up: 126, arriba: 126,
  home: 115, end: 119, pageup: 116, pagedown: 121, supr: 117,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111,
  'num*': 67, 'num+': 69, 'num-': 78, 'num/': 75, numenter: 76, 'num.': 65,
  num0: 82, num1: 83, num2: 84, num3: 85, num4: 86, num5: 87, num6: 88, num7: 89, num8: 91, num9: 92,
};
const MAC_MOD = { // código de la tecla y bandera
  command: [55, 0x100000], cmd: [55, 0x100000], commandorcontrol: [55, 0x100000], meta: [55, 0x100000],
  shift: [56, 0x20000], mayus: [56, 0x20000],
  alt: [58, 0x80000], option: [58, 0x80000], opcion: [58, 0x80000],
  control: [59, 0x40000], ctrl: [59, 0x40000],
};
// Virtual-key de Windows
const WIN_MOD = { control: 0x11, ctrl: 0x11, commandorcontrol: 0x11, shift: 0x10, mayus: 0x10, alt: 0x12, option: 0x12, opcion: 0x12, command: 0x5b, cmd: 0x5b, meta: 0x5b, super: 0x5b };
const WIN_COD = {
  space: 0x20, espacio: 0x20, enter: 0x0d, return: 0x0d, tab: 0x09, escape: 0x1b, esc: 0x1b, backspace: 0x08, borrar: 0x08, delete: 0x2e, supr: 0x2e,
  left: 0x25, izquierda: 0x25, up: 0x26, arriba: 0x26, right: 0x27, derecha: 0x27, down: 0x28, abajo: 0x28,
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
  'num*': 0x6a, 'num+': 0x6b, 'num-': 0x6d, 'num/': 0x6f, 'num.': 0x6e,
  '=': 0xbb, '+': 0xbb, '-': 0xbd, ',': 0xbc, '.': 0xbe,
  printscreen: 0x2c, impr: 0x2c, command: 0x5b, win: 0x5b, meta: 0x5b,
  volumemute: 0xad, volumedown: 0xae, volumeup: 0xaf, playpause: 0xb3,
};
for (let i = 1; i <= 12; i++) WIN_COD['f' + i] = 0x6f + i;
for (let i = 0; i <= 9; i++) WIN_COD['num' + i] = 0x60 + i;

/** "Alt+Space" → { mods: ['alt'], tecla: 'space' } */
function parsear(atajo) {
  const partes = String(atajo || '').split('+').map((x) => x.trim().toLowerCase()).filter(Boolean);
  const tecla = partes.pop() || '';
  return { mods: partes, tecla };
}

// ---------------- Mac ----------------
const JXA = `ObjC.import('CoreGraphics');
function run(argv) {
  for (const p of argv) {
    const [c, abajo, f] = p.split(':').map(Number);
    const e = $.CGEventCreateKeyboardEvent(null, c, abajo === 1);
    $.CGEventSetFlags(e, f);
    $.CGEventPost($.kCGHIDEventTap, e);
    delay(0.008);
  }
}`;
function macEnviar(eventos) {
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-l', 'JavaScript', '-e', JXA, ...eventos], (e, _o, err) => (e ? reject(new Error(err || e.message)) : resolve()));
  });
}
function macEventos({ mods, tecla }, abajo) {
  const cod = MAC_COD[tecla] ?? (tecla.length === 1 ? MAC_COD[tecla] : undefined);
  if (cod === undefined) throw new Error(`No conozco la tecla «${tecla}».`);
  const ms = mods.map((m) => MAC_MOD[m]).filter(Boolean);
  // Flechas y teclas F llevan además las banderas Fn/teclado numérico: sin ellas macOS no reconoce
  // atajos de sistema como Control+← (cambiar de escritorio) o F11 (mostrar escritorio)
  const extra = (cod >= 123 && cod <= 126) ? 0x800000 | 0x200000 : [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111, 115, 119, 116, 121, 117].includes(cod) ? 0x800000 : 0;
  const banderas = ms.reduce((s, [, f]) => s | f, 0) | extra;
  if (abajo) {
    const ev = []; let f = 0;
    for (const [c, b] of ms) { f |= b; ev.push(`${c}:1:${f}`); }
    ev.push(`${cod}:1:${banderas}`);
    return ev;
  }
  const ev = [`${cod}:0:${banderas}`]; let f = banderas;
  for (const [c, b] of [...ms].reverse()) { f &= ~b; ev.push(`${c}:0:${f}`); }
  return ev;
}

// ---------------- Windows ----------------
let ps = null;
function winProceso() {
  if (ps && !ps.killed) return ps;
  const script = `Add-Type -Name K -Namespace R -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte b, byte s, uint f, System.UIntPtr e);'
while ($true) { $l = [Console]::In.ReadLine(); if ($l -eq $null) { break }
  foreach ($p in $l.Split(' ')) { if ($p) { $x = $p.Split(':'); $f = 0; if ($x[1] -eq '0') { $f = 2 }; if ($x.Length -gt 2 -and $x[2] -eq '1') { $f = $f -bor 1 }; [R.K]::keybd_event([byte]$x[0], 0, [uint32]$f, [System.UIntPtr]::Zero); Start-Sleep -Milliseconds 8 } } }`;
  ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script], { windowsHide: true });
  ps.on('exit', () => { ps = null; });
  return ps;
}
// Teclas «extendidas»: sin esta marca, Windows toma las flechas como las del teclado numérico y la tecla Windows
// puede no contar, así que atajos como Ctrl+Win+→ (cambiar de escritorio) no hacían nada.
const WIN_EXT = new Set([0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2c, 0x2d, 0x2e, 0x5b, 0x5c, 0x6f]);
const ev = (vk, abajo) => `${vk}:${abajo ? 1 : 0}${WIN_EXT.has(vk) ? ':1' : ''}`;
function winEventos({ mods, tecla }, abajo) {
  const vk = WIN_COD[tecla] ?? (tecla.length === 1 ? tecla.toUpperCase().charCodeAt(0) : undefined);
  if (vk === undefined) throw new Error(`No conozco la tecla «${tecla}».`);
  const ms = mods.map((m) => WIN_MOD[m]).filter(Boolean);
  return abajo ? [...ms.map((m) => ev(m, true)), ev(vk, true)] : [ev(vk, false), ...[...ms].reverse().map((m) => ev(m, false))];
}

// ---------------- Linux (xdotool; útil para pruebas) ----------------
function linuxAtajo({ mods, tecla }) {
  const m = { alt: 'alt', option: 'alt', opcion: 'alt', control: 'ctrl', ctrl: 'ctrl', commandorcontrol: 'ctrl', shift: 'shift', mayus: 'shift', command: 'super', cmd: 'super', meta: 'super' };
  const t = { space: 'space', espacio: 'space', enter: 'Return', return: 'Return', escape: 'Escape', esc: 'Escape', tab: 'Tab', left: 'Left', right: 'Right', up: 'Up', down: 'Down', delete: 'Delete', backspace: 'BackSpace' }[tecla] || tecla;
  return [...mods.map((x) => m[x] || x), t].join('+');
}
const xdo = (args) => new Promise((resolve, reject) => execFile('xdotool', args, (e) => (e ? reject(e) : resolve())));

// ---------------- API ----------------
async function tecla(atajo, abajo) {
  const a = parsear(atajo);
  if (MAC) return macEnviar(macEventos(a, abajo));
  if (WIN) { winProceso().stdin.write(winEventos(a, abajo).join(' ') + '\n'); return; }
  return xdo([abajo ? 'keydown' : 'keyup', linuxAtajo(a)]);
}
/** Pulsar y soltar (atajo normal). */
async function pulsar(atajo) {
  const a = parsear(atajo);
  if (MAC) return macEnviar([...macEventos(a, true), ...macEventos(a, false)]);
  if (WIN) { winProceso().stdin.write([...winEventos(a, true), ...winEventos(a, false)].join(' ') + '\n'); return; }
  return xdo(['key', '--clearmodifiers', linuxAtajo(a)]);
}

module.exports = { tecla, pulsar, parsear, macEventos, winEventos };
