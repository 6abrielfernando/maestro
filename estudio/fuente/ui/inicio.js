// Arranque de Estudio
(async () => {
  A.aj = await window.est.ajustes(); $('chNube').checked = nubeAuto();
  $('ver').textContent = 'v' + (await window.est.version());
  window.est.al('menu', comando);
  window.est.al('aviso', (t) => aviso(t));
  window.est.al('actualizacion', (d) => { $('actTxt').textContent = `Nueva versión ${d.version}` + (d.notas ? ` · ${d.notas}` : ''); $('actTxt').title = d.notas || ''; $('act').classList.add('on'); });
  window.est.al('actualizando', (p) => { $('bAct').textContent = `Descargando ${Math.round(p * 100)} %`; });
  $('bAct').onclick = async () => {
    if (A.grab) return aviso('Detén la grabación antes de actualizar.');
    if (!(await confirmarCambios(true)) || !(await nubeAntesDeSalir(A.subirAlSalir))) return;
    $('bAct').disabled = true; $('bAct').textContent = 'Descargando…'; A.sucio = false;
    const r = await window.est.actualizar(); if (!r.ok) { $('bAct').disabled = false; $('bAct').textContent = 'Reintentar'; aviso('No se pudo actualizar: ' + r.error); } else $('bAct').textContent = 'Reiniciando…';
  };
  pintarHerramientas();
  await nuevoProyecto(false);
  iniciarMidi();
  // El audio del navegador arranca con el primer gesto del usuario
  const despertar = () => { A.ctx?.resume(); }; document.addEventListener('pointerdown', despertar); document.addEventListener('keydown', despertar);
})();
