// Una sola pantalla para la tele: durante la sesión, Windows usa una única pantalla a 3840 × 2160 (o a 1920 × 1080, si se pide rápida) y apaga las demás. Al terminar vuelve todo a su sitio.
// El cambio es temporal: nunca se guarda en Windows. Si Respondo se cierra o falla, el ayudante nota que se cortó y lo deshace solo.
// Sirve cualquier pantalla que admita 4K, también un monitor virtual aunque esté desconectado en Windows. Si no hay, usa la mejor medida 16:9.
const { spawn } = require('child_process');
const WIN = process.platform === 'win32';

// Los datos van como bytes: DISPLAYCONFIG_PATH_INFO ocupa 72 y DISPLAYCONFIG_MODE_INFO, 64
const CS = `using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Sola {
  [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint f, out uint np, out uint nm);
  [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint f, ref uint np, [Out] byte[] p, ref uint nm, [Out] byte[] m, IntPtr t);
  [DllImport("user32.dll")] static extern int SetDisplayConfig(uint np, byte[] p, uint nm, byte[] m, uint f);
  const uint TODAS = 1, ACTIVAS = 2, DADA = 0x20, PRUEBA = 0x40, PONE = 0x80, AJUSTA = 0x400, GUARDADA = 0xF;
  static byte[] gp, gm; static bool puesta;
  static int I(byte[] b, int o) { return BitConverter.ToInt32(b, o); }
  static void E(byte[] b, int o, int v) { Buffer.BlockCopy(BitConverter.GetBytes(v), 0, b, o, 4); }
  static byte[] Trozo(byte[] b, int o, int n) { byte[] r = new byte[n]; Buffer.BlockCopy(b, o, r, 0, n); return r; }
  static bool Lee(uint q, out byte[] p, out byte[] m) {
    p = m = null; for (int i = 0; i < 4; i++) { uint np, nm; if (GetDisplayConfigBufferSizes(q, out np, out nm) != 0) return false; byte[] a = new byte[np * 72 + 72], b = new byte[nm * 64 + 64]; int r = QueryDisplayConfig(q, ref np, a, ref nm, b, IntPtr.Zero); if (r == 122) continue; if (r != 0) return false; p = Trozo(a, 0, (int)np * 72); m = Trozo(b, 0, (int)nm * 64); return true; } return false;
  }
  static string Quien(byte[] c) { return I(c, 20) + "," + I(c, 24) + "," + I(c, 28); }
  static byte[] Modo(byte[] c, int w, int h) { byte[] m = new byte[64]; E(m, 0, 1); E(m, 4, I(c, 8)); Buffer.BlockCopy(c, 0, m, 8, 8); E(m, 16, w); E(m, 20, h); E(m, 24, 4); return m; }
  static byte[] Camino(byte[] c, int hz) { byte[] p = Trozo(c, 0, 72); E(p, 12, 0); E(p, 16, 0); E(p, 32, -1); E(p, 40, 1); E(p, 44, 128); E(p, 48, hz); E(p, 52, hz > 0 ? 1 : 0); E(p, 56, 0); E(p, 64, 0); E(p, 68, 1); return p; }
  static bool Es(int w, int h) { byte[] p, m; if (!Lee(ACTIVAS, out p, out m) || p.Length != 72) return false; int k = I(p, 12); return k >= 0 && (k + 1) * 64 <= m.Length && I(m, k * 64 + 16) == w && I(m, k * 64 + 20) == h; }
  static string Pon(int w, int h) {
    if (puesta) Quita(); byte[] p, m; if (!Lee(ACTIVAS, out p, out m) || p.Length == 0) return "no lee"; gp = p; gm = m;
    // Primero las que están en uso, y de ellas la principal; después las conectadas que Windows tiene apagadas
    List<byte[]> l = new List<byte[]>(); List<string> ya = new List<string>();
    for (int v = 0; v < 2; v++) for (int i = 0; i < p.Length; i += 72) { byte[] c = Trozo(p, i, 72); int k = I(c, 12); bool prin = k >= 0 && (k + 1) * 64 <= m.Length && I(m, k * 64 + 28) == 0 && I(m, k * 64 + 32) == 0; if (prin == (v == 0) && !ya.Contains(Quien(c))) { ya.Add(Quien(c)); l.Add(c); } }
    byte[] tp, tm; if (Lee(TODAS, out tp, out tm)) for (int i = 0; i < tp.Length; i += 72) { byte[] c = Trozo(tp, i, 72); if (I(c, 60) != 0 && !ya.Contains(Quien(c))) { ya.Add(Quien(c)); l.Add(c); } }
    int[,] T = { { w, h }, { 2560, 1440 }, { 1920, 1080 } }; int ult = 0;
    for (int t = 0; t < 3; t++) foreach (byte[] c in l) for (int z = 0; z < 2; z++) {
      byte[] cam = Camino(c, z == 0 ? 60 : 0), mod = Modo(c, T[t, 0], T[t, 1]); ult = SetDisplayConfig(1, cam, 1, mod, DADA | PRUEBA); if (ult != 0) continue;
      puesta = true; ult = SetDisplayConfig(1, cam, 1, mod, DADA | PONE | AJUSTA); if (ult == 0 && Es(T[t, 0], T[t, 1])) return "ok " + T[t, 0] + " " + T[t, 1]; Quita();
    } return "no " + ult;
  }
  static string Quita() { if (!puesta) return "ok"; puesta = false; int r = SetDisplayConfig((uint)gp.Length / 72, gp, (uint)gm.Length / 64, gm, DADA | PONE | AJUSTA); if (r != 0) r = SetDisplayConfig(0, null, 0, null, PONE | GUARDADA); return r == 0 ? "ok" : "no " + r; }
  public static void Bucle() {
    Console.WriteLine("listo"); string s; try { while ((s = Console.ReadLine()) != null) { string[] a = s.Trim().Split(' '); string r; try { r = a[0] == "pon" ? Pon(int.Parse(a[1]), int.Parse(a[2])) : a[0] == "quita" ? Quita() : "no orden"; } catch (Exception e) { Quita(); r = "no " + e.GetType().Name; } Console.WriteLine(r); } } finally { Quita(); }
  }
}`;
const PS = `$ErrorActionPreference='Stop'; Add-Type -TypeDefinition @'\n${CS}\n'@\n[Sola]::Bucle()`;

