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
//        Se puede mandar mientras suena: los plugins que ya estaban siguen igual y el audio no se corta. Los que faltan se cargan después, de uno en uno,
//        con un aviso {"ev":"cargando"} antes y {"ev":"plugin"} después de cada uno. El proyecto suena mientras tanto.
//   {"cmd":"leer","dirAudio":"…","archivos":["…"]}   lee esos audios por adelantado, varios a la vez
//   {"cmd":"play","beat":0}  {"cmd":"stop"}   parar no espera a las órdenes que haya delante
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
#include <mutex>
#include <deque>
#include <functional>
#include <set>
#include <bitset>
using namespace juce;

static std::mutex cerrojoSalida;   // avisan varios hilos: cada línea sale entera
static void emitir(const var& v) { const std::string s = JSON::toString(v, true).toStdString(); const std::lock_guard<std::mutex> l(cerrojoSalida); std::cout << s << std::endl; }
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
struct NotaEv { double seg; bool on; int n, v; int canal = 1, fuente = -1; bool operator== (const NotaEv& o) const { return seg == o.seg && on == o.on && n == o.n && v == o.v && canal == o.canal; } };
// Una pista MIDI que alimenta a un instrumento: su canal y sus curvas de controladores
struct FuenteMidi { int canal = 1; Curva cc11, cc64, cc1, cc74, pb; int u11 = -1, u64 = -1, u1 = -1, u74 = -1, uPb = -1; };
struct Ranura { std::unique_ptr<AudioPluginInstance> plug; std::unique_ptr<interno::Fx> fx; bool on = true; String idPlugin, estado, firma; bool fallo = false; };   // estado: el que se pondrá al cargar el plugin. firma: ajustes del efecto interno
struct EnvioN { int a = -1; float gan = 0; bool pre = false; int num = 0; };
struct PistaN {
  String id, tipo; std::vector<ClipAudio> clips; std::vector<NotaEv> notas; size_t sigNota = 0;
  std::unique_ptr<AudioPluginInstance> inst; std::unique_ptr<interno::Sinte> sinte; std::unique_ptr<interno::Pads> pads; String idInst; std::vector<Ranura> ins; std::vector<EnvioN> envios;
  std::atomic<float> gan { 1 }, pan { 0 }, nivL { 0 }, nivR { 0 }; std::atomic<bool> mute { false }, solo { false }, audible { true };
  int destino = -1; AudioBuffer<float> buf; Bicuad eq[6]; float kAnt[4] = { -9, 0, 0, 0 }; bool mono = false; std::atomic<int> monA { -1 }, monB { -1 };   // monitor: canales de entrada de la tarjeta que se oyen por esta pista (monA < 0: no; monB < 0: mono)
  CriticalSection cerrojoMidi; MidiBuffer pendiente;
  String estInst, firmaInst; bool falloInst = false;   // el instrumento que falta por cargar, con sus ajustes; y con qué ajustes se hizo el interno
  std::bitset<2048> vivas;   // notas que están sonando (canal y nota), para poder apagarlas una a una: algunos plugins no hacen caso de «apagar todo»
  AudioBuffer<float> pre; bool hayPre = false, activa = false, sonaba = false; std::atomic<bool> soltar { false }; double calma = 0;   // calma: segundos seguidos en silencio, para dejar descansar los efectos
  Curva aVol, aPan, aEnv[4]; std::vector<FuenteMidi> fuentes; int rackDestino = -1, canalMidi = 1;
};
static float dbAGan(double db) { return db <= -60.0 ? 0.0f : (float) std::pow(10.0, db / 20.0); }

