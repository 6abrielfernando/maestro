// Trackpad y teclado a distancia: mover el ratón, clics, desplazamiento y escribir texto.
// Un proceso auxiliar se queda abierto y recibe órdenes por la entrada estándar (rápido, sin abrir uno por evento).
const { spawn, execFile } = require('child_process');
const teclas = require('./teclas');

const MAC = process.platform === 'darwin';
const WIN = process.platform === 'win32';

// ---------------- Mac: JavaScript for Automation + CoreGraphics ----------------
const JXA = `ObjC.import('CoreGraphics'); ObjC.import('Foundation'); ObjC.import('AppKit');
const ent = $.NSFileHandle.fileHandleWithStandardInput;
let abajo = { l: false, r: false }, ultimoClic = 0, cuenta = 1;
function pos() { return $.CGEventGetLocation($.CGEventCreate(null)); }
// Pantallas en coordenadas de CoreGraphics (origen arriba a la izquierda de la principal)
let pantallas = [], pantallasHora = 0;
function leerPantallas() {
  if (Date.now() - pantallasHora < 2000 && pantallas.length) return pantallas;
  const lista = $.NSScreen.screens.js; const alto = lista[0].frame.size.height;
  pantallas = lista.map((s) => { const f = s.frame; return { x: f.origin.x, y: alto - f.origin.y - f.size.height, w: f.size.width, h: f.size.height }; });
  pantallasHora = Date.now(); return pantallas;
}
const dentro = (r, x, y) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
// El puntero no sale nunca de las pantallas: si el punto nuevo cae fuera, se queda pegado al borde de la pantalla actual
function limites(p, x, y) {
  const ps = leerPantallas();
  if (ps.some((r) => dentro(r, x, y))) return { x, y };
  const r = ps.find((r) => dentro(r, p.x, p.y)) || ps[0];
  return { x: Math.min(Math.max(x, r.x), r.x + r.w - 1), y: Math.min(Math.max(y, r.y), r.y + r.h - 1) };
}
function post(e) { $.CGEventPost($.kCGHIDEventTap, e); }
function mover(dx, dy) {
  const p = pos(); const q = limites(p, p.x + dx, p.y + dy);
  const tipo = abajo.l ? $.kCGEventLeftMouseDragged : abajo.r ? $.kCGEventRightMouseDragged : $.kCGEventMouseMoved;
  const e = $.CGEventCreateMouseEvent(null, tipo, $.CGPointMake(q.x, q.y), abajo.r ? $.kCGMouseButtonRight : $.kCGMouseButtonLeft);
  // El Dock, las esquinas activas y la barra de menús en pantalla completa miran el empuje (delta), no solo la posición:
  // sin esto, al llegar al borde el puntero se queda quieto y el Dock no aparece.
  $.CGEventSetIntegerValueField(e, 4 /* kCGMouseEventDeltaX */, Math.round(dx));
  $.CGEventSetIntegerValueField(e, 5 /* kCGMouseEventDeltaY */, Math.round(dy));
  post(e);
}
function boton(b, baja) {
  const p = pos(); const der = b === 'r';
  const t = der ? (baja ? $.kCGEventRightMouseDown : $.kCGEventRightMouseUp) : (baja ? $.kCGEventLeftMouseDown : $.kCGEventLeftMouseUp);
  if (baja) { const ahora = Date.now(); cuenta = ahora - ultimoClic < 400 ? cuenta + 1 : 1; ultimoClic = ahora; }
  const e = $.CGEventCreateMouseEvent(null, t, p, der ? $.kCGMouseButtonRight : $.kCGMouseButtonLeft);
  $.CGEventSetIntegerValueField(e, $.kCGMouseEventClickState, cuenta);
  post(e); abajo[der ? 'r' : 'l'] = baja;
}
function rueda(dy, dx) { post($.CGEventCreateScrollWheelEvent(null, $.kCGScrollEventUnitPixel, 2, Math.round(dy), Math.round(dx))); }
const se = Application('System Events');
function texto(t) { se.keystroke(t); } // respeta tildes, eñes y mayúsculas
function linea(l) {
  const p = l.split(' ');
  if (p[0] === 'm') mover(+p[1], +p[2]);
  else if (p[0] === 'b') boton(p[1], p[2] === '1');
  else if (p[0] === 'w') rueda(+p[1], +p[2]);
  else if (p[0] === 't') texto(decodeURIComponent(p.slice(1).join(' ')));
  else if (p[0] === 'd') { for (let i = 0; i < Math.min(500, +p[1]); i++) se.keyCode(51); } // borrar hacia atrás
  else if (p[0] === 'e') { // eventos de teclado crudos «código:abajo:banderas»
    for (const x of p.slice(1)) { const [c, a, f] = x.split(':').map(Number); const e = $.CGEventCreateKeyboardEvent(null, c, a === 1); $.CGEventSetFlags(e, f); post(e); }
  }
}
let resto = '';
while (true) {
  const d = ent.availableData;
  if (d.length === 0) break;
  resto += $.NSString.alloc.initWithDataEncoding(d, $.NSUTF8StringEncoding).js;
  let i;
  while ((i = resto.indexOf('\\n')) >= 0) { const l = resto.slice(0, i); resto = resto.slice(i + 1); try { linea(l); } catch (e) {} }
}`;

