// Efectos e instrumentos propios de Studio, dentro del motor nativo.
// Efectos: compresor, reverb, delay, saturación, filtro y ganancia. Instrumentos: los sintes de Studio y su batería.
#pragma once
#include <juce_audio_utils/juce_audio_utils.h>
#include <vector>
#include <cmath>

namespace interno {
using juce::String; using juce::var;
inline float dbG(double db) { return db <= -60.0 ? 0.0f : (float) std::pow(10.0, db / 20.0); }
inline double num(const var& o, const char* k, double def) { return o.isObject() && o.hasProperty(k) ? (double) o[k] : def; }

// Filtro de segundo orden con las fórmulas del estándar Web Audio (las mismas del EQ del motor interno)
struct Bicuad {
  double b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0, z1[2] = { 0, 0 }, z2[2] = { 0, 0 }; bool activo = false;
  void poner(const String& tipo, double f, double g, double q, double sr) {
    const double pi = juce::MathConstants<double>::pi, w = 2 * pi * juce::jlimit(10.0, sr * 0.49, f) / sr, cw = std::cos(w), sw = std::sin(w); double B0 = 1, B1 = 0, B2 = 0, A0 = 1, A1 = 0, A2 = 0;
    if (tipo == "lowpass" || tipo == "highpass") { const double al = sw / (2 * std::pow(10.0, q / 20.0)); if (tipo == "lowpass") { B0 = (1 - cw) / 2; B1 = 1 - cw; B2 = B0; } else { B0 = (1 + cw) / 2; B1 = -(1 + cw); B2 = B0; } A0 = 1 + al; A1 = -2 * cw; A2 = 1 - al; }
    else if (tipo == "bandpass") { const double al = sw / (2 * juce::jmax(0.05, q)); B0 = al; B1 = 0; B2 = -al; A0 = 1 + al; A1 = -2 * cw; A2 = 1 - al; }
    else if (tipo == "peaking") { const double A = std::pow(10.0, g / 40.0), al = sw / (2 * juce::jmax(0.05, q)); B0 = 1 + al * A; B1 = -2 * cw; B2 = 1 - al * A; A0 = 1 + al / A; A1 = -2 * cw; A2 = 1 - al / A; }
    else if (tipo == "notch") { const double al = sw / (2 * juce::jmax(0.05, q)); B0 = 1; B1 = -2 * cw; B2 = 1; A0 = 1 + al; A1 = -2 * cw; A2 = 1 - al; }
    else if (tipo == "lowshelf" || tipo == "highshelf") { const double A = std::pow(10.0, g / 40.0), al = sw / 2 * std::sqrt(2.0), r = 2 * std::sqrt(A) * al;
      if (tipo == "lowshelf") { B0 = A * ((A + 1) - (A - 1) * cw + r); B1 = 2 * A * ((A - 1) - (A + 1) * cw); B2 = A * ((A + 1) - (A - 1) * cw - r); A0 = (A + 1) + (A - 1) * cw + r; A1 = -2 * ((A - 1) + (A + 1) * cw); A2 = (A + 1) + (A - 1) * cw - r; }
      else { B0 = A * ((A + 1) + (A - 1) * cw + r); B1 = -2 * A * ((A - 1) + (A + 1) * cw); B2 = A * ((A + 1) + (A - 1) * cw - r); A0 = (A + 1) - (A - 1) * cw + r; A1 = 2 * ((A - 1) - (A + 1) * cw); A2 = (A + 1) - (A - 1) * cw - r; } }
    b0 = B0 / A0; b1 = B1 / A0; b2 = B2 / A0; a1 = A1 / A0; a2 = A2 / A0; activo = true;
  }
  inline double uno(double e, int ch) { const double y = b0 * e + z1[ch]; z1[ch] = b1 * e - a1 * y + z2[ch]; z2[ch] = b2 * e - a2 * y; return y; }
  void procesar(float* x, int n, int ch) { for (int i = 0; i < n; ++i) x[i] = (float) uno(x[i], ch); if (std::abs(z1[ch]) < 1e-20) z1[ch] = 0; if (std::abs(z2[ch]) < 1e-20) z2[ch] = 0; }
  void limpiar() { z1[0] = z1[1] = z2[0] = z2[1] = 0; }
};

// ====================== EQ dinámico ======================
// Cuatro bandas. Cada una mide la energía de su zona y baja solo esa zona cuando se pasa del umbral.
// rel: el umbral se compara con el nivel total de la señal (cuánto sobresale la banda), así responde igual en frases suaves y fuertes.
// El mismo cálculo está en ui/dineq-worklet.js para el motor interno: si se cambia uno, se cambia el otro.
struct DinEq {
  static constexpr int BANDAS = 4, PASO = 16;
  struct Banda {
    bool on = false, rel = true; int tipo = 0; double f = 1000, q = 1, umbral = -12, inten = 0.7, rango = 10, ataque = 0.001, relaj = 0.06;
    Bicuad det; double b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0, z1[2] = { 0, 0 }, z2[2] = { 0, 0 }, cw = 1, sw = 0, am = 0.01, ms = 0, msT = 0, env = 0, puesto = 99, ca = 0, cr = 0; std::atomic<float> red { 0 }, nivel { -100 };
  } b[BANDAS];
  double sr = 48000; int cuenta = 0, escucha = -1;
  void limpiar() { for (auto& x : b) { x.det.limpiar(); x.z1[0] = x.z1[1] = x.z2[0] = x.z2[1] = 0; x.ms = x.msT = x.env = 0; x.puesto = 99; x.red = 0; x.nivel = -100; } cuenta = 0; }
  void poner(const var& p, double s) {
    sr = s; escucha = juce::roundToInt(num(p, "escucha", -1));
    for (int i = 0; i < BANDAS; ++i) { auto& x = b[i]; const String k(i + 1); auto v = [&] (const char* n, double d) { return num(p, (String(n) + k).toRawUTF8(), d); };
      const bool antes = x.on; x.on = v("on", 0) >= 0.5; if (x.on && ! antes) { x.det.limpiar(); x.z1[0] = x.z1[1] = x.z2[0] = x.z2[1] = 0; x.ms = x.msT = x.env = 0; }
      x.tipo = juce::jlimit(0, 2, juce::roundToInt(v("tipo", 0))); x.f = juce::jlimit(20.0, sr * 0.45, v("f", 1000)); x.q = juce::jlimit(0.2, 12.0, v("q", 1)); x.umbral = v("umbral", -12); x.inten = juce::jlimit(0.0, 1.0, v("int", 0.7)); x.rango = juce::jlimit(0.0, 24.0, v("rango", 10));
      x.ataque = juce::jlimit(0.0002, 1.0, v("ataque", 0.001)); x.relaj = juce::jlimit(0.005, 3.0, v("relajacion", 0.06)); x.rel = v("rel", 1) >= 0.5;
      const double w = juce::MathConstants<double>::twoPi * x.f / sr; x.cw = std::cos(w); x.sw = std::sin(w); x.puesto = 99;
      x.det.poner(x.tipo == 1 ? "highpass" : x.tipo == 2 ? "lowpass" : "bandpass", x.f, 0, x.tipo == 0 ? x.q : -3.0, sr);
      x.am = 1.0 - std::exp(-1.0 / (juce::jlimit(0.002, 0.02, 2.0 / x.f) * sr)); x.ca = std::exp(-PASO / (x.ataque * sr)); x.cr = std::exp(-PASO / (x.relaj * sr)); if (! x.on) { x.red = 0; x.nivel = -100; } }
  }
  static void coef(Banda& x, double g) {
    const double A = std::pow(10.0, g / 40.0); double B0, B1, B2, A0, A1, A2; const double cw = x.cw;
    if (x.tipo == 0) { const double al = x.sw / (2 * x.q); B0 = 1 + al * A; B1 = -2 * cw; B2 = 1 - al * A; A0 = 1 + al / A; A1 = -2 * cw; A2 = 1 - al / A; }
    else { const double s = x.tipo == 1 ? 1.0 : -1.0, r = std::sqrt(2.0 * A) * x.sw, m = A - 1, t = A + 1;   // estante de agudos (s = 1) o de graves (s = -1)
      B0 = A * (t + s * m * cw + r); B1 = -2 * s * A * (m + s * t * cw); B2 = A * (t + s * m * cw - r); A0 = t - s * m * cw + r; A1 = 2 * s * (m - s * t * cw); A2 = t - s * m * cw - r; }
    x.b0 = B0 / A0; x.b1 = B1 / A0; x.b2 = B2 / A0; x.a1 = A1 / A0; x.a2 = A2 / A0;
  }
  static double exceso(double d) { return d <= -3 ? 0.0 : d >= 3 ? d : (d + 3) * (d + 3) / 12.0; }   // rodilla suave de 6 dB
  void procesar(float* L, float* R, int n) {
    float peor[BANDAS] = { 0, 0, 0, 0 }, alto[BANDAS] = { -100, -100, -100, -100 };
    for (int i = 0; i < n; ++i) {
      const double l = L[i], r = R[i], tot = juce::jmax(l * l, r * r); const bool toca = cuenta == 0; if (++cuenta >= PASO) cuenta = 0; double yl = l, yr = r, el = 0, er = 0;
      for (int k = 0; k < BANDAS; ++k) { auto& x = b[k]; if (! x.on && escucha != k) continue;
        const double dl = x.det.uno(l, 0), dr = x.det.uno(r, 1); if (escucha == k) { el = dl; er = dr; } if (! x.on) continue;
        x.ms += x.am * (juce::jmax(dl * dl, dr * dr) - x.ms); x.msT += x.am * (tot - x.msT);
        if (toca) {
          const double nt = 10 * std::log10(2 * x.msT + 1e-12), nb = 10 * std::log10(2 * x.ms + 1e-12), med = x.rel ? (nt < -55 ? -100.0 : nb - nt) : nb, obj = -juce::jmin(x.rango, exceso(med - x.umbral) * x.inten);
          x.env = obj + (x.env - obj) * (obj < x.env ? x.ca : x.cr); if (x.env > -1e-4) x.env = 0; if (std::abs(x.env - x.puesto) > 0.01) { coef(x, x.env); x.puesto = x.env; }
          peor[k] = juce::jmin(peor[k], (float) x.env); alto[k] = juce::jmax(alto[k], (float) med); }
        auto uno = [&x] (double e, int c) { const double y = x.b0 * e + x.z1[c]; x.z1[c] = x.b1 * e - x.a1 * y + x.z2[c]; x.z2[c] = x.b2 * e - x.a2 * y; return y; };
        yl = uno(yl, 0); yr = uno(yr, 1); }
      if (escucha >= 0) { yl = el; yr = er; } L[i] = (float) yl; R[i] = (float) yr;
    }
    for (int k = 0; k < BANDAS; ++k) if (b[k].on) { b[k].red = peor[k]; if (alto[k] > -100) b[k].nivel = alto[k]; else if (n >= PASO) b[k].nivel = -100; }
  }
};

// ====================== efectos de inserción ======================
struct Fx {
  String tipo; double sr = 48000, bpm = 120;
  float umbral = -18, ratio = 4, ataque = 0.01f, relajacion = 0.2f, ganancia = 0;      // compresor (y ganancia)
  float mezcla = 0.25f, decaimiento = 2.2f, predelay = 0.02f, brillo = 7000;             // reverb
  float tiempo = 0.5f, realim = 0.35f, tono = 5000;                                      // delay
  float cantidad = 0.3f, salida = 0;                                                     // saturación
  float corte = 2000, reson = 1; int tipoF = 0;                                          // filtro
  double env = 0; std::atomic<float> red { 0 }, nivE { 0 }, nivS { 0 };
  juce::Reverb rev; juce::AudioBuffer<float> linea; int pos = 0; float lp[2] = { 0, 0 }; Bicuad bq; std::vector<float> tL, tR; DinEq din;

