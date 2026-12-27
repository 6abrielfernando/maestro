// studio-motor — motor nativo de Studio.
// Habla con Studio por la entrada y la salida estándar: una orden JSON por línea, un suceso JSON por línea.
//   {"cmd":"escanear","carpetas":["…"],"reintentar":true,"continuar":true}   busca los plugins instalados (VST3 y, en Mac, Audio Units), también en las carpetas dadas
//   {"cmd":"lista"}                       devuelve los plugins ya conocidos
//   {"cmd":"dispositivos"}                tarjetas de sonido disponibles y la que está en uso
//   {"cmd":"audio","tipo":"ASIO","salida":"…","entrada":"…","frecuencia":48000,"bloque":256}   elige la tarjeta (campo vacío: la predeterminada)
//   {"cmd":"panelAudio"}                  abre el panel de control del controlador (ASIO)
//   {"cmd":"cargar","id":"…"}             carga un plugin, lo conecta a la tarjeta y abre su ventana
//   {"cmd":"nota","n":60,"vel":100,"ms":600}   toca una nota en el plugin cargado
//   {"cmd":"render","segundos":1}         procesa sin tarjeta y devuelve el nivel (para pruebas)
//   {"cmd":"descargar"}  {"cmd":"salir"}
// Modo proyecto (la mezcla entera corre aquí):
//   {"cmd":"proyecto","dirAudio":"…","p":{…}}   carga el proyecto de Studio: pistas, eventos, ruteo, envíos y plugins
//   {"cmd":"play","beat":0}  {"cmd":"stop"}
//   {"cmd":"mezcla","id":"…","vol":-6,"pan":0,"mute":false,"solo":false}   cambia una pista en caliente
//   {"cmd":"editor","pista":"…","ranura":-1}    abre la ventana de un plugin (-1: el instrumento)
//   {"cmd":"parametros","pista":"…","ranura":-1,"filtro":"…","cambios":[{"i":3,"valor":0.5},{"nombre":"Mix","texto":"30 %"}]}   lee (y antes cambia) los parámetros de un plugin; valor de 0 a 1
//   {"cmd":"analizar","id":"…","ranura":-1}   manda el espectro de un canal con cada aviso de posición (-1: tras el EQ; 0 a 3: entrada de esa ranura; id vacío: nada)
//   {"cmd":"estados"}                           devuelve el estado de cada plugin, para guardarlo con el proyecto
//   {"cmd":"midi","pista":"…","on":true,"n":60,"v":100}   nota en directo al instrumento de una pista (teclado MIDI)
//   {"cmd":"entradas"}                    abre las entradas de la tarjeta y dice qué canales tiene
//   Canales de entrada de una pista: "st" (1+2), "l" (1), "r" (2), "m3" (mono, canal 3), "s3" (estéreo, canales 3+4)
//   {"cmd":"grabar","archivo":"…wav","canales":"st"}   prepara la grabación de la entrada; empieza con el siguiente play y acaba con stop
//   {"cmd":"bounce","desde":0,"hasta":16,"archivo":"…wav"}   mezcla a un archivo sin tarjeta
#include <juce_audio_utils/juce_audio_utils.h>
#include "Internos.h"
#include <iostream>
#include <thread>
using namespace juce;

static void emitir(const var& v) { std::cout << JSON::toString(v, true) << std::endl; }
static var obj(std::initializer_list<std::pair<const char*, var>> campos) { auto* o = new DynamicObject(); for (auto& c : campos) o->setProperty(c.first, c.second); return var(o); }

class VentanaPlugin : public DocumentWindow {
public:
  VentanaPlugin(const String& nombre, AudioProcessorEditor* editor, std::function<void()> alCerrar) : DocumentWindow(nombre, Colour(0xff17171d), DocumentWindow::closeButton | DocumentWindow::minimiseButton), cerrar(std::move(alCerrar)) {
    setUsingNativeTitleBar(true); setContentOwned(editor, true); setResizable(editor->isResizable(), false); centreWithSize(getWidth(), getHeight()); setVisible(true); toFront(true);
  }
  void closeButtonPressed() override { if (cerrar) cerrar(); }
private: std::function<void()> cerrar;
};

// ====================== mezclador del proyecto ======================
struct ClipAudio { std::shared_ptr<AudioBuffer<float>> datos; double ini = 0, off = 0, dur = 0, fin = 0.003, fout = 0.003; float gan = 1; int cin = 0, cout = 0; };
// Curva de un fundido. x: avance de 0 a 1. Tipos: 0 lineal, 1 lenta (exponencial), 2 rápida (logarítmica), 3 en S.
static inline double curvaFundido(int tipo, double x) { x = jlimit(0.0, 1.0, x); return tipo == 1 ? x * x : tipo == 2 ? 1.0 - (1.0 - x) * (1.0 - x) : tipo == 3 ? x * x * (3.0 - 2.0 * x) : x; }
using interno::Bicuad;
// Curva de automatización: puntos (segundos, valor) unidos por rectas
struct Curva { std::vector<std::pair<double, double>> p; bool hay() const { return ! p.empty(); }
  double en(double t) const { if (t <= p.front().first) return p.front().second; if (t >= p.back().first) return p.back().second; size_t i = 1; while (p[i].first < t) ++i; const auto& a = p[i - 1]; const auto& b = p[i]; return a.second + (b.second - a.second) * (t - a.first) / jmax(1e-9, b.first - a.first); } };
struct NotaEv { double seg; bool on; int n, v; int canal = 1, fuente = -1; };
// Una pista MIDI que alimenta a un instrumento: su canal y sus curvas de controladores
struct FuenteMidi { int canal = 1; Curva cc11, cc64, cc1, cc74, pb; int u11 = -1, u64 = -1, u1 = -1, u74 = -1, uPb = -1; };
struct Ranura { std::unique_ptr<AudioPluginInstance> plug; std::unique_ptr<interno::Fx> fx; bool on = true; String idPlugin; };
struct EnvioN { int a = -1; float gan = 0; bool pre = false; int num = 0; };
struct PistaN {
  String id, tipo; std::vector<ClipAudio> clips; std::vector<NotaEv> notas; size_t sigNota = 0;
  std::unique_ptr<AudioPluginInstance> inst; std::unique_ptr<interno::Sinte> sinte; std::unique_ptr<interno::Pads> pads; String idInst; std::vector<Ranura> ins; std::vector<EnvioN> envios;
  std::atomic<float> gan { 1 }, pan { 0 }, nivL { 0 }, nivR { 0 }; std::atomic<bool> mute { false }, solo { false }, audible { true };
  int destino = -1; AudioBuffer<float> buf; Bicuad eq[6]; float kAnt[4] = { -9, 0, 0, 0 }; bool mono = false; std::atomic<int> monA { -1 }, monB { -1 };   // monitor: canales de entrada de la tarjeta que se oyen por esta pista (monA < 0: no; monB < 0: mono)
  CriticalSection cerrojoMidi; MidiBuffer pendiente;
  Curva aVol, aPan, aEnv[4]; std::vector<FuenteMidi> fuentes; int rackDestino = -1, canalMidi = 1;
};
static float dbAGan(double db) { return db <= -60.0 ? 0.0f : (float) std::pow(10.0, db / 20.0); }

// El mezclador también es el «cabezal» que consultan los plugins: tempo, compás y posición del bloque que se está procesando.
// Sin esto, instrumentos como Kontakt no siguen el tempo del proyecto (guitarras rasgueadas, arpegiadores, retardos sincronizados).
class Mezclador : public AudioIODeviceCallback, public AudioPlayHead {
public:
  std::atomic<double> bloqueSeg { 0 }; std::atomic<bool> bloqueToca { false }; int compasDen = 4;
  Optional<PositionInfo> getPosition() const override {
    PositionInfo i; const double t = bloqueSeg.load(), negras = t * bpm / 60.0, porCompas = compas * 4.0 / jmax(1, compasDen);
    i.setBpm(bpm); i.setTimeSignature(TimeSignature { compas, compasDen }); i.setTimeInSeconds(t); i.setTimeInSamples((int64) std::llround(t * sr));
    i.setPpqPosition(negras); i.setPpqPositionOfLastBarStart(std::floor(negras / porCompas + 1e-9) * porCompas); i.setBarCount((int64) std::floor(negras / porCompas + 1e-9));
    i.setIsPlaying(bloqueToca.load()); i.setIsRecording(false); i.setIsLooping(false); return i;
  }
  std::vector<std::unique_ptr<PistaN>> pistas; std::vector<int> orden; std::atomic<float> ganMaster { 1 }, nivL { 0 }, nivR { 0 };
  double sr = 48000; int bloqueMax = 512; double bpm = 120; CriticalSection cerrojo;
  std::atomic<bool> sonando { false }; std::atomic<double> posSeg { 0 }; std::atomic<bool> callar { false };
  AudioBuffer<float> trabajo, mezcla;
  std::atomic<AudioFormatWriter::ThreadedWriter*> escritor { nullptr }; int grabA = 0, grabB = 1;   // canales de entrada que se graban (grabB < 0: mono)
  // Lo que entra mientras se graba: nivel de pico (para el vúmetro) y 100 picos por segundo (para dibujar la onda en vivo)
  std::atomic<float> entL { 0 }, entR { 0 }; AbstractFifo colaPicos { 4096 }; float picos[4096] = {}; float picoAcum = 0; int picoCuenta = 0;
  void medirEntrada(const float* izq, const float* der, int n) {
    float ml = 0, mr = 0; const int paso = jmax(1, (int) (sr / 100.0));
    for (int i = 0; i < n; ++i) { const float a = std::abs(izq[i]), b = der ? std::abs(der[i]) : a; if (a > ml) ml = a; if (b > mr) mr = b; const float m = jmax(a, b); if (m > picoAcum) picoAcum = m;
      if (++picoCuenta >= paso) { int i1, n1, i2, n2; colaPicos.prepareToWrite(1, i1, n1, i2, n2); if (n1 > 0) { picos[i1] = picoAcum; colaPicos.finishedWrite(1); } picoAcum = 0; picoCuenta = 0; } }
    if (ml > entL.load()) entL = ml; if (mr > entR.load()) entR = mr;
  }
  std::atomic<bool> metronomo { false }; int compas = 4; double clicFase = 0, clicFrec = 1000; int clicQueda = 0;

