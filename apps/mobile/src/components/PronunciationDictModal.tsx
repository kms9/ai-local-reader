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
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ThemePalette } from "@local-ai-reader/app-host";
import type { WordAudioCacheEntry } from "local-media-tts";
import { formatBytes, type CustomPronunciationItem } from "../types";
import { AppIcon } from "./AppIcons";

interface PronunciationDictModalProps {
  visible: boolean;
  initialTab?: "cache" | "rules";
  wordAudioEnabled: boolean;
  wordAudioHasKey: boolean;
  deepseekApiKey: string;
  wordAudioHits: number;
  rules: CustomPronunciationItem[];
  wordAudioEntries: WordAudioCacheEntry[];
  palette: ThemePalette;
  onClose: () => void;
  onUpdateWordAudioConfig: (partial: {
    wordAudioEnabled?: boolean;
    deepseekApiKey?: string;
    wordAudioVoiceId?: "stella" | "tide";
  }) => void;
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
  initialTab = "cache",
  wordAudioEnabled,
  wordAudioHasKey,
  deepseekApiKey,
  wordAudioHits,
  rules,
  wordAudioEntries,
  palette,
  onClose,
  onUpdateWordAudioConfig,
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
  const insets = useSafeAreaInsets();
  const [activeTab, setActiveTab] = useState<"cache" | "rules">(initialTab);
  const [configExpanded, setConfigExpanded] = useState(false);
  const [apiKeyDraft, setApiKeyDraft] = useState(deepseekApiKey);