  static bool conocido(const String& t) { return t == "comp" || t == "reverb" || t == "delay" || t == "sat" || t == "filtro" || t == "gan" || t == "dineq"; }
  void preparar(double s, int bloque) { sr = s; linea.setSize(2, (int) (sr * 4.2) + 8); linea.clear(); pos = 0; lp[0] = lp[1] = 0; rev.setSampleRate(sr); rev.reset(); env = 0; bq.limpiar(); din.sr = sr; din.limpiar(); tL.assign((size_t) bloque * 2 + 16, 0.0f); tR.assign((size_t) bloque * 2 + 16, 0.0f); }
  void poner(const var& p, double tempo) {
    bpm = tempo; umbral = (float) num(p, "umbral", -18); ratio = (float) juce::jmax(1.0, num(p, "ratio", 4)); ataque = (float) num(p, "ataque", 0.01); relajacion = (float) num(p, "relajacion", 0.2); ganancia = (float) num(p, "ganancia", 0);
    mezcla = (float) num(p, "mezcla", tipo == "delay" ? 0.3 : 0.25); decaimiento = (float) num(p, "decaimiento", 2.2); predelay = (float) num(p, "predelay", 0.02); brillo = (float) num(p, "brillo", 7000);
    tiempo = (float) num(p, "tiempo", 0.5); realim = (float) num(p, "realim", 0.35); tono = (float) num(p, "tono", 5000); cantidad = (float) num(p, "cantidad", 0.3); salida = (float) num(p, "salida", 0);
    corte = (float) num(p, "corte", 2000); reson = (float) num(p, "reson", 1); tipoF = juce::jlimit(0, 2, juce::roundToInt(num(p, "tipo", 0)));
    if (tipo == "reverb") { juce::Reverb::Parameters rp; const double realim = std::pow(10.0, -3.0 * 0.03 / (1.8 * juce::jmax(0.2f, decaimiento))); rp.roomSize = (float) juce::jlimit(0.0, 1.0, (realim - 0.7) / 0.28); rp.damping = (float) juce::jlimit(0.0, 1.0, (1.0 - brillo / 16000.0) * 0.8); rp.wetLevel = 0.17f; rp.dryLevel = 0; rp.width = 1; rp.freezeMode = 0; rev.setParameters(rp); }
    if (tipo == "dineq") din.poner(p, sr);
    if (tipo == "filtro") bq.poner(tipoF == 1 ? "highpass" : tipoF == 2 ? "bandpass" : "lowpass", corte, 0, reson, sr);
  }
  // Curva del compresor (dB de entrada → dB de salida), con rodilla suave de 6 dB
  double curva(double e) const { const double k = 6.0, c = umbral; return e < c - k / 2 ? e : e > c + k / 2 ? c + (e - c) / ratio : e + (1.0 / ratio - 1.0) * (e - c + k / 2) * (e - c + k / 2) / (2 * k); }
  void procesar(float* L, float* R, int n) {
    if (tipo == "comp") {
      const double ca = std::exp(-1.0 / (juce::jmax(0.0005f, ataque) * sr)), cr = std::exp(-1.0 / (juce::jmax(0.005f, relajacion) * sr)); const float post = dbG(ganancia - curva(0.0) * 0.6); float pe = 0, ps = 0; double minimo = 0;
      for (int i = 0; i < n; ++i) { const float x = juce::jmax(std::abs(L[i]), std::abs(R[i])); pe = juce::jmax(pe, x); const double xdb = 20.0 * std::log10((double) x + 1e-9), obj = curva(xdb) - xdb; env = obj + (env - obj) * (obj < env ? ca : cr); minimo = juce::jmin(minimo, env);
        const float g = (float) std::pow(10.0, env / 20.0) * post; L[i] *= g; R[i] *= g; ps = juce::jmax(ps, std::abs(L[i]), std::abs(R[i])); }
      red = (float) minimo; nivE = pe; nivS = ps;
    } else if (tipo == "reverb") {
      const int N = linea.getNumSamples(), D = juce::jlimit(0, N - 2, (int) (predelay * sr)); float* dl = linea.getWritePointer(0); float* dr = linea.getWritePointer(1); n = juce::jmin(n, (int) tL.size());
      for (int i = 0; i < n; ++i) { dl[pos] = L[i]; dr[pos] = R[i]; const int k = (pos - D + N) % N; tL[(size_t) i] = dl[k]; tR[(size_t) i] = dr[k]; pos = (pos + 1) % N; }
      rev.processStereo(tL.data(), tR.data(), n); const float seco = (float) std::cos(mezcla * juce::MathConstants<double>::halfPi), moj = (float) std::sin(mezcla * juce::MathConstants<double>::halfPi);
      for (int i = 0; i < n; ++i) { L[i] = L[i] * seco + tL[(size_t) i] * moj; R[i] = R[i] * seco + tR[(size_t) i] * moj; }
    } else if (tipo == "delay") {
      const int N = linea.getNumSamples(), D = juce::jlimit(8, N - 2, (int) (juce::jlimit(0.01, 4.0, tiempo * 60.0 / bpm) * sr)); const float a = (float) (1.0 - std::exp(-2.0 * juce::MathConstants<double>::pi * tono / sr)); float* dl = linea.getWritePointer(0); float* dr = linea.getWritePointer(1);
      for (int i = 0; i < n; ++i) { const int k = (pos - D + N) % N; lp[0] += a * (dl[k] - lp[0]); lp[1] += a * (dr[k] - lp[1]); dl[pos] = L[i] + lp[0] * realim; dr[pos] = R[i] + lp[1] * realim; L[i] += lp[0] * mezcla; R[i] += lp[1] * mezcla; pos = (pos + 1) % N; }
      if (std::abs(lp[0]) < 1e-20f) lp[0] = 0; if (std::abs(lp[1]) < 1e-20f) lp[1] = 0;
    } else if (tipo == "sat") {
      const float k = 1 + cantidad * 30, norma = 1.0f / std::tanh(k), g = dbG(salida) / (1 + cantidad * 0.8f);
      for (int i = 0; i < n; ++i) { L[i] = std::tanh(k * juce::jlimit(-1.0f, 1.0f, L[i])) * norma * g; R[i] = std::tanh(k * juce::jlimit(-1.0f, 1.0f, R[i])) * norma * g; }
    } else if (tipo == "dineq") { float pe = 0, ps = 0; for (int i = 0; i < n; ++i) pe = juce::jmax(pe, std::abs(L[i]), std::abs(R[i])); din.procesar(L, R, n); for (int i = 0; i < n; ++i) ps = juce::jmax(ps, std::abs(L[i]), std::abs(R[i])); nivE = pe; nivS = ps;
    } else if (tipo == "filtro") { bq.procesar(L, n, 0); bq.procesar(R, n, 1); }
    else { const float g = dbG(ganancia); for (int i = 0; i < n; ++i) { L[i] *= g; R[i] *= g; } }
  }
};

// ====================== instrumentos ======================
struct Preset { struct Osc { int forma; int semis; float g; float det; }; std::vector<Osc> osc; float a = 0.004f, d = 1.6f, s = 0.15f, r = 0.35f, corte = 3200, envF = 2500; bool bateria = false; };
// formas: 0 seno, 1 triángulo, 2 sierra, 3 cuadrada (sierra y cuadrada salen a 0,85: el nivel de las ondas de Web Audio)
inline Preset presetDe(const String& nombre) {
  Preset p;
  if (nombre == "Bajo") { p.osc = { { 2, -12, 0.8f, 0 }, { 3, -12, 0.4f, 0 } }; p.a = 0.004f; p.d = 0.3f; p.s = 0.6f; p.r = 0.12f; p.corte = 500; p.envF = 1800; }
  else if (nombre == "Pad") { p.osc = { { 2, 0, 0.5f, -7 }, { 2, 0, 0.5f, 7 } }; p.a = 0.5f; p.d = 1; p.s = 0.8f; p.r = 1.2f; p.corte = 1800; p.envF = 600; }
  else if (nombre == "Solista") { p.osc = { { 3, 0, 0.6f, 0 }, { 2, 0, 0.5f, 6 } }; p.a = 0.01f; p.d = 0.2f; p.s = 0.7f; p.r = 0.2f; p.corte = 2600; p.envF = 2200; }
  else if (nombre == String::fromUTF8("\xc3\x93rgano")) { p.osc = { { 0, 0, 0.7f, 0 }, { 0, 12, 0.5f, 0 }, { 0, 19, 0.3f, 0 } }; p.a = 0.008f; p.d = 0.05f; p.s = 1; p.r = 0.08f; p.corte = 6000; p.envF = 0; }
  else if (nombre == "Cuerdas") { p.osc = { { 2, 0, 0.45f, -9 }, { 2, 0, 0.45f, 9 }, { 2, 12, 0.15f, 0 } }; p.a = 0.18f; p.d = 0.6f; p.s = 0.85f; p.r = 0.5f; p.corte = 3000; p.envF = 800; }
  else if (nombre == String::fromUTF8("Bater\xc3\xad" "a")) p.bateria = true;
  else { p.osc = { { 0, 0, 1, 0 }, { 1, 12, 0.25f, 0 } }; }   // Piano eléctrico
  return p;
}

struct Sinte {
  Preset p; double sr = 48000, tiempo = 0; juce::Random azar { 20261210 };
  struct Voz { bool viva = false, suelta = false, retenida = false; int n = 0; double fase[3] = { 0, 0, 0 }, t = 0, tSuelta = 0; float vel = 0, nivelAlSoltar = 0, v127 = 0; Bicuad f; int cuenta = 0; };
  struct Golpe { bool vivo = false; bool ruido = false; double t = 0, dur = 0.1, f0 = 100, f1 = 50, fase = 0; float gan = 1; int forma = 0; Bicuad f; };
  Voz voces[32]; Golpe golpes[24]; bool pedal = false; float expr = 1, exprObj = 1, modCents = 0, bendCents = 0, brilloCents = 0;

