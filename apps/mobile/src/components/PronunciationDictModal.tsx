import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View
} from "react-native";
import type { ThemePalette } from "@local-ai-reader/app-host";
import type { WordAudioCacheEntry } from "local-media-tts";
import { formatBytes, type CustomPronunciationItem } from "../types";

interface PronunciationDictModalProps {
  visible: boolean;
  initialTab?: "rules" | "cache";
  rules: CustomPronunciationItem[];
  wordAudioEntries: WordAudioCacheEntry[];
  palette: ThemePalette;
  onClose: () => void;
  onSaveRule: (input: {
    id?: string;
    pattern: string;
    replacement: string;
    caseSensitive: boolean;
    enabled?: boolean;
  }) => Promise<boolean>;
  onToggleRule: (id: string, enabled: boolean) => void;
  onDeleteRule: (id: string) => void;
  onPreviewText: (text: string) => void;
  onInspectSanitized: (text: string) => string;
  onRefreshWordCache: () => void;
  onAuditionWord: (wordOrFileName: string) => void;
  onRegenerateWord: (word: string, promptText: string) => Promise<boolean>;
  onDeleteWord: (wordOrFileName: string) => void;
  onClearWordCache: () => void;
}

/** Smart 1-tap helper: "GEPA" -> "G E P A", "SkillOpt" -> "Skill O P T" */
function smartSpellOut(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  const camelMatch = s.match(/^([A-Za-z]+[a-z])([A-Z][a-z]{1,3})$/);
  if (camelMatch?.[1] && camelMatch[2]) {
    const suffixSpelled = camelMatch[2].toUpperCase().split("").join(" ");
    return `${camelMatch[1]} ${suffixSpelled}`;
  }
  return s.replace(/\s+/g, "").toUpperCase().split("").join(" ");
}

