// Arranque de Separador: si hay una actualización descargada (userData/codigo) más nueva que la del
// instalador, se carga esa; si falla al cargar, se vuelve al código del instalador.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const mayor = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
global.SEPARADOR_INSTALADOR = __dirname;
let cargado = false;
try {
  const dir = path.join(app.getPath('userData'), 'codigo');
  const v = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
  const propia = require('./package.json').version;
  if (mayor(v, propia)) { require(path.join(dir, 'main.js')); cargado = true; }
} catch {}
if (!cargado) require('./main.js');
