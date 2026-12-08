// Acciones sobre el ordenador para la Consola: abrir y cerrar apps, ventanas, volumen, buscar archivos…
// Solo acciones de esta lista: Claude elige entre ellas, nunca ejecuta comandos libres.
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { shell } = require('electron');
const teclas = require('./teclas');

const MAC = process.platform === 'darwin';
const WIN = process.platform === 'win32';

const ejecutar = (cmd, args, opts = {}) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout: 15000, windowsHide: true, ...opts }, (e, out, err) => (e ? reject(new Error((err || e.message).trim())) : resolve(String(out).trim())));
});
const osa = (script) => ejecutar('osascript', ['-e', script]);
const ps = (script) => ejecutar('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script]);
const comillas = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

// ---------------- contexto ----------------
let cacheApps = null;
function appsInstaladas() {
  if (cacheApps) return cacheApps;
  const nombres = new Set();
  if (MAC) {
    for (const dir of ['/Applications', '/Applications/Utilities', '/System/Applications', '/System/Applications/Utilities', path.join(os.homedir(), 'Applications')]) {
      try { for (const f of fs.readdirSync(dir)) if (f.endsWith('.app')) nombres.add(f.slice(0, -4)); } catch { /* no existe */ }
    }
  } else if (WIN) {
    const dirs = [path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft\\Windows\\Start Menu\\Programs'), path.join(process.env.APPDATA || '', 'Microsoft\\Windows\\Start Menu\\Programs')];
    const andar = (d, n = 0) => { if (n > 2) return; try { for (const f of fs.readdirSync(d, { withFileTypes: true })) { if (f.isDirectory()) andar(path.join(d, f.name), n + 1); else if (f.name.endsWith('.lnk')) nombres.add(f.name.slice(0, -4)); } } catch { /* sin acceso */ } };
    dirs.forEach((d) => andar(d));
  }
  cacheApps = [...nombres].sort();
  setTimeout(() => { cacheApps = null; }, 10 * 60 * 1000);
  return cacheApps;
}

// Windows: antes se abría un PowerShell (y se compilaba C#) cada 1,5 s. Ahora uno solo se queda abierto y responde
// a cada «f» con el título de la ventana del frente. Si tarda más de 3 s (sistema ocupado), se cierra y se reabre.
let psFrente = null, esperaFrente = null, restoFrente = '';
const PS_FRENTE = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -Name W -Namespace U -MemberDefinition '[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(System.IntPtr h, out int p);'
while ($true) { $l = [Console]::In.ReadLine(); if ($l -eq $null) { break }
  $t = ''; try { $p = 0; [U.W]::GetWindowThreadProcessId([U.W]::GetForegroundWindow(), [ref]$p) | Out-Null; if ($p) { $t = (Get-Process -Id $p -ErrorAction Stop).MainWindowTitle } } catch {}
  [Console]::Out.WriteLine(($t -replace '[\r\n]', ' ')); [Console]::Out.Flush() }`;
function cerrarFrente() { try { psFrente?.kill(); } catch {} psFrente = null; restoFrente = ''; if (esperaFrente) { esperaFrente(''); esperaFrente = null; } }
function frenteWin() {
  if (esperaFrente) return Promise.resolve('');
  if (!psFrente) {
    psFrente = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', PS_FRENTE], { windowsHide: true });
    psFrente.on('exit', () => { psFrente = null; if (esperaFrente) { esperaFrente(''); esperaFrente = null; } });
    psFrente.on('error', () => cerrarFrente());
    psFrente.stdout.on('data', (d) => {
      restoFrente += d.toString('utf8'); let i;
      while ((i = restoFrente.indexOf('\n')) >= 0) { const l = restoFrente.slice(0, i).trim(); restoFrente = restoFrente.slice(i + 1); if (esperaFrente) { const r = esperaFrente; esperaFrente = null; r(l); } }
    });
  }
  return new Promise((resolve) => {
    const t = setTimeout(cerrarFrente, 3000); // la primera vez incluye arrancar PowerShell
    esperaFrente = (v) => { clearTimeout(t); resolve(v); };
    try { psFrente.stdin.write('f\n'); } catch { cerrarFrente(); }
  });
}

async function appAlFrente() {
  try {
    if (MAC) return await osa('tell application "System Events" to get name of first application process whose frontmost is true');
    if (WIN) return await frenteWin();
  } catch { /* sin permiso */ }
  return '';
}

async function appsAbiertas() {
  try {
    if (MAC) return (await osa('tell application "System Events" to get name of every application process whose background only is false')).split(', ').filter(Boolean);
    if (WIN) return (await ps('Get-Process | Where-Object { $_.MainWindowTitle } | Select-Object -ExpandProperty ProcessName -Unique')).split(/\r?\n/).filter(Boolean);
  } catch { /* sin permiso */ }
  return [];
}

let cacheNav = null;
async function navegadorPredeterminado() {
  if (cacheNav) return cacheNav;
  try {
    if (MAC) cacheNav = path.basename(await ejecutar('osascript', ['-l', 'JavaScript', '-e', "ObjC.import('AppKit'); $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString('https://www.google.com')).path.js"]), '.app');
    else if (WIN) {
      const id = await ps("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice').ProgId");
      cacheNav = /chrome/i.test(id) ? 'Google Chrome' : /firefox/i.test(id) ? 'Firefox' : /edge|msedge/i.test(id) ? 'Microsoft Edge' : /brave/i.test(id) ? 'Brave' : /opera/i.test(id) ? 'Opera' : id;
    }
  } catch { cacheNav = ''; }
  return cacheNav;
}

let cacheAtajos = null;
async function atajosApple() {
  if (!MAC) return [];
  if (cacheAtajos) return cacheAtajos;
  try { cacheAtajos = (await ejecutar('shortcuts', ['list'])).split('\n').filter(Boolean).slice(0, 80); } catch { cacheAtajos = []; }
  setTimeout(() => { cacheAtajos = null; }, 10 * 60 * 1000);
  return cacheAtajos;
}

// ---------------- acciones ----------------
async function abrirApp(app) {
  if (MAC) return ejecutar('open', ['-a', app]);
  if (WIN) return ps(`Start-Process "${comillas(app)}"`).catch(() => ps(`Start-Process shell:AppsFolder\\$((Get-StartApps | Where-Object Name -like "*${comillas(app)}*" | Select-Object -First 1).AppID)`));
}
async function cerrarApp(app) {
  // Cierre normal: si hay algo sin guardar, la propia app pregunta
  if (MAC) return osa(`tell application "${comillas(app)}" to quit`);
  if (WIN) return ps(`Get-Process | Where-Object { $_.ProcessName -like "*${comillas(app)}*" -and $_.MainWindowTitle } | ForEach-Object { $_.CloseMainWindow() | Out-Null }`);
}
async function ocultarApp(app) {
  if (MAC) return osa(`tell application "System Events" to set visible of application process "${comillas(app)}" to false`);
}
async function activarApp(app) {
  if (MAC) return osa(`tell application "${comillas(app)}" to activate`);
  if (WIN) return ps(`(New-Object -ComObject WScript.Shell).AppActivate("${comillas(app)}") | Out-Null`);
}
async function ventana(posicion) {
  if (!MAC) return teclas.pulsar({ izquierda: 'Command+Left', derecha: 'Command+Right', maximizar: 'Command+Up' }[posicion] || 'Command+Up');
  // Tamaño útil de la pantalla principal (sin la barra de menús)
  const [, , w, h] = (await osa('tell application "Finder" to get bounds of window of desktop')).split(', ').map(Number);
  const y0 = 25;
  const marcos = { izquierda: [0, y0, Math.round(w / 2), h], derecha: [Math.round(w / 2), y0, w, h], maximizar: [0, y0, w, h],
    centro: [Math.round(w * 0.15), y0 + Math.round(h * 0.08), Math.round(w * 0.85), Math.round(h * 0.92)] };
  const [x1, y1, x2, y2] = marcos[posicion] || marcos.maximizar;
  return osa(`tell application "System Events" to tell (first application process whose frontmost is true)
    set position of window 1 to {${x1}, ${y1}}
    set size of window 1 to {${x2 - x1}, ${y2 - y1}}
  end tell`);
}
async function volumen(nivel) {
  if (MAC) {
    if (nivel === 'silencio') return osa('set volume with output muted');
    if (nivel === 'sonido') return osa('set volume without output muted');
    return osa(`set volume output volume ${Math.max(0, Math.min(100, Number(nivel) || 0))} without output muted`);
  }
  if (WIN && nivel === 'silencio') return teclas.pulsar('volumemute').catch(() => {});
}
async function buscarArchivos(consulta) {
  if (MAC) {
    const out = await ejecutar('mdfind', ['-onlyin', os.homedir(), '-name', consulta]).catch(() => '');
    return out.split('\n').filter((p) => p && !p.includes('/Library/') && !/\/\.[^/]+/.test(p)).slice(0, 8);
  }
  if (WIN) {
    const out = await ps(`Get-ChildItem -Path $env:USERPROFILE -Recurse -ErrorAction SilentlyContinue -Filter "*${comillas(consulta)}*" -Depth 4 | Select-Object -First 8 -ExpandProperty FullName`).catch(() => '');
    return out.split(/\r?\n/).filter(Boolean);
  }
  return [];
}
async function escribir(texto, clipboard) {
  // Por el portapapeles: respeta tildes y eñes
  let antes = ''; try { antes = String((await clipboard.readText()) ?? ''); } catch {}
  await clipboard.writeText(texto);
  await teclas.pulsar(MAC ? 'Command+V' : 'Control+V');
  setTimeout(() => clipboard.writeText(antes), 800);
}
async function atajoApple(nombre) { if (MAC) return ejecutar('shortcuts', ['run', nombre], { timeout: 60000 }); }

module.exports = {
  appsInstaladas, appAlFrente, appsAbiertas, atajosApple, navegadorPredeterminado,
  abrirApp, cerrarApp, ocultarApp, activarApp, ventana, volumen, buscarArchivos, escribir, atajoApple,
  abrirRuta: (p) => shell.openPath(p), abrirUrl: (u) => shell.openExternal(u),
};