// Equipo de hilos que ayuda al de audio: las pistas que no dependen unas de otras se calculan a la vez, cada una en un núcleo.
// El hilo de audio publica una lista, trabaja como uno más y espera a que esté entera. Sin cerrojos: cada elemento se toma con una operación atómica.
class Equipo {
public:
  using Tarea = void (*) (void*, int, int);
  ~Equipo() { parar(); }
  void arrancar(int cuantos, double ms) { for (int i = 0; i < cuantos; ++i) { auto h = std::make_unique<Hilo>(*this, i + 1); if (! h->startRealtimeThread(Thread::RealtimeOptions {}.withPeriodMs(ms).withMaximumProcessingTimeMs(ms))) h->startThread(Thread::Priority::highest); hilos.push_back(std::move(h)); } }
  void parar() { for (auto& h : hilos) { h->signalThreadShouldExit(); h->aviso.signal(); } for (auto& h : hilos) h->stopThread(1000); hilos.clear(); }
  int cuantos() const { return (int) hilos.size(); }
  void abrir() { abierto = true; } void cerrar() { abierto = false; }
  void correr(const std::vector<int>& l, void* c, Tarea f, bool enParalelo) {
    const int n = (int) l.size(); if (n < 2 || hilos.empty() || ! enParalelo) { for (int i : l) f(c, i, 0); return; }
    lista = &l; ctx = c; tarea = f; hechos = 0; turno.store(((uint64) ++vuelta << 32) | ((uint64) n << 16), std::memory_order_release);
    for (int i = 0; i < jmin(n - 1, (int) hilos.size()); ++i) hilos[(size_t) i]->aviso.signal();
    trabajar(0); while (hechos.load(std::memory_order_acquire) < n) Thread::yield();
  }
private:
  struct Hilo : Thread { Equipo& e; int num; WaitableEvent aviso; Hilo(Equipo& q, int n) : Thread("mezcla " + String(n)), e(q), num(n) {}
    void run() override { ScopedNoDenormals sinDenormales; while (! threadShouldExit()) { aviso.wait(-1); if (threadShouldExit()) return; e.trabajar(num);
      // El siguiente nivel de pistas llega enseguida: se espera despierto un momento, que es más rápido que dormir y volver
      const auto tope = Time::getHighResolutionTicks() + Time::getHighResolutionTicksPerSecond() / 16000; while (e.abierto.load() && Time::getHighResolutionTicks() < tope) { e.trabajar(num); Thread::yield(); } } } };
  void trabajar(int hilo) { int i; while (tomar(i)) { tarea(ctx, i, hilo); hechos.fetch_add(1, std::memory_order_acq_rel); } }
  // turno: vuelta (32 bits), cuántos hay (16) y cuál toca (16). Va todo junto para que un hilo que llega tarde no tome nada de otra vuelta.
  bool tomar(int& cual) { uint64 t = turno.load(std::memory_order_acquire); for (;;) { const int k = (int) (t & 0xffff), n = (int) ((t >> 16) & 0xffff); if (k >= n) return false; if (turno.compare_exchange_weak(t, t + 1, std::memory_order_acq_rel, std::memory_order_acquire)) { cual = (*lista)[(size_t) k]; return true; } } }
  std::vector<std::unique_ptr<Hilo>> hilos; std::atomic<uint64> turno { 0 }; std::atomic<int> hechos { 0 }; std::atomic<bool> abierto { false }; uint32 vuelta = 0; const std::vector<int>* lista = nullptr; void* ctx = nullptr; Tarea tarea = nullptr;
};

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
  AudioBuffer<float> mezcla; std::vector<AudioBuffer<float>> trabajos; Equipo equipo; std::vector<std::vector<int>> niveles;   // un búfer de trabajo por hilo; niveles: pistas que se pueden calcular a la vez
  // estructura: la lista de pistas entre los hilos que NO son el de audio. Quien la cambia toma primero «estructura» y después «cerrojo».
  CriticalSection estructura;
  // Cuánto del tiempo disponible se usa (1 = todo) y cuántas veces no se llegó a tiempo
  std::atomic<float> carga { 0 }; std::atomic<int> cortes { 0 }; std::atomic<int64> coste { 0 }; double costeMedio = 0; bool enParalelo = false; int seguidos = 0;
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

  void preparar(double frecuencia, int bloque) { sr = frecuencia; bloqueMax = jmax(64, bloque); if (equipo.cuantos() == 0) equipo.arrancar(jlimit(SystemStats::getNumCpus() > 1 ? 1 : 0, 7, SystemStats::getNumPhysicalCpus() - 2), 1000.0 * bloqueMax / sr);
    trabajos.resize((size_t) equipo.cuantos() + 1); for (auto& t : trabajos) t.setSize(64, bloqueMax * 2, false, false, true); mezcla.setSize(2, bloqueMax * 2, false, false, true); for (auto& p : pistas) medidas(*p); }
  void medidas(PistaN& p) const { p.buf.setSize(2, bloqueMax * 2, false, false, true); p.hayPre = false; for (auto& e : p.envios) p.hayPre |= e.pre; if (p.hayPre) p.pre.setSize(2, bloqueMax * 2, false, false, true); }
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
    std::vector<int> puesto((size_t) n), nivel((size_t) n, 0); for (int k = 0; k < n; ++k) puesto[(size_t) orden[(size_t) k]] = k;
    niveles.clear(); for (int i : orden) { for (int d : sale[(size_t) i]) if (puesto[(size_t) d] > puesto[(size_t) i]) nivel[(size_t) d] = jmax(nivel[(size_t) d], nivel[(size_t) i] + 1); if ((int) niveles.size() <= nivel[(size_t) i]) niveles.resize((size_t) nivel[(size_t) i] + 1); niveles[(size_t) nivel[(size_t) i]].push_back(i); }
  }
  void colocar(double seg) { posSeg = seg; for (auto& p : pistas) { for (auto& f : p->fuentes) f.u11 = f.u64 = f.u1 = f.u74 = f.uPb = -1; p->sigNota = 0; while (p->sigNota < p->notas.size() && p->notas[p->sigNota].seg < seg) ++p->sigNota; } }
  void irA(double seg) { colocar(seg); callar = true; }

  void procesarPlugin(AudioPluginInstance& plug, AudioBuffer<float>& buf, int n, MidiBuffer& midi, AudioBuffer<float>& trabajo) {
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
    bq = { n, t0, t1, toca, silenciar }; coste = 0;
    equipo.abrir(); for (auto& nivel : niveles) { equipo.correr(nivel, this, [] (void* m, int i, int hilo) { auto& z = *static_cast<Mezclador*>(m); const auto a = Time::getHighResolutionTicks(); z.generar(i, hilo); z.coste.fetch_add(Time::getHighResolutionTicks() - a, std::memory_order_relaxed); }, enParalelo); for (int i : nivel) repartir(i); } equipo.cerrar();
    // Con poca carga, un solo hilo gasta menos que despertar a los demás
    costeMedio += (Time::highResolutionTicksToSeconds(coste.load()) / (n / sr) - costeMedio) * 0.2; enParalelo = costeMedio > (enParalelo ? 0.06 : 0.12);
    acabar(n, t0, t1, toca);
  }
  struct Bloque { int n = 0; double t0 = 0, t1 = 0; bool toca = false, silenciar = false; } bq;
  // Calcula una pista entera en su propio búfer. Puede correr en cualquier hilo del equipo: solo escribe en su pista.
  void generar(int idx, int hilo) {
      const int n = bq.n; const double t0 = bq.t0, t1 = bq.t1; const bool toca = bq.toca, silenciar = bq.silenciar; auto& trabajo = trabajos[(size_t) hilo];
      auto& p = *pistas[(size_t) idx]; auto& b = p.buf;
      // Una pista que no se oye no gasta: ni lee audio ni pasa por sus efectos. El instrumento sigue, para que sus notas no se queden colgadas.
      const bool suena = p.audible.load() && ! p.mute.load(); p.activa = suena || p.sonaba; p.sonaba = suena;   // al callarse hace un bloque más, que baja a cero sin chasquido
      if (! p.activa) { p.nivL = 0.0f; p.nivR = 0.0f; for (auto& k : p.kAnt) k = 0; if (! p.inst && ! p.sinte && ! p.pads) return; }
      // Monitor: la entrada de la tarjeta suena a través del canal, con sus efectos
      if (const float* a = p.activa ? ent(p.monA.load()) : nullptr) { const float* c = ent(p.monB.load()); b.addFrom(0, 0, a, n); b.addFrom(1, 0, c ? c : a, n); }
      if (toca && p.activa) for (auto& c : p.clips) {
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
        MidiBuffer midi; const bool suelta = p.soltar.exchange(false); if ((silenciar || suelta) && p.vivas.any()) { for (size_t k = 0; k < p.vivas.size(); ++k) if (p.vivas[k]) midi.addEvent(MidiMessage::noteOff((int) (k >> 7) + 1, (int) (k & 127)), 0); p.vivas.reset(); }
        if (silenciar) for (int ch = 1; ch <= 16; ++ch) { midi.addEvent(MidiMessage::allNotesOff(ch), 0); midi.addEvent(MidiMessage::allSoundOff(ch), 0); }
        if (suelta && ! silenciar) for (int ch = 1; ch <= 16; ++ch) midi.addEvent(MidiMessage::allNotesOff(ch), 0);   // cambiaron sus notas mientras sonaba
        { const ScopedTryLock tm(p.cerrojoMidi); if (tm.isLocked() && ! p.pendiente.isEmpty()) { midi.addEvents(p.pendiente, 0, -1, 0); p.pendiente.clear(); } }
        if (toca) for (auto& f : p.fuentes) { auto cc = [&] (const Curva& c, int& ult, int num) { if (! c.hay()) return; const int v = jlimit(0, 127, roundToInt(c.en(t0))); if (v != ult) { ult = v; midi.addEvent(MidiMessage::controllerEvent(f.canal, num, v), 0); } };
          cc(f.cc11, f.u11, 11); cc(f.cc64, f.u64, 64); cc(f.cc1, f.u1, 1); cc(f.cc74, f.u74, 74);
          if (f.pb.hay()) { const int v = jlimit(0, 16383, roundToInt(8192 + f.pb.en(t0) / 2.0 * 8191)); if (v != f.uPb) { f.uPb = v; midi.addEvent(MidiMessage::pitchWheel(f.canal, v), 0); } } }
        if (toca) while (p.sigNota < p.notas.size() && p.notas[p.sigNota].seg < t1) { auto& e = p.notas[p.sigNota++];
          if (e.on && e.fuente >= 0 && e.fuente < (int) pistas.size()) { auto& origen = *pistas[(size_t) e.fuente]; if (origen.mute.load() || ! origen.audible.load()) continue; }   // pista MIDI enmudecida
          const int pos = jlimit(0, n - 1, (int) ((e.seg - t0) * sr)); midi.addEvent(e.on ? MidiMessage::noteOn(e.canal, e.n, (uint8) jlimit(1, 127, e.v)) : MidiMessage::noteOff(e.canal, e.n), pos); }
        for (const auto q : midi) { const auto x = q.getMessage(); if (x.isNoteOnOrOff()) p.vivas[(size_t) (((x.getChannel() - 1) << 7) | x.getNoteNumber())] = x.isNoteOn(); }
        if (p.inst) procesarPlugin(*p.inst, b, n, midi, trabajo); else if (p.pads) p.pads->procesar(b.getWritePointer(0), b.getWritePointer(1), n, midi); else p.sinte->procesar(b.getWritePointer(0), b.getWritePointer(1), n, midi);
      }
      if (! p.activa) return;
      const int analiza = anPista.load() == idx ? anRanura.load() : -2; int numR = -1;
      if (! p.ins.empty()) {
        // Si no entra nada y la cola ya se apagó hace cuatro segundos, los efectos descansan hasta que vuelva a entrar señal
        const bool entra = b.getMagnitude(0, n) > 1.0e-7f; if (entra) p.calma = 0; const bool descansa = p.calma > 4.0;
        for (auto& r : p.ins) { if (++numR == analiza) tomar(b, n); if (! r.on || descansa) continue; if (r.plug) { MidiBuffer vacio; procesarPlugin(*r.plug, b, n, vacio, trabajo); } else if (r.fx) r.fx->procesar(b.getWritePointer(0), b.getWritePointer(1), n); }
        if (! entra && ! descansa) p.calma = b.getMagnitude(0, n) < 1.0e-5f ? p.calma + n / sr : 0.0; }
      for (auto& f : p.eq) if (f.activo) { f.procesar(b.getWritePointer(0), n, 0); f.procesar(b.getWritePointer(1), n, 1); }
      if (analiza == -1) tomar(b, n);
      // Volumen y panorama con la misma ley que el motor interno: fuente mono, potencia constante (-3 dB al centro); fuente estéreo, balance con cruce
      const bool autoOn = toca; const float g = ! suena ? 0.0f : autoOn && p.aVol.hay() ? (float) p.aVol.en(t0) : p.gan.load(), pan = autoOn && p.aPan.hay() ? (float) jlimit(-1.0, 1.0, p.aPan.en(t0)) : p.pan.load();
      float k[4]; { const double pi = MathConstants<double>::pi; if (p.mono) { const double x = (pan + 1.0) * pi / 4; k[0] = g * (float) std::cos(x); k[1] = 0; k[2] = 0; k[3] = g * (float) std::sin(x); } else if (pan <= 0) { const double x = (pan + 1.0) * pi / 2; k[0] = g; k[1] = g * (float) std::cos(x); k[2] = 0; k[3] = g * (float) std::sin(x); } else { const double x = pan * pi / 2; k[0] = g * (float) std::cos(x); k[1] = 0; k[2] = g * (float) std::sin(x); k[3] = g; } }
      if (autoOn) for (auto& e : p.envios) if (p.aEnv[e.num].hay()) e.gan = (float) p.aEnv[e.num].en(t0);
      if (p.hayPre) for (int ch = 0; ch < 2; ++ch) p.pre.copyFrom(ch, 0, b, ch, 0, n);
      { if (p.kAnt[0] < -1) for (int j = 0; j < 4; ++j) p.kAnt[j] = k[j]; float* L = b.getWritePointer(0); float* R = b.getWritePointer(1); const float inv = 1.0f / (float) n;
        for (int i = 0; i < n; ++i) { const float f = (float) (i + 1) * inv, a0 = p.kAnt[0] + (k[0] - p.kAnt[0]) * f, a1 = p.kAnt[1] + (k[1] - p.kAnt[1]) * f, a2 = p.kAnt[2] + (k[2] - p.kAnt[2]) * f, a3 = p.kAnt[3] + (k[3] - p.kAnt[3]) * f, l = L[i], r = R[i]; L[i] = a0 * l + a1 * r; R[i] = a2 * l + a3 * r; }
        for (int j = 0; j < 4; ++j) p.kAnt[j] = k[j]; }
      p.nivL = suena ? b.getMagnitude(0, 0, n) : 0.0f; p.nivR = suena ? b.getMagnitude(1, 0, n) : 0.0f;
  }
  // Suma lo que sale de una pista en sus destinos. Siempre en el hilo de audio, de una en una.
  void repartir(int idx) {
      auto& p = *pistas[(size_t) idx]; auto& b = p.buf; const int n = bq.n; if (! p.activa) return;
      for (auto& e : p.envios) if (e.a >= 0) for (int ch = 0; ch < 2; ++ch) pistas[(size_t) e.a]->buf.addFrom(ch, 0, e.pre ? p.pre : b, ch, 0, n, e.gan);
      for (int ch = 0; ch < 2; ++ch) { if (p.destino >= 0) pistas[(size_t) p.destino]->buf.addFrom(ch, 0, b, ch, 0, n); else mezcla.addFrom(ch, 0, b, ch, 0, n); }
  }
  void acabar(int n, double t0, double t1, bool toca) {
    mezcla.applyGain(0, n, ganMaster.load()); nivL = mezcla.getMagnitude(0, 0, n); nivR = mezcla.getMagnitude(1, 0, n);
    if (toca && metronomo.load()) { const double negra = 60.0 / bpm; float* L = mezcla.getWritePointer(0); float* R = mezcla.getWritePointer(1);
      for (int i = 0; i < n; ++i) { const double t = t0 + i / sr, tSig = t + 1.0 / sr; const int64 k = (int64) std::floor(tSig / negra + 1e-9); if (k != (int64) std::floor(t / negra + 1e-9) || (t == 0.0 && i == 0)) { clicQueda = (int) (0.05 * sr); clicFase = 0; clicFrec = (k % jmax(1, compas)) == 0 ? 1600 : 1000; }
        if (clicQueda > 0) { const float v = 0.25f * (float) (std::sin(clicFase) * std::exp(-5.0 * (1.0 - clicQueda / (0.05 * sr)))); clicFase += 2 * MathConstants<double>::pi * clicFrec / sr; --clicQueda; L[i] += v; R[i] += v; } } }
    if (toca) posSeg = t1;
  }
  void audioDeviceIOCallbackWithContext(const float* const* entrada, int numEntradas, float* const* salida, int canales, int n, const AudioIODeviceCallbackContext&) override {
    // Los cambios en caliente tienen el cerrojo unos microsegundos: se esperan (hasta un cuarto del bloque) en vez de dejar un hueco en el sonido
    ScopedNoDenormals sinDenormales; const auto a0 = Time::getHighResolutionTicks(); bool mio = cerrojo.tryEnter(); for (const auto tope = a0 + Time::secondsToHighResolutionTicks(0.25 * n / sr); ! mio && Time::getHighResolutionTicks() < tope; mio = cerrojo.tryEnter()) Thread::yield();
    struct Suelta { CriticalSection& c; bool& m; ~Suelta() { if (m) c.exit(); } } suelta { cerrojo, mio };
    // Si el ordenador no da abasto durante un rato, se deja libre un bloque de cada ocho: así Studio sigue respondiendo y se puede parar
    const bool respiro = seguidos > 40 && ++seguidos % 8 == 0;
    if (! mio || respiro || n > bloqueMax * 2) { if (sonando.load()) ++cortes; for (int ch = 0; ch < canales; ++ch) if (salida[ch]) FloatVectorOperations::clear(salida[ch], n); return; }
    ents = entrada; nEnts = numEntradas;
    const bool tocaba = sonando.load(); procesar(n);
    if (tocaba) if (auto* w = escritor.load()) if (const float* izq = ent(grabA)) { const float* der = ent(grabB); const float* dos[2] = { izq, grabB >= 0 ? (der ? der : izq) : nullptr }; w->write(dos, n); medirEntrada(izq, grabB >= 0 ? (der ? der : izq) : nullptr, n); }
    ents = nullptr; nEnts = 0; const float uso = (float) (Time::highResolutionTicksToSeconds(Time::getHighResolutionTicks() - a0) / (n / sr)); if (uso > carga.load()) carga = uso; if (uso > 1.0f) { if (tocaba) ++cortes; ++seguidos; } else seguidos = 0;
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
    formatos.addDefaultFormats(); lectores.registerBasicFormats();
    archivoLista = File::getSpecialLocation(File::userApplicationDataDirectory).getChildFile("Studio").getChildFile("plugins.xml");
    if (auto xml = parseXML(archivoLista)) conocidos.recreateFromXml(*xml);
    // Tres hilos: uno lee las órdenes (y para al instante), otro las cumple en orden, y el tercero dice por dónde va la reproducción.
    // Antes todo pasaba por el hilo de las ventanas: mientras un plugin se cargaba o se dibujaba, «parar» esperaba su turno.
    hiloOrdenes = std::thread([this] { cumplir(); }); hiloAvisos = std::thread([this] { while (! saliendo) { if (! avisoPos.wait(500)) continue; bool algo = false; while (! saliendo && mez.sonando.load() && ! mezclando.load()) { informarPos(); algo = true; Thread::sleep(33); } if (algo && ! saliendo) informarPos(); } });
    std::thread([this] { std::string linea; while (std::getline(std::cin, linea)) { String s(CharPointer_UTF8(linea.c_str())); if (s.startsWith("{\"cmd\":\"stop\"")) { const std::lock_guard<std::mutex> l(transporte); ++paradas; if (! mezclando) { mez.sonando = false; mez.callar = true; } }
      { const std::lock_guard<std::mutex> l(cerrojoCola); colaOrdenes.push_back({ s, paradas.load() }); } avisoCola.signal(); } MessageManager::callAsync([this] { quit(); }); }).detach();
    StringArray fs; for (auto* f : formatos.getFormats()) fs.add(f->getName());
    emitir(obj({ { "ev", "listo" }, { "version", getApplicationVersion() }, { "formatos", fs.joinIntoString(", ") }, { "conocidos", conocidos.getNumTypes() } }));
  }
  void shutdown() override { saliendo = true; avisoCola.signal(); avisoPos.signal(); if (hiloOrdenes.joinable()) hiloOrdenes.join(); if (hiloAvisos.joinable()) hiloAvisos.join(); relojEscaneo.stopTimer(); for (auto& a : analisis) if (a.proceso) a.proceso->kill(); analisis.clear(); cerrarGrabacion(); hiloGrab.stopThread(1000); ventanas.clear(); if (mezConectado) dispositivos.removeAudioCallback(&mez); { const ScopedLock l(mez.cerrojo); mez.pistas.clear(); mez.orden.clear(); mez.niveles.clear(); } mez.equipo.parar(); descargar(); }
  void systemRequestedQuit() override { quit(); }