// ---------------- Windows: PowerShell + user32 ----------------
// El texto y el borrado van con SendInput (no con SendKeys.SendWait, que espera a que la ventana responda y se
// quedaba bloqueado con instaladores o con el aviso de permisos de Windows, colgando el trackpad).
const PS = `Add-Type -Name M -Namespace R -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, int d, System.UIntPtr e);'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class RT {
  [StructLayout(LayoutKind.Sequential)] public struct KI { public ushort vk; public ushort sc; public uint fl; public uint t; public IntPtr ex; }
  [StructLayout(LayoutKind.Explicit, Size = 40)] public struct IN { [FieldOffset(0)] public uint type; [FieldOffset(8)] public KI k; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, IN[] i, int s);
  static IN Mk(ushort vk, ushort sc, uint fl) { IN i = new IN(); i.type = 1; i.k.vk = vk; i.k.sc = sc; i.k.fl = fl; return i; }
  static void Mandar(List<IN> l) { if (l.Count > 0) SendInput((uint)l.Count, l.ToArray(), Marshal.SizeOf(typeof(IN))); }
  public static void Texto(string s) {
    List<IN> l = new List<IN>();
    foreach (char c in s) {
      if (c == (char)13) continue;
      if (c == (char)10) { l.Add(Mk(13, 0, 0)); l.Add(Mk(13, 0, 2)); continue; }
      l.Add(Mk(0, c, 4)); l.Add(Mk(0, c, 6));
    }
    Mandar(l);
  }
  public static void Borrar(int n) { List<IN> l = new List<IN>(); for (int i = 0; i < n; i++) { l.Add(Mk(8, 0, 0)); l.Add(Mk(8, 0, 2)); } Mandar(l); }
}
'@
while ($true) { $l = [Console]::In.ReadLine(); if ($l -eq $null) { break }
  $p = $l.Split(' ')
  try {
    switch ($p[0]) {
      'm' { [R.M]::mouse_event(1, [int]$p[1], [int]$p[2], 0, [System.UIntPtr]::Zero) }
      'b' { $f = if ($p[1] -eq 'r') { if ($p[2] -eq '1') { 8 } else { 16 } } else { if ($p[2] -eq '1') { 2 } else { 4 } }; [R.M]::mouse_event($f, 0, 0, 0, [System.UIntPtr]::Zero) }
      'w' { [R.M]::mouse_event(0x800, 0, 0, [int]([double]$p[1] * 3), [System.UIntPtr]::Zero); if ([double]$p[2] -ne 0) { [R.M]::mouse_event(0x1000, 0, 0, [int](-[double]$p[2] * 3), [System.UIntPtr]::Zero) } }
      'd' { [RT]::Borrar([int]$p[1]) }
      't' { [RT]::Texto([Uri]::UnescapeDataString(($p[1..($p.Length-1)] -join ' '))) }
    }
  } catch {}
}`;

