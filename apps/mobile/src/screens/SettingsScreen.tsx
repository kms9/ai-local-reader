import React, { useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View
} from "react-native";
import type { ReadingPolicyMode, ReadingTheme, SanitizationPolicy } from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import type { TtsTelemetrySnapshot, WordAudioCacheEntry } from "local-media-tts";
import { AppIcon } from "../components/AppIcons";
import { VoicePickerSheet } from "../components/Modals";
import { PronunciationDictModal } from "../components/PronunciationDictModal";
import {
  KOKORO_CURATED_VOICES,
  type CustomPronunciationItem,
  type MobileSettings
} from "../types";

interface SettingsScreenProps {
  settings: MobileSettings;
  telemetry: TtsTelemetrySnapshot | null;
  customPronunciations: CustomPronunciationItem[];
  wordAudioEntries: WordAudioCacheEntry[];
  safBound: boolean;
  safRootName: string;
  selfCheckText: string;
  auditioningVoiceId?: number | null;
  palette: ThemePalette;
  onSelectVoice: (voiceId: number) => void;
  onPreviewVoice: (text: string, overrideVoiceId?: number) => void;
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
  telemetry,
  customPronunciations,
  wordAudioEntries,
  safBound,
  safRootName,
  selfCheckText,
  auditioningVoiceId = null,
  palette,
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
  const [voiceSheetOpen, setVoiceSheetOpen] = useState(false);
  const [dictOpen, setDictOpen] = useState(false);
  const [rulesExpanded, setRulesExpanded] = useState(false);
  const [diagExpanded, setDiagExpanded] = useState(false);

  const activeVoice =
    KOKORO_CURATED_VOICES.find((v) => v.id === settings.activeVoiceId) ??
    KOKORO_CURATED_VOICES[0]!;
  const cacheUsedMb = telemetry?.cacheSizeMb ?? 0;
  const cachedWordCount = telemetry?.wordAudioCachedCount ?? wordAudioEntries.length;
  const enabledRulesCount = customPronunciations.filter((r) => r.enabled).length;

  const policyModes: { id: ReadingPolicyMode; label: string }[] = [
    { id: "semantic", label: "语义流畅" },
    { id: "concise", label: "精简播报" },
    { id: "raw", label: "原文直读" }
  ];

  const themeOptions: { id: ReadingTheme; label: string }[] = [
    { id: "light", label: "浅灰" },
    { id: "paper", label: "暖纸" },
    { id: "dark", label: "深色" }
  ];

