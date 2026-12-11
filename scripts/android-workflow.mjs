#!/usr/bin/env node
/**
 * Standardizes the committed `apps/mobile/android/` workflow:
 * - `prebuild [--clean]`: runs `expo prebuild --platform android` while preserving
 *   gitignored `local.properties` and `gradlew` executable permissions.
 * - `build <debug|release> [gradle-args...]`: ensures `local.properties` / SDK path
 *   is configured and runs the Gradle wrapper (`assembleDebug` / `assembleRelease`).
 * - `ensure-sdk`: creates `apps/mobile/android/local.properties` from env or common SDK paths.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const MOBILE_DIR = path.join(REPO_ROOT, "apps", "mobile");
const ANDROID_DIR = path.join(MOBILE_DIR, "android");
const LOCAL_PROPERTIES_PATH = path.join(ANDROID_DIR, "local.properties");
const DEBUG_KEYSTORE_PATH = path.join(ANDROID_DIR, "app", "debug.keystore");
const GRADLEW_PATH = path.join(ANDROID_DIR, process.platform === "win32" ? "gradlew.bat" : "gradlew");

function runOrExit(cmd, args, cwd) {
  const result = spawnSync(cmd, args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32" && cmd.endsWith(".bat"),
  });
  if (result.error) {
    console.error(`[android-workflow] Failed to execute ${cmd}:`, result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function readSdkDirFromLocalProperties(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^sdk\.dir\s*=\s*(.+)$/);
    if (match) {
      return match[1].replace(/\\:/g, ":").replace(/\\\\/g, "\\").trim();
    }
  }
  return null;
}

function formatPropertiesPath(sdkPath) {
  return process.platform === "win32"
    ? sdkPath.replace(/\\/g, "\\\\").replace(/:/g, "\\:")
    : sdkPath;
}

function detectAndroidSdk() {
  const home = os.homedir();
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(home, "Library", "Android", "sdk"),
    path.join(home, "tools", "android"),
    path.join(home, "Android", "Sdk"),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Android", "Sdk") : null,
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      return candidate;
    }
  }
  return null;
}

function ensureLocalProperties() {
  if (!fs.existsSync(ANDROID_DIR)) {
    console.error("[android-workflow] Missing apps/mobile/android/. Run prebuild first.");
    process.exit(1);
  }

  const configuredSdk = readSdkDirFromLocalProperties(LOCAL_PROPERTIES_PATH);
  if (configuredSdk && fs.existsSync(configuredSdk)) {
    return;
  }

  const detectedSdk = detectAndroidSdk();
  if (!detectedSdk) {
    console.error(
      "[android-workflow] Android SDK not found. Set ANDROID_HOME / ANDROID_SDK_ROOT or create apps/mobile/android/local.properties with sdk.dir=..."
    );
    process.exit(1);
  }

  fs.writeFileSync(LOCAL_PROPERTIES_PATH, `sdk.dir=${formatPropertiesPath(detectedSdk)}\n`, "utf8");
  console.log(`[android-workflow] Wrote ${path.relative(REPO_ROOT, LOCAL_PROPERTIES_PATH)} -> ${detectedSdk}`);
}

function ensureGradlewExecutable() {
  if (process.platform !== "win32" && fs.existsSync(GRADLEW_PATH)) {
    fs.chmodSync(GRADLEW_PATH, 0o755);
  }
}

function stripPnpmSeparator(args) {
  return args[0] === "--" ? args.slice(1) : args;
}

function runPrebuild(extraArgs) {
  const cleanArgs = stripPnpmSeparator(extraArgs);
  const savedLocalProps = fs.existsSync(LOCAL_PROPERTIES_PATH)
    ? fs.readFileSync(LOCAL_PROPERTIES_PATH, "utf8")
    : null;
  const savedKeystore = fs.existsSync(DEBUG_KEYSTORE_PATH)
    ? fs.readFileSync(DEBUG_KEYSTORE_PATH)
    : null;

  const mobileRequire = createRequire(path.join(MOBILE_DIR, "package.json"));
  const expoCli = mobileRequire.resolve("expo/bin/cli");
  const cleanFlag = cleanArgs.includes("--clean") ? ["--clean"] : [];

  runOrExit(process.execPath, [expoCli, "prebuild", "--platform", "android", ...cleanFlag], MOBILE_DIR);

  if (savedLocalProps !== null) {
    fs.writeFileSync(LOCAL_PROPERTIES_PATH, savedLocalProps, "utf8");
    console.log("[android-workflow] Restored apps/mobile/android/local.properties");
  } else {
    ensureLocalProperties();
  }
  if (savedKeystore !== null) {
    fs.mkdirSync(path.dirname(DEBUG_KEYSTORE_PATH), { recursive: true });
    fs.writeFileSync(DEBUG_KEYSTORE_PATH, savedKeystore);
    console.log("[android-workflow] Preserved apps/mobile/android/app/debug.keystore");
  }
  ensureGradlewExecutable();
}

function runBuild(variant, extraArgs) {
  if (variant !== "debug" && variant !== "release") {
    console.error(`[android-workflow] Unknown build variant "${variant}". Expected "debug" or "release".`);
    process.exit(1);
  }
  ensureLocalProperties();
  ensureGradlewExecutable();
  const task = variant === "release" ? "assembleRelease" : "assembleDebug";
  const gradleArgs = stripPnpmSeparator(extraArgs);
  runOrExit(GRADLEW_PATH, [task, ...gradleArgs], ANDROID_DIR);
}

const [, , command, ...rest] = process.argv;

if (command === "prebuild") {
  runPrebuild(rest);
} else if (command === "build") {
  const [variant = "release", ...gradleArgs] = rest;
  runBuild(variant, gradleArgs);
} else if (command === "ensure-sdk") {
  ensureLocalProperties();
} else {
  console.error("Usage: node scripts/android-workflow.mjs <prebuild [--clean] | build <debug|release> | ensure-sdk>");
  process.exit(2);
}
