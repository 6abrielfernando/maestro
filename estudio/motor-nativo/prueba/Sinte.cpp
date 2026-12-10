// Sinte de prueba: una onda senoidal por nota. Solo sirve para comprobar el motor en Linux.
#include <juce_audio_utils/juce_audio_utils.h>
class Sinte : public juce::AudioProcessor {
public:
  Sinte() : AudioProcessor(BusesProperties().withOutput("Salida", juce::AudioChannelSet::stereo(), true)) {}
  const juce::String getName() const override { return "SintePrueba"; }
  void prepareToPlay(double sr, int) override { frec = sr; }
  void releaseResources() override {}
  void processBlock(juce::AudioBuffer<float>& b, juce::MidiBuffer& m) override {
    b.clear(); int pos = 0;
    auto generar = [&](int hasta) { for (; pos < hasta; ++pos) { if (nota < 0) continue; float v = 0.3f * (float) std::sin(fase); fase += 2.0 * juce::MathConstants<double>::pi * 440.0 * std::pow(2.0, (nota - 69) / 12.0) / frec; for (int c = 0; c < b.getNumChannels(); ++c) b.setSample(c, pos, v); } };
    for (const auto meta : m) { generar(meta.samplePosition); auto msg = meta.getMessage(); if (msg.isNoteOn()) nota = msg.getNoteNumber(); else if (msg.isNoteOff() && msg.getNoteNumber() == nota) nota = -1; }
    generar(b.getNumSamples());
  }
  bool acceptsMidi() const override { return true; } bool producesMidi() const override { return false; } double getTailLengthSeconds() const override { return 0; }
  juce::AudioProcessorEditor* createEditor() override { return new juce::GenericAudioProcessorEditor(*this); } bool hasEditor() const override { return true; }
  int getNumPrograms() override { return 1; } int getCurrentProgram() override { return 0; } void setCurrentProgram(int) override {} const juce::String getProgramName(int) override { return {}; } void changeProgramName(int, const juce::String&) override {}
  void getStateInformation(juce::MemoryBlock&) override {} void setStateInformation(const void*, int) override {}
private: double frec = 44100, fase = 0; int nota = -1;
};
juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() { return new Sinte(); }
