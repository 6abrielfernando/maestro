// Efecto de prueba: baja el nivel a la mitad. Solo sirve para comprobar las inserciones del motor en Linux.
#include <juce_audio_utils/juce_audio_utils.h>
class Mitad : public juce::AudioProcessor {
public:
  Mitad() : AudioProcessor(BusesProperties().withInput("Entrada", juce::AudioChannelSet::stereo(), true).withOutput("Salida", juce::AudioChannelSet::stereo(), true)) {}
  const juce::String getName() const override { return "MitadPrueba"; }
  void prepareToPlay(double, int) override {} void releaseResources() override {}
  void processBlock(juce::AudioBuffer<float>& b, juce::MidiBuffer&) override { b.applyGain(0.5f); }
  bool acceptsMidi() const override { return false; } bool producesMidi() const override { return false; } double getTailLengthSeconds() const override { return 0; }
  juce::AudioProcessorEditor* createEditor() override { return new juce::GenericAudioProcessorEditor(*this); } bool hasEditor() const override { return true; }
  int getNumPrograms() override { return 1; } int getCurrentProgram() override { return 0; } void setCurrentProgram(int) override {} const juce::String getProgramName(int) override { return {}; } void changeProgramName(int, const juce::String&) override {}
  void getStateInformation(juce::MemoryBlock&) override {} void setStateInformation(const void*, int) override {}
};
juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() { return new Mitad(); }