  void preparar(double frecuencia, int bloque) { sr = frecuencia; bloqueMax = jmax(64, bloque); trabajo.setSize(64, bloqueMax * 2); mezcla.setSize(2, bloqueMax * 2); for (auto& p : pistas) p->buf.setSize(2, bloqueMax * 2); }
  int indice(const String& id) const { for (int i = 0; i < (int) pistas.size(); ++i) if (pistas[(size_t) i]->id == id) return i; return -1; }
  // Qué pistas suenan según los solos: la que está en solo, lo que entra en un grupo en solo y los buses por los que sale una pista en solo
  void recalcularAudible() {
    bool hay = false; for (auto& p : pistas) hay = hay || p->solo.load();
    std::vector<bool> viva(pistas.size(), ! hay);
    if (hay) {
      for (size_t i = 0; i < pistas.size(); ++i) if (pistas[i]->solo.load()) { int k = (int) i, n = 0; while (k >= 0 && n++ < 32) { viva[(size_t) k] = true; for (auto& e : pistas[(size_t) k]->envios) if (e.a >= 0) viva[(size_t) e.a] = true; k = pistas[(size_t) k]->rackDestino >= 0 ? pistas[(size_t) k]->rackDestino : pistas[(size_t) k]->destino; } }
      for (size_t i = 0; i < pistas.size(); ++i) { int k = pistas[i]->destino, n = 0; while (k >= 0 && n++ < 32) { if (pistas[(size_t) k]->solo.load()) { viva[i] = true; break; } k = pistas[(size_t) k]->destino; } }
    }
    for (size_t i = 0; i < pistas.size(); ++i) pistas[i]->audible = viva[i];
  }
  // Orden de proceso: cada pista después de todas las que le mandan señal (salida o envío)
  void ordenar() {
    const int n = (int) pistas.size(); std::vector<int> entradas((size_t) n, 0); std::vector<std::vector<int>> sale((size_t) n);
    for (int i = 0; i < n; ++i) { auto& p = *pistas[(size_t) i]; if (p.destino >= 0) { sale[(size_t) i].push_back(p.destino); ++entradas[(size_t) p.destino]; } for (auto& e : p.envios) if (e.a >= 0) { sale[(size_t) i].push_back(e.a); ++entradas[(size_t) e.a]; } }
    orden.clear(); std::vector<int> cola; for (int i = 0; i < n; ++i) if (entradas[(size_t) i] == 0) cola.push_back(i);
    while (! cola.empty()) { int i = cola.back(); cola.pop_back(); orden.push_back(i); for (int d : sale[(size_t) i]) if (--entradas[(size_t) d] == 0) cola.push_back(d); }
    for (int i = 0; i < n; ++i) if (std::find(orden.begin(), orden.end(), i) == orden.end()) orden.push_back(i);   // ciclos: al final
  }
  void irA(double seg) { posSeg = seg; for (auto& p : pistas) { for (auto& f : p->fuentes) f.u11 = f.u64 = f.u1 = f.u74 = f.uPb = -1; p->sigNota = 0; while (p->sigNota < p->notas.size() && p->notas[p->sigNota].seg < seg) ++p->sigNota; } callar = true; }

