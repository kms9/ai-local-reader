cmake_minimum_required(VERSION 3.22.1)
project(g2p_jni LANGUAGES CXX)

add_library(g2p_jni SHARED g2p_jni.cpp)

target_compile_features(g2p_jni PRIVATE cxx_std_17)
target_compile_options(g2p_jni PRIVATE -O2 -fvisibility=hidden)

# Enforce 16KB ELF PT_LOAD alignment for Android 15-17 Play Store compliance
target_link_options(g2p_jni PRIVATE -Wl,-z,max-page-size=16384)

target_link_libraries(g2p_jni PRIVATE log dl)
