import React, { useState } from "react";
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View
} from "react-native";
import type { ReadingPolicyMode, ReadingTheme, SanitizationPolicy } from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import type { TtsModelId, TtsTelemetrySnapshot, WordAudioCacheEntry } from "local-media-tts";
import { PronunciationDictModal } from "../components/PronunciationDictModal";
import type { CustomPronunciationItem, MobileSettings, MobileVoiceModel } from "../types";

const APP_ICON = require("../../assets/icon.png");

interface SettingsScreenProps {
  settings: MobileSettings;
  voiceModels: MobileVoiceModel[];
  telemetry: TtsTelemetrySnapshot | null;
  customPronunciations: CustomPronunciationItem[];
  wordAudioEntries: WordAudioCacheEntry[];
  safBound: boolean;
  safRootName: string;
  selfCheckText: string;
  palette: ThemePalette;
  onSelectModel: (modelId: TtsModelId) => void;
  onSelectVoice: (voiceId: number) => void;
  onPreviewVoice: (text: string) => void;
  onSaveCustomPronunciation: (input: {
    id?: string;
    pattern: string;
    replacement: string;
    caseSensitive: boolean;
    enabled?: boolean;
  }) => Promise<boolean>;
  onToggleCustomPronunciation: (id: string, enabled: boolean) => void;
  onDeleteCustomPronunciation: (id: string) => void;
  onInspectSanitized: (text: string) => string;
  onUpdateWordAudioConfig: (partial: {
    wordAudioEnabled?: boolean;
    deepseekApiKey?: string;
    wordAudioVoiceId?: "stella" | "tide";
  }) => void;
  onRefreshWordAudioCache: () => void;
  onAuditionWordAudio: (wordOrFileName: string) => void;
  onRegenerateWordAudio: (word: string, promptText: string) => Promise<boolean>;
  onDeleteWordAudio: (wordOrFileName: string) => void;
  onClearWordAudioCache: () => void;
  onUpdatePolicy: (partial: Partial<SanitizationPolicy>) => void;
  onChangeTheme: (theme: ReadingTheme) => void;
  onClearCache: () => void;
  onPickDirectory: () => void;
  onRunSelfCheck: () => void;
}

