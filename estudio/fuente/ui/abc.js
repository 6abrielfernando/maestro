// Convierte notas MIDI en la partitura ABC que entiende YuE2: dos voces (Vocal e Ins), una sola melodía, acordes en Vocal.
// Reglas del dialecto: L:1/16, duraciones permitidas, alteraciones que valen por letra hasta el final del compás, y líneas de 1 a 4 compases.
const ABC_DUR = [48, 32, 24, 16, 12, 8, 6, 4, 3, 2, 1];
const ABC_TONOS = { mayor: ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'], menor: ['Abm', 'Ebm', 'Bbm', 'Fm', 'Cm', 'Gm', 'Dm', 'Am', 'Em', 'Bm', 'F#m', 'C#m', 'G#m', 'D#m', 'A#m'] };
const ABC_ACORDE = /^[A-G](?:bb|##|b|#)?(?:m\(maj7\)|m7b5|7sus4|maj7|dim7|sus4|sus2|dim|aug|m7|m6|m|7|6)?(?:\/[A-G](?:bb|##|b|#)?)?$/;
// «C minor», «F# major», «Bbm»… → tonalidad ABC («Cm», «F#», «Bbm»). Sin dato válido: Do mayor.
function abcTono(texto) {
  const m = String(texto || '').trim().match(/^([A-Ga-g])\s*(#|b|♯|♭|sharp|flat|sostenido|bemol)?\s*(m(?!a)|min(?:or)?|menor|maj(?:or)?|mayor)?/i); if (!m) return 'C';
  const alt = !m[2] ? '' : /^(#|♯|sharp|sostenido)$/i.test(m[2]) ? '#' : 'b', menor = !!m[3] && /^(m|min|minor|menor)$/i.test(m[3]);
  const k = m[1].toUpperCase() + alt + (menor ? 'm' : ''), lista = menor ? ABC_TONOS.menor : ABC_TONOS.mayor; if (lista.includes(k)) return k;
  const enar = { 'A#': 'Bb', 'D#': 'Eb', 'G#': 'Ab', 'Db': 'C#', 'Gb': 'F#', 'Cb': 'B', 'Fb': 'E', 'E#': 'F', 'B#': 'C' }[m[1].toUpperCase() + alt]; const k2 = enar ? enar + (menor ? 'm' : '') : 'C'; return lista.includes(k2) ? k2 : 'C';
}
function abcArmadura(tono) { const menor = tono.endsWith('m'), n = (menor ? ABC_TONOS.menor : ABC_TONOS.mayor).indexOf(tono) - 7, r = { C: 0, D: 0, E: 0, F: 0, G: 0, A: 0, B: 0 }; for (const l of (n > 0 ? 'FCGDAEB' : 'BEADGCF').slice(0, Math.abs(n))) r[l] = n > 0 ? 1 : -1; return { alter: r, bemoles: n < 0 }; }
/** notas: [{ t, d, n }] en negras desde el inicio del tramo. Devuelve { abc, compases, notas } o lanza un error. */
function notasAAbc(notas, { bpm, compas, tono, negras, acordes = [], voz = 'Ins' }) {
  const [num, den] = compas, porCompas = Math.round(16 * num / den), nComp = Math.max(1, Math.ceil(Math.round(negras * 4) / porCompas)), total = nComp * porCompas, arm = abcArmadura(tono);
  // Una sola melodía en rejilla de semicorcheas: si varias notas empiezan a la vez gana la más aguda, y cada nota corta a la anterior
  const porInicio = new Map(); for (const x of notas) { const s = Math.round(x.t * 4); if (s < 0 || s >= total) continue; const e = Math.max(s + 1, Math.round((x.t + x.d) * 4)); const a = porInicio.get(s); if (!a || x.n > a.n) porInicio.set(s, { s, e, n: clamp(Math.round(x.n), 0, 127) }); }
  const mel = [...porInicio.values()].sort((a, b) => a.s - b.s); mel.forEach((x, i) => { x.e = Math.min(x.e, total, mel[i + 1] ? mel[i + 1].s : total); });
  if (!mel.length) throw new Error('No hay notas en ese tramo.');
  const NAT = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }, SOS = ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B'], BEM = ['C', 'D', 'D', 'E', 'E', 'F', 'G', 'G', 'A', 'A', 'B', 'B'];
  const trocear = (u) => { const r = []; while (u > 0) { const d = ABC_DUR.find((x) => x <= u); r.push(d); u -= d; } return r; };
  const ins = [], voc = []; let i = 0;
  for (let c = 0; c < nComp; c++) {
    const c0 = c * porCompas, c1 = c0 + porCompas, local = {}; let pos = c0, txt = '';
    const silencio = (hasta) => { for (const d of trocear(hasta - pos)) txt += 'z' + (d === 1 ? '' : d); pos = hasta; };
    while (i < mel.length && mel[i].e <= c0) i++;
    for (let j = i; j < mel.length && mel[j].s < c1; j++) {
      const x = mel[j], a = Math.max(x.s, c0), b = Math.min(x.e, c1); if (b <= a) continue; if (a > pos) silencio(a);
      const pc = x.n % 12, letra = (arm.bemoles ? BEM : SOS)[pc], alt = pc - NAT[letra], escrita = x.n - alt, k = Math.floor((escrita - 60) / 12);
      const nombre = (k >= 1 ? letra.toLowerCase() + "'".repeat(k - 1) : letra + ','.repeat(-k));
      const trozos = trocear(b - a), sigue = x.e > c1;   // sigue: la nota continúa en el compás siguiente, con ligadura
      trozos.forEach((d, q) => { const actual = local[letra] ?? arm.alter[letra]; let acc = ''; if (alt !== actual) { acc = alt === 1 ? '^' : alt === -1 ? '_' : '='; local[letra] = alt; } txt += acc + nombre + (d === 1 ? '' : d) + (q < trozos.length - 1 || sigue ? '-' : ''); });
      pos = b;
    }
    if (pos === c0) ins.push('Z'); else { if (pos < c1) silencio(c1); ins.push(txt); }
    const ac = String(acordes[c] || '').trim(); voc.push(ABC_ACORDE.test(ac) ? `"${ac}"` + trocear(porCompas).map((d) => 'z' + (d === 1 ? '' : d)).join('') : 'Z');
  }
  // Un compás «Z» no puede recibir una ligadura: si el anterior acaba ligado, ese compás tiene nota, así que nunca ocurre. Los «Z» seguidos se agrupan.
  const linea = (bars) => { const r = []; for (const b of bars) { const u = r[r.length - 1]; if (b === 'Z' && u && /^Z[23]?$/.test(u)) r[r.length - 1] = 'Z' + ((+u.slice(1) || 1) + 1); else r.push(b); } return r.join('|') + '|'; };
  const cab = ['X:1', 'T:', `M:${num}/${den}`, 'L:1/16', `Q:1/4=${Math.round(bpm)}`, 'V: Vocal clef=treble name="Vocal Melody" snm="Vocal"', 'V: Ins clef=treble name="Ins Melody" snm="Inst."', `K:${tono}`], cuerpo = [];
  for (let c = 0; c < nComp; c += 4) { const [a, b] = voz === 'Vocal' ? [ins, voc] : [voc, ins]; cuerpo.push('V: Vocal', linea(a.slice(c, c + 4)), 'V: Ins', linea(b.slice(c, c + 4))); }
  if (voz === 'Vocal') throw new Error('La melodía cantada aún no está disponible: usa la voz Ins.');
  return { abc: [...cab, ...cuerpo].join('\n') + '\n', compases: nComp, notas: mel.length, conAcordes: voc.some((x) => x !== 'Z') };
}
