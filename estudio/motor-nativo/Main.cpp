// studio-motor — motor nativo de Studio.
// Habla con Studio por la entrada y la salida estándar: una orden JSON por línea, un suceso JSON por línea.
//   {"cmd":"escanear"}                    busca los plugins instalados (VST3 y, en Mac, Audio Units)
//   {"cmd":"lista"}                       devuelve los plugins ya conocidos
//   {"cmd":"dispositivos"}                tarjetas de sonido disponibles y la que está en uso
//   {"cmd":"cargar","id":"…"}             carga un plugin, lo conecta a la tarjeta y abre su ventana
//   {"cmd":"nota","n":60,"vel":100,"ms":600}   toca una nota en el plugin cargado
//   {"cmd":"render","segundos":1}         procesa sin tarjeta y devuelve el nivel (para pruebas)
//   {"cmd":"descargar"}  {"cmd":"salir"}
#include <juce_audio_utils/juce_audio_utils.h>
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

class Motor : public JUCEApplication, private Timer {
public:
  const String getApplicationName() override { return "studio-motor"; }
  const String getApplicationVersion() override { return JUCE_APPLICATION_VERSION_STRING; }
  bool moreThanOneInstanceAllowed() override { return true; }

  void initialise(const String&) override {
    formatos.addDefaultFormats();
    archivoLista = File::getSpecialLocation(File::userApplicationDataDirectory).getChildFile("Studio").getChildFile("plugins.xml");
    if (auto xml = parseXML(archivoLista)) conocidos.recreateFromXml(*xml);
    std::thread([this] { std::string linea; while (std::getline(std::cin, linea)) { String s(CharPointer_UTF8(linea.c_str())); MessageManager::callAsync([this, s] { orden(s); }); } MessageManager::callAsync([this] { quit(); }); }).detach();
    StringArray fs; for (auto* f : formatos.getFormats()) fs.add(f->getName());
    emitir(obj({ { "ev", "listo" }, { "version", getApplicationVersion() }, { "formatos", fs.joinIntoString(", ") }, { "conocidos", conocidos.getNumTypes() } }));
  }
  void shutdown() override { descargar(); }
  void systemRequestedQuit() override { quit(); }

private:
  AudioPluginFormatManager formatos; KnownPluginList conocidos; File archivoLista;
  AudioDeviceManager dispositivos; bool audioAbierto = false; AudioProcessorPlayer reproductor;
  std::unique_ptr<AudioPluginInstance> plugin; std::unique_ptr<VentanaPlugin> ventana;
  // escaneo por pasos, para no bloquear
  std::unique_ptr<PluginDirectoryScanner> escaner; int formatoEnCurso = -1; int encontrados = 0;
  int notaPendiente = -1;

  void orden(const String& texto) {
    auto v = JSON::parse(texto); auto cmd = v["cmd"].toString();
    if (cmd == "escanear") { conocidos.clear(); formatoEnCurso = -1; encontrados = 0; siguienteFormato(); }
    else if (cmd == "lista") lista();
    else if (cmd == "dispositivos") { abrirAudio(); informarAudio(); }
    else if (cmd == "cargar") cargar(v["id"].toString(), (bool) v.getProperty("sinAudio", false));
    else if (cmd == "nota") nota((int) v.getProperty("n", 60), (int) v.getProperty("vel", 100), (int) v.getProperty("ms", 600));
    else if (cmd == "render") render((double) v.getProperty("segundos", 1.0));
    else if (cmd == "descargar") { descargar(); emitir(obj({ { "ev", "descargado" } })); }
    else if (cmd == "salir") quit();
    else emitir(obj({ { "ev", "error" }, { "texto", "Orden desconocida: " + cmd } }));
  }

  // ---------- plugins ----------
  void siguienteFormato() {
    escaner.reset(); ++formatoEnCurso;
    if (formatoEnCurso >= formatos.getNumFormats()) { guardarLista(); emitir(obj({ { "ev", "escaneo-fin" }, { "plugins", conocidos.getNumTypes() } })); lista(); return; }
    auto* f = formatos.getFormat(formatoEnCurso);
    auto muerto = archivoLista.getSiblingFile("escaneo-en-curso.txt");
    escaner = std::make_unique<PluginDirectoryScanner>(conocidos, *f, f->getDefaultLocationsToSearch(), true, muerto, false);
    emitir(obj({ { "ev", "escaneo" }, { "formato", f->getName() }, { "carpetas", f->getDefaultLocationsToSearch().toString() } }));
    MessageManager::callAsync([this] { pasoEscaneo(); });
  }
  void pasoEscaneo() {
    if (! escaner) return; String nombre = escaner->getNextPluginFileThatWillBeScanned();
    if (nombre.isNotEmpty()) emitir(obj({ { "ev", "escaneando" }, { "archivo", File::createFileWithoutCheckingPath(nombre).getFileName() }, { "progreso", escaner->getProgress() } }));
    String n; bool quedan = escaner->scanNextFile(true, n);
    if (quedan) MessageManager::callAsync([this] { pasoEscaneo(); });
    else { for (auto& fallo : escaner->getFailedFiles()) emitir(obj({ { "ev", "plugin-fallido" }, { "archivo", fallo } })); siguienteFormato(); }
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

  // ---------- tarjeta de sonido ----------
  void abrirAudio() {
    if (audioAbierto) return; audioAbierto = true;
    auto error = dispositivos.initialiseWithDefaultDevices(0, 2);
    if (error.isNotEmpty()) emitir(obj({ { "ev", "aviso" }, { "texto", "Tarjeta de sonido: " + error } }));
  }
  void informarAudio() {
    Array<var> tipos;
    for (auto* t : dispositivos.getAvailableDeviceTypes()) { t->scanForDevices(); Array<var> salidas; for (auto& n : t->getDeviceNames(false)) salidas.add(n); tipos.add(obj({ { "tipo", t->getTypeName() }, { "salidas", salidas } })); }
    auto* dev = dispositivos.getCurrentAudioDevice();
    emitir(obj({ { "ev", "dispositivos" }, { "tipos", tipos }, { "enUso", dev ? dev->getName() : String() }, { "frecuencia", dev ? dev->getCurrentSampleRate() : 0.0 }, { "bloque", dev ? dev->getCurrentBufferSizeSamples() : 0 },
                 { "latenciaMs", dev ? (dev->getOutputLatencyInSamples() + dev->getCurrentBufferSizeSamples()) * 1000.0 / dev->getCurrentSampleRate() : 0.0 } }));
  }
};
START_JUCE_APPLICATION(Motor)