export function PronunciationDictModal({
  visible,
  initialTab = "rules",
  rules,
  wordAudioEntries,
  palette,
  onClose,
  onSaveRule,
  onToggleRule,
  onDeleteRule,
  onPreviewText,
  onInspectSanitized,
  onRefreshWordCache,
  onAuditionWord,
  onRegenerateWord,
  onDeleteWord,
  onClearWordCache
}: PronunciationDictModalProps) {
  const [activeTab, setActiveTab] = useState<"rules" | "cache">(initialTab);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [pattern, setPattern] = useState("");
  const [replacement, setReplacement] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(true);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  // Word Audio Cache search & re-record form state
  const [cacheSearch, setCacheSearch] = useState("");
  const [rerecordWord, setRerecordWord] = useState("");
  const [rerecordPrompt, setRerecordPrompt] = useState("");
  const [rerecording, setRerecording] = useState(false);

  useEffect(() => {
    const showEv = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEv = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const s1 = Keyboard.addListener(showEv, (e) => setKeyboardHeight(e.endCoordinates?.height ?? 0));
    const s2 = Keyboard.addListener(hideEv, () => setKeyboardHeight(0));
    return () => {
      s1.remove();
      s2.remove();
    };
  }, []);

  const resetForm = () => {
    setEditingId(undefined);
    setPattern("");
    setReplacement("");
    setCaseSensitive(true);
    setRerecordWord("");
    setRerecordPrompt("");
  };

  useEffect(() => {
    if (visible) {
      setActiveTab(initialTab);
      onRefreshWordCache();
    } else {
      resetForm();
    }
  }, [visible, initialTab, onRefreshWordCache]);

  const handleSave = async () => {
    if (!pattern.trim() || !replacement.trim()) return;
    const ok = await onSaveRule({
      id: editingId,
      pattern: pattern.trim(),
      replacement: replacement.trim(),
      caseSensitive,
      enabled: true
    });
    if (ok) {
      Keyboard.dismiss();
      resetForm();
    }
  };

  const handleRerecord = async () => {
    const w = rerecordWord.trim();
    if (!w) return;
    const p = rerecordPrompt.trim() || w;
    setRerecording(true);
    try {
      const ok = await onRegenerateWord(w, p);
      if (ok) {
        Keyboard.dismiss();
        setRerecordWord("");
        setRerecordPrompt("");
      }
    } finally {
      setRerecording(false);
    }
  };

  const handleEditStart = (item: CustomPronunciationItem) => {
    setEditingId(item.id);
    setPattern(item.pattern);
    setReplacement(item.replacement);
    setCaseSensitive(item.caseSensitive);
  };

  const confirmDeleteRule = (item: CustomPronunciationItem) => {
    Alert.alert("删除发音规则", `确定删除「${item.pattern} → ${item.replacement}」吗？`, [
      { text: "取消", style: "cancel" },
      {
        text: "删除",
        style: "destructive",
        onPress: () => {
          if (editingId === item.id) resetForm();
          onDeleteRule(item.id);
        }
      }
    ]);
  };

  const confirmClearWords = () => {
    Alert.alert("清空英文词音库", `确定清空全部 ${wordAudioEntries.length} 条本地英文词缓存吗？`, [
      { text: "取消", style: "cancel" },
      { text: "清空", style: "destructive", onPress: onClearWordCache }
    ]);
  };

  const enabledCount = rules.filter((r) => r.enabled).length;
  const totalCacheBytes = wordAudioEntries.reduce((sum, e) => sum + e.sizeBytes, 0);
  const filteredWordEntries = cacheSearch.trim()
    ? wordAudioEntries.filter((e) => {
        const q = cacheSearch.trim().toLowerCase();
        return e.word.toLowerCase().includes(q) || e.spokenPrompt.toLowerCase().includes(q);
      })
    : wordAudioEntries;
  const previewSample = replacement.trim() || pattern.trim();

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View
        style={[
          styles.container,
          { backgroundColor: palette.bg, paddingBottom: keyboardHeight }
        ]}
      >
        {/* Top Bar */}
        <View
          style={[
            styles.topBar,
            { backgroundColor: palette.surface, borderBottomColor: palette.border }
          ]}
        >
          <Pressable onPress={onClose} hitSlop={10} style={styles.backBtn}>
            <Text style={[styles.backText, { color: palette.textPrimary }]}>‹ 关闭</Text>
          </Pressable>
          <View style={styles.titleWrap}>
            <Text style={[styles.title, { color: palette.textPrimary }]}>
              词音库与自定义读法
            </Text>
            <Text style={[styles.subTitle, { color: palette.textMuted }]}>
              规则 {enabledCount} 条 · 已缓存 {wordAudioEntries.length} 词（{formatBytes(totalCacheBytes)}）
            </Text>
          </View>
          <View style={{ width: 52 }} />
        </View>

        {/* Segmented Tab Switcher */}
        <View style={[styles.tabBar, { backgroundColor: palette.surface, borderBottomColor: palette.border }]}>
          <Pressable
            onPress={() => setActiveTab("rules")}
            style={[
              styles.tabPill,
              { backgroundColor: activeTab === "rules" ? palette.accent : palette.surfaceMuted }
            ]}
          >
            <Text
              style={[
                styles.tabPillText,
                { color: activeTab === "rules" ? "#FFFFFF" : palette.textSecondary }
              ]}
            >
              自定义读法规则 ({rules.length})
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              onRefreshWordCache();
              setActiveTab("cache");
            }}
            style={[
              styles.tabPill,
              { backgroundColor: activeTab === "cache" ? palette.accent : palette.surfaceMuted }
            ]}
          >
            <Text
              style={[
                styles.tabPillText,
                { color: activeTab === "cache" ? "#FFFFFF" : palette.textSecondary }
              ]}
            >
              英文词音库 ({wordAudioEntries.length})
            </Text>
          </Pressable>
        </View>

        {activeTab === "rules" ? (
          <FlatList
            data={rules}
            keyExtractor={(item) => item.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.listContent}
            ListHeaderComponent={
              <View style={styles.headerBlock}>
                <View
                  style={[
                    styles.formCard,
                    { backgroundColor: palette.surface, borderColor: palette.border }
                  ]}
                >
                  <View style={styles.formHeaderRow}>
                    <Text style={[styles.formTitle, { color: palette.textPrimary }]}>
                      {editingId ? "编辑读法规则" : "新增读法规则"}
                    </Text>
                    {editingId ? (
                      <Pressable onPress={resetForm}>
                        <Text style={[styles.linkText, { color: palette.textSecondary }]}>取消编辑</Text>
                      </Pressable>
                    ) : null}
                  </View>

                  <TextInput
                    value={pattern}
                    onChangeText={setPattern}
                    placeholder="原文匹配（如 SkillOpt、GEPA、Palantir）"
                    placeholderTextColor={palette.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[
                      styles.input,
                      {
                        backgroundColor: palette.bg,
                        borderColor: palette.border,
                        color: palette.textPrimary
                      }
                    ]}
                  />

                  <TextInput
                    value={replacement}
                    onChangeText={setReplacement}
                    placeholder="替换为（如 Skill O P T、中文谐音或指定读法）"
                    placeholderTextColor={palette.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[
                      styles.input,
                      {
                        backgroundColor: palette.bg,
                        borderColor: palette.border,
                        color: palette.textPrimary
                      }
                    ]}
                  />

                  <View style={styles.helperRow}>
                    <Pressable
                      disabled={!pattern.trim()}
                      onPress={() => setReplacement(smartSpellOut(pattern))}
                      style={[
                        styles.chipBtn,
                        {
                          backgroundColor: palette.accentSoft,
                          opacity: pattern.trim() ? 1 : 0.45
                        }
                      ]}
                    >
                      <Text style={[styles.chipBtnText, { color: palette.accent }]}>
                        一键按字母拆开
                      </Text>
                    </Pressable>

                    <Pressable
                      disabled={!previewSample}
                      onPress={() => onPreviewText(previewSample)}
                      style={[
                        styles.chipBtn,
                        {
                          backgroundColor: palette.surfaceMuted,
                          opacity: previewSample ? 1 : 0.45
                        }
                      ]}
                    >
                      <Text style={[styles.chipBtnText, { color: palette.textPrimary }]}>
                        ▶ 试听
                      </Text>
                    </Pressable>

                    <View style={styles.caseToggle}>
                      <Text style={[styles.caseLabel, { color: palette.textSecondary }]}>区分大小写</Text>
                      <Switch
                        value={caseSensitive}
                        onValueChange={setCaseSensitive}
                        trackColor={{ true: palette.accent }}
                      />
                    </View>
                  </View>

                  {pattern.trim() && replacement.trim() ? (
                    <Text style={[styles.previewHint, { color: palette.textMuted }]}>
                      切分预览：{onInspectSanitized(pattern.trim())}
                    </Text>
                  ) : null}

                  <Pressable
                    disabled={!pattern.trim() || !replacement.trim()}
                    onPress={() => void handleSave()}
                    style={[
                      styles.saveBtn,
                      {
                        backgroundColor: palette.accent,
                        opacity: pattern.trim() && replacement.trim() ? 1 : 0.45
                      }
                    ]}
                  >
                    <Text style={styles.saveBtnText}>
                      {editingId ? "更新规则并立即生效" : "+ 添加规则并立即生效"}
                    </Text>
                  </Pressable>
                </View>

                <View
                  style={[
                    styles.tipBox,
                    { backgroundColor: palette.surfaceMuted, borderColor: palette.border }
                  ]}
                >
                  <Text style={[styles.tipText, { color: palette.textSecondary }]}>
                    方案 A 管线：中文走 Kokoro FP32（原生 1.25x + 短字防拖音），英文词自动走本地 WAV 词音缓存重组。
                    {"\n"}规则填入英文（如 SkillOpt → Skill O P T）时，会自动用替换文本拉取并缓存专属词音；填入中文则直接由 Kokoro 朗读。
                  </Text>
                </View>

                <Text style={[styles.sectionHeader, { color: palette.textSecondary }]}>
                  已保存规则（点击可编辑）
                </Text>
              </View>
            }
            ListEmptyComponent={
              <View style={styles.emptyBox}>
                <Text style={[styles.emptyText, { color: palette.textMuted }]}>
                  暂无自定义规则，在上方输入原文与期望读法即可添加。
                </Text>
              </View>
            }
            renderItem={({ item }) => (
              <Pressable
                onPress={() => handleEditStart(item)}
                style={[
                  styles.ruleCard,
                  {
                    backgroundColor: palette.surface,
                    borderColor: editingId === item.id ? palette.accent : palette.border,
                    opacity: item.enabled ? 1 : 0.6
                  }
                ]}
              >
                <View style={styles.ruleMain}>
                  <View style={styles.ruleTextRow}>
                    <Text style={[styles.rulePattern, { color: palette.textPrimary }]}>
                      {item.pattern}
                    </Text>
                    <Text style={[styles.ruleArrow, { color: palette.accent }]}>→</Text>
                    <Text style={[styles.ruleReplace, { color: palette.accentDark }]}>
                      {item.replacement}
                    </Text>
                  </View>
                  <Text style={[styles.ruleMeta, { color: palette.textMuted }]}>
                    {item.caseSensitive ? "区分大小写" : "忽略大小写"}
                  </Text>
                </View>

                <View style={styles.ruleActions}>
                  <Pressable
                    onPress={(e) => {
                      e.stopPropagation();
                      onPreviewText(item.pattern);
                    }}
                    hitSlop={6}
                    style={[styles.miniBtn, { backgroundColor: palette.accentSoft }]}
                  >
                    <Text style={[styles.miniBtnText, { color: palette.accent }]}>听</Text>
                  </Pressable>

                  <Switch
                    value={item.enabled}
                    onValueChange={(v) => onToggleRule(item.id, v)}
                    trackColor={{ true: palette.accent }}
                  />

                  <Pressable
                    onPress={(e) => {
                      e.stopPropagation();
                      confirmDeleteRule(item);
                    }}
                    hitSlop={6}
                    style={[styles.miniBtn, { backgroundColor: palette.dangerSoft }]}
                  >
                    <Text style={[styles.miniBtnText, { color: palette.danger }]}>删</Text>
                  </Pressable>
                </View>
              </Pressable>
            )}
          />
        ) : (
          <FlatList
            data={filteredWordEntries}
            keyExtractor={(item) => item.fileName}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.listContent}
            ListHeaderComponent={
              <View style={styles.headerBlock}>
                {/* Search Cached Words */}
                <TextInput
                  value={cacheSearch}
                  onChangeText={setCacheSearch}
                  placeholder={`搜索已转录的 ${wordAudioEntries.length} 个英文单词...`}
                  placeholderTextColor={palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[
                    styles.input,
                    {
                      backgroundColor: palette.surface,
                      borderColor: palette.border,
                      color: palette.textPrimary
                    }
                  ]}
                />

                {/* Manual Re-record / Pre-cache Card */}
                <View
                  style={[
                    styles.formCard,
                    { backgroundColor: palette.surface, borderColor: palette.border }
                  ]}
                >
                  <Text style={[styles.formTitle, { color: palette.textPrimary }]}>
                    重录或预缓存英文词音
                  </Text>
                  <TextInput
                    value={rerecordWord}
                    onChangeText={setRerecordWord}
                    placeholder="词条名（如 SkillOpt、Palantir）"
                    placeholderTextColor={palette.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[
                      styles.input,
                      {
                        backgroundColor: palette.bg,
                        borderColor: palette.border,
                        color: palette.textPrimary
                      }
                    ]}
                  />
                  <TextInput
                    value={rerecordPrompt}
                    onChangeText={setRerecordPrompt}
                    placeholder="发给 DeepSeek TTS 的实际读法（留空则直接读词条名）"
                    placeholderTextColor={palette.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[
                      styles.input,
                      {
                        backgroundColor: palette.bg,
                        borderColor: palette.border,
                        color: palette.textPrimary
                      }
                    ]}
                  />
                  <View style={styles.helperRow}>
                    <Pressable
                      disabled={!rerecordWord.trim()}
                      onPress={() => setRerecordPrompt(smartSpellOut(rerecordWord))}
                      style={[
                        styles.chipBtn,
                        {
                          backgroundColor: palette.accentSoft,
                          opacity: rerecordWord.trim() ? 1 : 0.45
                        }
                      ]}
                    >
                      <Text style={[styles.chipBtnText, { color: palette.accent }]}>
                        一键按字母拆开
                      </Text>
                    </Pressable>
                    <Pressable
                      disabled={!rerecordWord.trim() || rerecording}
                      onPress={() => void handleRerecord()}
                      style={[
                        styles.chipBtn,
                        {
                          backgroundColor: palette.accent,
                          marginLeft: "auto",
                          opacity: rerecordWord.trim() && !rerecording ? 1 : 0.45
                        }
                      ]}
                    >
                      {rerecording ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={[styles.chipBtnText, { color: "#FFFFFF" }]}>
                          重新拉取并覆盖缓存
                        </Text>
                      )}
                    </Pressable>
                  </View>
                </View>

                <View style={styles.cacheHeaderRow}>
                  <Text style={[styles.sectionHeader, { color: palette.textSecondary }]}>
                    本地已缓存词音（{wordAudioEntries.length} 词 · {formatBytes(totalCacheBytes)}）
                  </Text>
                  {wordAudioEntries.length > 0 ? (
                    <Pressable onPress={confirmClearWords}>
                      <Text style={[styles.linkText, { color: palette.danger }]}>全部清空</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            }
            ListEmptyComponent={
              <View style={styles.emptyBox}>
                <Text style={[styles.emptyText, { color: palette.textMuted }]}>
                  暂无已缓存词音，朗读包含英文词的文档时会自动落盘。
                </Text>
              </View>
            }
            renderItem={({ item }) => (
              <View
                style={[
                  styles.ruleCard,
                  { backgroundColor: palette.surface, borderColor: palette.border }
                ]}
              >
                <View style={styles.ruleMain}>
                  <View style={styles.ruleTextRow}>
                    <Text style={[styles.rulePattern, { color: palette.textPrimary }]}>
                      {item.word}
                    </Text>
                    {item.spokenPrompt && item.spokenPrompt.toLowerCase() !== item.word.toLowerCase() ? (
                      <Text style={[styles.ruleReplace, { color: palette.accentDark }]}>
                        → {item.spokenPrompt}
                      </Text>
                    ) : (
                      <Text style={[styles.ruleMeta, { color: palette.accent }]}>
                        读音：{item.spokenPrompt || item.word}
                      </Text>
                    )}
                  </View>
                  <Text style={[styles.ruleMeta, { color: palette.textMuted }]}>
                    DeepSeek ({item.voiceId || "stella"}) · {Math.round(item.durationMs)}ms · {formatBytes(item.sizeBytes)}
                  </Text>
                </View>
                <View style={styles.ruleActions}>
                  <Pressable
                    onPress={() => onAuditionWord(item.fileName)}
                    hitSlop={6}
                    style={[styles.wideMiniBtn, { backgroundColor: palette.accentSoft }]}
                  >
                    <Text style={[styles.miniBtnText, { color: palette.accent }]}>▶ 听</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setRerecordWord(item.word);
                      setRerecordPrompt(item.spokenPrompt || item.word);
                    }}
                    hitSlop={6}
                    style={[styles.wideMiniBtn, { backgroundColor: palette.surfaceMuted }]}
                  >
                    <Text style={[styles.miniBtnText, { color: palette.textPrimary }]}>重录</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => onDeleteWord(item.fileName)}
                    hitSlop={6}
                    style={[styles.miniBtn, { backgroundColor: palette.dangerSoft }]}
                  >
                    <Text style={[styles.miniBtnText, { color: palette.danger }]}>删</Text>
                  </Pressable>
                </View>
              </View>
            )}
          />
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1
  },
  topBar: {
    height: 56,
    paddingHorizontal: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  backBtn: {
    width: 52,
    height: 36,
    justifyContent: "center"
  },
  backText: {
    fontSize: 15,
    fontWeight: "600"
  },
  titleWrap: {
    flex: 1,
    alignItems: "center"
  },
  title: {
    fontSize: 16,
    fontWeight: "800"
  },
  subTitle: {
    fontSize: 11,
    marginTop: 1
  },
  tabBar: {
    flexDirection: "row",
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  tabPill: {
    flex: 1,
    height: 36,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center"
  },
  tabPillText: {
    fontSize: 12.5,
    fontWeight: "700"
  },
  listContent: {
    padding: 16,
    paddingBottom: 32
  },
  headerBlock: {
    gap: 12,
    marginBottom: 10
  },
  formCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 10
  },
  formHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  cacheHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  formTitle: {
    fontSize: 14.5,
    fontWeight: "700"
  },
  linkText: {
    fontSize: 12.5,
    fontWeight: "600"
  },
  input: {
    height: 42,
    borderRadius: 11,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14
  },
  helperRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8
  },
  chipBtn: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10
  },
  chipBtnText: {
    fontSize: 12,
    fontWeight: "700"
  },
  caseToggle: {
    flexDirection: "row",
    alignItems: "center",
    marginLeft: "auto",
    gap: 4
  },
  caseLabel: {
    fontSize: 12
  },
  previewHint: {
    fontSize: 11.5
  },
  saveBtn: {
    height: 42,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center"
  },
  saveBtnText: {
    color: "#FFFFFF",
    fontSize: 13.5,
    fontWeight: "700"
  },
  tipBox: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 11
  },
  tipText: {
    fontSize: 11.5,
    lineHeight: 18
  },
  sectionHeader: {
    fontSize: 13,
    fontWeight: "700",
    marginTop: 2
  },
  ruleCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8
  },
  ruleMain: {
    flex: 1,
    minWidth: 0
  },
  ruleTextRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6
  },
  rulePattern: {
    fontSize: 14.5,
    fontWeight: "700"
  },
  ruleArrow: {
    fontSize: 13,
    fontWeight: "700"
  },
  ruleReplace: {
    fontSize: 14,
    fontWeight: "700"
  },
  ruleMeta: {
    fontSize: 11,
    marginTop: 3
  },
  ruleActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6
  },
  miniBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center"
  },
  wideMiniBtn: {
    paddingHorizontal: 9,
    height: 30,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center"
  },
  miniBtnText: {
    fontSize: 12,
    fontWeight: "700"
  },
  emptyBox: {
    paddingVertical: 32,
    alignItems: "center"
  },
  emptyText: {
    fontSize: 13
  }
});
