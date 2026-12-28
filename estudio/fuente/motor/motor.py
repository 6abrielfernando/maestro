"""Motor de Separador (Windows y Mac).

Se usa desde la app con una orden por línea en la entrada y responde con JSON por línea en la salida:
  {"orden":"separar","archivo":"...","salida":"...","modo":"auto","coros":true,"bateria":true}
  {"orden":"dispositivos"}
  {"orden":"grabar","dispositivo":3,"archivo":"..."}   → graba hasta recibir {"orden":"parar"}
  {"orden":"salir"}

La separación va en cadena:
  1) BS-Roformer SW → voz, bajo, batería, guitarra, piano, otros
  2) (opcional) la voz → voz principal y coros (karaoke RoFormer)
  3) (opcional) la batería → bombo, caja, toms, hi-hat, ride, crash (DrumSep)
Usa la gráfica NVIDIA (CUDA) en Windows y el chip de Apple (MPS) en Mac; si no hay, el procesador.
"""
import json, os, sys, threading, time, shutil, tempfile, logging, faulthandler

MODELOS = {
    'seis': 'BS-Roformer-SW.ckpt',
    'voz': 'vocals_mel_band_roformer.ckpt',             # voz de máxima calidad (Kimberley Jensen)
    'coros': 'mel_band_roformer_karaoke_becruily.ckpt', # voz principal / coros
    'bateria': 'MDX23C-DrumSep-aufr33-jarredou.ckpt',   # piezas de la batería
    'dereverb': 'dereverb-echo_mel_band_roformer_sdr_13.4843_v2.ckpt',  # quita reverb y eco
    'denoise': 'denoise_mel_band_roformer_aufr33_sdr_27.9959.ckpt',     # quita ruido
}
NOMBRES = {  # cómo llama cada modelo a sus pistas → nombre en español
    'vocals': 'Voz', 'bass': 'Bajo', 'drums': 'Bateria', 'guitar': 'Guitarra', 'piano': 'Piano', 'other': 'Otros',
    'instrumental': 'Coros', 'karaoke': 'Coros', 'no vocals': 'Coros',
    'kick': 'Bombo', 'snare': 'Caja', 'toms': 'Toms', 'hh': 'Hi-hat', 'ride': 'Ride', 'crash': 'Crash',
}

_salida = sys.stdout
sys.stdout = sys.stderr  # cualquier print de las librerías va a stderr: stdout es solo para el JSON
_lock = threading.Lock()


def decir(**d):
    with _lock:
        _salida.write(json.dumps(d, ensure_ascii=False) + '\n'); _salida.flush()


def carpeta_modelos():
    base = os.environ.get('SEPARADOR_MODELOS')
    if not base:
        if sys.platform == 'win32': base = os.path.join(os.environ.get('LOCALAPPDATA', os.path.expanduser('~')), 'Separador', 'modelos')
        elif sys.platform == 'darwin': base = os.path.expanduser('~/Library/Application Support/Separador/modelos')
        else: base = os.path.expanduser('~/.local/share/separador/modelos')
    os.makedirs(base, exist_ok=True)
    return base