  // Rules form state
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [pattern, setPattern] = useState("");
  const [replacement, setReplacement] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(true);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  // Word Audio Cache search & on-demand re-record modal
  const [cacheSearch, setCacheSearch] = useState("");
  const [rerecordModalOpen, setRerecordModalOpen] = useState(false);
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
    setRerecordModalOpen(false);
  };

  const wasVisibleRef = React.useRef(false);
  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      setActiveTab(initialTab);
      setApiKeyDraft(deepseekApiKey);
      onRefreshWordCache();
    } else if (!visible && wasVisibleRef.current) {
      resetForm();
      setConfigExpanded(false);
    }
    wasVisibleRef.current = visible;
  }, [visible, initialTab, deepseekApiKey, onRefreshWordCache]);

  useEffect(() => {
    if (visible) {
      setApiKeyDraft(deepseekApiKey);
    }
  }, [deepseekApiKey, visible]);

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
      setEditingId(undefined);
      setPattern("");
      setReplacement("");
      setCaseSensitive(true);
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
        setRerecordModalOpen(false);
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
          if (editingId === item.id) {
            setEditingId(undefined);
            setPattern("");
            setReplacement("");
          }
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
    <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View
        style={[
          styles.container,
          {
            backgroundColor: palette.bg,
            paddingTop: Math.max(insets.top, 28),
            paddingBottom: Math.max(insets.bottom, keyboardHeight)
          }
        ]}
      >
        {/* Top Bar with proper SafeArea inset */}
        <View
          style={[
            styles.topBar,
            { backgroundColor: palette.surface, borderBottomColor: palette.border }
          ]}
        >
          <Pressable onPress={onClose} hitSlop={10} style={styles.backBtn}>
            <AppIcon name="chevron-left" size={20} color={palette.textPrimary} />
            <Text style={[styles.backText, { color: palette.textPrimary }]}>返回</Text>
          </Pressable>
          <View style={styles.titleWrap}>
            <Text style={[styles.title, { color: palette.textPrimary }]}>
              英文词音与读法规则
            </Text>
            <Text style={[styles.subTitle, { color: palette.textMuted }]}>
              已缓存 {wordAudioEntries.length} 词（{formatBytes(totalCacheBytes)}）· 规则 {enabledCount} 条
            </Text>
          </View>
          <Pressable
            onPress={() => setConfigExpanded((v) => !v)}
            hitSlop={8}
            style={[
              styles.configPill,
              { backgroundColor: configExpanded ? palette.accentSoft : palette.surfaceMuted }
            ]}
          >
            <Text
              style={[
                styles.configPillText,
                { color: configExpanded ? palette.accent : palette.textSecondary }
              ]}
            >
              {configExpanded ? "收起配置" : "服务配置"}
            </Text>
          </Pressable>
        </View>

        {/* Collapsible Word-Audio Service & API Key Panel (consolidates Settings clutter) */}
        {configExpanded && (
          <View
            style={[
              styles.configPanel,
              { backgroundColor: palette.surface, borderBottomColor: palette.border }
            ]}
          >
            <View style={styles.configRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.configTitle, { color: palette.textPrimary }]}>
                  英文单词清晰朗读（自动永久缓存）
                </Text>
                <Text style={[styles.configSub, { color: palette.textMuted }]}>
                  首次联网缓存约 50KB/词，后续纯离线命中（已命中 {wordAudioHits} 次）
                </Text>
              </View>
              <Switch
                value={wordAudioEnabled}
                onValueChange={(v) => onUpdateWordAudioConfig({ wordAudioEnabled: v })}
                trackColor={{ true: palette.accent }}
              />
            </View>

            <View style={styles.keyRow}>
              <TextInput
                value={apiKeyDraft}
                onChangeText={setApiKeyDraft}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={
                  wordAudioHasKey
                    ? "DeepSeek API Key 已就绪（如需更换可粘贴）"
                    : "粘贴 DeepSeek API Key (sk-...) 保存后生效"
                }
                placeholderTextColor={palette.textMuted}
                style={[
                  styles.keyInput,
                  {
                    backgroundColor: palette.bg,
                    borderColor: palette.border,
                    color: palette.textPrimary
                  }
                ]}
              />
              <Pressable
                onPress={() => {
                  onUpdateWordAudioConfig({ deepseekApiKey: apiKeyDraft.trim() });
                  Keyboard.dismiss();
                }}
                style={[styles.keySaveBtn, { backgroundColor: palette.accent }]}
              >
                <Text style={styles.keySaveText}>保存</Text>
              </Pressable>
            </View>
          </View>
        )}

        {/* Segmented Tab Switcher */}
        <View
          style={[
            styles.tabBar,
            { backgroundColor: palette.surface, borderBottomColor: palette.border }
          ]}
        >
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
              已缓存词音 ({wordAudioEntries.length})
            </Text>
          </Pressable>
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
        </View>

        {activeTab === "cache" ? (
          <FlatList
            data={filteredWordEntries}
            keyExtractor={(item) => item.fileName}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.listContent}
            ListHeaderComponent={
              <View style={styles.headerBlock}>
                <View style={styles.searchActionRow}>
                  <View
                    style={[
                      styles.searchInputWrap,
                      {
                        backgroundColor: palette.surface,
                        borderColor: palette.border
                      }
                    ]}
                  >
                    <TextInput
                      value={cacheSearch}
                      onChangeText={setCacheSearch}
                      placeholder={`搜索 ${wordAudioEntries.length} 个已缓存英文单词...`}
                      placeholderTextColor={palette.textMuted}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={[styles.searchInputInner, { color: palette.textPrimary }]}
                    />
                    {cacheSearch.length > 0 && (
                      <Pressable
                        onPress={() => setCacheSearch("")}
                        hitSlop={8}
                        accessibilityLabel="清空搜索"
                        style={styles.searchClearBtn}
                      >
                        <AppIcon name="close" size={14} color={palette.textMuted} />
                      </Pressable>
                    )}
                  </View>
                  <Pressable
                    onPress={() => {
                      setRerecordWord("");
                      setRerecordPrompt("");
                      setRerecordModalOpen(true);
                    }}
                    style={[styles.addWordBtn, { backgroundColor: palette.accent }]}
                  >
                    <AppIcon name="plus" size={14} color="#FFFFFF" />
                    <Text style={styles.addWordBtnText}>预录</Text>
                  </Pressable>
                </View>

                <View style={styles.cacheHeaderRow}>
                  <Text style={[styles.sectionHeader, { color: palette.textSecondary }]}>
                    本地英文词音（{filteredWordEntries.length} 词）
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
                  暂无匹配词音，朗读包含英文词的文章时会自动缓存到本地。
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
                    {item.spokenPrompt &&
                    item.spokenPrompt.toLowerCase() !== item.word.toLowerCase() ? (
                      <Text style={[styles.ruleReplace, { color: palette.accentDark }]}>
                        → {item.spokenPrompt}
                      </Text>
                    ) : null}
                  </View>
                  <Text style={[styles.ruleMeta, { color: palette.textMuted }]}>
                    {Math.round(item.durationMs)}ms · {formatBytes(item.sizeBytes)}
                  </Text>
                </View>
                <View style={styles.ruleActions}>
                  <Pressable
                    onPress={() => onAuditionWord(item.fileName)}
                    hitSlop={6}
                    style={[styles.wideMiniBtn, { backgroundColor: palette.accentSoft }]}
                  >
                    <AppIcon name="play" size={11} color={palette.accent} />
                    <Text style={[styles.miniBtnText, { color: palette.accent }]}>听</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setRerecordWord(item.word);
                      setRerecordPrompt(item.spokenPrompt || item.word);
                      setRerecordModalOpen(true);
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
                    <AppIcon name="trash" size={14} color={palette.danger} />
                  </Pressable>
                </View>
              </View>
            )}
          />
        ) : (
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
                      <Pressable
                        onPress={() => {
                          setEditingId(undefined);
                          setPattern("");
                          setReplacement("");
                        }}
                      >
                        <Text style={[styles.linkText, { color: palette.textSecondary }]}>
                          取消编辑
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>

                  <TextInput
                    value={pattern}
                    onChangeText={setPattern}
                    placeholder="原文词条（如 SkillOpt、GEPA、Palantir）"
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
                    placeholder="期望读法（如 Skill O P T 或中文谐音）"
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
                      <Text style={[styles.chipBtnText, { color: palette.textPrimary }]}>试听</Text>
                    </Pressable>

                    <View style={styles.caseToggle}>
                      <Text style={[styles.caseLabel, { color: palette.textSecondary }]}>
                        区分大小写
                      </Text>
                      <Switch
                        value={caseSensitive}
                        onValueChange={setCaseSensitive}
                        trackColor={{ true: palette.accent }}
                      />
                    </View>
                  </View>

                  {pattern.trim() && replacement.trim() ? (
                    <Text style={[styles.previewHint, { color: palette.textMuted }]}>
                      处理预览：{onInspectSanitized(pattern.trim())}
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
                      {editingId ? "更新规则并生效" : "添加规则并立即生效"}
                    </Text>
                  </Pressable>
                </View>

                <Text style={[styles.sectionHeader, { color: palette.textSecondary }]}>
                  已保存规则（点击条目可编辑）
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
                    style={[styles.wideMiniBtn, { backgroundColor: palette.accentSoft }]}
                  >
                    <AppIcon name="play" size={11} color={palette.accent} />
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
                    <AppIcon name="trash" size={14} color={palette.danger} />
                  </Pressable>
                </View>
              </Pressable>
            )}
          />
        )}

        {/* On-demand Re-record / Pre-cache Bottom Sheet */}
        <Modal
          visible={rerecordModalOpen}
          transparent
          animationType="slide"
          onRequestClose={() => setRerecordModalOpen(false)}
        >
          <View style={[styles.sheetBackdrop, { paddingBottom: keyboardHeight }]}>
            <Pressable style={{ flex: 1 }} onPress={() => setRerecordModalOpen(false)} />
            <View
              style={[
                styles.rerecordSheet,
                {
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                  paddingBottom: Math.max(insets.bottom + 14, 28)
                }
              ]}
            >
              <View style={styles.formHeaderRow}>
                <Text style={[styles.formTitle, { color: palette.textPrimary }]}>
                  重录或预缓存英文词音
                </Text>
                <Pressable onPress={() => setRerecordModalOpen(false)} hitSlop={8}>
                  <Text style={[styles.linkText, { color: palette.textSecondary }]}>关闭</Text>
                </Pressable>
              </View>
              <TextInput
                value={rerecordWord}
                onChangeText={setRerecordWord}
                placeholder="英文词条名（如 SkillOpt、Palantir）"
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
                placeholder="期望读法文本（留空则直接按词条名朗读）"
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
                      拉取并覆盖缓存
                    </Text>
                  )}
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>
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
    justifyContent: "space-between",
    gap: 8
  },
  backBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    height: 36,
    paddingRight: 4
  },
  backText: {
    fontSize: 14.5,
    fontWeight: "600"
  },
  titleWrap: {
    flex: 1,
    alignItems: "center"
  },
  title: {
    fontSize: 15.5,
    fontWeight: "800"
  },
  subTitle: {
    fontSize: 11,
    marginTop: 1
  },
  configPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9
  },
  configPillText: {
    fontSize: 12,
    fontWeight: "700"
  },
  configPanel: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10
  },
  configRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10
  },
  configTitle: {
    fontSize: 13.5,
    fontWeight: "700"
  },
  configSub: {
    fontSize: 11.5,
    marginTop: 2
  },
  keyRow: {
    flexDirection: "row",
    gap: 8
  },
  keyInput: {
    flex: 1,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 12.5
  },
  keySaveBtn: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center"
  },
  keySaveText: {
    color: "#FFFFFF",
    fontSize: 12.5,
    fontWeight: "700"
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
  searchActionRow: {
    flexDirection: "row",
    gap: 8
  },
  searchInputWrap: {
    flex: 1,
    height: 40,
    borderRadius: 11,
    borderWidth: 1,
    paddingLeft: 12,
    paddingRight: 6,
    flexDirection: "row",
    alignItems: "center"
  },
  searchInputInner: {
    flex: 1,
    height: "100%",
    fontSize: 13.5
  },
  searchClearBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center"
  },
  addWordBtn: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 11,
    flexDirection: "row",
    alignItems: "center",
    gap: 4
  },
  addWordBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700"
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
    fontWeight: "800"
  },
  ruleReplace: {
    fontSize: 13.5,
    fontWeight: "700"
  },
  ruleMeta: {
    fontSize: 11.5,
    marginTop: 3
  },
  ruleActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6
  },
  miniBtn: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center"
  },
  wideMiniBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 9
  },
  miniBtnText: {
    fontSize: 12,
    fontWeight: "700"
  },
  emptyBox: {
    paddingVertical: 38,
    alignItems: "center"
  },
  emptyText: {
    fontSize: 13,
    textAlign: "center",
    lineHeight: 20
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end"
  },
  rerecordSheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 28,
    gap: 10
  }
});
