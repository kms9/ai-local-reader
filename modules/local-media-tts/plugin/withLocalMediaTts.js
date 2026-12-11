const { withAndroidManifest, withProjectBuildGradle } = require("@expo/config-plugins");

/**
 * Expo Config Plugin for modules/local-media-tts:
 * 1. Injects FOREGROUND_SERVICE / FOREGROUND_SERVICE_MEDIA_PLAYBACK / WAKE_LOCK permissions
 *    and registers ReaderMediaSessionService (MediaSessionService).
 * 2. Registers local-maven repository for offline sherpa-onnx-2.0.4.aar resolution.
 */
module.exports = function withLocalMediaTts(config) {
  config = withProjectBuildGradle(config, (modConfig) => {
    const repoLine = `    maven { url uri("\${rootDir}/../../../modules/local-media-tts/android/local-maven") }`;
    if (!modConfig.modResults.contents.includes("modules/local-media-tts/android/local-maven")) {
      modConfig.modResults.contents = modConfig.modResults.contents.replace(
        "allprojects {\n  repositories {",
        `allprojects {\n  repositories {\n${repoLine}`
      );
    }
    return modConfig;
  });

  return withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;

    const ensurePermission = (name) => {
      manifest["uses-permission"] = manifest["uses-permission"] || [];
      const exists = manifest["uses-permission"].some(
        (p) => p.$ && p.$["android:name"] === name
      );
      if (!exists) {
        manifest["uses-permission"].push({ $: { "android:name": name } });
      }
    };

    ensurePermission("android.permission.FOREGROUND_SERVICE");
    ensurePermission("android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK");
    ensurePermission("android.permission.WAKE_LOCK");
    ensurePermission("android.permission.POST_NOTIFICATIONS");

    const app = manifest.application && manifest.application[0];
    if (app) {
      app.service = app.service || [];
      const serviceName = "app.logo.localaimdreader.tts.ReaderMediaSessionService";
      const exists = app.service.some(
        (s) => s.$ && s.$["android:name"] === serviceName
      );
      if (!exists) {
        app.service.push({
          $: {
            "android:name": serviceName,
            "android:exported": "true",
            "android:foregroundServiceType": "mediaPlayback",
          },
          "intent-filter": [
            {
              action: [
                {
                  $: {
                    "android:name": "androidx.media3.session.MediaSessionService",
                  },
                },
              ],
            },
          ],
        });
      }
    }

    return modConfig;
  });
};