  void procesarPlugin(AudioPluginInstance& plug, AudioBuffer<float>& buf, int n, MidiBuffer& midi) {
    const int canales = jlimit(2, trabajo.getNumChannels(), jmax(plug.getTotalNumInputChannels(), plug.getTotalNumOutputChannels()));
    AudioBuffer<float> vista(trabajo.getArrayOfWritePointers(), canales, n); vista.clear();
    vista.copyFrom(0, 0, buf, 0, 0, n); vista.copyFrom(1, 0, buf, 1, 0, n);
    plug.processBlock(vista, midi);
    buf.copyFrom(0, 0, vista, 0, 0, n); buf.copyFrom(1, 0, vista, plug.getTotalNumOutputChannels() > 1 ? 1 : 0, 0, n);
  }
  // Analizador de espectro de un canal: se copia lo que entra en una ranura, o lo que sale del EQ (anRanura -1). Lo pide la ventana abierta en Studio.
  String anId; int anRanuraPedida = -1; std::atomic<int> anPista { -1 }, anRanura { -1 }; static constexpr int AN = 4096; std::vector<float> anillo = std::vector<float>(AN * 2, 0.0f); std::atomic<int> anPos { 0 };
  void buscarAnalisis() { anRanura = anRanuraPedida; anPista = anId.isEmpty() ? -1 : indice(anId); }
  void tomar(const AudioBuffer<float>& b, int n) { const float* l = b.getReadPointer(0); const float* r = b.getReadPointer(1); int k = anPos.load(); for (int i = 0; i < n; ++i) { anillo[(size_t) k] = 0.5f * (l[i] + r[i]); if (++k >= AN * 2) k = 0; } anPos = k; }
  // Espectro en 120 bandas repartidas en octavas, de 20 Hz a 20 kHz, en dB (un tono a tope da 0)
  void espectro(Array<var>& sal) const {
    std::vector<double> re((size_t) AN), im((size_t) AN, 0.0); const int fin = anPos.load(); const double dosPi = MathConstants<double>::twoPi;
    for (int i = 0; i < AN; ++i) re[(size_t) i] = anillo[(size_t) ((fin - AN + i + AN * 2) % (AN * 2))] * (0.5 - 0.5 * std::cos(dosPi * i / AN));
    for (int i = 1, j = 0; i < AN; ++i) { int bit = AN >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) std::swap(re[(size_t) i], re[(size_t) j]); }
    for (int len = 2; len <= AN; len <<= 1) { const double cr = std::cos(dosPi / len), ci = -std::sin(dosPi / len); for (int i = 0; i < AN; i += len) { double wr = 1, wi = 0; for (int k = 0; k < len / 2; ++k) { const size_t a = (size_t) (i + k), b = a + (size_t) (len / 2); const double xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; const double t = wr * cr - wi * ci; wi = wr * ci + wi * cr; wr = t; } } }
    for (int k = 0; k < 120; ++k) { const double f0 = 20.0 * std::pow(1000.0, k / 120.0), f1 = 20.0 * std::pow(1000.0, (k + 1) / 120.0); const int a = jlimit(1, AN / 2 - 1, (int) std::floor(f0 * AN / sr)), z = jlimit(a, AN / 2 - 1, (int) std::ceil(f1 * AN / sr)); double m = 0; for (int i = a; i <= z; ++i) m = jmax(m, re[(size_t) i] * re[(size_t) i] + im[(size_t) i] * im[(size_t) i]); sal.add(roundToInt(jmax(-120.0, 10.0 * std::log10(m * 16.0 / ((double) AN * AN) + 1e-13)))); }
  }
  // Mezcla n muestras en `mezcla` (estéreo). Lo usan la tarjeta y el bounce.
  const float* const* ents = nullptr; int nEnts = 0;   // entradas de la tarjeta en este bloque (nulo en la mezcla sin tiempo real)
  const float* ent(int i) const { return ents != nullptr && i >= 0 && i < nEnts ? ents[i] : nullptr; }
  void procesar(int n) {
    mezcla.clear(0, n);
    const bool toca = sonando.load(); const double t0 = posSeg.load(), t1 = t0 + n / sr; const bool silenciar = callar.exchange(false);
    bloqueSeg = t0; bloqueToca = toca;   // lo que verán los plugins al pedir la posición
    for (auto& p : pistas) p->buf.clear(0, n);
    for (int idx : orden) {
      auto& p = *pistas[(size_t) idx]; auto& b = p.buf;
      // Monitor: la entrada de la tarjeta suena a través del canal, con sus efectos
      if (const float* a = ent(p.monA.load())) { const float* c = ent(p.monB.load()); b.addFrom(0, 0, a, n); b.addFrom(1, 0, c ? c : a, n); }
      if (toca) for (auto& c : p.clips) {
        const double a = jmax(t0, c.ini), z = jmin(t1, c.ini + c.dur); if (z <= a) continue;
        const int destino = (int) std::llround((a - t0) * sr), num = jmin(n - destino, (int) std::llround((z - a) * sr)), origen = (int) std::llround((a - c.ini + c.off) * sr);
        if (num <= 0 || origen < 0 || origen >= c.datos->getNumSamples()) continue; const int cuantas = jmin(num, c.datos->getNumSamples() - origen);
        // con microfundidos de entrada y salida, para que los cortes no chasqueen
        const double rel0 = a - c.ini; const bool borde = rel0 < c.fin || rel0 + cuantas / sr > c.dur - c.fout;
        for (int ch = 0; ch < 2; ++ch) { if (! borde) { b.addFrom(ch, destino, *c.datos, jmin(ch, c.datos->getNumChannels() - 1), origen, cuantas, c.gan); continue; }
          const float* o = c.datos->getReadPointer(jmin(ch, c.datos->getNumChannels() - 1)) + origen; float* d = b.getWritePointer(ch) + destino;
          for (int i = 0; i < cuantas; ++i) { const double r = rel0 + i / sr; const double f = curvaFundido(c.cin, r / c.fin) * curvaFundido(c.cout, (c.dur - r) / c.fout); d[i] += o[i] * c.gan * (float) f; } }
      }
      if (p.inst || p.sinte || p.pads) {
        MidiBuffer midi; if (silenciar) for (int ch = 1; ch <= 16; ++ch) { midi.addEvent(MidiMessage::allNotesOff(ch), 0); midi.addEvent(MidiMessage::allSoundOff(ch), 0); }
        { const ScopedTryLock tm(p.cerrojoMidi); if (tm.isLocked() && ! p.pendiente.isEmpty()) { midi.addEvents(p.pendiente, 0, -1, 0); p.pendiente.clear(); } }
        if (toca) for (auto& f : p.fuentes) { auto cc = [&] (const Curva& c, int& ult, int num) { if (! c.hay()) return; const int v = jlimit(0, 127, roundToInt(c.en(t0))); if (v != ult) { ult = v; midi.addEvent(MidiMessage::controllerEvent(f.canal, num, v), 0); } };
          cc(f.cc11, f.u11, 11); cc(f.cc64, f.u64, 64); cc(f.cc1, f.u1, 1); cc(f.cc74, f.u74, 74);
          if (f.pb.hay()) { const int v = jlimit(0, 16383, roundToInt(8192 + f.pb.en(t0) / 2.0 * 8191)); if (v != f.uPb) { f.uPb = v; midi.addEvent(MidiMessage::pitchWheel(f.canal, v), 0); } } }
        if (toca) while (p.sigNota < p.notas.size() && p.notas[p.sigNota].seg < t1) { auto& e = p.notas[p.sigNota++];
          if (e.on && e.fuente >= 0 && e.fuente < (int) pistas.size()) { auto& origen = *pistas[(size_t) e.fuente]; if (origen.mute.load() || ! origen.audible.load()) continue; }   // pista MIDI enmudecida
          const int pos = jlimit(0, n - 1, (int) ((e.seg - t0) * sr)); midi.addEvent(e.on ? MidiMessage::noteOn(e.canal, e.n, (uint8) jlimit(1, 127, e.v)) : MidiMessage::noteOff(e.canal, e.n), pos); }
        if (p.inst) procesarPlugin(*p.inst, b, n, midi); else if (p.pads) p.pads->procesar(b.getWritePointer(0), b.getWritePointer(1), n, midi); else p.sinte->procesar(b.getWritePointer(0), b.getWritePointer(1), n, midi);
      }
      const int analiza = anPista.load() == idx ? anRanura.load() : -2; int numR = -1;
      for (auto& r : p.ins) { if (++numR == analiza) tomar(b, n); if (! r.on) continue; if (r.plug) { MidiBuffer vacio; procesarPlugin(*r.plug, b, n, vacio); } else if (r.fx) r.fx->procesar(b.getWritePointer(0), b.getWritePointer(1), n); }
      for (auto& f : p.eq) if (f.activo) { f.procesar(b.getWritePointer(0), n, 0); f.procesar(b.getWritePointer(1), n, 1); }
      if (analiza == -1) tomar(b, n);
      // Volumen y panorama con la misma ley que el motor interno: fuente mono, potencia constante (-3 dB al centro); fuente estéreo, balance con cruce
      const bool suena = p.audible.load() && ! p.mute.load(); const bool autoOn = toca; const float g = autoOn && p.aVol.hay() ? (float) p.aVol.en(t0) : p.gan.load(), pan = autoOn && p.aPan.hay() ? (float) jlimit(-1.0, 1.0, p.aPan.en(t0)) : p.pan.load();
      float k[4]; { const double pi = MathConstants<double>::pi; if (p.mono) { const double x = (pan + 1.0) * pi / 4; k[0] = g * (float) std::cos(x); k[1] = 0; k[2] = 0; k[3] = g * (float) std::sin(x); } else if (pan <= 0) { const double x = (pan + 1.0) * pi / 2; k[0] = g; k[1] = g * (float) std::cos(x); k[2] = 0; k[3] = g * (float) std::sin(x); } else { const double x = pan * pi / 2; k[0] = g * (float) std::cos(x); k[1] = 0; k[2] = g * (float) std::sin(x); k[3] = g; } }
      if (autoOn) for (auto& e : p.envios) if (p.aEnv[e.num].hay()) e.gan = (float) p.aEnv[e.num].en(t0);
      if (suena) for (auto& e : p.envios) if (e.a >= 0 && e.pre) for (int ch = 0; ch < 2; ++ch) pistas[(size_t) e.a]->buf.addFrom(ch, 0, b, ch, 0, n, e.gan);
      { if (p.kAnt[0] < -1) for (int j = 0; j < 4; ++j) p.kAnt[j] = k[j]; float* L = b.getWritePointer(0); float* R = b.getWritePointer(1); const float inv = 1.0f / (float) n;
        for (int i = 0; i < n; ++i) { const float f = (float) (i + 1) * inv, a0 = p.kAnt[0] + (k[0] - p.kAnt[0]) * f, a1 = p.kAnt[1] + (k[1] - p.kAnt[1]) * f, a2 = p.kAnt[2] + (k[2] - p.kAnt[2]) * f, a3 = p.kAnt[3] + (k[3] - p.kAnt[3]) * f, l = L[i], r = R[i]; L[i] = a0 * l + a1 * r; R[i] = a2 * l + a3 * r; }
        for (int j = 0; j < 4; ++j) p.kAnt[j] = k[j]; }
      p.nivL = suena ? b.getMagnitude(0, 0, n) : 0.0f; p.nivR = suena ? b.getMagnitude(1, 0, n) : 0.0f;
      if (! suena) continue;
      for (auto& e : p.envios) if (e.a >= 0 && ! e.pre) for (int ch = 0; ch < 2; ++ch) pistas[(size_t) e.a]->buf.addFrom(ch, 0, b, ch, 0, n, e.gan);
      for (int ch = 0; ch < 2; ++ch) { if (p.destino >= 0) pistas[(size_t) p.destino]->buf.addFrom(ch, 0, b, ch, 0, n); else mezcla.addFrom(ch, 0, b, ch, 0, n); }
    }
    mezcla.applyGain(0, n, ganMaster.load()); nivL = mezcla.getMagnitude(0, 0, n); nivR = mezcla.getMagnitude(1, 0, n);
    if (toca && metronomo.load()) { const double negra = 60.0 / bpm; float* L = mezcla.getWritePointer(0); float* R = mezcla.getWritePointer(1);
      for (int i = 0; i < n; ++i) { const double t = t0 + i / sr, tSig = t + 1.0 / sr; const int64 k = (int64) std::floor(tSig / negra + 1e-9); if (k != (int64) std::floor(t / negra + 1e-9) || (t == 0.0 && i == 0)) { clicQueda = (int) (0.05 * sr); clicFase = 0; clicFrec = (k % jmax(1, compas)) == 0 ? 1600 : 1000; }
        if (clicQueda > 0) { const float v = 0.25f * (float) (std::sin(clicFase) * std::exp(-5.0 * (1.0 - clicQueda / (0.05 * sr)))); clicFase += 2 * MathConstants<double>::pi * clicFrec / sr; --clicQueda; L[i] += v; R[i] += v; } } }
    if (toca) posSeg = t1;
  }
  void audioDeviceIOCallbackWithContext(const float* const* entrada, int numEntradas, float* const* salida, int canales, int n, const AudioIODeviceCallbackContext&) override {
    ScopedNoDenormals sinDenormales; const ScopedTryLock tl(cerrojo);
    if (! tl.isLocked() || n > bloqueMax * 2) { for (int ch = 0; ch < canales; ++ch) if (salida[ch]) FloatVectorOperations::clear(salida[ch], n); return; }
    ents = entrada; nEnts = numEntradas;
    const bool tocaba = sonando.load(); procesar(n);
    if (tocaba) if (auto* w = escritor.load()) if (const float* izq = ent(grabA)) { const float* der = ent(grabB); const float* dos[2] = { izq, grabB >= 0 ? (der ? der : izq) : nullptr }; w->write(dos, n); medirEntrada(izq, grabB >= 0 ? (der ? der : izq) : nullptr, n); }
    ents = nullptr; nEnts = 0;
    for (int ch = 0; ch < canales; ++ch) if (salida[ch]) { if (ch < 2) FloatVectorOperations::copy(salida[ch], mezcla.getReadPointer(ch), n); else FloatVectorOperations::clear(salida[ch], n); }
  }
  void audioDeviceAboutToStart(AudioIODevice* d) override { const ScopedLock l(cerrojo); preparar(d->getCurrentSampleRate(), d->getCurrentBufferSizeSamples()); for (auto& p : pistas) { if (p->inst) p->inst->prepareToPlay(sr, bloqueMax); if (p->sinte) p->sinte->preparar(sr); if (p->pads) p->pads->preparar(sr); for (auto& r : p->ins) { if (r.plug) r.plug->prepareToPlay(sr, bloqueMax); if (r.fx) r.fx->preparar(sr, bloqueMax); } } }
  void audioDeviceStopped() override {}
};

class Motor : public JUCEApplication, private Timer {
public:
  const String getApplicationName() override { return "studio-motor"; }
  const String getApplicationVersion() override { return JUCE_APPLICATION_VERSION_STRING; }
  bool moreThanOneInstanceAllowed() override { return true; }

  void initialise(const String&) override {
    // Modo «analizar»: el motor se lanza a sí mismo para mirar UN plugin y apuntar lo que encuentra en un archivo.
    // Si ese plugin cierra el programa o lo deja colgado, solo cae este proceso; la búsqueda sigue con el siguiente.
    { const StringArray args = getCommandLineParameterArray();
      if (args.size() >= 3 && args[0] == "--analizar") { AudioPluginFormatManager fm; fm.addDefaultFormats(); XmlElement raiz("PLUGINS");
        for (auto* f : fm.getFormats()) if (f->fileMightContainThisPluginType(args[1])) { OwnedArray<PluginDescription> ds; f->findAllTypesForFile(ds, args[1]); for (auto* d : ds) raiz.addChildElement(d->createXml().release()); }
        raiz.writeTo(File(args[2])); Process::terminate(); return; } }
    formatos.addDefaultFormats(); lectores.registerBasicFormats(); latido.f = [this] { informarPos(); };
    archivoLista = File::getSpecialLocation(File::userApplicationDataDirectory).getChildFile("Studio").getChildFile("plugins.xml");
    if (auto xml = parseXML(archivoLista)) conocidos.recreateFromXml(*xml);
    std::thread([this] { std::string linea; while (std::getline(std::cin, linea)) { String s(CharPointer_UTF8(linea.c_str())); MessageManager::callAsync([this, s] { orden(s); }); } MessageManager::callAsync([this] { quit(); }); }).detach();
    StringArray fs; for (auto* f : formatos.getFormats()) fs.add(f->getName());
    emitir(obj({ { "ev", "listo" }, { "version", getApplicationVersion() }, { "formatos", fs.joinIntoString(", ") }, { "conocidos", conocidos.getNumTypes() } }));
  }
  void shutdown() override { relojEscaneo.stopTimer(); for (auto& a : analisis) if (a.proceso) a.proceso->kill(); analisis.clear(); latido.stopTimer(); cerrarGrabacion(); hiloGrab.stopThread(1000); ventanas.clear(); viejos.clear(); if (mezConectado) dispositivos.removeAudioCallback(&mez); { const ScopedLock l(mez.cerrojo); mez.pistas.clear(); mez.orden.clear(); } descargar(); }
  void systemRequestedQuit() override { quit(); }

private:
  AudioPluginFormatManager formatos; KnownPluginList conocidos; File archivoLista;
  AudioDeviceManager dispositivos; bool audioAbierto = false; AudioProcessorPlayer reproductor;
  Mezclador mez; bool mezConectado = false; AudioFormatManager lectores; std::map<String, std::unique_ptr<VentanaPlugin>> ventanas; std::map<String, AudioPluginInstance*> pluginDeVentana;
  TimeSliceThread hiloGrab { "grabacion" }; std::unique_ptr<AudioFormatWriter::ThreadedWriter> escritorGrab; String archivoGrab;
  std::map<String, std::shared_ptr<AudioBuffer<float>>> cacheAudio; std::map<String, std::unique_ptr<AudioPluginInstance>> viejos;
  struct Latido : Timer { std::function<void()> f; void timerCallback() override { if (f) f(); } } latido;
  std::unique_ptr<AudioPluginInstance> plugin; std::unique_ptr<VentanaPlugin> ventana;
  // escaneo por pasos, para no bloquear
  StringArray carpetasExtra;   // carpetas que añade el usuario a la búsqueda
  // Búsqueda de plugins: cada archivo se analiza en un proceso aparte (hasta 3 a la vez), con un tiempo máximo.
  struct Analisis { std::unique_ptr<ChildProcess> proceso; String archivo; File salida; uint32 inicio = 0; };
  std::vector<Analisis> analisis; StringArray colaEscaneo, apartados; int totalEscaneo = 0, hechosEscaneo = 0, sinGuardar = 0; Latido relojEscaneo;
  File archivoApartados() const { return archivoLista.getSiblingFile("plugins-apartados.txt"); }
  void guardarApartados() { archivoApartados().getParentDirectory().createDirectory(); archivoApartados().replaceWithText(apartados.joinIntoString("\n")); }
  int notaPendiente = -1;