private:
  AudioPluginFormatManager formatos; KnownPluginList conocidos; File archivoLista;
  AudioDeviceManager dispositivos; bool audioAbierto = false; AudioProcessorPlayer reproductor;
  Mezclador mez; std::atomic<bool> mezConectado { false }; AudioFormatManager lectores; std::map<String, std::unique_ptr<VentanaPlugin>> ventanas; std::map<String, AudioPluginInstance*> pluginDeVentana;
  TimeSliceThread hiloGrab { "grabacion" }; std::unique_ptr<AudioFormatWriter::ThreadedWriter> escritorGrab; String archivoGrab;
  struct AudioLeido { std::shared_ptr<AudioBuffer<float>> datos; int uso = 0; }; std::map<String, AudioLeido> cacheAudio; int vuelta = 0;   // solo la usa el hilo de órdenes
  struct Latido : Timer { std::function<void()> f; void timerCallback() override { if (f) f(); } };
  // Órdenes: llegan por un hilo, las cumple otro, en orden
  struct Orden { String texto; int parada; }; std::deque<Orden> colaOrdenes; std::mutex cerrojoCola, transporte; WaitableEvent avisoCola, avisoPos; std::thread hiloOrdenes, hiloAvisos; std::atomic<bool> saliendo { false }, mezclando { false }; std::atomic<int> paradas { 0 }; bool cargandoPlugins = false;
  /** Hace algo en el hilo de las ventanas y espera a que acabe */
  void enMensajes(std::function<void()> f) { auto ev = std::make_shared<WaitableEvent>(); MessageManager::callAsync([f, ev] { f(); ev->signal(); }); while (! ev->wait(50) && ! saliendo) {} }
  void cumplir() {
    while (! saliendo) {
      Orden o; { const std::lock_guard<std::mutex> l(cerrojoCola); if (! colaOrdenes.empty()) { o = std::move(colaOrdenes.front()); colaOrdenes.pop_front(); } } if (o.texto.isEmpty()) { avisoCola.wait(1000); continue; }
      const var v = JSON::parse(o.texto); const String cmd = v["cmd"].toString(); const bool conecta = cmd == "play" || cmd == "midi" || cmd == "proyecto" || cmd == "leer"; if (conecta && ! mezConectado) enMensajes([this] { conectarMezclador(); });
      if (cmd == "proyecto") cargarProyecto(v);
      else if (cmd == "leer") { StringArray l; const File dir(v["dirAudio"].toString()); if (auto* a = v["archivos"].getArray()) for (auto& x : *a) l.add(rutaDe(dir, x.toString()).getFullPathName()); leerVarios(l); emitir(obj({ { "ev", "leidos" } })); }
      else if (cmd == "play") { const std::lock_guard<std::mutex> l(transporte); if (o.parada != paradas.load()) continue; { const ScopedLock c(mez.cerrojo); mez.irA((double) v.getProperty("beat", 0.0) * 60.0 / mez.bpm); mez.sonando = true; } avisoPos.signal(); }
      else if (cmd == "mezcla" && ! (bool) v.getProperty("monitor", false)) mezclaEnCaliente(v);   // encender un monitor abre la tarjeta: va por el hilo de las ventanas
      else if (cmd == "midi") midiEnVivo(v);
      else if (cmd == "bounce") { enMensajes([this, v] { while (cargarUno()) {} { const std::lock_guard<std::mutex> l(transporte); mezclando = true; mez.sonando = false; } orden(v); mezclando = false; }); }
      else if (cmd == "grabar" || cmd == "audio" || cmd == "panelAudio") enMensajes([this, v] { orden(v); });   // lo que viene detrás depende de esto
      else MessageManager::callAsync([this, v] { orden(v); });
    }
  }
  static File rutaDe(const File& dir, const String& a) { return File::isAbsolutePath(a) ? File(a) : dir.getChildFile(a); }
  void midiEnVivo(const var& v) { const ScopedLock le(mez.estructura); int i = mez.indice(v["pista"].toString()); if (i < 0) return; int canal = 1; if (mez.pistas[(size_t) i]->rackDestino >= 0) { canal = mez.pistas[(size_t) i]->canalMidi; i = mez.pistas[(size_t) i]->rackDestino; } auto& p = *mez.pistas[(size_t) i]; const int n = jlimit(0, 127, (int) v.getProperty("n", 60)); const ScopedLock l(p.cerrojoMidi); p.pendiente.addEvent((bool) v.getProperty("on", true) ? MidiMessage::noteOn(canal, n, (uint8) jlimit(1, 127, (int) v.getProperty("v", 100))) : MidiMessage::noteOff(canal, n), 0); }
  std::unique_ptr<AudioPluginInstance> plugin; std::unique_ptr<VentanaPlugin> ventana;
  // escaneo por pasos, para no bloquear
  StringArray carpetasExtra;   // carpetas que añade el usuario a la búsqueda
  // Búsqueda de plugins: cada archivo se analiza en un proceso aparte (hasta 3 a la vez), con un tiempo máximo.
  struct Analisis { std::unique_ptr<ChildProcess> proceso; String archivo; File salida; uint32 inicio = 0; };
  std::vector<Analisis> analisis; StringArray colaEscaneo, apartados; int totalEscaneo = 0, hechosEscaneo = 0, sinGuardar = 0; Latido relojEscaneo;
  File archivoApartados() const { return archivoLista.getSiblingFile("plugins-apartados.txt"); }
  void guardarApartados() { archivoApartados().getParentDirectory().createDirectory(); archivoApartados().replaceWithText(apartados.joinIntoString("\n")); }
  int notaPendiente = -1;

  void orden(const var& v) {
    auto cmd = v["cmd"].toString();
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
    else if (cmd == "stop") { cerrarGrabacion(); informarPos(); }   // la reproducción ya paró al recibir la orden
    else if (cmd == "grabar") prepararGrabacion(v["archivo"].toString(), v["canales"].toString());
    else if (cmd == "mezcla") mezclaEnCaliente(v);
    else if (cmd == "analizar") { const ScopedLock le(mez.estructura); const ScopedLock l(mez.cerrojo); mez.anId = v["id"].toString(); mez.anRanuraPedida = (int) v.getProperty("ranura", -1); mez.buscarAnalisis(); }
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
    if (analisis.empty() && colaEscaneo.isEmpty()) { relojEscaneo.stopTimer(); guardarLista(); emitir(obj({ { "ev", "escaneo-fin" }, { "plugins", conocidos.getNumTypes() } })); lista(); { const ScopedLock le(mez.estructura); for (auto& p : mez.pistas) { p->falloInst = false; for (auto& r : p->ins) r.fallo = false; } } cargarFaltan(); }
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
  // Los plugins se cargan aquí, de uno en uno y en el hilo de las ventanas, mientras el proyecto suena. Primero los de las pistas que se oyen.
  struct Falta { String pista, id, estado; int ranura = -1; };
  bool siguienteFalta(Falta& f, int& quedan, const String& soloPista, int soloRanura) {
    const ScopedLock le(mez.estructura); bool hay = false; quedan = 0;
    for (int vez = 0; vez < 2; ++vez) for (auto& p : mez.pistas) { if ((p->audible.load() && ! p->mute.load()) != (vez == 0)) continue;
      auto mira = [&] (const String& id, bool cargado, bool fallo, const String& estado, int ranura) { if (id.isEmpty() || cargado || fallo) return; ++quedan; if (! hay && (soloPista.isEmpty() || (p->id == soloPista && ranura == soloRanura))) { hay = true; f.pista = p->id; f.id = id; f.estado = estado; f.ranura = ranura; } };
      mira(p->idInst, p->inst != nullptr, p->falloInst, p->estInst, -1); for (int r = 0; r < (int) p->ins.size(); ++r) { auto& q = p->ins[(size_t) r]; mira(q.idPlugin, q.plug != nullptr, q.fallo, q.estado, r); } }
    return hay;
  }
  /** Carga un plugin que falte (el siguiente, o uno concreto). Devuelve si había alguno. */
  bool cargarUno(const String& soloPista = {}, int soloRanura = -1) {
    Falta f; int quedan = 0; if (! siguienteFalta(f, quedan, soloPista, soloRanura)) return false;
    auto d = conocidos.getTypeForIdentifierString(f.id); const String nombre = d ? d->name : f.id; String error; std::unique_ptr<AudioPluginInstance> plug;
    emitir(obj({ { "ev", "cargando" }, { "pista", f.pista }, { "ranura", f.ranura }, { "id", f.id }, { "nombre", nombre }, { "quedan", quedan } }));
    if (! d) error = "Plugin no encontrado: " + f.id;
    else { plug = formatos.createPluginInstance(*d, mez.sr, mez.bloqueMax, error); if (! plug) error = d->name + ": " + error;
      else { plug->setPlayHead(&mez); plug->prepareToPlay(mez.sr, mez.bloqueMax); if (f.estado.isNotEmpty()) { MemoryBlock mb; if (mb.fromBase64Encoding(f.estado)) plug->setStateInformation(mb.getData(), (int) mb.getSize()); } } }
    const bool ok = plug != nullptr;
    { const ScopedLock le(mez.estructura); const int i = mez.indice(f.pista);   // mientras se cargaba, el proyecto pudo cambiar: se busca otra vez su sitio
      if (i >= 0) { auto& p = *mez.pistas[(size_t) i]; const ScopedLock l(mez.cerrojo);
        if (f.ranura < 0) { if (p.idInst == f.id && ! p.inst) { p.inst = std::move(plug); p.falloInst = ! ok; if (ok) p.estInst = {}; } }
        else { Ranura* q = f.ranura < (int) p.ins.size() && p.ins[(size_t) f.ranura].idPlugin == f.id && ! p.ins[(size_t) f.ranura].plug ? &p.ins[(size_t) f.ranura] : nullptr; if (! q) for (auto& x : p.ins) if (x.idPlugin == f.id && ! x.plug) { q = &x; break; } if (q) { q->plug = std::move(plug); q->fallo = ! ok; if (ok) q->estado = {}; p.calma = 0; } } } }
    emitir(obj({ { "ev", "plugin" }, { "pista", f.pista }, { "ranura", f.ranura }, { "id", f.id }, { "nombre", nombre }, { "ok", ok }, { "error", error }, { "quedan", quedan - 1 } }));
    return true;
  }
  void cargarFaltan() { if (cargandoPlugins || saliendo) return; cargandoPlugins = true; seguirCarga(); }
  void seguirCarga() { if (saliendo) return; if (cargarUno()) Timer::callAfterDelay(2, [this] { seguirCarga(); }); else cargandoPlugins = false; }   // entre uno y otro, las ventanas respiran
  bool leerAudio(const File& f, double sr, AudioBuffer<float>& destino) {
    std::unique_ptr<AudioFormatReader> r(lectores.createReaderFor(f)); if (! r) return false;
    AudioBuffer<float> crudo((int) jmin((unsigned int) 2, r->numChannels), (int) r->lengthInSamples); r->read(&crudo, 0, (int) r->lengthInSamples, 0, true, true);
    if (std::abs(r->sampleRate - sr) < 0.5) { destino = std::move(crudo); return true; }
    const double razon = r->sampleRate / sr; const int n = (int) (crudo.getNumSamples() / razon); destino.setSize(crudo.getNumChannels(), n);
    for (int ch = 0; ch < crudo.getNumChannels(); ++ch) { LagrangeInterpolator li; li.process(razon, crudo.getReadPointer(ch), destino.getWritePointer(ch), n, crudo.getNumSamples(), 0); }
    return true;
  }
  static String claveDe(const File& f, double sr) { return f.getFullPathName() + "|" + String(f.getLastModificationTime().toMilliseconds()) + "|" + String(sr); }
  // Lee los audios que falten, varios a la vez, y dice por dónde va
  void leerVarios(const StringArray& rutas) {
    const double sr = mez.sr; struct Tarea { String clave; File f; std::shared_ptr<AudioBuffer<float>> b; bool ok = false; }; std::vector<Tarea> l; std::set<String> vistas;
    for (auto& r : rutas) { const File f(r); const String c = claveDe(f, sr); if (cacheAudio.count(c) || ! vistas.insert(c).second) continue; l.push_back({ c, f, std::make_shared<AudioBuffer<float>>(), false }); }
    if (l.empty()) return; std::atomic<int> sig { 0 }, hechos { 0 }; const int total = (int) l.size(); std::vector<std::thread> hs;
    auto trabaja = [&] { for (int i; (i = sig++) < total && ! saliendo;) { auto& t = l[(size_t) i]; t.ok = leerAudio(t.f, sr, *t.b); const int h = ++hechos; if (total > 2) emitir(obj({ { "ev", "leyendo" }, { "hechos", h }, { "total", total } })); } };
    for (int i = 1; i < jlimit(1, 6, jmin(total, SystemStats::getNumCpus())); ++i) hs.emplace_back(trabaja); trabaja(); for (auto& h : hs) h.join();
    for (auto& t : l) if (t.ok) cacheAudio[t.clave] = { t.b, vuelta };
  }
  std::shared_ptr<AudioBuffer<float>> audioDe(const File& f, double sr, std::map<String, String>& claves, StringArray& fallos, const String& nombre) {
    auto c = claves.find(f.getFullPathName()); if (c == claves.end()) c = claves.emplace(f.getFullPathName(), claveDe(f, sr)).first;
    auto a = cacheAudio.find(c->second); if (a == cacheAudio.end()) { fallos.addIfNotAlreadyThere("No se pudo leer " + nombre); return nullptr; } a->second.uso = vuelta; return a->second.datos;
  }
  // Prepara las pistas nuevas aparte y las cambia de golpe por las que hay. Lo que sigue igual (plugins, colas de efectos, notas que suenan) pasa de unas a otras,
  // así que se puede editar mientras suena. Corre en el hilo de órdenes.
  void cargarProyecto(const var& v) {
    const double sr = mez.sr; const int bloque = mez.bloqueMax; const var p = v["p"]; const File dirAudio(v["dirAudio"].toString()); const double bpm = jmax(20.0, (double) p.getProperty("bpm", 120.0)), seg = 60.0 / bpm;
    std::vector<std::unique_ptr<PistaN>> nuevas; StringArray fallos; bool hayMonitor = false; ++vuelta; std::map<String, String> claves;
    { StringArray rutas; if (auto* lista = p["pistas"].getArray()) for (auto& t : *lista) { if (t["tipo"].toString() == "audio") if (auto* clips = t["clips"].getArray()) for (auto& c : *clips) { const String a = c.getProperty("archivoMotor", c["archivo"]).toString(); if (! (bool) c.getProperty("mute", false) && a.isNotEmpty()) rutas.add(rutaDe(dirAudio, a).getFullPathName()); }
        if (auto* pads = t["pads"].getArray()) for (auto& q : *pads) { auto uno = [&] (const String& a) { if (a.isNotEmpty()) rutas.add(rutaDe(dirAudio, a).getFullPathName()); }; uno(q["archivo"].toString()); if (auto* l = q["capas"].getArray()) for (auto& c : *l) uno(c["archivo"].toString()); } }
      rutas.removeDuplicates(false); leerVarios(rutas); }
    if (auto* lista = p["pistas"].getArray()) for (auto& t : *lista) {
      const String tipo = t["tipo"].toString(); if (tipo == "carpeta") continue;
      auto n = std::make_unique<PistaN>(); n->id = t["id"].toString(); n->tipo = tipo; n->gan = dbAGan((double) t.getProperty("vol", 0.0)); n->pan = (float) (double) t.getProperty("pan", 0.0); n->mute = (bool) t.getProperty("mute", false); n->solo = (bool) t.getProperty("solo", false);
      bool todoMono = tipo == "audio";
      if (auto* clips = t["clips"].getArray()) for (auto& c : *clips) {
        if ((bool) c.getProperty("mute", false)) continue;
        if (tipo == "audio") {
          const String archivo = c.getProperty("archivoMotor", c["archivo"]).toString(); if (archivo.isEmpty()) continue;
          ClipAudio ca; ca.datos = audioDe(rutaDe(dirAudio, archivo), sr, claves, fallos, archivo); if (! ca.datos) continue; if (ca.datos->getNumChannels() > 1) todoMono = false; ca.ini = (double) c.getProperty("ini", 0.0) * seg; ca.off = (double) c.getProperty("off", 0.0); ca.fin = jmax(0.003, (double) c.getProperty("fin", 0.0)); ca.fout = jmax(0.003, (double) c.getProperty("fout", 0.0)); ca.cin = (int) c.getProperty("cin", 0); ca.cout = (int) c.getProperty("cout", 0); ca.dur = (double) c.getProperty("dur", 0.0); ca.gan = dbAGan((double) c.getProperty("gan", 0.0)); n->clips.push_back(std::move(ca));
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
      if ((tipo == "inst" || tipo == "rack") && t["vsti"].isObject()) { n->idInst = t["vsti"]["id"].toString(); n->estInst = t["vsti"]["estado"].toString(); }
      else if (tipo == "inst" && t["rack"].toString().isEmpty() && t["pads"].isArray()) {
        // Instrumento Pads: cada pad trae su muestra ya procesada por Studio
        n->pads = std::make_unique<interno::Pads>(); n->pads->preparar(sr);
        auto muestra = [&](const String& archivo) -> std::shared_ptr<AudioBuffer<float>> { if (archivo.isEmpty()) return nullptr; const File f = rutaDe(dirAudio, archivo); auto b = audioDe(f, sr, claves, fallos, archivo); n->firmaInst << claves[f.getFullPathName()]; return b; };
        n->firmaInst = "pads" + JSON::toString(t["pads"], true);
        for (auto& q : *t["pads"].getArray()) { const int i = (int) q.getProperty("i", -1); if (i < 0 || i > 15) continue; auto& pd = n->pads->pad[i];
          if (auto* l = q["capas"].getArray()) for (auto& c : *l) if (auto b = muestra(c["archivo"].toString())) pd.capas.push_back({ b, dbAGan((double) c.getProperty("gan", 0.0)), jlimit(1, 127, (int) c.getProperty("hasta", 127)) });
          if (pd.capas.empty()) if (auto b = muestra(q["archivo"].toString())) pd.capas.push_back({ b, 1.0f, 127 });
          pd.sens = (float) jlimit(0.0, 3.0, (double) q.getProperty("sens", 1.0)); pd.gan = dbAGan((double) q.getProperty("gan", 0.0)); pd.pan = (float) jlimit(-1.0, 1.0, (double) q.getProperty("pan", 0.0)); pd.paso = std::pow(2.0, jlimit(-24.0, 24.0, (double) q.getProperty("tono", 0.0)) / 12.0); pd.grupo = (int) q.getProperty("grupo", 0); pd.mantener = (bool) q.getProperty("mantener", false); }
      }
      else if (tipo == "inst" && t["rack"].toString().isEmpty()) { n->sinte = std::make_unique<interno::Sinte>(); n->sinte->p = interno::presetDe(t["inst"].toString()); n->sinte->preparar(sr); n->firmaInst = "sinte" + t["inst"].toString(); }
      if (n->sinte) { n->mono = true; if (auto* insM = t["inserts"].getArray()) for (auto& i : *insM) if (i.isObject() && (bool) i.getProperty("on", true) && (i["tipo"].toString() == "reverb" || i["tipo"].toString() == "comp" || i["tipo"].toString() == "vst")) n->mono = false; }   // el sinte interno es mono, como en el motor interno
      if (auto* ins = t["inserts"].getArray()) for (auto& i : *ins) { Ranura r; if (i.isObject() && i["tipo"].toString() == "vst") { r.idPlugin = i["id"].toString(); r.on = (bool) i.getProperty("on", true); r.estado = i["estado"].toString(); }
        else if (i.isObject() && interno::Fx::conocido(i["tipo"].toString())) { r.on = (bool) i.getProperty("on", true); r.fx = std::make_unique<interno::Fx>(); r.fx->tipo = i["tipo"].toString(); r.fx->preparar(sr, bloque); r.fx->poner(i["p"], bpm); r.firma = r.fx->tipo + String(bpm) + JSON::toString(i["p"], true); } n->ins.push_back(std::move(r)); }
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
    for (auto& n : nuevas) mez.medidas(*n);
    // Pareja de cada pista en lo que hay ahora. Solo este hilo cambia la lista, así que se puede mirar sin parar el sonido.
    std::map<String, PistaN*> antes; for (auto& a : mez.pistas) antes[a->id] = a.get(); std::vector<PistaN*> pareja; std::vector<char> mismas;
    for (auto& n : nuevas) { auto a = antes.find(n->id); PistaN* q = a == antes.end() || a->second->tipo != n->tipo ? nullptr : a->second; pareja.push_back(q); mismas.push_back(q && q->notas == n->notas); }
    const bool mismaFrec = std::abs(srPistas - sr) < 0.5; srPistas = sr;
    Array<var> hay; int faltan = 0;
    { const ScopedLock le(mez.estructura); const ScopedLock l(mez.cerrojo);
      for (size_t k = 0; k < nuevas.size(); ++k) { auto* q = pareja[k]; if (! q) continue; auto& n = *nuevas[k];
        if (n.idInst.isNotEmpty() && n.idInst == q->idInst) { n.inst = std::move(q->inst); n.falloInst = q->falloInst; if (! n.inst && n.estInst.isEmpty()) n.estInst = q->estInst; }
        if (mismaFrec && n.firmaInst.isNotEmpty() && n.firmaInst == q->firmaInst) { if (q->sinte) n.sinte = std::move(q->sinte); if (q->pads) n.pads = std::move(q->pads); }
        for (int vez = 0; vez < 2; ++vez) for (int r = 0; r < (int) n.ins.size(); ++r) { auto& x = n.ins[(size_t) r]; if (x.idPlugin.isEmpty() || x.plug) continue;   // primero en su misma ranura; si no, en otra de la pista (se movió)
          for (int o = 0; o < (int) q->ins.size(); ++o) { auto& y = q->ins[(size_t) o]; if ((vez == 0) != (o == r) || y.idPlugin != x.idPlugin ) continue; if (! y.plug && ! y.fallo) { if (x.estado.isEmpty()) x.estado = y.estado; continue; } x.plug = std::move(y.plug); x.fallo = y.fallo; y.fallo = false; break; } }
        if (mismaFrec) for (int r = 0; r < (int) jmin(n.ins.size(), q->ins.size()); ++r) { auto& x = n.ins[(size_t) r]; auto& y = q->ins[(size_t) r]; if (x.fx && y.fx && x.firma == y.firma && x.fx->tipo == y.fx->tipo) std::swap(x.fx, y.fx); }
        for (int e = 0; e < 6; ++e) if (n.eq[e].activo && q->eq[e].activo) for (int c = 0; c < 2; ++c) { n.eq[e].z1[c] = q->eq[e].z1[c]; n.eq[e].z2[c] = q->eq[e].z2[c]; }
        for (int e = 0; e < 4; ++e) n.kAnt[e] = q->kAnt[e]; n.nivL = q->nivL.load(); n.nivR = q->nivR.load(); n.sonaba = q->sonaba; n.vivas = q->vivas; n.calma = q->calma; { const ScopedLock m(q->cerrojoMidi); n.pendiente.swapWith(q->pendiente); }
        if (! mismas[k]) n.soltar = true; }
      if (mez.sonando.load()) mez.posSeg = mez.posSeg.load() * mez.bpm / bpm;
      std::swap(mez.pistas, nuevas); mez.bpm = bpm; mez.metronomo = (bool) p.getProperty("metronomo", false); if (auto* cp = p["compas"].getArray()) { mez.compas = jmax(1, (int) (*cp)[0]); if (cp->size() > 1) mez.compasDen = jlimit(1, 32, (int) (*cp)[1]); }
      mez.ganMaster = dbAGan((double) p["master"].getProperty("vol", 0.0)); if (mez.trabajos.empty() || mez.mezcla.getNumSamples() < bloque * 2) mez.preparar(sr, bloque); mez.ordenar(); mez.recalcularAudible(); mez.buscarAnalisis(); mez.colocar(mez.posSeg.load());
      for (auto& q : mez.pistas) { auto cuenta = [&] (const String& id, bool cargado, bool fallo, int r) { if (id.isEmpty()) return; if (cargado) hay.add(q->id + "|" + String(r) + "|" + id); else if (! fallo) ++faltan; }; cuenta(q->idInst, q->inst != nullptr, q->falloInst, -1); for (int r = 0; r < (int) q->ins.size(); ++r) cuenta(q->ins[(size_t) r].idPlugin, q->ins[(size_t) r].plug != nullptr, q->ins[(size_t) r].fallo, r); } }
    // Lo que sobra: los plugins se destruyen en el hilo de las ventanas, después de cerrar la suya
    auto sobra = std::make_shared<std::vector<std::unique_ptr<AudioPluginInstance>>>(); for (auto& q : nuevas) { if (q->inst) sobra->push_back(std::move(q->inst)); for (auto& r : q->ins) if (r.plug) sobra->push_back(std::move(r.plug)); } nuevas.clear();
    for (auto it = cacheAudio.begin(); it != cacheAudio.end();) if (vuelta - it->second.uso > 30) it = cacheAudio.erase(it); else ++it;   // audios que hace mucho que no se usan
    MessageManager::callAsync([this, sobra, hayMonitor] {
      for (auto it = pluginDeVentana.begin(); it != pluginDeVentana.end();) { if (std::any_of(sobra->begin(), sobra->end(), [&] (auto& x) { return x.get() == it->second; })) { ventanas.erase(it->first); it = pluginDeVentana.erase(it); } else ++it; }
      sobra->clear(); if (hayMonitor && ! abrirEntradas()) emitir(obj({ { "ev", "aviso" }, { "texto", "No se pudo abrir la entrada de audio para el monitor." } })); cargarFaltan(); });
    emitir(obj({ { "ev", "proyecto" }, { "pistas", (int) pareja.size() }, { "plugins", hay.size() }, { "hay", hay }, { "faltan", faltan }, { "frecuencia", sr }, { "bloque", bloque }, { "fallos", fallos.joinIntoString(String::fromUTF8(" \xc2\xb7 ")) } }));
  }
  double srPistas = 0;
  static void ponerEq(PistaN& n, const var& eq, double sr) {
    const bool on = (bool) eq.getProperty("on", true); auto* bandas = eq["bandas"].getArray();
    for (int i = 0; i < 6; ++i) { auto& f = n.eq[i]; if (! bandas || i >= bandas->size() || ! on || ! (bool) (*bandas)[i].getProperty("on", true)) { f.activo = false; continue; }
      const var& b = (*bandas)[i]; const String tipo = b["tipo"].toString(); const double g = (double) b.getProperty("g", 0.0);
      if ((tipo == "peaking" || tipo == "lowshelf" || tipo == "highshelf") && std::abs(g) < 0.01) { f.activo = false; continue; }
      f.poner(tipo, (double) b.getProperty("f", 1000.0), g, (double) b.getProperty("q", 1.0), sr); } }
  void mezclaEnCaliente(const var& v) {
    const String id = v["id"].toString();
    if (id == "master") { if (v.hasProperty("vol")) mez.ganMaster = dbAGan((double) v["vol"]); if (v.hasProperty("metronomo")) mez.metronomo = (bool) v["metronomo"]; return; }
    const ScopedLock le(mez.estructura); const int i = mez.indice(id); if (i < 0) return; auto& p = *mez.pistas[(size_t) i];
    if (v.hasProperty("vol")) p.gan = dbAGan((double) v["vol"]); if (v.hasProperty("pan")) p.pan = (float) (double) v["pan"];
    if (v.hasProperty("mute")) p.mute = (bool) v["mute"]; if (v.hasProperty("solo")) { p.solo = (bool) v["solo"]; mez.recalcularAudible(); }
    if (v.hasProperty("eq")) { const ScopedLock l(mez.cerrojo); ponerEq(p, v["eq"], mez.sr); }
    if (v.hasProperty("metronomo")) mez.metronomo = (bool) v["metronomo"];
    if (v.hasProperty("monitor")) { const bool on = (bool) v["monitor"]; const String en = v["entrada"].toString(); if (on && ! abrirEntradas()) { emitir(obj({ { "ev", "error" }, { "texto", "No se pudo abrir la entrada de audio de la tarjeta." } })); return; } int a, b; canalesDe(en, a, b); p.monB = b; p.monA = on ? a : -1; return; }
    if (v.hasProperty("ranura") && v["fx"].isObject()) { const int r = (int) v["ranura"]; if (r >= 0 && r < (int) p.ins.size() && p.ins[(size_t) r].fx && p.ins[(size_t) r].fx->tipo == v["fx"]["tipo"].toString()) { const ScopedLock l(mez.cerrojo); p.ins[(size_t) r].fx->poner(v["fx"]["p"], mez.bpm); p.ins[(size_t) r].firma = {}; p.ins[(size_t) r].on = (bool) v["fx"].getProperty("on", true); } return; }
    if (v.hasProperty("ranura") && v.hasProperty("on")) { const int r = (int) v["ranura"]; if (r >= 0 && r < (int) p.ins.size()) p.ins[(size_t) r].on = (bool) v["on"]; }
  }
  AudioPluginInstance* pluginDe(const String& pista, int ranura) { const ScopedLock le(mez.estructura); const int i = mez.indice(pista); if (i < 0) return nullptr; auto& p = *mez.pistas[(size_t) i]; if (ranura < 0) return p.inst.get(); return ranura < (int) p.ins.size() ? p.ins[(size_t) ranura].plug.get() : nullptr; }
  void abrirEditor(const String& pista, int ranura) {
    cargarUno(pista, ranura);   // si todavía no le tocaba, pasa delante
    auto* plug = pluginDe(pista, ranura); if (! plug) { emitir(obj({ { "ev", "error" }, { "texto", "Ese plugin no está cargado en el motor." } })); return; }
    const String clave = pista + "/" + String(ranura); if (ventanas.count(clave)) { if (pluginDeVentana[clave] == plug) { ventanas[clave]->toFront(true); return; } ventanas.erase(clave); pluginDeVentana.erase(clave); }
    auto* ed = plug->hasEditor() ? plug->createEditorIfNeeded() : nullptr; if (! ed) ed = new GenericAudioProcessorEditor(*plug);
    pluginDeVentana[clave] = plug; ventanas[clave] = std::make_unique<VentanaPlugin>(plug->getName(), ed, [this, clave] { MessageManager::callAsync([this, clave] { ventanas.erase(clave); pluginDeVentana.erase(clave); }); });
  }
  // Parámetros de un plugin: primero aplica los cambios pedidos y después informa de cómo quedan. Así el asistente de Studio puede manejar cualquier VST.
  void parametros(const String& pista, int ranura, const var& cambios, const String& filtro) {
    cargarUno(pista, ranura); auto* plug = pluginDe(pista, ranura); if (! plug) { emitir(obj({ { "ev", "parametros" }, { "pista", pista }, { "ranura", ranura }, { "error", String::fromUTF8("Ese plugin no est\xc3\xa1 cargado en el motor.") } })); return; }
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
    // Los plugins solo se destruyen en este hilo, así que se apuntan primero y se consultan después, sin tener la lista tomada
    struct Uno { String pista; int ranura; AudioPluginInstance* plug; }; std::vector<Uno> los; Array<var> l;
    { const ScopedLock le(mez.estructura); for (auto& p : mez.pistas) { if (p->inst) los.push_back({ p->id, -1, p->inst.get() }); for (int r = 0; r < (int) p->ins.size(); ++r) if (p->ins[(size_t) r].plug) los.push_back({ p->id, r, p->ins[(size_t) r].plug.get() }); } }
    for (auto& u : los) { MemoryBlock mb; u.plug->getStateInformation(mb); l.add(obj({ { "pista", u.pista }, { "ranura", u.ranura }, { "estado", mb.toBase64Encoding() } })); }
    emitir(obj({ { "ev", "estados" }, { "plugins", l } }));
  }
  void informarPos() {
    var ev0; { const ScopedLock le(mez.estructura); ev0 = posicion(); } emitir(ev0); }
  var posicion() {
    auto* niv = new DynamicObject(); for (auto& p : mez.pistas) { Array<var> par; par.add(p->nivL.load()); par.add(p->nivR.load()); niv->setProperty(p->id, par); }
    Array<var> m; m.add(mez.nivL.load()); m.add(mez.nivR.load()); niv->setProperty("master", m);
    auto* fxs = new DynamicObject(); for (auto& p : mez.pistas) for (int r = 0; r < (int) p->ins.size(); ++r) if (auto* f = p->ins[(size_t) r].fx.get()) if (f->tipo == "comp") { Array<var> d; d.add(f->red.load()); d.add(f->nivE.load()); d.add(f->nivS.load()); fxs->setProperty(p->id + "/" + String(r), d); }
      else if (f->tipo == "dineq") { Array<var> d; d.add(0); d.add(f->nivE.load()); d.add(f->nivS.load()); for (auto& x : f->din.b) { d.add(roundToInt(x.red.load() * 10) / 10.0); d.add(roundToInt(x.nivel.load() * 10) / 10.0); } fxs->setProperty(p->id + "/" + String(r), d); }
    auto* ev = new DynamicObject(); ev->setProperty("ev", "pos"); ev->setProperty("beat", mez.posSeg.load() * mez.bpm / 60.0); ev->setProperty("sonando", mez.sonando.load()); ev->setProperty("niveles", var(niv)); ev->setProperty("fx", var(fxs));
    if (mez.anPista.load() >= 0 && mez.sonando.load()) { Array<var> es; mez.espectro(es); ev->setProperty("espectro", es); ev->setProperty("espectroDe", mez.anId + "/" + String(mez.anRanuraPedida)); }
    ev->setProperty("carga", roundToInt(mez.carga.exchange(0) * 100)); ev->setProperty("cortes", mez.cortes.load());
    if (mez.escritor.load() != nullptr) { Array<var> en; en.add(mez.entL.exchange(0)); en.add(mez.entR.exchange(0)); ev->setProperty("entrada", en);
      Array<var> pc; int i1, n1, i2, n2; const int hay = mez.colaPicos.getNumReady(); mez.colaPicos.prepareToRead(hay, i1, n1, i2, n2); for (int i = 0; i < n1; ++i) pc.add(mez.picos[i1 + i]); for (int i = 0; i < n2; ++i) pc.add(mez.picos[i2 + i]); mez.colaPicos.finishedRead(n1 + n2); ev->setProperty("picos", pc); }
    return var(ev);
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