  const activePolicyLabel =
    policyModes.find((m) => m.id === settings.policy.mode)?.label ?? "语义流畅";

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      <View style={styles.header}>
        <Text style={[styles.headerTitle, { color: palette.textPrimary }]}>设置</Text>
        <Text style={[styles.headerSub, { color: palette.textMuted }]}>
          纯离线本地语音 · 专注阅读与听读体验
        </Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Group 1: Voice & Reading */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: palette.textSecondary }]}>语音与朗读</Text>
          <View
            style={[
              styles.groupCard,
              { backgroundColor: palette.surface, borderColor: palette.border }
            ]}
          >
            {/* Row 1: Unified Voice Picker */}
            <Pressable
              onPress={() => setVoiceSheetOpen(true)}
              style={styles.row}
            >
              <View style={[styles.rowIcon, { backgroundColor: palette.accentSoft }]}>
                <AppIcon name="voice" size={16} color={palette.accent} />
              </View>
              <View style={styles.rowBody}>
                <Text style={[styles.rowTitle, { color: palette.textPrimary }]}>朗读音色</Text>
                <Text style={[styles.rowSub, { color: palette.textMuted }]}>
                  24kHz 纯离线 · 可直接对比试听
                </Text>
              </View>
              <Text style={[styles.rowValue, { color: palette.accent }]}>
                {activeVoice.shortLabel}
              </Text>
              <AppIcon name="chevron-right" size={15} color={palette.textMuted} />
            </Pressable>

            <View style={[styles.divider, { backgroundColor: palette.border }]} />

            {/* Row 2: Single Unified Entry for English Word Pronunciation & Dict */}
            <Pressable
              onPress={() => {
                onRefreshWordAudioCache();
                setDictOpen(true);
              }}
              style={styles.row}
            >
              <View style={[styles.rowIcon, { backgroundColor: palette.accentSoft }]}>
                <AppIcon name="book" size={16} color={palette.accent} />
              </View>
              <View style={styles.rowBody}>
                <Text style={[styles.rowTitle, { color: palette.textPrimary }]}>
                  英文词音库与读法规则
                </Text>
                <Text style={[styles.rowSub, { color: palette.textMuted }]}>
                  {settings.wordAudioEnabled ? "已开启" : "已关闭"} · {cachedWordCount} 词 ·{" "}
                  {enabledRulesCount} 条自定义规则
                </Text>
              </View>
              <AppIcon name="chevron-right" size={15} color={palette.textMuted} />
            </Pressable>

            <View style={[styles.divider, { backgroundColor: palette.border }]} />

            {/* Row 3: Collapsible Reading & Sanitization Preferences */}
            <Pressable
              onPress={() => setRulesExpanded((v) => !v)}
              style={styles.row}
            >
              <View style={[styles.rowIcon, { backgroundColor: palette.surfaceMuted }]}>
                <AppIcon name="list" size={16} color={palette.textSecondary} />
              </View>
              <View style={styles.rowBody}>
                <Text style={[styles.rowTitle, { color: palette.textPrimary }]}>朗读清洗与交互</Text>
                <Text style={[styles.rowSub, { color: palette.textMuted }]}>
                  {activePolicyLabel} ·{" "}
                  {settings.policy.tapParagraphToPlay === "single" ? "单击段落朗读" : "长按段落朗读"}
                </Text>
              </View>
              <AppIcon
                name={rulesExpanded ? "chevron-down" : "chevron-right"}
                size={15}
                color={palette.textMuted}
              />
            </Pressable>

            {rulesExpanded && (
              <View style={[styles.expandedBox, { borderTopColor: palette.border }]}>
                <View style={styles.segRow}>
                  {policyModes.map((m) => {
                    const active = settings.policy.mode === m.id;
                    return (
                      <Pressable
                        key={m.id}
                        onPress={() => onUpdatePolicy({ mode: m.id })}
                        style={[
                          styles.segBtn,
                          { backgroundColor: active ? palette.accent : palette.surfaceMuted }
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
                      单击段落直接跳转朗读
                    </Text>
                    <Text style={[styles.switchSub, { color: palette.textMuted }]}>
                      关闭后改为长按段落触发，防止翻页误触
                    </Text>
                  </View>
                  <Switch
                    value={settings.policy.tapParagraphToPlay === "single"}
                    onValueChange={(v) =>
                      onUpdatePolicy({ tapParagraphToPlay: v ? "single" : "longpress" })
                    }
                    trackColor={{ true: palette.accent }}
                  />
                </View>

                <View style={[styles.switchRow, { borderTopColor: palette.border }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.switchTitle, { color: palette.textPrimary }]}>
                      拆分技术斜杠（Skills/Tools）
                    </Text>
                    <Text style={[styles.switchSub, { color: palette.textMuted }]}>
                      避免英文斜杠连写被吞字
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
                      符号自然化（→ / ≥）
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
                      跳过长代码，改为「此处为代码示例」
                    </Text>
                  </View>
                  <Switch
                    value={settings.policy.speakCodePlaceholder}
                    onValueChange={(v) => onUpdatePolicy({ speakCodePlaceholder: v })}
                    trackColor={{ true: palette.accent }}
                  />
                </View>
              </View>
            )}
          </View>
        </View>

        {/* Group 2: Appearance */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: palette.textSecondary }]}>外观</Text>
          <View
            style={[
              styles.groupCard,
              { backgroundColor: palette.surface, borderColor: palette.border }
            ]}
          >
            <View style={styles.row}>
              <Text style={[styles.rowTitle, { color: palette.textPrimary, flex: 1 }]}>
                阅读主题
              </Text>
              <View style={styles.themePills}>
                {themeOptions.map((t) => {
                  const active = settings.readingTheme === t.id;
                  return (
                    <Pressable
                      key={t.id}
                      onPress={() => onChangeTheme(t.id)}
                      style={[
                        styles.themePill,
                        { backgroundColor: active ? palette.accent : palette.surfaceMuted }
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 12.5,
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
          </View>
        </View>

        {/* Group 3: Local Files & Cache */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: palette.textSecondary }]}>文件与缓存</Text>
          <View
            style={[
              styles.groupCard,
              { backgroundColor: palette.surface, borderColor: palette.border }
            ]}
          >
            <View style={styles.row}>
              <View style={styles.rowBody}>
                <Text style={[styles.rowTitle, { color: palette.textPrimary }]}>默认本地目录</Text>
                <Text style={[styles.rowSub, { color: palette.textMuted }]}>
                  {safBound ? safRootName : "未关联（当前使用内置空间）"}
                </Text>
              </View>
              <Pressable
                onPress={onPickDirectory}
                style={[styles.outlineBtn, { borderColor: palette.accent }]}
              >
                <Text style={[styles.outlineBtnText, { color: palette.accent }]}>
                  {safBound ? "更换" : "去关联"}
                </Text>
              </Pressable>
            </View>

            <View style={[styles.divider, { backgroundColor: palette.border }]} />

            <View style={styles.row}>
              <View style={styles.rowBody}>
                <Text style={[styles.rowTitle, { color: palette.textPrimary }]}>临时语音缓存</Text>
                <Text style={[styles.rowSub, { color: palette.textMuted }]}>
                  已用 {cacheUsedMb.toFixed(1)} MB · 超限自动回收，不影响原文
                </Text>
              </View>
              <Pressable
                onPress={onClearCache}
                style={[styles.outlineBtn, { borderColor: palette.border }]}
              >
                <Text style={[styles.outlineBtnText, { color: palette.textPrimary }]}>清空</Text>
              </Pressable>
            </View>
          </View>
        </View>

        {/* Group 4: Collapsible Engine Diagnostics (keeps main Settings uncluttered) */}
        <View style={styles.section}>
          <View
            style={[
              styles.groupCard,
              { backgroundColor: palette.surface, borderColor: palette.border }
            ]}
          >
            <Pressable
              onPress={() => setDiagExpanded((v) => !v)}
              style={styles.row}
            >
              <View style={styles.rowBody}>
                <Text style={[styles.rowTitle, { color: palette.textPrimary }]}>
                  关于与引擎诊断
                </Text>
                <Text style={[styles.rowSub, { color: palette.textMuted }]}>
                  {telemetry?.kokoroReady ? "本地离线引擎就绪" : "正在检查模型"} · 点击展开详情
                </Text>
              </View>
              <AppIcon
                name={diagExpanded ? "chevron-down" : "chevron-right"}
                size={15}
                color={palette.textMuted}
              />
            </Pressable>

            {diagExpanded && (
              <View style={[styles.expandedBox, { borderTopColor: palette.border }]}>
                <View style={styles.diagHeader}>
                  <Text style={[styles.diagLabel, { color: palette.textSecondary }]}>
                    引擎与数据库状态
                  </Text>
                  <Pressable
                    onPress={onRunSelfCheck}
                    style={[styles.outlineBtn, { borderColor: palette.border }]}
                  >
                    <Text style={[styles.outlineBtnText, { color: palette.textPrimary }]}>
                      运行自检
                    </Text>
                  </Pressable>
                </View>
                <Text style={[styles.diagText, { color: palette.textMuted }]}>
                  {selfCheckText}
                  {telemetry
                    ? `\n模型：Kokoro v1.1 FP32 (${telemetry.sampleRate}Hz) · Avg RTF: ${telemetry.avgRtf.toFixed(2)}\n段缓存命中：${telemetry.cacheHits} · 词音库命中：${telemetry.wordAudioHits} / 新拉取 ${telemetry.wordAudioFetches}`
                    : ""}
                </Text>
              </View>
            )}
          </View>
        </View>
      </ScrollView>

      {/* Unified Voice Picker Sheet (with inline audition) */}
      <VoicePickerSheet
        visible={voiceSheetOpen}
        activeVoiceId={settings.activeVoiceId}
        auditioningVoiceId={auditioningVoiceId}
        palette={palette}
        onClose={() => setVoiceSheetOpen(false)}
        onSelectVoice={onSelectVoice}
        onAuditionVoice={(vid) =>
          onPreviewVoice("你好，这是当前音色的离线试听效果，支持流畅的中英混读。", vid)
        }
      />

      {/* Unified Pronunciation & Word Audio Secondary Page */}
      <PronunciationDictModal
        visible={dictOpen}
        initialTab="cache"
        wordAudioEnabled={settings.wordAudioEnabled}
        wordAudioHasKey={Boolean(telemetry?.wordAudioHasKey)}
        deepseekApiKey={settings.deepseekApiKey}
        wordAudioHits={telemetry?.wordAudioHits ?? 0}
        rules={customPronunciations}
        wordAudioEntries={wordAudioEntries}
        palette={palette}
        onClose={() => setDictOpen(false)}
        onUpdateWordAudioConfig={onUpdateWordAudioConfig}
        onSaveRule={onSaveCustomPronunciation}
        onToggleRule={onToggleCustomPronunciation}
        onDeleteRule={onDeleteCustomPronunciation}
        onPreviewText={(txt) => onPreviewVoice(txt)}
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
    gap: 16
  },
  section: {
    gap: 7
  },
  sectionTitle: {
    fontSize: 12.5,
    fontWeight: "700",
    paddingHorizontal: 4
  },
  groupCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden"
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 11
  },
  rowIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center"
  },
  rowBody: {
    flex: 1,
    minWidth: 0
  },
  rowTitle: {
    fontSize: 14.5,
    fontWeight: "700"
  },
  rowSub: {
    fontSize: 12,
    marginTop: 2
  },
  rowValue: {
    fontSize: 13,
    fontWeight: "700"
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 14
  },
  expandedBox: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10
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
    justifyContent: "center",
    paddingHorizontal: 6
  },
  segBtnText: {
    fontSize: 12.5,
    fontWeight: "700"
  },
  switchRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    flexDirection: "row",
    alignItems: "center",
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
    paddingVertical: 7,
    borderRadius: 9
  },
  outlineBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1
  },
  outlineBtnText: {
    fontSize: 12.5,
    fontWeight: "700"
  },
  diagHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  diagLabel: {
    fontSize: 12.5,
    fontWeight: "700"
  },
  diagText: {
    fontSize: 11.5,
    lineHeight: 18
  }
});