  void preparar(double s) { sr = s; }
  void callar() { for (auto& v : voces) if (v.viva && ! v.suelta) soltar(v); for (auto& v : voces) v.retenida = false; pedal = false; }
  void soltar(Voz& v) { v.suelta = true; v.retenida = false; v.tSuelta = v.t; v.nivelAlSoltar = vca(v); }
  float vca(const Voz& v) const { if (v.t < p.a) return v.vel * (float) (v.t / p.a); return v.vel * p.s + (v.vel - v.vel * p.s) * (float) std::exp(-(v.t - p.a) / (p.d / 3.0)); }
  void notaOn(int n, int vel) {
    const float g = (float) std::pow(vel / 127.0, 1.5) * 0.35f;
    if (p.bateria) { golpear(n, g * 2.2f); return; }
    Voz* libre = nullptr; for (auto& v : voces) if (! v.viva) { libre = &v; break; }
    if (! libre) { libre = &voces[0]; for (auto& v : voces) if (v.t > libre->t) libre = &v; }
    *libre = Voz(); libre->viva = true; libre->n = n; libre->vel = g; libre->v127 = (float) vel;
  }
  void notaOff(int n) { for (auto& v : voces) if (v.viva && ! v.suelta && v.n == n) { if (pedal) v.retenida = true; else soltar(v); } }
  void golpe(bool esRuido, double dur, double f0, double f1, float gan, int forma, const char* filtro = nullptr) {
    Golpe* g = nullptr; for (auto& x : golpes) if (! x.vivo) { g = &x; break; } if (! g) g = &golpes[0];
    *g = Golpe(); g->vivo = true; g->ruido = esRuido; g->dur = dur; g->f0 = f0; g->f1 = f1; g->gan = gan; g->forma = forma; if (esRuido && filtro) g->f.poner(filtro, f0, 0, 1, sr);
  }
  void golpear(int n, float g) {   // batería sintetizada según la nota General MIDI
    auto tono = [&] (double f0, double f1, double dur, float gan, int forma = 0) { golpe(false, dur, f0, f1, gan * g, forma); };
    auto ruido = [&] (double dur, const char* tipo, double fr, float gan) { golpe(true, dur, fr, fr, gan * g, 0, tipo); };
    if (n == 35 || n == 36) tono(150, 45, 0.35, 1.2f);
    else if (n == 38 || n == 40) { tono(220, 160, 0.12, 0.5f, 1); ruido(0.2, "highpass", 1500, 0.7f); }
    else if (n == 37 || n == 39) ruido(0.08, "bandpass", 1800, 0.9f);
    else if (n == 42 || n == 44) ruido(0.05, "highpass", 7000, 0.5f);
    else if (n == 46) ruido(0.35, "highpass", 6500, 0.5f);
    else if (n == 49 || n == 57 || n == 55) ruido(1.2, "highpass", 5000, 0.45f);
    else if (n == 51 || n == 59 || n == 53) ruido(0.6, "bandpass", 8000, 0.35f);
    else if (n >= 41 && n <= 50) tono(90 + (n - 41) * 18, 60 + (n - 41) * 12, 0.3, 0.9f);
    else ruido(0.1, "bandpass", 3000, 0.4f);
  }
  void mensaje(const juce::MidiMessage& m) {
    if (m.isNoteOn()) notaOn(m.getNoteNumber(), m.getVelocity());
    else if (m.isNoteOff()) notaOff(m.getNoteNumber());
    else if (m.isController()) { const int c = m.getControllerNumber(), v = m.getControllerValue();
      if (c == 64) { pedal = v >= 64; if (! pedal) for (auto& x : voces) if (x.viva && x.retenida) soltar(x); }
      else if (c == 11) exprObj = (float) ((v / 127.0) * (v / 127.0)); else if (c == 1) modCents = v / 127.0f * 60; else if (c == 74) brilloCents = (v - 64) / 64.0f * 2400; }
    else if (m.isPitchWheel()) bendCents = (m.getPitchWheelValue() - 8192) / 8191.0f * 200;
    else if (m.isAllNotesOff() || m.isAllSoundOff()) callar();
  }
  static inline double blep(double t, double dt) { if (t < dt) { t /= dt; return t + t - t * t - 1.0; } if (t > 1.0 - dt) { t = (t - 1.0) / dt; return t * t + t + t + 1.0; } return 0.0; }
  void tramo(float* L, float* R, int n) {
    const double dt = 1.0 / sr, dosPi = juce::MathConstants<double>::twoPi;
    for (int i = 0; i < n; ++i) {
      double s = 0; const double vib = modCents > 0.01f ? modCents * std::sin(dosPi * 5.5 * tiempo) : 0.0; expr += (exprObj - expr) * 0.002f;
      for (auto& v : voces) { if (! v.viva) continue;
        float nivel; if (v.suelta) { const double tr = v.t - v.tSuelta; nivel = v.nivelAlSoltar * (float) std::exp(-tr / (p.r / 4.0)); if (tr > p.r * 1.5 + 0.05) { v.viva = false; continue; } } else nivel = vca(v);
        if (v.cuenta-- <= 0) { v.cuenta = 32; const double c0 = juce::jmin(18000.0, (double) p.corte + p.envF * (v.v127 / 127.0)), fc = (v.t < p.a ? c0 : p.corte + (c0 - p.corte) * std::exp(-(v.t - p.a) / (p.d / 3.0))) * std::pow(2.0, brilloCents / 1200.0); v.f.poner("lowpass", juce::jlimit(30.0, 18000.0, fc), 0, 0.8, sr); }
        double x = 0; int k = 0;
        for (auto& o : p.osc) { if (k >= 3) break; const double fr = 440.0 * std::pow(2.0, (v.n + o.semis - 69) / 12.0 + (o.det + bendCents + vib) / 1200.0), inc = juce::jmin(0.45, fr * dt); double& ph = v.fase[k++]; double y;
          if (o.forma == 0) y = std::sin(dosPi * ph); else if (o.forma == 1) y = ph < 0.25 ? 4.0 * ph : ph < 0.75 ? 2.0 - 4.0 * ph : 4.0 * ph - 4.0; else if (o.forma == 2) { const double q = ph < 0.5 ? ph + 0.5 : ph - 0.5; y = 2.0 * q - 1.0 - blep(q, inc); } else { y = (ph < 0.5 ? 1.0 : -1.0) + blep(ph, inc) - blep(std::fmod(ph + 0.5, 1.0), inc); }
          x += y * o.g * (o.forma >= 2 ? 0.85 : 1.0); ph += inc; if (ph >= 1.0) ph -= 1.0; }
        s += v.f.uno(x, 0) * nivel; v.t += dt; }
      for (auto& g : golpes) { if (! g.vivo) continue; if (g.t > g.dur + 0.02) { g.vivo = false; continue; }
        const double amp = g.gan * std::pow(0.0008 / juce::jmax(0.0009f, g.gan), juce::jmin(1.0, g.t / g.dur)); double y;
        if (g.ruido) y = g.f.uno(azar.nextDouble() * 2.0 - 1.0, 0); else { const double fr = g.f0 * std::pow(g.f1 / g.f0, juce::jmin(1.0, g.t / (g.dur * 0.6))); g.fase += fr * dt; if (g.fase >= 1.0) g.fase -= 1.0; y = g.forma == 1 ? (g.fase < 0.25 ? 4.0 * g.fase : g.fase < 0.75 ? 2.0 - 4.0 * g.fase : 4.0 * g.fase - 4.0) : std::sin(dosPi * g.fase); }
        s += y * amp; g.t += dt; }
      const float o = (float) s * expr; L[i] += o; R[i] += o; tiempo += dt;
    }
  }
  // Mezcla n muestras en L y R (sumando), atendiendo a los mensajes MIDI en su posición
  void procesar(float* L, float* R, int n, const juce::MidiBuffer& midi) {
    int hecho = 0; for (const auto meta : midi) { const int pos = juce::jlimit(0, n, meta.samplePosition); if (pos > hecho) { tramo(L + hecho, R + hecho, pos - hecho); hecho = pos; } mensaje(meta.getMessage()); }
    if (n > hecho) tramo(L + hecho, R + hecho, n - hecho);
  }
};
// ====================== Pads: 16 sonidos disparados por las notas 36 a 51, con capas de fuerza ======================
// Studio ya entrega cada muestra procesada (recorte, fundidos, punch, EQ y compresor). Aquí solo se dispara:
// fuerza de la nota, volumen, panorama, tono, modo (golpe entero o mantener) y grupos de corte.
struct Pads {
  // Una capa suena hasta cierta fuerza (1 a 127). Varias capas con la misma fuerza son variaciones: se turnan
  struct Capa { std::shared_ptr<juce::AudioBuffer<float>> buf; float gan = 1; int hasta = 127; };
  struct Pad { std::vector<Capa> capas; float gan = 1, pan = 0, sens = 1; double paso = 1; int grupo = 0, turno = 0; bool mantener = false; };
  struct Voz { std::shared_ptr<juce::AudioBuffer<float>> buf; bool viva = false, suelta = false; int pad = -1; double pos = 0; float g = 0, cola = 1; };
  Pad pad[16]; Voz voces[32]; double sr = 48000; float kCola = 0.999f;
  void preparar(double s) { sr = s; kCola = (float) std::exp(-1.0 / (0.012 * sr)); }
  void callar() { for (auto& v : voces) if (v.viva) v.suelta = true; }
  void on(int n, int vel) {
    const int i = n - 36; if (i < 0 || i > 15 || pad[i].capas.empty() || vel < 1) return; auto& q = pad[i];
    int hasta = 1000, tope = 0, cuantas = 0; for (auto& c : q.capas) { if (c.hasta >= vel) hasta = juce::jmin(hasta, c.hasta); tope = juce::jmax(tope, c.hasta); } if (hasta == 1000) hasta = tope;
    for (auto& c : q.capas) if (c.hasta == hasta) ++cuantas; int toca = q.turno % cuantas; q.turno = (q.turno + 1) % 100000; const Capa* capa = nullptr; for (auto& c : q.capas) if (c.hasta == hasta && toca-- == 0) { capa = &c; break; }
    if (capa == nullptr || ! capa->buf || capa->buf->getNumSamples() < 2) return;
    for (auto& v : voces) if (v.viva && (v.pad == i || (pad[i].grupo > 0 && pad[v.pad].grupo == pad[i].grupo))) v.suelta = true;   // redisparo y grupo de corte
    Voz* libre = nullptr; for (auto& v : voces) if (! v.viva) { libre = &v; break; }
    if (! libre) { libre = &voces[0]; for (auto& v : voces) if (v.pos > libre->pos) libre = &v; }
    *libre = Voz(); libre->viva = true; libre->pad = i; libre->buf = capa->buf; libre->g = (float) std::pow(vel / 127.0, 1.5 * q.sens) * q.gan * capa->gan;
  }
  void off(int n) { const int i = n - 36; if (i < 0 || i > 15 || ! pad[i].mantener) return; for (auto& v : voces) if (v.viva && v.pad == i) v.suelta = true; }
  void mensaje(const juce::MidiMessage& m) { if (m.isNoteOn()) on(m.getNoteNumber(), m.getVelocity()); else if (m.isNoteOff()) off(m.getNoteNumber()); else if (m.isAllNotesOff() || m.isAllSoundOff()) callar(); }
  void tramo(float* L, float* R, int n) {
    for (auto& v : voces) { if (! v.viva) continue; const Pad& p = pad[v.pad]; const auto& b = *v.buf; const int largo = b.getNumSamples(); const bool estereo = b.getNumChannels() > 1;
      const float* a = b.getReadPointer(0); const float* c = estereo ? b.getReadPointer(1) : a;
      // Mismas leyes de panorama que Web Audio: mono a potencia constante, estéreo como balance
      const double x = p.pan <= 0 ? p.pan + 1.0 : p.pan, gi = std::cos(x * juce::MathConstants<double>::halfPi), gd = std::sin(x * juce::MathConstants<double>::halfPi), th = (p.pan + 1.0) * juce::MathConstants<double>::pi / 4.0;
      for (int i = 0; i < n; ++i) { const int k = (int) v.pos; if (k >= largo - 1) { v.viva = false; break; } const float f = (float) (v.pos - k), l = a[k] + (a[k + 1] - a[k]) * f, r = c[k] + (c[k + 1] - c[k]) * f, g = v.g * v.cola;
        if (! estereo) { L[i] += l * g * (float) std::cos(th); R[i] += l * g * (float) std::sin(th); }
        else if (p.pan <= 0) { L[i] += (l + r * (float) gi) * g; R[i] += r * (float) gd * g; } else { L[i] += l * (float) gi * g; R[i] += (l * (float) gd + r) * g; }
        v.pos += p.paso; if (v.suelta) { v.cola *= kCola; if (v.cola < 0.001f) { v.viva = false; break; } } } }
  }
  void procesar(float* L, float* R, int n, const juce::MidiBuffer& midi) {
    int hecho = 0; for (const auto meta : midi) { const int pos = juce::jlimit(0, n, meta.samplePosition); if (pos > hecho) { tramo(L + hecho, R + hecho, pos - hecho); hecho = pos; } mensaje(meta.getMessage()); }
    if (n > hecho) tramo(L + hecho, R + hecho, n - hecho);
  }
};
}   // namespace interno