export function SettingsScreen({
  settings,
  voiceModels,
  telemetry,
  customPronunciations,
  wordAudioEntries,
  safBound,
  safRootName,
  selfCheckText,
  palette,
  onSelectModel,
  onSelectVoice,
  onPreviewVoice,
  onSaveCustomPronunciation,
  onToggleCustomPronunciation,
  onDeleteCustomPronunciation,
  onInspectSanitized,
  onUpdateWordAudioConfig,
  onRefreshWordAudioCache,
  onAuditionWordAudio,
  onRegenerateWordAudio,
  onDeleteWordAudio,
  onClearWordAudioCache,
  onUpdatePolicy,
  onChangeTheme,
  onClearCache,
  onPickDirectory,
  onRunSelfCheck
}: SettingsScreenProps) {
  const [sampleText, setSampleText] = useState(
    "第三个是以 GEPA 和 SkillOpt 为代表的 SOP 抽取与本体建模系统。"
  );
  const [dictOpen, setDictOpen] = useState(false);
  const [dictInitialTab, setDictInitialTab] = useState<"rules" | "cache">("rules");
  const [apiKeyDraft, setApiKeyDraft] = useState(settings.deepseekApiKey);

  const activeModel = voiceModels.find((m) => m.id === settings.activeModelId) ?? voiceModels[0]!;
  const cacheUsedMb = telemetry?.cacheSizeMb ?? 0;
  const cachePct = Math.min(100, Math.round((cacheUsedMb / Math.max(1, settings.ephemeralLimitMb)) * 100));

  const policyModes: { id: ReadingPolicyMode; label: string }[] = [
    { id: "semantic", label: "语义流畅（推荐）" },
    { id: "concise", label: "精简播报" },
    { id: "raw", label: "原文直读" }
  ];

  const themeOptions: { id: ReadingTheme; label: string }[] = [
    { id: "light", label: "浅灰" },
    { id: "paper", label: "暖纸" },
    { id: "dark", label: "深色" }
  ];

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      <View style={styles.header}>
        <Text style={[styles.headerTitle, { color: palette.textPrimary }]}>设置与语音</Text>
        <Text style={[styles.headerSub, { color: palette.textMuted }]}>
          纯离线 CPU 推理 · MediaSession 后台保活
        </Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* 1. Offline TTS Engine Selection */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionTitle, { color: palette.textSecondary }]}>
              离线语音模型管理
            </Text>
            <Text style={[styles.sectionHint, { color: palette.textMuted }]}>
              倍速在播放器调节（默认 1.25x）
            </Text>
          </View>

          {voiceModels.map((model) => {
            const selected = model.id === settings.activeModelId;
            return (
              <Pressable
                key={model.id}
                onPress={() => onSelectModel(model.id)}
                style={[
                  styles.card,
                  {
                    backgroundColor: palette.surface,
                    borderColor: selected ? palette.accent : palette.border,
                    borderWidth: selected ? 1.5 : 1
                  }
                ]}
              >
                <View style={styles.cardTopRow}>
                  <View style={styles.cardTitleGroup}>
                    <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>
                      {model.name}
                    </Text>
                    <View
                      style={[
                        styles.badge,
                        {
                          backgroundColor: model.recommended
                            ? palette.accentSoft
                            : palette.surfaceMuted
                        }
                      ]}
                    >
                      <Text
                        style={[
                          styles.badgeText,
                          {
                            color: model.recommended ? palette.accent : palette.textSecondary
                          }
                        ]}
                      >
                        {model.badge}
                      </Text>
                    </View>
                  </View>

                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: "700",
                      color: !model.ready
                        ? palette.danger
                        : selected
                          ? palette.accent
                          : palette.textMuted
                    }}
                  >
                    {!model.ready ? "未部署" : selected ? "✓ 已启用" : model.sizeLabel}
                  </Text>
                </View>
                <Text style={[styles.cardDesc, { color: palette.textSecondary }]}>
                  {model.description}
                </Text>
              </Pressable>
            );
          })}

          {/* Curated Voice Selector + Live Preview */}
          <View
            style={[
              styles.card,
              { backgroundColor: palette.surface, borderColor: palette.border }
            ]}
          >
            <View style={styles.cardTopRow}>
              <Text style={[styles.subLabel, { color: palette.textPrimary }]}>
                音色选择（{activeModel.voices.length} 款精选）
              </Text>
              {telemetry && (
                <Text style={[styles.telemetryMini, { color: palette.textMuted }]}>
                  状态：{telemetry.status}
                  {telemetry.modelLoadMs > 0 ? ` · 预热 ${telemetry.modelLoadMs}ms` : ""}
                </Text>
              )}
            </View>

            <View style={styles.voiceGrid}>
              {activeModel.voices.map((v) => {
                const selected = settings.activeVoiceId === v.id;
                return (
                  <Pressable
                    key={v.id}
                    onPress={() => onSelectVoice(v.id)}
                    style={[
                      styles.voiceChip,
                      {
                        backgroundColor: selected ? palette.accentSoft : palette.bg,
                        borderColor: selected ? palette.accent : palette.border
                      }
                    ]}
                  >
                    <Text
                      style={[
                        styles.voiceChipText,
                        { color: selected ? palette.accent : palette.textPrimary }
                      ]}
                    >
                      {v.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.previewRow}>
              <TextInput
                value={sampleText}
                onChangeText={setSampleText}
                placeholder="输入试听文本..."
                placeholderTextColor={palette.textMuted}
                style={[
                  styles.previewInput,
                  {
                    backgroundColor: palette.bg,
                    borderColor: palette.border,
                    color: palette.textPrimary
                  }
                ]}
              />
              <Pressable
                onPress={() => onPreviewVoice(sampleText)}
                style={[styles.previewBtn, { backgroundColor: palette.accent }]}
              >
                <Text style={styles.previewBtnText}>试听</Text>
              </Pressable>
            </View>
          </View>
        </View>

        {/* 2. Word-Level Pure Audio Splicing & Reading Rules */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: palette.textSecondary }]}>
            英文词纯语音重组与朗读规则
          </Text>

          {/* Word-Level Pure Audio Cache Card (Plan A) */}
          <View
            style={[
              styles.card,
              {
                backgroundColor: palette.surface,
                borderColor: palette.accentHighlightBorder,
                borderWidth: 1.2
              }
            ]}
          >
            <View style={styles.cardTopRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.subLabel, { color: palette.textPrimary }]}>
                  英文词纯语音缓存重组（方案 A）
                </Text>
                <Text style={[styles.cardDesc, { color: palette.textSecondary }]}>
                  英文词首次由 DeepSeek TTS 拉取并永久缓存本地（约 50KB/词），播放时与 Kokoro 中文无缝重组；断网自动回退本地词典
                </Text>
              </View>
              <Switch
                value={settings.wordAudioEnabled}
                onValueChange={(v) => onUpdateWordAudioConfig({ wordAudioEnabled: v })}
                trackColor={{ true: palette.accent }}
              />
            </View>

            <View style={[styles.divider, { backgroundColor: palette.border }]} />

            <View style={styles.cardTopRow}>
              <Text style={[styles.switchTitle, { color: palette.textPrimary }]}>
                DeepSeek API Key
              </Text>
              <View
                style={[
                  styles.badge,
                  {
                    backgroundColor: telemetry?.wordAudioHasKey
                      ? palette.accentSoft
                      : palette.surfaceMuted
                  }
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    {
                      color: telemetry?.wordAudioHasKey ? palette.accent : palette.textMuted
                    }
                  ]}
                >
                  {telemetry?.wordAudioHasKey ? "✓ Key 已就绪" : "未配置（纯离线模式）"}
                </Text>
              </View>
            </View>

            <View style={styles.previewRow}>
              <TextInput
                value={apiKeyDraft}
                onChangeText={setApiKeyDraft}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={
                  telemetry?.wordAudioHasKey
                    ? "已读取本地 Key（如需替换可在此粘贴）"
                    : "粘贴 sk-... 保存后生效"
                }
                placeholderTextColor={palette.textMuted}
                style={[
                  styles.previewInput,
                  {
                    backgroundColor: palette.bg,
                    borderColor: palette.border,
                    color: palette.textPrimary
                  }
                ]}
              />
              <Pressable
                onPress={() => onUpdateWordAudioConfig({ deepseekApiKey: apiKeyDraft.trim() })}
                style={[styles.previewBtn, { backgroundColor: palette.accent }]}
              >
                <Text style={styles.previewBtnText}>保存</Text>
              </Pressable>
            </View>

            <View style={[styles.cardTopRow, { marginTop: 4 }]}>
              <Text style={[styles.cardDesc, { color: palette.textMuted, flex: 1 }]}>
                已缓存 {telemetry?.wordAudioCachedCount ?? wordAudioEntries.length} 词 ·{" "}
                {telemetry?.wordAudioCacheSizeKb ?? 0} KB · 离线命中 {telemetry?.wordAudioHits ?? 0} 次
              </Text>
              <Pressable
                onPress={() => {
                  onRefreshWordAudioCache();
                  setDictInitialTab("cache");
                  setDictOpen(true);
                }}
                style={[styles.outlineBtn, { borderColor: palette.accent }]}
              >
                <Text style={[styles.outlineBtnText, { color: palette.accent }]}>
                  管理词音库 ›
                </Text>
              </Pressable>
            </View>
          </View>

          {/* Dedicated Menu Entry: Transcribed English Words & Pronunciation Viewer */}
          <Pressable
            onPress={() => {
              onRefreshWordAudioCache();
              setDictInitialTab("cache");
              setDictOpen(true);
            }}
            style={[
              styles.card,
              {
                backgroundColor: palette.surface,
                borderColor: palette.accentHighlightBorder,
                borderWidth: 1.2
              }
            ]}
          >
            <View style={styles.cardTopRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.subLabel, { color: palette.textPrimary }]}>
                  已转录英文单词与读音库
                </Text>
                <Text style={[styles.cardDesc, { color: palette.textSecondary }]}>
                  查看所有已由 DeepSeek 转录缓存的英文单词，直接点击试听读音、搜索或自定义重录
                </Text>
              </View>
              <View style={[styles.badge, { backgroundColor: palette.accentSoft }]}>
                <Text style={[styles.badgeText, { color: palette.accent }]}>
                  {telemetry?.wordAudioCachedCount ?? wordAudioEntries.length} 词 ›
                </Text>
              </View>
            </View>
          </Pressable>

          {/* User Custom Pronunciation Rules Entry Card */}
          <Pressable
            onPress={() => {
              onRefreshWordAudioCache();
              setDictInitialTab("rules");
              setDictOpen(true);
            }}
            style={[
              styles.card,
              { backgroundColor: palette.surface, borderColor: palette.border }
            ]}
          >
            <View style={styles.cardTopRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.subLabel, { color: palette.textPrimary }]}>
                  自定义读法规则与词音修正
                </Text>
                <Text style={[styles.cardDesc, { color: palette.textSecondary }]}>
                  为特例词指定读法（如 SkillOpt → Skill O P T），或重录孤立读偏的英文词音频
                </Text>
              </View>
              <View style={[styles.badge, { backgroundColor: palette.accentSoft }]}>
                <Text style={[styles.badgeText, { color: palette.accent }]}>
                  {customPronunciations.filter((r) => r.enabled).length} 条 ›
                </Text>
              </View>
            </View>
          </Pressable>

          <View
            style={[
              styles.card,
              { backgroundColor: palette.surface, borderColor: palette.border }
            ]}
          >
            <View style={styles.segRow}>
              {policyModes.map((m) => {
                const active = settings.policy.mode === m.id;
                return (
                  <Pressable
                    key={m.id}
                    onPress={() => onUpdatePolicy({ mode: m.id })}
                    style={[
                      styles.segBtn,
                      {
                        backgroundColor: active ? palette.accent : palette.surfaceMuted
                      }
                    ]}
                  >
                    <Text
                      style={[
                        styles.segBtnText,
                        { color: active ? "#FFFFFF" : palette.textSecondary }
                      ]}
                    >
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={[styles.switchRow, { borderTopColor: palette.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.switchTitle, { color: palette.textPrimary }]}>
                  拆分技术斜杠（Skills/Tools）
                </Text>
                <Text style={[styles.switchSub, { color: palette.textMuted }]}>
                  避免英文斜杠连写被模型吞字
                </Text>
              </View>
              <Switch
                value={settings.policy.splitTechnicalSlash}
                onValueChange={(v) => onUpdatePolicy({ splitTechnicalSlash: v })}
                trackColor={{ true: palette.accent }}
              />
            </View>

            <View style={[styles.switchRow, { borderTopColor: palette.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.switchTitle, { color: palette.textPrimary }]}>
                  箭头与符号自然化（→ / ≥）
                </Text>
                <Text style={[styles.switchSub, { color: palette.textMuted }]}>
                  转为「到 / 大于等于」等自然中文表达
                </Text>
              </View>
              <Switch
                value={settings.policy.convertArrowsAndSymbols}
                onValueChange={(v) => onUpdatePolicy({ convertArrowsAndSymbols: v })}
                trackColor={{ true: palette.accent }}
              />
            </View>

            <View style={[styles.switchRow, { borderTopColor: palette.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.switchTitle, { color: palette.textPrimary }]}>
                  代码块朗读占位提示
                </Text>
                <Text style={[styles.switchSub, { color: palette.textMuted }]}>
                  跳过长代码行，改为「此处为代码示例」
                </Text>
              </View>
              <Switch
                value={settings.policy.speakCodePlaceholder}
                onValueChange={(v) => onUpdatePolicy({ speakCodePlaceholder: v })}
                trackColor={{ true: palette.accent }}
              />
            </View>
          </View>
        </View>

        {/* 3. Theme & Storage / Ephemeral Cache */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: palette.textSecondary }]}>
            外观与本地存储
          </Text>

          <View
            style={[
              styles.card,
              { backgroundColor: palette.surface, borderColor: palette.border }
            ]}
          >
            <View style={styles.cardTopRow}>
              <Text style={[styles.subLabel, { color: palette.textPrimary }]}>全局阅读主题</Text>
              <View style={styles.themePills}>
                {themeOptions.map((t) => {
                  const active = settings.readingTheme === t.id;
                  return (
                    <Pressable
                      key={t.id}
                      onPress={() => onChangeTheme(t.id)}
                      style={[
                        styles.themePill,
                        {
                          backgroundColor: active ? palette.accent : palette.surfaceMuted
                        }
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: "700",
                          color: active ? "#FFFFFF" : palette.textSecondary
                        }}
                      >
                        {t.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={[styles.divider, { backgroundColor: palette.border }]} />

            <View style={styles.cardTopRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.subLabel, { color: palette.textPrimary }]}>
                  默认文档目录（Android SAF）
                </Text>
                <Text style={[styles.cardDesc, { color: palette.textMuted }]}>
                  {safBound ? safRootName : "未绑定（使用内置临时空间）"}
                </Text>
              </View>
              <Pressable
                onPress={onPickDirectory}
                style={[styles.outlineBtn, { borderColor: palette.accent }]}
              >
                <Text style={[styles.outlineBtnText, { color: palette.accent }]}>
                  {safBound ? "重新绑定" : "去绑定"}
                </Text>
              </Pressable>
            </View>

            <View style={[styles.divider, { backgroundColor: palette.border }]} />

            <View style={styles.cardTopRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.subLabel, { color: palette.textPrimary }]}>
                  临时语音 LRU 缓存（上限{" "}
                  {settings.ephemeralLimitMb >= 1024
                    ? `${(settings.ephemeralLimitMb / 1024).toFixed(0)} GB`
                    : `${settings.ephemeralLimitMb} MB`}
                  ）
                </Text>
                <Text style={[styles.cardDesc, { color: palette.textMuted }]}>
                  已用 {cacheUsedMb.toFixed(1)} MB / {settings.ephemeralLimitMb} MB · 减少磁盘反复刷写，超限自动 LRU 回收
                </Text>
              </View>
              <Pressable
                onPress={onClearCache}
                style={[styles.outlineBtn, { borderColor: palette.border }]}
              >
                <Text style={[styles.outlineBtnText, { color: palette.textPrimary }]}>清空缓存</Text>
              </Pressable>
            </View>
            <View style={[styles.cacheTrack, { backgroundColor: palette.surfaceMuted }]}>
              <View
                style={[
                  styles.cacheFill,
                  { backgroundColor: palette.accent, width: `${Math.max(2, cachePct)}%` }
                ]}
              />
            </View>
          </View>
        </View>

        {/* 4. Brand About & Native Engine Diagnostics Footer */}
        <View style={styles.section}>
          <View
            style={[
              styles.card,
              { backgroundColor: palette.surface, borderColor: palette.border }
            ]}
          >
            <View style={styles.brandRow}>
              <Image source={APP_ICON} style={styles.brandIcon} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.subLabel, { color: palette.textPrimary }]}>
                  Local AI MD Reader
                </Text>
                <Text style={[styles.cardDesc, { color: palette.textMuted }]}>
                  纯本地离线 Markdown 阅读与 AI 语音播放 · v0.1.0
                </Text>
              </View>
              <Pressable
                onPress={onRunSelfCheck}
                style={[styles.outlineBtn, { borderColor: palette.border }]}
              >
                <Text style={[styles.outlineBtnText, { color: palette.textPrimary }]}>自检</Text>
              </Pressable>
            </View>
            <Text style={[styles.diagText, { color: palette.textMuted }]}>
              {selfCheckText}
              {telemetry
                ? `\nAvg RTF: ${telemetry.avgRtf.toFixed(2)} · 段缓存命中: ${telemetry.cacheHits} · 采样率: ${telemetry.sampleRate}Hz\n英文词音库: ${telemetry.wordAudioEnabled ? "已启用" : "已关闭"}（${telemetry.wordAudioCachedCount} 词 / ${telemetry.wordAudioCacheSizeKb} KB · 命中 ${telemetry.wordAudioHits} / 新拉取 ${telemetry.wordAudioFetches}）`
                : ""}
            </Text>
          </View>
        </View>
      </ScrollView>

      <PronunciationDictModal
        visible={dictOpen}
        initialTab={dictInitialTab}
        rules={customPronunciations}
        wordAudioEntries={wordAudioEntries}
        palette={palette}
        onClose={() => setDictOpen(false)}
        onSaveRule={onSaveCustomPronunciation}
        onToggleRule={onToggleCustomPronunciation}
        onDeleteRule={onDeleteCustomPronunciation}
        onPreviewText={onPreviewVoice}
        onInspectSanitized={onInspectSanitized}
        onRefreshWordCache={onRefreshWordAudioCache}
        onAuditionWord={onAuditionWordAudio}
        onRegenerateWord={onRegenerateWordAudio}
        onDeleteWord={onDeleteWordAudio}
        onClearWordCache={onClearWordAudioCache}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: "800",
    letterSpacing: -0.3
  },
  headerSub: {
    fontSize: 12,
    marginTop: 2
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 28,
    gap: 18
  },
  section: {
    gap: 8
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: "700"
  },
  sectionHint: {
    fontSize: 11.5
  },
  card: {
    borderRadius: 15,
    borderWidth: 1,
    padding: 13,
    gap: 8
  },
  cardTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8
  },
  cardTitleGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
    flex: 1
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: "700"
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 99
  },
  badgeText: {
    fontSize: 11,
    fontWeight: "600"
  },
  cardDesc: {
    fontSize: 12,
    lineHeight: 18
  },
  subLabel: {
    fontSize: 13.5,
    fontWeight: "700"
  },
  telemetryMini: {
    fontSize: 11
  },
  voiceGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7
  },
  voiceChip: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1
  },
  voiceChipText: {
    fontSize: 12,
    fontWeight: "600"
  },
  previewRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 4
  },
  previewInput: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 12.5
  },
  previewBtn: {
    height: 40,
    paddingHorizontal: 16,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center"
  },
  previewBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700"
  },
  segRow: {
    flexDirection: "row",
    gap: 8
  },
  segBtn: {
    flex: 1,
    height: 36,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center"
  },
  segBtnText: {
    fontSize: 12,
    fontWeight: "700"
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 10
  },
  switchTitle: {
    fontSize: 13.5,
    fontWeight: "600"
  },
  switchSub: {
    fontSize: 11.5,
    marginTop: 2
  },
  themePills: {
    flexDirection: "row",
    gap: 6
  },
  themePill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 4
  },
  outlineBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1
  },
  outlineBtnText: {
    fontSize: 12,
    fontWeight: "700"
  },
  cacheTrack: {
    height: 6,
    borderRadius: 99,
    overflow: "hidden"
  },
  cacheFill: {
    height: 6,
    borderRadius: 99
  },
  diagText: {
    fontSize: 11.5,
    lineHeight: 18
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10
  },
  brandIcon: {
    width: 38,
    height: 38,
    borderRadius: 10
  }
});
