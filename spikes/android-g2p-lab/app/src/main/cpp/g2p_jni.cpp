#include <android/log.h>
#include <dlfcn.h>
#include <jni.h>

#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

#define ORT_API_VERSION 17
#include "onnxruntime_c_api.h"

#define LOG_TAG "OpenPhonemizerJNI"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

namespace {

using OrtGetApiBaseFn = const OrtApiBase* (*)(void);

const OrtApi* g_ort = nullptr;
OrtEnv* g_env = nullptr;

bool EnsureOrtLoaded() {
  if (g_ort != nullptr && g_env != nullptr) return true;

  // Reuse the libonnxruntime.so already bundled & loaded by sherpa-onnx (zero duplicate .so!)
  void* handle = dlopen("libonnxruntime.so", RTLD_NOW | RTLD_GLOBAL);
  if (!handle) {
    LOGE("dlopen(libonnxruntime.so) failed: %s", dlerror());
    return false;
  }

  auto get_api_base = reinterpret_cast<OrtGetApiBaseFn>(dlsym(handle, "OrtGetApiBase"));
  if (!get_api_base) {
    LOGE("dlsym(OrtGetApiBase) failed: %s", dlerror());
    return false;
  }

  const OrtApiBase* base = get_api_base();
  if (!base) {
    LOGE("OrtGetApiBase() returned null");
    return false;
  }

  g_ort = base->GetApi(ORT_API_VERSION);
  if (!g_ort) {
    LOGE("GetApi(%d) returned null", ORT_API_VERSION);
    return false;
  }

  OrtStatus* st = g_ort->CreateEnv(ORT_LOGGING_LEVEL_WARNING, "open_phonemizer_g2p", &g_env);
  if (st != nullptr) {
    LOGE("CreateEnv failed: %s", g_ort->GetErrorMessage(st));
    g_ort->ReleaseStatus(st);
    return false;
  }

  LOGI("Bound to existing libonnxruntime.so via ORT C API v%d", ORT_API_VERSION);
  return true;
}

struct G2pSessionHolder {
  OrtSession* session = nullptr;
  OrtMemoryInfo* mem_info = nullptr;
};

}  // namespace

extern "C" JNIEXPORT jlong JNICALL
Java_app_logo_g2plab_OpenPhonemizerNative_nativeCreateSession(
    JNIEnv* env,
    jobject /*thiz*/,
    jstring jModelPath,
    jint numThreads) {
  if (!EnsureOrtLoaded()) return 0L;

  const char* path_c = env->GetStringUTFChars(jModelPath, nullptr);
  if (!path_c) return 0L;
  std::string model_path(path_c);
  env->ReleaseStringUTFChars(jModelPath, path_c);

  OrtSessionOptions* opts = nullptr;
  OrtStatus* st = g_ort->CreateSessionOptions(&opts);
  if (st != nullptr) {
    LOGE("CreateSessionOptions failed: %s", g_ort->GetErrorMessage(st));
    g_ort->ReleaseStatus(st);
    return 0L;
  }

  st = g_ort->SetIntraOpNumThreads(opts, numThreads > 0 ? numThreads : 2);
  if (st) g_ort->ReleaseStatus(st);
  st = g_ort->SetSessionGraphOptimizationLevel(opts, ORT_ENABLE_BASIC);
  if (st) g_ort->ReleaseStatus(st);

  OrtSession* session = nullptr;
  st = g_ort->CreateSession(g_env, model_path.c_str(), opts, &session);
  g_ort->ReleaseSessionOptions(opts);
  if (st != nullptr) {
    LOGE("CreateSession(%s) failed: %s", model_path.c_str(), g_ort->GetErrorMessage(st));
    g_ort->ReleaseStatus(st);
    return 0L;
  }

  OrtMemoryInfo* mem_info = nullptr;
  st = g_ort->CreateCpuMemoryInfo(OrtArenaAllocator, OrtMemTypeDefault, &mem_info);
  if (st != nullptr) {
    LOGE("CreateCpuMemoryInfo failed: %s", g_ort->GetErrorMessage(st));
    g_ort->ReleaseStatus(st);
    g_ort->ReleaseSession(session);
    return 0L;
  }

  auto* holder = new G2pSessionHolder{session, mem_info};
  LOGI("Loaded OpenPhonemizer ONNX session from %s", model_path.c_str());
  return reinterpret_cast<jlong>(holder);
}