  void orden(const String& texto) {
    auto v = JSON::parse(texto); auto cmd = v["cmd"].toString();
    if (cmd == "escanear") { carpetasExtra.clear(); if (auto* cs = v["carpetas"].getArray()) for (auto& c : *cs) carpetasExtra.addIfNotAlreadyThere(c.toString());
      empezarEscaneo((bool) v.getProperty("reintentar", false), (bool) v.getProperty("continuar", false)); }
    else if (cmd == "lista") lista();
    else if (cmd == "dispositivos") { abrirAudio(); informarAudio(); }
    else if (cmd == "audio") ponerAudio(v);
    else if (cmd == "entradas") { abrirEntradas(); informarEntradas(); }
    else if (cmd == "panelAudio") { abrirAudio(); if (auto* dev = dispositivos.getCurrentAudioDevice()) if (dev->hasControlPanel() && dev->showControlPanel()) { dispositivos.closeAudioDevice(); dispositivos.restartLastAudioDevice(); } informarAudio(); }
    else if (cmd == "cargar") cargar(v["id"].toString(), (bool) v.getProperty("sinAudio", false));
    else if (cmd == "nota") nota((int) v.getProperty("n", 60), (int) v.getProperty("vel", 100), (int) v.getProperty("ms", 600));
    else if (cmd == "render") render((double) v.getProperty("segundos", 1.0));
    else if (cmd == "descargar") { descargar(); emitir(obj({ { "ev", "descargado" } })); }
    else if (cmd == "proyecto") cargarProyecto(v);
    else if (cmd == "play") { conectarMezclador(); mez.irA((double) v.getProperty("beat", 0.0) * 60.0 / mez.bpm); mez.sonando = true; latido.startTimerHz(30); }
    else if (cmd == "stop") { mez.sonando = false; mez.callar = true; cerrarGrabacion(); informarPos(); }
    else if (cmd == "midi") { int i = mez.indice(v["pista"].toString()); if (i >= 0) { conectarMezclador(); int canal = 1; if (mez.pistas[(size_t) i]->rackDestino >= 0) { canal = mez.pistas[(size_t) i]->canalMidi; i = mez.pistas[(size_t) i]->rackDestino; } auto& p = *mez.pistas[(size_t) i]; const int n = jlimit(0, 127, (int) v.getProperty("n", 60)); const ScopedLock l(p.cerrojoMidi); p.pendiente.addEvent((bool) v.getProperty("on", true) ? MidiMessage::noteOn(canal, n, (uint8) jlimit(1, 127, (int) v.getProperty("v", 100))) : MidiMessage::noteOff(canal, n), 0); } }
    else if (cmd == "grabar") prepararGrabacion(v["archivo"].toString(), v["canales"].toString());
    else if (cmd == "mezcla") mezclaEnCaliente(v);
    else if (cmd == "analizar") { const ScopedLock l(mez.cerrojo); mez.anId = v["id"].toString(); mez.anRanuraPedida = (int) v.getProperty("ranura", -1); mez.buscarAnalisis(); }
    else if (cmd == "editor") abrirEditor(v["pista"].toString(), (int) v.getProperty("ranura", -1));
    else if (cmd == "estados") estados();
    else if (cmd == "parametros") parametros(v["pista"].toString(), (int) v.getProperty("ranura", -1), v["cambios"], v["filtro"].toString());
    else if (cmd == "bounce") bounce((double) v.getProperty("desde", 0.0), (double) v.getProperty("hasta", 8.0), v["archivo"].toString());
    else if (cmd == "salir") quit();
    else emitir(obj({ { "ev", "error" }, { "texto", "Orden desconocida: " + cmd } }));
  }

  // ---------- plugins ----------
  // reintentar: vuelve a probar los plugins apartados. continuar: no vacía la lista y se salta lo que ya está en ella.
  void empezarEscaneo(bool reintentar, bool continuar) {
    for (auto& a : analisis) if (a.proceso) a.proceso->kill(); analisis.clear(); colaEscaneo.clear();
    apartados.clear(); if (reintentar) archivoApartados().deleteFile(); else { apartados.addLines(archivoApartados().loadFileAsString()); apartados.removeEmptyStrings(); }
    conocidos.clearBlacklistedFiles(); archivoLista.getSiblingFile("escaneo-en-curso.txt").deleteFile();   // restos del sistema anterior de búsqueda
    if (! continuar) conocidos.clear();
    StringArray yaVistos; if (continuar) for (auto& t : conocidos.getTypes()) yaVistos.addIfNotAlreadyThere(t.fileOrIdentifier);
    StringArray nombres, todas;
    for (auto* f : formatos.getFormats()) { nombres.add(f->getName());
      FileSearchPath rutas = f->getDefaultLocationsToSearch(); for (auto& c : carpetasExtra) { const File d(c); if (File::isAbsolutePath(c) && d.isDirectory()) rutas.addIfNotAlreadyThere(d); }
      for (int i = 0; i < rutas.getNumPaths(); ++i) todas.addIfNotAlreadyThere(rutas[i].getFullPathName());
      for (auto& a : f->searchPathsForPlugins(rutas, true, false)) if (! yaVistos.contains(a)) colaEscaneo.addIfNotAlreadyThere(a); }
    totalEscaneo = colaEscaneo.size(); hechosEscaneo = 0; sinGuardar = 0;
    emitir(obj({ { "ev", "escaneo" }, { "formato", nombres.joinIntoString(" y ") }, { "carpetas", todas.joinIntoString(";") }, { "archivos", totalEscaneo } }));
    relojEscaneo.f = [this] { pasoEscaneo(); }; relojEscaneo.startTimer(40);
  }
  void falloEscaneo(const String& archivo, const String& motivo, bool apartar) {
    if (apartar) { apartados.addIfNotAlreadyThere(archivo); guardarApartados(); }
    emitir(obj({ { "ev", "plugin-fallido" }, { "archivo", archivo }, { "motivo", motivo }, { "apartado", apartar } }));
  }
  void pasoEscaneo() {
    const uint32 ahora = Time::getMillisecondCounter();
    for (int i = (int) analisis.size(); --i >= 0;) { auto& a = analisis[(size_t) i]; const bool vivo = a.proceso->isRunning();
      if (vivo && ahora - a.inicio < 120000) continue;
      if (vivo) { a.proceso->kill(); falloEscaneo(a.archivo, String::fromUTF8("tard\xc3\xb3 m\xc3\xa1s de dos minutos"), true); }
      else if (! a.salida.existsAsFile()) falloEscaneo(a.archivo, String::fromUTF8("cerr\xc3\xb3 el analizador"), true);
      else { int n = 0; if (auto xml = parseXML(a.salida)) for (auto* e : xml->getChildIterator()) { PluginDescription d; if (d.loadFromXml(*e)) { conocidos.addType(d); ++n; } }
        if (n > 0) ++sinGuardar; else if (a.archivo.endsWithIgnoreCase(".vst3")) falloEscaneo(a.archivo, String::fromUTF8("no se pudo cargar (licencia, dependencias o plugin de otro programa)"), false); }
      a.salida.deleteFile(); ++hechosEscaneo; analisis.erase(analisis.begin() + i); }
    if (sinGuardar >= 8) { guardarLista(); sinGuardar = 0; }
    while (analisis.size() < 3 && colaEscaneo.size() > 0) { const String archivo = colaEscaneo[0]; colaEscaneo.remove(0);
      if (apartados.contains(archivo)) { ++hechosEscaneo; emitir(obj({ { "ev", "plugin-fallido" }, { "archivo", archivo }, { "motivo", String::fromUTF8("apartado en una b\xc3\xbasqueda anterior") }, { "apartado", true } })); continue; }
      Analisis a; a.archivo = archivo; a.salida = File::createTempFile(".xml"); a.inicio = ahora; a.proceso = std::make_unique<ChildProcess>();
      emitir(obj({ { "ev", "escaneando" }, { "archivo", File::createFileWithoutCheckingPath(archivo).getFileName() }, { "progreso", totalEscaneo > 0 ? (double) hechosEscaneo / totalEscaneo : 0.0 } }));
      if (a.proceso->start(StringArray { File::getSpecialLocation(File::currentExecutableFile).getFullPathName(), "--analizar", archivo, a.salida.getFullPathName() }, 0)) analisis.push_back(std::move(a));
      else { ++hechosEscaneo; falloEscaneo(archivo, "no se pudo lanzar el analizador", false); } }
    if (analisis.empty() && colaEscaneo.isEmpty()) { relojEscaneo.stopTimer(); guardarLista(); emitir(obj({ { "ev", "escaneo-fin" }, { "plugins", conocidos.getNumTypes() } })); lista(); }
  }
  void guardarLista() { archivoLista.getParentDirectory().createDirectory(); if (auto xml = conocidos.createXml()) xml->writeTo(archivoLista); }
  void lista() {
    Array<var> l;
    for (auto& d : conocidos.getTypes()) l.add(obj({ { "id", d.createIdentifierString() }, { "nombre", d.name }, { "fabricante", d.manufacturerName }, { "formato", d.pluginFormatName }, { "instrumento", d.isInstrument }, { "categoria", d.category }, { "version", d.version } }));
    emitir(obj({ { "ev", "lista" }, { "plugins", l } }));
  }
  void cargar(const String& id, bool sinAudio) {
    descargar();
    auto d = conocidos.getTypeForIdentifierString(id);
    if (! d) { emitir(obj({ { "ev", "error" }, { "texto", "No conozco ese plugin. Escanea antes." } })); return; }
    double sr = 48000; int bloque = 512;
    if (! sinAudio) { abrirAudio(); if (auto* dev = dispositivos.getCurrentAudioDevice()) { sr = dev->getCurrentSampleRate(); bloque = dev->getCurrentBufferSizeSamples(); } }
    String error; plugin = formatos.createPluginInstance(*d, sr, bloque, error);
    if (! plugin) { emitir(obj({ { "ev", "error" }, { "texto", "No se pudo cargar " + d->name + ": " + error } })); return; }
    bool conEditor = false;
    if (! sinAudio) {
      reproductor.setProcessor(plugin.get()); dispositivos.addAudioCallback(&reproductor);
      if (plugin->hasEditor()) if (auto* ed = plugin->createEditorIfNeeded()) { conEditor = true; ventana = std::make_unique<VentanaPlugin>(d->name, ed, [this] { ventana.reset(); emitir(obj({ { "ev", "ventana-cerrada" } })); }); }
    }
    emitir(obj({ { "ev", "cargado" }, { "nombre", d->name }, { "entradas", plugin->getTotalNumInputChannels() }, { "salidas", plugin->getTotalNumOutputChannels() }, { "latencia", plugin->getLatencySamples() }, { "parametros", plugin->getParameters().size() }, { "ventana", conEditor }, { "frecuencia", sr }, { "bloque", bloque } }));
  }
  void descargar() { stopTimer(); ventana.reset(); dispositivos.removeAudioCallback(&reproductor); reproductor.setProcessor(nullptr); plugin.reset(); }
  void nota(int n, int vel, int ms) {
    if (! plugin) { emitir(obj({ { "ev", "error" }, { "texto", "No hay ningún plugin cargado." } })); return; }
    reproductor.getMidiMessageCollector().addMessageToQueue(MidiMessage::noteOn(1, n, (uint8) jlimit(1, 127, vel)).withTimeStamp(Time::getMillisecondCounterHiRes() * 0.001));
    notaPendiente = n; startTimer(jmax(20, ms));
  }
  void timerCallback() override { stopTimer(); if (notaPendiente >= 0) reproductor.getMidiMessageCollector().addMessageToQueue(MidiMessage::noteOff(1, notaPendiente).withTimeStamp(Time::getMillisecondCounterHiRes() * 0.001)); notaPendiente = -1; }
  // Procesa el plugin sin tarjeta: una nota La4 y mide el nivel. Para comprobar que el plugin funciona de verdad.
  void render(double segundos) {
    if (! plugin) { emitir(obj({ { "ev", "error" }, { "texto", "No hay ningún plugin cargado." } })); return; }
    const double sr = 48000; const int bloque = 512, canales = jmax(2, plugin->getTotalNumInputChannels(), plugin->getTotalNumOutputChannels());
    plugin->setNonRealtime(true); plugin->prepareToPlay(sr, bloque);
    AudioBuffer<float> buf(canales, bloque); double suma = 0; int64 n = 0; float pico = 0; int bloques = (int) (segundos * sr / bloque);
    for (int b = 0; b < bloques; ++b) {
      buf.clear(); MidiBuffer midi; if (b == 0) midi.addEvent(MidiMessage::noteOn(1, 69, (uint8) 100), 0); if (b == bloques - 2) midi.addEvent(MidiMessage::noteOff(1, 69), 0);
      plugin->processBlock(buf, midi);
      for (int i = 0; i < bloque; ++i) { float v = buf.getSample(0, i); suma += v * v; ++n; pico = jmax(pico, std::abs(v)); }
    }
    plugin->releaseResources(); plugin->setNonRealtime(false);
    emitir(obj({ { "ev", "render" }, { "rms", std::sqrt(suma / (double) jmax((int64) 1, n)) }, { "pico", pico }, { "bloques", bloques } }));
  }

