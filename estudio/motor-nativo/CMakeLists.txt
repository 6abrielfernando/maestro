# Motor nativo de Studio: carga plugins VST3 (y AU en Mac) y saca el audio por la tarjeta.
cmake_minimum_required(VERSION 3.22)
project(StudioMotor VERSION 0.3.0 LANGUAGES C CXX)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_OSX_DEPLOYMENT_TARGET "11.0" CACHE STRING "")
if(MSVC)
  set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

include(FetchContent)
FetchContent_Declare(JUCE GIT_REPOSITORY https://github.com/juce-framework/JUCE.git GIT_TAG 8.0.4 GIT_SHALLOW TRUE)
FetchContent_MakeAvailable(JUCE)

juce_add_gui_app(StudioMotor PRODUCT_NAME "studio-motor" COMPANY_NAME "Studio" BUNDLE_ID "com.gabrielfernando.studio.motor" MICROPHONE_PERMISSION_ENABLED TRUE MICROPHONE_PERMISSION_TEXT "Studio graba audio de tu tarjeta de sonido.")
target_sources(StudioMotor PRIVATE Main.cpp)
target_compile_definitions(StudioMotor PRIVATE
  JUCE_PLUGINHOST_VST3=1 JUCE_PLUGINHOST_AU=1 JUCE_USE_MP3AUDIOFORMAT=1 JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0 JUCE_ASIO=0
  JUCE_DISPLAY_SPLASH_SCREEN=0 JUCE_APPLICATION_NAME_STRING="studio-motor" JUCE_APPLICATION_VERSION_STRING="${PROJECT_VERSION}")
target_link_libraries(StudioMotor PRIVATE juce::juce_audio_utils juce::juce_audio_processors juce::juce_audio_formats juce::juce_audio_devices juce::juce_gui_basics
  PUBLIC juce::juce_recommended_config_flags juce::juce_recommended_lto_flags)

# Solo para pruebas en Linux: un sinte VST3 mínimo con el que comprobar la carga y el procesado.
option(STUDIO_PLUGIN_PRUEBA "Compila el plugin de prueba" OFF)
if(STUDIO_PLUGIN_PRUEBA)
  juce_add_plugin(SintePrueba PRODUCT_NAME "SintePrueba" COMPANY_NAME "Studio" PLUGIN_MANUFACTURER_CODE Stdo PLUGIN_CODE Sprb FORMATS VST3 IS_SYNTH TRUE NEEDS_MIDI_INPUT TRUE COPY_PLUGIN_AFTER_BUILD FALSE)
  target_sources(SintePrueba PRIVATE prueba/Sinte.cpp)
  target_compile_definitions(SintePrueba PUBLIC JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0 JUCE_VST3_CAN_REPLACE_VST2=0)
  target_link_libraries(SintePrueba PRIVATE juce::juce_audio_utils PUBLIC juce::juce_recommended_config_flags)
  juce_add_plugin(MitadPrueba PRODUCT_NAME "MitadPrueba" COMPANY_NAME "Studio" PLUGIN_MANUFACTURER_CODE Stdo PLUGIN_CODE Mprb FORMATS VST3 COPY_PLUGIN_AFTER_BUILD FALSE)
  target_sources(MitadPrueba PRIVATE prueba/Mitad.cpp)
  target_compile_definitions(MitadPrueba PUBLIC JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0 JUCE_VST3_CAN_REPLACE_VST2=0)
  target_link_libraries(MitadPrueba PRIVATE juce::juce_audio_utils PUBLIC juce::juce_recommended_config_flags)
endif()