extern "C" JNIEXPORT jintArray JNICALL
Java_app_logo_g2plab_OpenPhonemizerNative_nativePredictArgmax(
    JNIEnv* env,
    jobject /*thiz*/,
    jlong handle,
    jlongArray jInputIds) {
  if (handle == 0L || g_ort == nullptr || jInputIds == nullptr) return nullptr;
  auto* holder = reinterpret_cast<G2pSessionHolder*>(handle);

  jsize seq_len = env->GetArrayLength(jInputIds);
  if (seq_len <= 0) return nullptr;

  std::vector<int64_t> input_ids(static_cast<size_t>(seq_len));
  env->GetLongArrayRegion(jInputIds, 0, seq_len, reinterpret_cast<jlong*>(input_ids.data()));

  int64_t input_shape[2] = {1, static_cast<int64_t>(seq_len)};
  OrtValue* input_tensor = nullptr;
  OrtStatus* st = g_ort->CreateTensorWithDataAsOrtValue(
      holder->mem_info,
      input_ids.data(),
      input_ids.size() * sizeof(int64_t),
      input_shape,
      2,
      ONNX_TENSOR_ELEMENT_DATA_TYPE_INT64,
      &input_tensor);
  if (st != nullptr) {
    LOGE("CreateTensor failed: %s", g_ort->GetErrorMessage(st));
    g_ort->ReleaseStatus(st);
    return nullptr;
  }

  const char* input_names[1] = {"text"};
  const char* output_names[1] = {"logits"};
  OrtValue* output_tensor = nullptr;

  st = g_ort->Run(
      holder->session,
      nullptr,
      input_names,
      &input_tensor,
      1,
      output_names,
      1,
      &output_tensor);
  g_ort->ReleaseValue(input_tensor);

  if (st != nullptr || output_tensor == nullptr) {
    if (st) {
      LOGE("ORT Run failed: %s", g_ort->GetErrorMessage(st));
      g_ort->ReleaseStatus(st);
    }
    return nullptr;
  }

  OrtTensorTypeAndShapeInfo* shape_info = nullptr;
  st = g_ort->GetTensorTypeAndShape(output_tensor, &shape_info);
  if (st != nullptr) {
    LOGE("GetTensorTypeAndShape failed: %s", g_ort->GetErrorMessage(st));
    g_ort->ReleaseStatus(st);
    g_ort->ReleaseValue(output_tensor);
    return nullptr;
  }

  size_t num_dims = 0;
  g_ort->GetDimensionsCount(shape_info, &num_dims);
  std::vector<int64_t> dims(num_dims, 0);
  if (num_dims > 0) {
    g_ort->GetDimensions(shape_info, dims.data(), num_dims);
  }
  g_ort->ReleaseTensorTypeAndShapeInfo(shape_info);

  if (num_dims != 3 || dims[0] != 1 || dims[1] <= 0 || dims[2] <= 0) {
    LOGE("Unexpected logits dims count=%zu", num_dims);
    g_ort->ReleaseValue(output_tensor);
    return nullptr;
  }

  const int64_t out_len = dims[1];
  const int64_t vocab_size = dims[2];
  float* logits = nullptr;
  st = g_ort->GetTensorMutableData(output_tensor, reinterpret_cast<void**>(&logits));
  if (st != nullptr || logits == nullptr) {
    if (st) g_ort->ReleaseStatus(st);
    g_ort->ReleaseValue(output_tensor);
    return nullptr;
  }

  std::vector<jint> argmax(static_cast<size_t>(out_len));
  for (int64_t t = 0; t < out_len; ++t) {
    const float* row = logits + t * vocab_size;
    int64_t best_idx = 0;
    float best_val = row[0];
    for (int64_t v = 1; v < vocab_size; ++v) {
      if (row[v] > best_val) {
        best_val = row[v];
        best_idx = v;
      }
    }
    argmax[static_cast<size_t>(t)] = static_cast<jint>(best_idx);
  }

  g_ort->ReleaseValue(output_tensor);

  jintArray result = env->NewIntArray(static_cast<jsize>(out_len));
  if (result != nullptr) {
    env->SetIntArrayRegion(result, 0, static_cast<jsize>(out_len), argmax.data());
  }
  return result;
}

extern "C" JNIEXPORT void JNICALL
Java_app_logo_g2plab_OpenPhonemizerNative_nativeReleaseSession(
    JNIEnv* /*env*/,
    jobject /*thiz*/,
    jlong handle) {
  if (handle == 0L || g_ort == nullptr) return;
  auto* holder = reinterpret_cast<G2pSessionHolder*>(handle);
  if (holder->session) g_ort->ReleaseSession(holder->session);
  if (holder->mem_info) g_ort->ReleaseMemoryInfo(holder->mem_info);
  delete holder;
}