  // ---------- modo proyecto ----------
  void conectarMezclador() { if (mezConectado) return; abrirAudio(); if (dispositivos.getCurrentAudioDevice() == nullptr) return; dispositivos.addAudioCallback(&mez); mezConectado = true; }
  // Si la pista ya tenía ese mismo plugin en esa ranura, se conserva tal cual (con sus ajustes y su ventana)
  std::unique_ptr<AudioPluginInstance> crearPlugin(const String& clave, const String& id, const String& estado, double sr, int bloque, StringArray& fallos) {
    auto v = viejos.find(clave + "|" + id); if (v != viejos.end() && v->second) { auto p = std::move(v->second); viejos.erase(v); p->setPlayHead(&mez); return p; }
    auto d = conocidos.getTypeForIdentifierString(id); if (! d) { fallos.add("Plugin no encontrado: " + id); return {}; }
    String error; auto p = formatos.createPluginInstance(*d, sr, bloque, error); if (! p) { fallos.add(d->name + ": " + error); return {}; }
    p->setPlayHead(&mez); p->prepareToPlay(sr, bloque); if (estado.isNotEmpty()) { MemoryBlock mb; if (mb.fromBase64Encoding(estado)) p->setStateInformation(mb.getData(), (int) mb.getSize()); }
    return p;
  }
  bool leerAudio(const File& f, double sr, AudioBuffer<float>& destino) {
    std::unique_ptr<AudioFormatReader> r(lectores.createReaderFor(f)); if (! r) return false;
    AudioBuffer<float> crudo((int) jmin((unsigned int) 2, r->numChannels), (int) r->lengthInSamples); r->read(&crudo, 0, (int) r->lengthInSamples, 0, true, true);
    if (std::abs(r->sampleRate - sr) < 0.5) { destino = std::move(crudo); return true; }
    const double razon = r->sampleRate / sr; const int n = (int) (crudo.getNumSamples() / razon); destino.setSize(crudo.getNumChannels(), n);
    for (int ch = 0; ch < crudo.getNumChannels(); ++ch) { LagrangeInterpolator li; li.process(razon, crudo.getReadPointer(ch), destino.getWritePointer(ch), n, crudo.getNumSamples(), 0); }
    return true;
  }
  void cargarProyecto(const var& v) {
    conectarMezclador(); if (auto* dev = dispositivos.getCurrentAudioDevice()) { mez.sr = dev->getCurrentSampleRate(); mez.bloqueMax = dev->getCurrentBufferSizeSamples(); }
    const double sr = mez.sr; const int bloque = mez.bloqueMax; const var p = v["p"]; const File dirAudio(v["dirAudio"].toString()); const double bpm = jmax(20.0, (double) p.getProperty("bpm", 120.0)), seg = 60.0 / bpm;
    std::vector<std::unique_ptr<PistaN>> nuevas; StringArray fallos; bool hayMonitor = false;
    { std::vector<std::unique_ptr<PistaN>> antiguas; { const ScopedLock l(mez.cerrojo); mez.sonando = false; antiguas = std::move(mez.pistas); mez.pistas.clear(); mez.orden.clear(); }
      viejos.clear(); for (auto& a : antiguas) { if (a->inst) viejos[a->id + "|-1|" + a->idInst] = std::move(a->inst); for (int r = 0; r < (int) a->ins.size(); ++r) if (a->ins[(size_t) r].plug) viejos[a->id + "|" + String(r) + "|" + a->ins[(size_t) r].idPlugin] = std::move(a->ins[(size_t) r].plug); } }
    if (auto* lista = p["pistas"].getArray()) for (auto& t : *lista) {
      const String tipo = t["tipo"].toString(); if (tipo == "carpeta") continue;
      auto n = std::make_unique<PistaN>(); n->id = t["id"].toString(); n->tipo = tipo; n->gan = dbAGan((double) t.getProperty("vol", 0.0)); n->pan = (float) (double) t.getProperty("pan", 0.0); n->mute = (bool) t.getProperty("mute", false); n->solo = (bool) t.getProperty("solo", false);
      bool todoMono = tipo == "audio";
      if (auto* clips = t["clips"].getArray()) for (auto& c : *clips) {
        if ((bool) c.getProperty("mute", false)) continue;
        if (tipo == "audio") {
          const String archivo = c.getProperty("archivoMotor", c["archivo"]).toString(); if (archivo.isEmpty()) continue;
          const File f = File::isAbsolutePath(archivo) ? File(archivo) : dirAudio.getChildFile(archivo); const String clave = f.getFullPathName() + "|" + String(f.getLastModificationTime().toMilliseconds()) + "|" + String(sr);
          if (cacheAudio.find(clave) == cacheAudio.end()) { auto b = std::make_shared<AudioBuffer<float>>(); if (! leerAudio(f, sr, *b)) { fallos.add("No se pudo leer " + archivo); continue; } cacheAudio[clave] = b; }
          ClipAudio ca; ca.datos = cacheAudio[clave]; if (ca.datos->getNumChannels() > 1) todoMono = false; ca.ini = (double) c.getProperty("ini", 0.0) * seg; ca.off = (double) c.getProperty("off", 0.0); ca.fin = jmax(0.003, (double) c.getProperty("fin", 0.0)); ca.fout = jmax(0.003, (double) c.getProperty("fout", 0.0)); ca.cin = (int) c.getProperty("cin", 0); ca.cout = (int) c.getProperty("cout", 0); ca.dur = (double) c.getProperty("dur", 0.0); ca.gan = dbAGan((double) c.getProperty("gan", 0.0)); n->clips.push_back(std::move(ca));
        } else if (tipo == "inst") {
          const double ini = (double) c.getProperty("ini", 0.0), len = (double) c.getProperty("len", 4.0);
          if (auto* notas = c["notas"].getArray()) for (auto& q : *notas) { const double a = (double) q["t"], d = jmin((double) q["d"], len - a); if (a < 0 || a >= len) continue; n->notas.push_back({ (ini + a) * seg, true, (int) q["n"], (int) q.getProperty("v", 100), 1, -1 }); n->notas.push_back({ (ini + a + d) * seg - 0.002, false, (int) q["n"], 0, 1, -1 }); }
        }
      }
      std::sort(n->notas.begin(), n->notas.end(), [] (const NotaEv& a, const NotaEv& b) { return a.seg < b.seg || (a.seg == b.seg && ! a.on && b.on); });
      n->mono = todoMono && ! n->clips.empty(); ponerEq(*n, t["eq"], sr);
      if ((bool) t.getProperty("monitor", false) && tipo == "audio") { int a, b; canalesDe(t["entrada"].toString(), a, b); n->monB = b; n->monA = a; hayMonitor = true; }
      if (t["auto"].isObject()) if (auto* au = t["auto"].getDynamicObject()) for (auto& par : au->getProperties()) {
        if (! (bool) par.value.getProperty("leer", false)) continue; auto* pts = par.value["puntos"].getArray(); if (! pts || pts->isEmpty()) continue;
        if (n->fuentes.empty()) n->fuentes.push_back({});
        const String k = par.name.toString(); auto& fm = n->fuentes[0]; Curva* c = k == "vol" ? &n->aVol : k == "pan" ? &n->aPan : k == "cc11" ? &fm.cc11 : k == "cc64" ? &fm.cc64 : k == "cc1" ? &fm.cc1 : k == "cc74" ? &fm.cc74 : k == "pb" ? &fm.pb : k.startsWith("env") ? &n->aEnv[jlimit(0, 3, k.substring(3).getIntValue())] : nullptr; if (! c) continue;
        const bool enDb = k == "vol" || k.startsWith("env"); for (auto& q : *pts) c->p.push_back({ (double) q["t"] * seg, enDb ? (double) dbAGan((double) q["v"]) : (double) q["v"] }); std::sort(c->p.begin(), c->p.end()); }
      n->canalMidi = jlimit(1, 16, (int) t.getProperty("canal", 1));
      if ((tipo == "inst" || tipo == "rack") && t["vsti"].isObject()) { n->idInst = t["vsti"]["id"].toString(); n->inst = crearPlugin(n->id + "|-1", n->idInst, t["vsti"]["estado"].toString(), sr, bloque, fallos); }
      else if (tipo == "inst" && t["rack"].toString().isEmpty() && t["pads"].isArray()) {
        // Instrumento Pads: cada pad trae su muestra ya procesada por Studio
        n->pads = std::make_unique<interno::Pads>(); n->pads->preparar(sr);
        auto muestra = [&](const String& archivo) -> std::shared_ptr<AudioBuffer<float>> { if (archivo.isEmpty()) return nullptr; const File f = File::isAbsolutePath(archivo) ? File(archivo) : dirAudio.getChildFile(archivo); const String clave = f.getFullPathName() + "|" + String(f.getLastModificationTime().toMilliseconds()) + "|" + String(sr);
          if (cacheAudio.find(clave) == cacheAudio.end()) { auto b = std::make_shared<AudioBuffer<float>>(); if (! leerAudio(f, sr, *b)) { fallos.add("No se pudo leer " + archivo); return nullptr; } cacheAudio[clave] = b; } return cacheAudio[clave]; };
        for (auto& q : *t["pads"].getArray()) { const int i = (int) q.getProperty("i", -1); if (i < 0 || i > 15) continue; auto& pd = n->pads->pad[i];
          if (auto* l = q["capas"].getArray()) for (auto& c : *l) if (auto b = muestra(c["archivo"].toString())) pd.capas.push_back({ b, dbAGan((double) c.getProperty("gan", 0.0)), jlimit(1, 127, (int) c.getProperty("hasta", 127)) });
          if (pd.capas.empty()) if (auto b = muestra(q["archivo"].toString())) pd.capas.push_back({ b, 1.0f, 127 });
          pd.sens = (float) jlimit(0.0, 3.0, (double) q.getProperty("sens", 1.0)); pd.gan = dbAGan((double) q.getProperty("gan", 0.0)); pd.pan = (float) jlimit(-1.0, 1.0, (double) q.getProperty("pan", 0.0)); pd.paso = std::pow(2.0, jlimit(-24.0, 24.0, (double) q.getProperty("tono", 0.0)) / 12.0); pd.grupo = (int) q.getProperty("grupo", 0); pd.mantener = (bool) q.getProperty("mantener", false); }
      }
      else if (tipo == "inst" && t["rack"].toString().isEmpty()) { n->sinte = std::make_unique<interno::Sinte>(); n->sinte->p = interno::presetDe(t["inst"].toString()); n->sinte->preparar(sr); }
      if (n->sinte) { n->mono = true; if (auto* insM = t["inserts"].getArray()) for (auto& i : *insM) if (i.isObject() && (bool) i.getProperty("on", true) && (i["tipo"].toString() == "reverb" || i["tipo"].toString() == "comp" || i["tipo"].toString() == "vst")) n->mono = false; }   // el sinte interno es mono, como en el motor interno
      if (auto* ins = t["inserts"].getArray()) for (auto& i : *ins) { Ranura r; const int numR = (int) n->ins.size(); if (i.isObject() && i["tipo"].toString() == "vst") { r.idPlugin = i["id"].toString(); r.on = (bool) i.getProperty("on", true); r.plug = crearPlugin(n->id + "|" + String(numR), r.idPlugin, i["estado"].toString(), sr, bloque, fallos); }
        else if (i.isObject() && interno::Fx::conocido(i["tipo"].toString())) { r.on = (bool) i.getProperty("on", true); r.fx = std::make_unique<interno::Fx>(); r.fx->tipo = i["tipo"].toString(); r.fx->preparar(sr, bloque); r.fx->poner(i["p"], bpm); } n->ins.push_back(std::move(r)); }
      nuevas.push_back(std::move(n));
    }
    auto indice = [&] (const String& id) { for (int i = 0; i < (int) nuevas.size(); ++i) if (nuevas[(size_t) i]->id == id) return i; return -1; };
    // Pistas MIDI enviadas a un instrumento del rack: sus notas y controladores pasan a ese instrumento, por su canal
    if (auto* lista = p["pistas"].getArray()) for (auto& t : *lista) { const int i = indice(t["id"].toString()), r = t["rack"].toString().isNotEmpty() ? indice(t["rack"].toString()) : -1; if (i < 0) continue; auto& o = *nuevas[(size_t) i];
      if (r >= 0 && r != i && nuevas[(size_t) r]->tipo == "rack") { auto& d = *nuevas[(size_t) r]; o.rackDestino = r; for (auto e : o.notas) { e.canal = o.canalMidi; e.fuente = i; d.notas.push_back(e); } o.notas.clear(); FuenteMidi f = o.fuentes.empty() ? FuenteMidi() : o.fuentes[0]; f.canal = o.canalMidi; d.fuentes.push_back(std::move(f)); o.fuentes.clear(); }
      else if (o.tipo != "rack") for (auto& e : o.notas) e.fuente = i; }
    for (auto& q : nuevas) std::sort(q->notas.begin(), q->notas.end(), [] (const NotaEv& a, const NotaEv& b) { return a.seg < b.seg || (a.seg == b.seg && ! a.on && b.on); });
    if (auto* lista = p["pistas"].getArray()) for (auto& t : *lista) { const int i = indice(t["id"].toString()); if (i < 0) continue; nuevas[(size_t) i]->destino = indice(t["out"].toString());
      if (auto* envs = t["envios"].getArray()) { int num = -1; for (auto& e : *envs) { ++num; if (e.isObject() && (bool) e.getProperty("on", true)) { const int a = indice(e["a"].toString()); if (a >= 0 && a != i) nuevas[(size_t) i]->envios.push_back({ a, dbAGan((double) e.getProperty("nivel", -6.0)), (bool) e.getProperty("pre", false), jlimit(0, 3, num) }); } } } }
    { const ScopedLock l(mez.cerrojo); mez.sonando = false; mez.pistas = std::move(nuevas); mez.bpm = bpm; mez.metronomo = (bool) p.getProperty("metronomo", false); if (auto* cp = p["compas"].getArray()) { mez.compas = jmax(1, (int) (*cp)[0]); if (cp->size() > 1) mez.compasDen = jlimit(1, 32, (int) (*cp)[1]); } mez.ganMaster = dbAGan((double) p["master"].getProperty("vol", 0.0)); mez.preparar(sr, bloque); mez.ordenar(); mez.recalcularAudible(); mez.buscarAnalisis(); mez.irA(0); }
    // Se cierran las ventanas de los plugins que ya no existen, antes de destruirlos
    for (auto it = ventanas.begin(); it != ventanas.end();) { const String pista = it->first.upToLastOccurrenceOf("/", false, false); const int ranura = it->first.fromLastOccurrenceOf("/", false, false).getIntValue(); if (pluginDe(pista, ranura) != pluginDeVentana[it->first]) { pluginDeVentana.erase(it->first); it = ventanas.erase(it); } else ++it; }
    viejos.clear();
    int plugins = 0; for (auto& q : mez.pistas) { if (q->inst) ++plugins; for (auto& r : q->ins) if (r.plug) ++plugins; }
    if (hayMonitor && ! abrirEntradas()) emitir(obj({ { "ev", "aviso" }, { "texto", "No se pudo abrir la entrada de audio para el monitor." } }));
    emitir(obj({ { "ev", "proyecto" }, { "pistas", (int) mez.pistas.size() }, { "plugins", plugins }, { "frecuencia", sr }, { "bloque", bloque }, { "fallos", fallos.joinIntoString(" · ") } }));
  }
  static void ponerEq(PistaN& n, const var& eq, double sr) {
    const bool on = (bool) eq.getProperty("on", true); auto* bandas = eq["bandas"].getArray();
    for (int i = 0; i < 6; ++i) { auto& f = n.eq[i]; if (! bandas || i >= bandas->size() || ! on || ! (bool) (*bandas)[i].getProperty("on", true)) { f.activo = false; continue; }
      const var& b = (*bandas)[i]; const String tipo = b["tipo"].toString(); const double g = (double) b.getProperty("g", 0.0);
      if ((tipo == "peaking" || tipo == "lowshelf" || tipo == "highshelf") && std::abs(g) < 0.01) { f.activo = false; continue; }
      f.poner(tipo, (double) b.getProperty("f", 1000.0), g, (double) b.getProperty("q", 1.0), sr); } }
  void mezclaEnCaliente(const var& v) {
    const String id = v["id"].toString();
    if (id == "master") { if (v.hasProperty("vol")) mez.ganMaster = dbAGan((double) v["vol"]); if (v.hasProperty("metronomo")) mez.metronomo = (bool) v["metronomo"]; return; }
    const int i = mez.indice(id); if (i < 0) return; auto& p = *mez.pistas[(size_t) i];
    if (v.hasProperty("vol")) p.gan = dbAGan((double) v["vol"]); if (v.hasProperty("pan")) p.pan = (float) (double) v["pan"];
    if (v.hasProperty("mute")) p.mute = (bool) v["mute"]; if (v.hasProperty("solo")) { p.solo = (bool) v["solo"]; mez.recalcularAudible(); }
    if (v.hasProperty("eq")) { const ScopedLock l(mez.cerrojo); ponerEq(p, v["eq"], mez.sr); }
    if (v.hasProperty("metronomo")) mez.metronomo = (bool) v["metronomo"];
    if (v.hasProperty("monitor")) { const bool on = (bool) v["monitor"]; const String en = v["entrada"].toString(); if (on && ! abrirEntradas()) { emitir(obj({ { "ev", "error" }, { "texto", "No se pudo abrir la entrada de audio de la tarjeta." } })); return; } int a, b; canalesDe(en, a, b); p.monB = b; p.monA = on ? a : -1; return; }
    if (v.hasProperty("ranura") && v["fx"].isObject()) { const int r = (int) v["ranura"]; if (r >= 0 && r < (int) p.ins.size() && p.ins[(size_t) r].fx && p.ins[(size_t) r].fx->tipo == v["fx"]["tipo"].toString()) { const ScopedLock l(mez.cerrojo); p.ins[(size_t) r].fx->poner(v["fx"]["p"], mez.bpm); p.ins[(size_t) r].on = (bool) v["fx"].getProperty("on", true); } return; }
    if (v.hasProperty("ranura") && v.hasProperty("on")) { const int r = (int) v["ranura"]; if (r >= 0 && r < (int) p.ins.size()) p.ins[(size_t) r].on = (bool) v["on"]; }
  }
  AudioPluginInstance* pluginDe(const String& pista, int ranura) { const int i = mez.indice(pista); if (i < 0) return nullptr; auto& p = *mez.pistas[(size_t) i]; if (ranura < 0) return p.inst.get(); return ranura < (int) p.ins.size() ? p.ins[(size_t) ranura].plug.get() : nullptr; }
  void abrirEditor(const String& pista, int ranura) {
    auto* plug = pluginDe(pista, ranura); if (! plug) { emitir(obj({ { "ev", "error" }, { "texto", "Ese plugin no está cargado en el motor." } })); return; }
    const String clave = pista + "/" + String(ranura); if (ventanas.count(clave)) { ventanas[clave]->toFront(true); return; }
    auto* ed = plug->hasEditor() ? plug->createEditorIfNeeded() : nullptr; if (! ed) ed = new GenericAudioProcessorEditor(*plug);
    pluginDeVentana[clave] = plug; ventanas[clave] = std::make_unique<VentanaPlugin>(plug->getName(), ed, [this, clave] { MessageManager::callAsync([this, clave] { ventanas.erase(clave); pluginDeVentana.erase(clave); }); });
  }
  // Parámetros de un plugin: primero aplica los cambios pedidos y después informa de cómo quedan. Así el asistente de Studio puede manejar cualquier VST.
  void parametros(const String& pista, int ranura, const var& cambios, const String& filtro) {
    auto* plug = pluginDe(pista, ranura); if (! plug) { emitir(obj({ { "ev", "parametros" }, { "pista", pista }, { "ranura", ranura }, { "error", String::fromUTF8("Ese plugin no est\xc3\xa1 cargado en el motor.") } })); return; }
    auto& ps = plug->getParameters(); StringArray fallos; Array<var> tocados;
    if (auto* cs = cambios.getArray()) for (auto& c : *cs) {
      AudioProcessorParameter* q = nullptr; int cual = -1;
      if (c.hasProperty("i")) { cual = (int) c["i"]; if (cual >= 0 && cual < ps.size()) q = ps[cual]; }
      else { const String n = c["nombre"].toString().trim(); if (n.isNotEmpty()) { for (int i = 0; i < ps.size() && ! q; ++i) if (ps[i]->getName(128).equalsIgnoreCase(n)) { q = ps[i]; cual = i; } for (int i = 0; i < ps.size() && ! q; ++i) if (ps[i]->getName(128).containsIgnoreCase(n)) { q = ps[i]; cual = i; } } }
      if (! q) { fallos.add(String::fromUTF8("No existe el par\xc3\xa1metro ") + (c.hasProperty("i") ? String((int) c["i"]) : c["nombre"].toString())); continue; }
      const float val = jlimit(0.0f, 1.0f, c.hasProperty("texto") ? q->getValueForText(c["texto"].toString()) : (float) (double) c.getProperty("valor", 0.0));
      q->beginChangeGesture(); q->setValueNotifyingHost(val); q->endChangeGesture(); tocados.add(cual);
    }
    Array<var> l; int total = 0;
    for (int i = 0; i < ps.size(); ++i) { auto* q = ps[i]; const String n = q->getName(128); if (n.isEmpty()) continue; if (filtro.isNotEmpty() && ! n.containsIgnoreCase(filtro) && ! tocados.contains(i)) continue; ++total; if (l.size() >= 300) continue;
      l.add(obj({ { "i", i }, { "nombre", n }, { "valor", q->getValue() }, { "texto", q->getText(q->getValue(), 64) }, { "unidad", q->getLabel() }, { "pasos", q->isDiscrete() ? q->getNumSteps() : 0 } })); }
    emitir(obj({ { "ev", "parametros" }, { "pista", pista }, { "ranura", ranura }, { "plugin", plug->getName() }, { "total", total }, { "lista", l }, { "tocados", tocados }, { "fallos", fallos.joinIntoString("; ") } }));
  }
  void estados() {
    Array<var> l;
    for (auto& p : mez.pistas) { auto uno = [&] (AudioPluginInstance* plug, int ranura) { if (! plug) return; MemoryBlock mb; plug->getStateInformation(mb); l.add(obj({ { "pista", p->id }, { "ranura", ranura }, { "estado", mb.toBase64Encoding() } })); }; uno(p->inst.get(), -1); for (int r = 0; r < (int) p->ins.size(); ++r) uno(p->ins[(size_t) r].plug.get(), r); }
    emitir(obj({ { "ev", "estados" }, { "plugins", l } }));
  }
  void informarPos() {
    auto* niv = new DynamicObject(); for (auto& p : mez.pistas) { Array<var> par; par.add(p->nivL.load()); par.add(p->nivR.load()); niv->setProperty(p->id, par); }
    Array<var> m; m.add(mez.nivL.load()); m.add(mez.nivR.load()); niv->setProperty("master", m);
    auto* fxs = new DynamicObject(); for (auto& p : mez.pistas) for (int r = 0; r < (int) p->ins.size(); ++r) if (auto* f = p->ins[(size_t) r].fx.get()) if (f->tipo == "comp") { Array<var> d; d.add(f->red.load()); d.add(f->nivE.load()); d.add(f->nivS.load()); fxs->setProperty(p->id + "/" + String(r), d); }
      else if (f->tipo == "dineq") { Array<var> d; d.add(0); d.add(f->nivE.load()); d.add(f->nivS.load()); for (auto& x : f->din.b) { d.add(roundToInt(x.red.load() * 10) / 10.0); d.add(roundToInt(x.nivel.load() * 10) / 10.0); } fxs->setProperty(p->id + "/" + String(r), d); }
    auto* ev = new DynamicObject(); ev->setProperty("ev", "pos"); ev->setProperty("beat", mez.posSeg.load() * mez.bpm / 60.0); ev->setProperty("sonando", mez.sonando.load()); ev->setProperty("niveles", var(niv)); ev->setProperty("fx", var(fxs));
    if (mez.anPista.load() >= 0 && mez.sonando.load()) { Array<var> es; mez.espectro(es); ev->setProperty("espectro", es); ev->setProperty("espectroDe", mez.anId + "/" + String(mez.anRanuraPedida)); }
    if (escritorGrab) { Array<var> en; en.add(mez.entL.exchange(0)); en.add(mez.entR.exchange(0)); ev->setProperty("entrada", en);
      Array<var> pc; int i1, n1, i2, n2; const int hay = mez.colaPicos.getNumReady(); mez.colaPicos.prepareToRead(hay, i1, n1, i2, n2); for (int i = 0; i < n1; ++i) pc.add(mez.picos[i1 + i]); for (int i = 0; i < n2; ++i) pc.add(mez.picos[i2 + i]); mez.colaPicos.finishedRead(n1 + n2); ev->setProperty("picos", pc); }
    emitir(var(ev));
    if (! mez.sonando.load()) latido.stopTimer();
  }
  // Mezcla a un archivo WAV sin pasar por la tarjeta (para exportar y para las pruebas)
  void bounce(double desde, double hasta, const String& archivo) {
    const ScopedLock l(mez.cerrojo); const int bloque = mez.bloqueMax; const double sr = mez.sr; File f(archivo); f.deleteFile();
    std::unique_ptr<AudioFormatWriter> w; if (archivo.isNotEmpty()) if (auto salida = std::unique_ptr<FileOutputStream>(f.createOutputStream())) { WavAudioFormat wav; w.reset(wav.createWriterFor(salida.get(), sr, 2, 24, {}, 0)); if (w) salida.release(); }
    for (auto& p : mez.pistas) { if (p->inst) p->inst->setNonRealtime(true); for (auto& r : p->ins) if (r.plug) r.plug->setNonRealtime(true); }
    const bool clic = mez.metronomo.exchange(false); mez.irA(desde * 60.0 / mez.bpm); mez.sonando = true; const int64 total = (int64) ((hasta - desde) * 60.0 / mez.bpm * sr); double suma = 0; float pico = 0;
    for (int64 hecho = 0; hecho < total; hecho += bloque) { const int n = (int) jmin((int64) bloque, total - hecho); mez.procesar(n); if (w) w->writeFromAudioSampleBuffer(mez.mezcla, 0, n); for (int i = 0; i < n; ++i) { const float x = mez.mezcla.getSample(0, i); suma += x * x; pico = jmax(pico, std::abs(x)); } }
    mez.sonando = false; mez.callar = true; mez.metronomo = clic; w.reset();
    for (auto& p : mez.pistas) { if (p->inst) p->inst->setNonRealtime(false); for (auto& r : p->ins) if (r.plug) r.plug->setNonRealtime(false); }
    emitir(obj({ { "ev", "bounce" }, { "archivo", archivo }, { "segundos", total / sr }, { "rms", std::sqrt(suma / (double) jmax((int64) 1, total)) }, { "pico", pico } }));
  }