function crear(d = {}) {
  // d.lanza: solo para pruebas fuera de Windows
  const lanza = d.lanza || (WIN ? () => spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', PS], { windowsHide: true }) : null);
  let proc = null, espera = null, cola = Promise.resolve(), puesta = null, pedida = '', t = 0;
  function abre() {
    if (proc) return proc; const p = proc = lanza(); let resto = '';
    p.stdout.on('data', (x) => { resto += x; const l = resto.split(/\r?\n/); resto = l.pop(); for (const s of l) if (/^(ok|no)\b/.test(s)) { const e = espera; espera = null; e?.(s); } });
    p.stderr.on('data', (x) => console.error('[sola]', String(x).trim().slice(0, 600))); p.stdin.on('error', () => {});
    const fuera = () => { if (proc !== p) return; /* uno ya despedido: no es quien tiene que contestar */ proc = null; puesta = null; const e = espera; espera = null; e?.('no cerrado'); }; p.on('exit', fuera); p.on('error', fuera); return p;
  }
  const orden = (s) => { const r = cola.then(() => new Promise((ok) => { const plazo = setTimeout(() => { if (espera === ya) { espera = null; ok('no tarda'); try { proc?.stdin.end(); } catch { /* ya cerrado: al soltarlo, él mismo lo deshace */ } proc = null; puesta = null; } }, 20000), ya = (x) => { clearTimeout(plazo); ok(x); }; espera = ya; abre().stdin.write(s + '\n'); })); cola = r.catch(() => {}); return r; };
  return {
    sabe: !!lanza,
    get puesta() { return puesta; },
    /** Devuelve [ancho, alto] de la pantalla que quedó, o null si no se pudo */
    async pon(w = 3840, h = 2160) { clearTimeout(t); t = 0; if (!lanza) return null; if (puesta && pedida === `${w}x${h}`) return puesta; pedida = `${w}x${h}`; const habia = !!puesta, m = /^ok (\d+) (\d+)/.exec(await orden(`pon ${w} ${h}`)); if (!m) { console.error('[sola] ninguna pantalla sirvió'); puesta = null; if (habia) d.cambia?.(false); return null; } puesta = [+m[1], +m[2]]; d.cambia?.(true); return puesta; },
    async quita() { clearTimeout(t); t = 0; if (!puesta) return; puesta = null; await orden('quita'); try { proc?.stdin.end(); } catch { /* ya cerrado */ } proc = null; d.cambia?.(false); },
    /** La tele se fue: si no vuelve enseguida, se deshace */
    suelta(ms) { if (puesta && !t) t = setTimeout(() => { t = 0; this.quita().catch(() => {}); }, ms); },
  };
}
module.exports = { crear, CS, PS };