def calcular_picos(ruta, n=1600):
    """Forma de onda resumida: n valores de pico (0-1) para dibujarla, y la duración en segundos."""
    import numpy as np, soundfile as sf
    info = sf.info(ruta)
    total = max(1, info.frames)
    paso = max(1, total // n)
    picos = np.zeros(n, dtype=np.float32)
    i = 0
    with sf.SoundFile(ruta) as f:
        for bloque in f.blocks(blocksize=paso * 64, dtype='float32', always_2d=True):
            m = np.abs(bloque).max(axis=1)
            k = len(m) // paso
            if k: 
                v = m[:k * paso].reshape(k, paso).max(axis=1)
                picos[i:i + k] = v[:max(0, n - i)][:k]
                i += k
            if i >= n: break
    return [round(float(x), 3) for x in np.clip(picos, 0, 1)], round(total / info.samplerate, 3)


def nombre_pista(ruta):
    """audio-separator nombra «archivo_(Vocals)_modelo.wav»: devuelve la etiqueta entre paréntesis."""
    b = os.path.basename(ruta)
    i = b.rfind('_('); j = b.find(')', i)  # la última etiqueta: en la cadena el nombre arrastra las anteriores
    return b[i + 2:j].strip().lower() if i >= 0 and j > i else b.lower()


class Separador:
    def __init__(self):
        self.sep = None
        self.cargado = None

    def _sep(self, salida):
        if self.sep is None:
            decir(evento='progreso', fase='modelo', texto='Preparando el motor (la primera vez tarda unos minutos)')
            from audio_separator.separator import Separator
            # Sin mensajes por la salida estándar: esa vía es solo para el JSON
            self.sep = Separator(log_level=logging.WARNING, model_file_dir=carpeta_modelos(), output_dir=salida,
                                 output_format='WAV', use_autocast=True)
        self.sep.output_dir = salida
        if self.sep.model_instance is not None: self.sep.model_instance.output_dir = salida
        return self.sep

    def _usar(self, clave, salida):
        s = self._sep(salida)
        if self.cargado != clave:
            decir(evento='progreso', fase='modelo', texto='Cargando modelo ' + clave + ' (la primera vez se descarga)')
            s.load_model(MODELOS[clave])
            self.cargado = clave
            decir(evento='progreso', fase='cargado')
        else:
            s.model_instance.output_dir = salida
        return s

    def separar(self, archivo, salida, coros=True, bateria=True, voz_max=False):
        t0 = time.time()
        base = os.path.splitext(os.path.basename(archivo))[0]
        destino = os.path.join(salida, base + ' - stems')
        os.makedirs(destino, exist_ok=True)
        tmp = tempfile.mkdtemp(prefix='separador-')
        pistas = {}
        try:
            pasos = 1 + (1 if voz_max else 0) + (1 if coros else 0) + (1 if bateria else 0)
            n = 0

            def paso(texto):
                nonlocal n
                n += 1
                decir(evento='progreso', fase='separar', paso=n, pasos=pasos, texto=texto)

            faulthandler.dump_traceback_later(120, repeat=True, file=sys.stderr)  # diagnóstico si se atasca
            paso('Separando en 6 pistas')
            for f in self._usar('seis', tmp).separate(archivo):
                f = os.path.join(tmp, os.path.basename(f))
                pistas[NOMBRES.get(nombre_pista(f), nombre_pista(f).title())] = f

            if voz_max:
                paso('Afinando la voz')
                for f in self._usar('voz', tmp).separate(archivo):
                    f = os.path.join(tmp, os.path.basename(f))
                    if nombre_pista(f) == 'vocals': pistas['Voz'] = f

            if coros and 'Voz' in pistas:
                paso('Separando voz principal y coros')
                for f in self._usar('coros', tmp).separate(pistas['Voz']):
                    f = os.path.join(tmp, os.path.basename(f))
                    et = nombre_pista(f)
                    pistas['Voz principal' if et == 'vocals' else 'Coros'] = f

            if bateria and 'Bateria' in pistas:
                paso('Separando la batería por piezas')
                for f in self._usar('bateria', tmp).separate(pistas['Bateria']):
                    f = os.path.join(tmp, os.path.basename(f))
                    et = nombre_pista(f)
                    pistas['Bateria - ' + NOMBRES.get(et, et.title())] = f

            orden = ['Voz', 'Voz principal', 'Coros', 'Bateria', 'Bateria - Bombo', 'Bateria - Caja', 'Bateria - Toms',
                     'Bateria - Hi-hat', 'Bateria - Ride', 'Bateria - Crash', 'Bajo', 'Guitarra', 'Piano', 'Otros']
            finales = []
            decir(evento='progreso', fase='modelo', texto='Dibujando las formas de onda')
            for nombre in sorted(pistas, key=lambda k: orden.index(k) if k in orden else 99):
                d = os.path.join(destino, f'{base} - {nombre}.wav')
                shutil.copyfile(pistas[nombre], d)
                picos, dur = calcular_picos(d)
                finales.append({'nombre': nombre, 'archivo': os.path.basename(d), 'picos': picos})
            decir(evento='progreso', fase='modelo', texto='Detectando el tempo')
            try: bpm = detectar_bpm(archivo)
            except Exception as e: bpm = None; print('tempo:', e, file=sys.stderr)
            info = {'version': 1, 'titulo': base, 'bpm': bpm, 'origen': archivo, 'duracion': dur, 'segundos': round(time.time() - t0, 1),
                    'fecha': time.strftime('%Y-%m-%d %H:%M'), 'pistas': finales}
            # Ficha de la separación: la app la usa para volver a mostrarla al abrirse
            with open(os.path.join(destino, 'separador.json'), 'w', encoding='utf-8') as f: json.dump(info, f, ensure_ascii=False)
            for p in finales: p['archivo'] = os.path.join(destino, p['archivo'])
            decir(evento='hecho', origen=archivo, carpeta=destino, pistas=finales, duracion=dur, bpm=bpm, segundos=info['segundos'])
        finally:
            faulthandler.cancel_dump_traceback_later()
            shutil.rmtree(tmp, ignore_errors=True)


def piezas_bateria(sep, archivo, salida, todo):
    """Para crear un set de pads: la batería partida en piezas, con su nivel real, y lo que ninguna pieza recogió."""
    import numpy as np, soundfile as sf
    t0 = time.time()
    shutil.rmtree(salida, ignore_errors=True); os.makedirs(salida, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix='separador-')
    try:
        fuente = archivo
        if todo:
            decir(evento='progreso', fase='separar', texto='Sacando la batería de la canción')
            for f in sep._usar('seis', tmp).separate(archivo):
                f = os.path.join(tmp, os.path.basename(f))
                if nombre_pista(f) == 'drums': fuente = f
            if fuente == archivo: raise RuntimeError('El modelo no devolvió la batería')
        decir(evento='progreso', fase='separar', texto='Separando la batería por piezas')
        l = []
        for f in sep._usar('bateria', tmp).separate(fuente):
            f = os.path.join(tmp, os.path.basename(f)); et = nombre_pista(f)
            x, sr = sf.read(f, dtype='float32', always_2d=True); l.append((NOMBRES.get(et, et.title()), x))
        mezcla, sm = sf.read(fuente, dtype='float32', always_2d=True)
        if mezcla.shape[1] == 1: mezcla = np.repeat(mezcla, 2, 1)
        # El separador puede subir o bajar cada pieza por su cuenta: se recupera el nivel que tenían dentro de la toma
        if sm == sr:
            n = min([len(mezcla)] + [len(x) for _, x in l]); mezcla = mezcla[:n]; l = [(k, x[:n]) for k, x in l]
            G = np.array([[float(np.vdot(a, b)) for _, b in l] for _, a in l]); v = np.array([float(np.vdot(a, mezcla)) for _, a in l])
            g = np.linalg.solve(G + np.eye(len(l)) * (np.trace(G) * 1e-6 + 1e-9), v)
            resto = mezcla.copy()
            for i, (k, x) in enumerate(l):
                x *= float(np.clip(g[i], 0.3, 4)) if G[i, i] > np.trace(G) * 1e-5 else 1.0
                resto -= x
            if float(np.vdot(resto, resto)) > float(np.vdot(mezcla, mezcla)) * 0.002: l.append(('Resto', resto))
        out = []
        for i, (k, x) in enumerate(l):
            f = '%d.wav' % i; sf.write(os.path.join(salida, f), x, sr, subtype='FLOAT'); out.append({'nombre': k, 'archivo': f})
        decir(evento='piezas', piezas=out, segundos=round(time.time() - t0, 1))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def detectar_bpm(audio):
    """Tempo de una canción (BPM), entre 70 y 180."""
    import numpy as np, librosa
    y, sr = librosa.load(audio, sr=22050, mono=True, duration=180)
    t, _ = librosa.beat.beat_track(y=y, sr=sr)
    bpm = float(np.atleast_1d(t)[0]) or 120.0
    while bpm < 70: bpm *= 2
    while bpm > 180: bpm /= 2
    return round(bpm, 1)


def guardar_en_ficha(carpeta, **cambios):
    ficha = os.path.join(carpeta, 'separador.json')
    info = json.load(open(ficha, encoding='utf-8'))
    info.update(cambios)
    with open(ficha, 'w', encoding='utf-8') as f: json.dump(info, f, ensure_ascii=False)
    return info


def a_midi(wav):
    """Transcribe una pista a MIDI con Basic Pitch (Spotify). Escribe «pista.mid» al lado y lo anota en la ficha."""
    import numpy as np
    os.environ.setdefault('TF_CPP_MIN_LOG_LEVEL', '3')
    decir(evento='midi', estado='procesando', archivo=wav, texto='Detectando tempo')
    # Tempo de la canción: así el MIDI cae en su sitio si el proyecto de Cubase va a ese tempo
    bpm = 120.0
    try:
        info = json.load(open(os.path.join(os.path.dirname(wav), 'separador.json'), encoding='utf-8'))
        if info.get('bpm'): bpm = float(info['bpm'])
        elif info.get('origen') and os.path.exists(info['origen']): bpm = detectar_bpm(info['origen'])
    except Exception as e:
        print('tempo:', e, file=sys.stderr)
    decir(evento='midi', estado='procesando', archivo=wav, texto='Transcribiendo notas')
    from basic_pitch.inference import predict, Model
    from basic_pitch import FilenameSuffix, build_icassp_2022_model_path
    modelo = Model(build_icassp_2022_model_path(FilenameSuffix.onnx))
    _, midi, notas = predict(wav, modelo, onset_threshold=0.5, frame_threshold=0.3, minimum_note_length=80, midi_tempo=bpm)
    salida = os.path.splitext(wav)[0] + '.mid'
    midi.write(salida)
    try:  # anotar en la ficha de la canción
        ficha = os.path.join(os.path.dirname(wav), 'separador.json')
        info = json.load(open(ficha, encoding='utf-8'))
        info['bpm'] = bpm
        for p in info['pistas']:
            if p['archivo'] == os.path.basename(wav): p['midi'] = os.path.basename(salida)
        with open(ficha, 'w', encoding='utf-8') as f: json.dump(info, f, ensure_ascii=False)
    except Exception as e:
        print('ficha:', e, file=sys.stderr)
    decir(evento='midi', estado='hecho', archivo=wav, midi=salida, notas=len(notas), bpm=bpm)


def limpiar(sep, wav):
    """Quita reverb/eco y ruido a una pista. Escribe «pista (limpia).wav» y lo anota en la ficha."""
    carpeta = os.path.dirname(wav)
    tmp = tempfile.mkdtemp(prefix='separador-limpiar-')
    try:
        decir(evento='limpiar', estado='procesando', archivo=wav, texto='Quitando reverb')
        seco = None
        for f in sep._usar('dereverb', tmp).separate(wav):
            f = os.path.join(tmp, os.path.basename(f))
            if nombre_pista(f) in ('dry', 'noreverb', 'no reverb'): seco = f
        if not seco: raise RuntimeError('El modelo de reverb no devolvió la pista seca')
        decir(evento='limpiar', estado='procesando', archivo=wav, texto='Quitando ruido')
        limpio = None
        for f in sep._usar('denoise', tmp).separate(seco):
            f = os.path.join(tmp, os.path.basename(f))
            if nombre_pista(f) in ('dry', 'no noise'): limpio = f
        limpio = limpio or seco
        salida = os.path.splitext(wav)[0] + ' (limpia).wav'
        shutil.copyfile(limpio, salida)
        picos, _ = calcular_picos(salida)
        try:
            ficha = os.path.join(carpeta, 'separador.json')
            info = json.load(open(ficha, encoding='utf-8'))
            for p in info['pistas']:
                if p['archivo'] == os.path.basename(wav): p['limpia'] = os.path.basename(salida); p['picos_limpia'] = picos
            with open(ficha, 'w', encoding='utf-8') as fh: json.dump(info, fh, ensure_ascii=False)
        except Exception as e:
            print('ficha:', e, file=sys.stderr)
        decir(evento='limpiar', estado='hecho', archivo=wav, limpia=salida, picos=picos)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


class Grabador:
    """Graba de una entrada de la tarjeta (el canal loopback) a WAV de 32 bits flotantes."""
    def __init__(self):
        self.parar = threading.Event()
        self.hilo = None

    @staticmethod
    def dispositivos():
        import sounddevice as sd
        apis = sd.query_hostapis()
        res = []
        for i, d in enumerate(sd.query_devices()):
            if d['max_input_channels'] > 0:
                res.append({'id': i, 'nombre': d['name'], 'api': apis[d['hostapi']]['name'],
                            'canales': d['max_input_channels'], 'hz': int(d['default_samplerate']),
                            'loopback': 'loop' in d['name'].lower()})
        return res

    def grabar(self, dispositivo, archivo):
        import sounddevice as sd, soundfile as sf
        info = sd.query_devices(dispositivo)
        hz = int(info['default_samplerate']); canales = min(2, int(info['max_input_channels']))
        self.parar.clear()

        def trabajo():
            try:
                with sf.SoundFile(archivo, 'w', samplerate=hz, channels=canales, subtype='FLOAT') as f, \
                     sd.InputStream(device=dispositivo, channels=canales, samplerate=hz, dtype='float32') as st:
                    decir(evento='grabando', archivo=archivo)
                    t0 = time.time(); ult = 0
                    while not self.parar.is_set():
                        datos, _ = st.read(hz // 10)
                        f.write(datos)
                        if time.time() - ult > 0.25:
                            ult = time.time()
                            decir(evento='nivel', pico=float(abs(datos).max()) if len(datos) else 0.0, segundos=round(time.time() - t0, 1))
                decir(evento='grabado', archivo=archivo)
            except Exception as e:
                decir(evento='error', texto='No pude grabar: ' + str(e))

        self.hilo = threading.Thread(target=trabajo, daemon=True); self.hilo.start()

    def detener(self):
        self.parar.set()
        if self.hilo: self.hilo.join(timeout=5)


def ffmpeg_propio():
    """audio-separator necesita ffmpeg: si no está en el sistema, usa el de imageio-ffmpeg."""
    if shutil.which('ffmpeg'): return
    try:
        import imageio_ffmpeg
        exe = imageio_ffmpeg.get_ffmpeg_exe()
        carpeta = os.path.join(os.path.dirname(carpeta_modelos()), 'ffmpeg')
        os.makedirs(carpeta, exist_ok=True)
        destino = os.path.join(carpeta, 'ffmpeg.exe' if sys.platform == 'win32' else 'ffmpeg')
        if not os.path.exists(destino): shutil.copyfile(exe, destino); os.chmod(destino, 0o755)
        os.environ['PATH'] = carpeta + os.pathsep + os.environ.get('PATH', '')
    except Exception as e:
        print('Sin ffmpeg:', e, file=sys.stderr)


def main():
    ffmpeg_propio()
    sep, grab = Separador(), Grabador()
    # Con qué va a procesar: la gráfica NVIDIA, el chip de Apple o (muy lento) el procesador
    disp, detalle = 'cpu', 'Procesador (sin gráfica: va muy lento)'
    try:
        import torch
        if torch.cuda.is_available(): disp, detalle = 'cuda', torch.cuda.get_device_name(0)
        elif getattr(torch.backends, 'mps', None) and torch.backends.mps.is_available(): disp, detalle = 'mps', 'Chip de Apple'
        else: detalle += ' · PyTorch ' + torch.__version__
    except Exception as e:
        detalle = 'No se pudo cargar PyTorch: ' + str(e)
    decir(evento='listo', plataforma=sys.platform, dispositivo=disp, detalle=detalle)
    def precalentar():
        t0 = time.time()
        try:
            decir(evento='motor', estado='cargando')
            import audio_separator.separator  # noqa: F401  (librosa, onnxruntime… la primera vez tarda)
            for m in ('scipy.linalg', 'scipy.signal', 'scipy.fft', 'scipy.sparse', 'scipy.ndimage', 'scipy.interpolate', 'librosa', 'soundfile'):
                try: __import__(m)   # todo lo que trae librerías nativas, cargado ya (ver la nota de abajo)
                except Exception: pass
            decir(evento='motor', estado='listo', segundos=round(time.time() - t0, 1))
        except Exception as e:
            decir(evento='motor', estado='error', texto=str(e))
    # Las librerías se cargan AQUÍ, antes de arrancar el hilo que lee las órdenes. En Windows, si otro hilo está esperando
    # una orden por la entrada estándar, la carga de las librerías de cálculo de scipy (BLAS) se queda bloqueada para siempre:
    # el motor se quedaba en «Preparando el motor». Las órdenes que lleguen mientras tanto esperan en la tubería.
    decir(evento='progreso', fase='modelo', texto='Preparando el motor (la primera vez tarda unos minutos)')
    precalentar()
    cola = []
    hay = threading.Event()

    def leer():
        for linea in sys.stdin:
            linea = linea.strip()
            if not linea: continue
            try: o = json.loads(linea)
            except ValueError: decir(evento='error', texto='Orden no válida'); continue
            q = o.get('orden')
            # Grabar, parar y listar entradas se atienden al momento, aunque se esté separando una canción:
            # así se pueden grabar más tomas mientras la anterior se procesa.
            try:
                if q == 'parar': grab.detener(); continue
                if q == 'grabar':
                    if grab.hilo and grab.hilo.is_alive(): decir(evento='error', texto='Ya se está grabando'); continue
                    grab.grabar(o['dispositivo'], o['archivo']); continue
                if q == 'dispositivos':
                    try: decir(evento='dispositivos', lista=Grabador.dispositivos())
                    except Exception as e: decir(evento='dispositivos', lista=[], error=str(e))
                    continue
            except Exception as e:
                decir(evento='error', texto=str(e)); continue
            cola.append(o); hay.set()
        cola.append({'orden': 'salir'}); hay.set()

    threading.Thread(target=leer, daemon=True).start()
    while True:
        hay.wait(); hay.clear()
        while cola:
            o = cola.pop(0); q = o.get('orden')
            try:
                if q == 'salir': grab.detener(); return
                if q == 'dispositivos':
                    try: decir(evento='dispositivos', lista=Grabador.dispositivos())
                    except Exception as e: decir(evento='dispositivos', lista=[], error=str(e))
                elif q == 'grabar': grab.grabar(o['dispositivo'], o['archivo'])
                elif q == 'bpm':
                    try:
                        info = json.load(open(os.path.join(o['carpeta'], 'separador.json'), encoding='utf-8'))
                        bpm = detectar_bpm(info['origen'] if info.get('origen') and os.path.exists(info['origen']) else os.path.join(o['carpeta'], info['pistas'][0]['archivo']))
                        guardar_en_ficha(o['carpeta'], bpm=bpm)
                        decir(evento='bpm', carpeta=o['carpeta'], bpm=bpm)
                    except Exception as e: decir(evento='bpm', carpeta=o['carpeta'], error=str(e))
                elif q == 'limpiar':
                    try: limpiar(sep, o['archivo'])
                    except Exception as e: decir(evento='limpiar', estado='error', archivo=o['archivo'], texto=str(e))
                elif q == 'midi':
                    try: a_midi(o['archivo'])
                    except Exception as e: decir(evento='midi', estado='error', archivo=o['archivo'], texto=str(e))
                elif q == 'piezas': piezas_bateria(sep, o['archivo'], o['salida'], bool(o.get('todo')))
                elif q == 'separar':
                    sep.separar(o['archivo'], o.get('salida') or os.path.dirname(o['archivo']),
                                coros=o.get('coros', True), bateria=o.get('bateria', True), voz_max=o.get('voz_max', False))
                else: decir(evento='error', texto='Orden desconocida: ' + str(q))
            except Exception as e:
                decir(evento='error', texto=str(e), origen=o.get('archivo') if q == 'separar' else None)


if __name__ == '__main__':
    main()