  // ---------- grabación de la entrada ----------
  static void canalesDe(const String& en, int& a, int& b) {
    if (en == "l") { a = 0; b = -1; } else if (en == "r") { a = 1; b = -1; }
    else if (en.length() > 1 && (en[0] == 'm' || en[0] == 's')) { a = jmax(1, en.substring(1).getIntValue()) - 1; b = en[0] == 's' ? a + 1 : -1; }
    else { a = 0; b = 1; }
  }
  // Abre todos los canales de entrada de la tarjeta. Cada pista elige después cuáles usa.
  bool abrirEntradas() {
    conectarMezclador(); auto* dev = dispositivos.getCurrentAudioDevice(); if (! dev) return false; if (dev->getActiveInputChannels().countNumberOfSetBits() > 0) return true;
    auto cfg = dispositivos.getAudioDeviceSetup();
    if (auto* tipo = dispositivos.getCurrentDeviceTypeObject()) {
      auto nombres = tipo->getDeviceNames(true); if (nombres.isEmpty()) return false;
      if (! tipo->hasSeparateInputsAndOutputs()) cfg.inputDeviceName = cfg.outputDeviceName;   // ASIO: un solo aparato para entrar y salir
      else if (entradaElegida.isNotEmpty() && nombres.contains(entradaElegida)) cfg.inputDeviceName = entradaElegida;
      else if (cfg.inputDeviceName.isEmpty()) cfg.inputDeviceName = nombres[jlimit(0, nombres.size() - 1, tipo->getDefaultDeviceIndex(true))];
    }
    cfg.useDefaultInputChannels = false; cfg.inputChannels.clear(); cfg.inputChannels.setRange(0, 32, true);
    const auto error = dispositivos.setAudioDeviceSetup(cfg, true); dev = dispositivos.getCurrentAudioDevice();
    const bool ok = error.isEmpty() && dev && dev->getActiveInputChannels().countNumberOfSetBits() > 0;
    if (! ok && error.isNotEmpty()) emitir(obj({ { "ev", "aviso" }, { "texto", "Entrada de audio: " + error } }));
    if (dispositivos.getCurrentAudioDevice() == nullptr) dispositivos.initialiseWithDefaultDevices(0, 2);
    informarEntradas(); return ok;
  }
  void informarEntradas() {
    Array<var> canales; auto* dev = dispositivos.getCurrentAudioDevice();
    if (dev) { const auto nombres = dev->getInputChannelNames(); const auto activos = dev->getActiveInputChannels(); for (int i = 0; i < nombres.size(); ++i) if (activos[i]) canales.add(nombres[i]); }
    emitir(obj({ { "ev", "entradas" }, { "canales", canales }, { "tarjeta", dev ? dispositivos.getAudioDeviceSetup().inputDeviceName : String() } }));
  }
  void prepararGrabacion(const String& archivo, const String& canales) {
    cerrarGrabacion();
    if (! abrirEntradas()) { emitir(obj({ { "ev", "error" }, { "texto", "No se pudo abrir la entrada de audio de la tarjeta." } })); return; }
    File f(archivo); f.deleteFile(); auto salida = std::unique_ptr<FileOutputStream>(f.createOutputStream()); if (! salida) { emitir(obj({ { "ev", "error" }, { "texto", "No se pudo crear el archivo de la grabación." } })); return; }
    int ga, gb; canalesDe(canales, ga, gb); WavAudioFormat wav; std::unique_ptr<AudioFormatWriter> w(wav.createWriterFor(salida.get(), mez.sr, gb >= 0 ? 2u : 1u, 24, {}, 0)); if (! w) return; salida.release();
    hiloGrab.startThread(); escritorGrab = std::make_unique<AudioFormatWriter::ThreadedWriter>(w.release(), hiloGrab, 65536); archivoGrab = archivo; mez.grabA = ga; mez.grabB = gb; mez.colaPicos.reset(); mez.picoAcum = 0; mez.picoCuenta = 0; mez.entL = 0; mez.entR = 0; mez.escritor = escritorGrab.get();
    emitir(obj({ { "ev", "grabando" }, { "archivo", archivo } }));
  }
  void cerrarGrabacion() {
    if (! escritorGrab) return; mez.escritor = nullptr; { const ScopedLock l(mez.cerrojo); } escritorGrab.reset();
    auto* dev = dispositivos.getCurrentAudioDevice(); const double lat = dev ? (dev->getInputLatencyInSamples() + dev->getOutputLatencyInSamples()) / mez.sr : 0.0;
    emitir(obj({ { "ev", "grabado" }, { "archivo", archivoGrab }, { "latencia", lat } })); archivoGrab = {};
  }