let proc = null;
function auxiliar() {
  if (proc && !proc.killed && proc.exitCode === null) return proc;
  if (MAC) proc = spawn('osascript', ['-l', 'JavaScript', '-e', JXA]);
  else if (WIN) proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', PS], { windowsHide: true });
  else return null;
  proc.on('exit', () => { proc = null; });
  proc.stderr?.on('data', (d) => console.error('[puntero]', String(d).trim()));
  return proc;
}
const enviar = (l) => {
  const p = auxiliar();
  if (p) { p.stdin.write(l + '\n'); return; }
  // Linux (pruebas): xdotool
  const x = l.split(' ');
  const a = x[0] === 'm' ? ['mousemove_relative', '--', x[1], x[2]] : x[0] === 'b' ? [x[2] === '1' ? 'mousedown' : 'mouseup', x[1] === 'r' ? '3' : '1']
    : x[0] === 'w' ? ['click', +x[1] > 0 ? '5' : '4'] : x[0] === 'd' ? ['key', '--repeat', x[1], 'BackSpace'] : x[0] === 't' ? ['type', '--', decodeURIComponent(x.slice(1).join(' '))] : null;
  if (a) execFile('xdotool', a, () => {});
};

// Movimientos acumulados: se mandan como mucho cada 8 ms
let acum = [0, 0], temporizador = null;
function mover(dx, dy) {
  acum[0] += dx; acum[1] += dy;
  if (temporizador) return;
  temporizador = setTimeout(() => {
    temporizador = null;
    const [x, y] = acum.map(Math.round); acum = [acum[0] - x, acum[1] - y];
    if (x || y) enviar(`m ${x} ${y}`);
  }, 8);
}

// Seguro: si el iPad deja de hablar con un botón pulsado (se duerme, se corta la wifi), lo soltamos.
// Si no, Windows cree que el botón sigue abajo y los clics del ratón real dejan de funcionar.
const pulsados = new Set(); let vigia = null;
function soltarTodo() { for (const b of pulsados) enviar(`b ${b} 0`); pulsados.clear(); clearTimeout(vigia); vigia = null; }
function vigilar() { clearTimeout(vigia); vigia = pulsados.size ? setTimeout(soltarTodo, 5000) : null; }
function boton(b, baja) {
  b = b === 'r' ? 'r' : 'l';
  if (baja) pulsados.add(b); else pulsados.delete(b);
  enviar(`b ${b} ${baja ? 1 : 0}`); vigilar();
}

module.exports = {
  mover: (dx, dy) => { mover(dx, dy); if (pulsados.size) vigilar(); },
  boton,
  soltarTodo,
  clic: (b = 'l', n = 1) => { for (let i = 0; i < n; i++) { enviar(`b ${b} 1`); enviar(`b ${b} 0`); } },
  rueda: (dy, dx = 0) => enviar(`w ${Math.round(dy)} ${Math.round(dx)}`),
  texto: (t) => { if (t) enviar(`t ${encodeURIComponent(t)}`); },
  borrar: (n) => { if (n > 0) enviar(`d ${Math.min(500, Math.round(n))}`); },
  // En Mac, por el proceso que ya está abierto (mucho más rápido que lanzar uno por atajo)
  tecla: async (atajo) => {
    if (!MAC) return teclas.pulsar(atajo);
    const a = teclas.parsear(atajo);
    enviar('e ' + [...teclas.macEventos(a, true), ...teclas.macEventos(a, false)].join(' '));
  },
  cerrar: () => { soltarTodo(); try { proc?.stdin.end(); proc?.kill(); } catch { /* ya cerrado */ } },
};