  // ---------- tarjeta de sonido ----------
  void abrirAudio() {
    if (audioAbierto) return; audioAbierto = true;
    auto error = dispositivos.initialiseWithDefaultDevices(0, 2);
    if (error.isNotEmpty()) emitir(obj({ { "ev", "aviso" }, { "texto", "Tarjeta de sonido: " + error } }));
  }
  // Elige controlador, salida, entrada, frecuencia y búfer. Lo que no viene (o viene vacío) se queda como está o toma el valor predeterminado.
  // La entrada solo se recuerda: se abre al grabar o al monitorizar. Después de un cambio, Studio vuelve a mandar el proyecto.
  String entradaElegida;
  void ponerAudio(const var& v) {
    abrirAudio(); mez.sonando = false; mez.callar = true;
    const String tipo = v["tipo"].toString();
    if (tipo.isNotEmpty() && tipo != dispositivos.getCurrentAudioDeviceType()) dispositivos.setCurrentAudioDeviceType(tipo, true);
    auto cfg = dispositivos.getAudioDeviceSetup(); auto* t = dispositivos.getCurrentDeviceTypeObject();
    if (v.hasProperty("salida")) {
      auto sal = v["salida"].toString();
      if (t) { auto n = t->getDeviceNames(false); if (sal.isEmpty() || ! n.contains(sal)) sal = n.size() > 0 ? n[jlimit(0, n.size() - 1, t->getDefaultDeviceIndex(false))] : String(); }
      if (sal.isNotEmpty()) cfg.outputDeviceName = sal;
    }
    if (v.hasProperty("entrada")) entradaElegida = v["entrada"].toString();
    auto* dev = dispositivos.getCurrentAudioDevice(); const bool hayEntradas = dev && dev->getActiveInputChannels().countNumberOfSetBits() > 0;
    if (t && ! t->hasSeparateInputsAndOutputs()) { if (hayEntradas || cfg.inputDeviceName.isNotEmpty()) cfg.inputDeviceName = cfg.outputDeviceName; }
    else if (hayEntradas && entradaElegida.isNotEmpty() && t && t->getDeviceNames(true).contains(entradaElegida)) cfg.inputDeviceName = entradaElegida;
    if (hayEntradas) { cfg.useDefaultInputChannels = false; cfg.inputChannels.clear(); cfg.inputChannels.setRange(0, 32, true); }
    const double f = (double) v.getProperty("frecuencia", 0.0); const int b = (int) v.getProperty("bloque", 0);
    if (f > 0) cfg.sampleRate = f; if (b > 0) cfg.bufferSize = b; cfg.useDefaultOutputChannels = true;
    auto error = dispositivos.setAudioDeviceSetup(cfg, true);
    if (error.isNotEmpty()) emitir(obj({ { "ev", "aviso" }, { "texto", "Tarjeta de sonido: " + error } }));
    if (dispositivos.getCurrentAudioDevice() == nullptr) { error = dispositivos.initialiseWithDefaultDevices(0, 2); if (error.isNotEmpty()) emitir(obj({ { "ev", "aviso" }, { "texto", "Tarjeta de sonido: " + error } })); }
    informarAudio(true);
  }
  void informarAudio(bool cambio = false) {
    Array<var> tipos;
    for (auto* t : dispositivos.getAvailableDeviceTypes()) {
      t->scanForDevices(); Array<var> salidas, entradas; for (auto& n : t->getDeviceNames(false)) salidas.add(n); for (auto& n : t->getDeviceNames(true)) entradas.add(n);
      tipos.add(obj({ { "tipo", t->getTypeName() }, { "salidas", salidas }, { "entradas", entradas }, { "separadas", t->hasSeparateInputsAndOutputs() } }));
    }
    auto* dev = dispositivos.getCurrentAudioDevice(); const auto cfg = dispositivos.getAudioDeviceSetup(); Array<var> frecuencias, bloques;
    if (dev) { for (auto f : dev->getAvailableSampleRates()) frecuencias.add(f); for (auto b : dev->getAvailableBufferSizes()) bloques.add(b); }
    const double sr = dev ? dev->getCurrentSampleRate() : 0.0;
    emitir(obj({ { "ev", "dispositivos" }, { "tipos", tipos }, { "tipoEnUso", dispositivos.getCurrentAudioDeviceType() }, { "enUso", dev ? dev->getName() : String() }, { "salida", cfg.outputDeviceName }, { "entrada", entradaElegida },
                 { "frecuencia", sr }, { "bloque", dev ? dev->getCurrentBufferSizeSamples() : 0 }, { "frecuencias", frecuencias }, { "bloques", bloques }, { "panel", dev != nullptr && dev->hasControlPanel() }, { "cambio", cambio },
                 { "latenciaMs", dev && sr > 0 ? (dev->getOutputLatencyInSamples() + dev->getCurrentBufferSizeSamples()) * 1000.0 / sr : 0.0 }, { "latenciaEntradaMs", dev && sr > 0 ? dev->getInputLatencyInSamples() * 1000.0 / sr : 0.0 } }));
  }
};
START_JUCE_APPLICATION(Motor)
