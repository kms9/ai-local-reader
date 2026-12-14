import React, { useEffect, useMemo, useState } from "react";
import {
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { HeadingItem, ReadingTheme, WorkspaceMode } from "@local-ai-reader/domain";
import { normalizePastedMarkdown } from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import { KOKORO_CURATED_VOICES, type MobileFolderNode } from "../types";
import { AppIcon, type AppIconName } from "./AppIcons";

// --- 1. Quick Paste Modal (IME-safe + 1-Tap Clipboard Read) ---
interface QuickPasteModalProps {
  visible: boolean;
  targetFolderName: string;
  palette: ThemePalette;
  onReadClipboard: () => string;
  onClose: () => void;
  onCreate: (text: string, openMode: WorkspaceMode) => void;
}

export function QuickPasteModal({
  visible,
  targetFolderName,
  palette,
  onReadClipboard,
  onClose,
  onCreate
}: QuickPasteModalProps) {
  const insets = useSafeAreaInsets();
  const [text, setText] = useState("");
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [clipboardTip, setClipboardTip] = useState<string | null>(null);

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

  useEffect(() => {
    if (!visible) {
      setText("");
      setClipboardTip(null);
      return;
    }
    const clip = onReadClipboard().trim();
    if (clip.length >= 20) {
      setClipboardTip(`检测到剪贴板有 ${clip.length.toLocaleString()} 字`);
    } else {
      setClipboardTip(null);
    }
  }, [visible, onReadClipboard]);

  const handleReadClipboard = () => {
    const clip = onReadClipboard();
    if (clip && clip.trim().length > 0) {
      setText(normalizePastedMarkdown(clip));
      setClipboardTip(null);
    } else {
      setClipboardTip("剪贴板暂无文本内容");
    }
  };

  const submit = (mode: WorkspaceMode) => {
    if (!text.trim()) return;
    const payload = normalizePastedMarkdown(text);
    setText("");
    onCreate(payload, mode);
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.backdrop, { paddingBottom: keyboardHeight }]}>
        <Pressable style={styles.backdropDismiss} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: palette.surface,
              borderColor: palette.border,
              paddingBottom: Math.max(insets.bottom + 14, 26)
            }
          ]}
        >
          <View style={[styles.sheetHandle, { backgroundColor: palette.border }]} />
          <View style={styles.sheetHeader}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.sheetTitle, { color: palette.textPrimary }]}>粘贴长文新建</Text>
              <Text style={[styles.sheetSub, { color: palette.textMuted }]} numberOfLines={1}>
                保存至：{targetFolderName}
              </Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <Text style={[styles.closeLink, { color: palette.textSecondary }]}>关闭</Text>
            </Pressable>
          </View>

          <View style={styles.pasteActionsRow}>
            <Text style={[styles.charCount, { color: palette.textMuted }]}>
              {text.length > 0
                ? `已输入 ${text.length.toLocaleString()} 字`
                : clipboardTip || "支持 20,000+ 字直接粘贴"}
            </Text>
            <Pressable
              onPress={handleReadClipboard}
              style={[styles.tinyChip, { backgroundColor: palette.accentSoft }]}
            >
              <AppIcon name="clipboard" size={13} color={palette.accent} />
              <Text style={[styles.tinyChipText, { color: palette.accent }]}>一键读取剪贴板</Text>
            </Pressable>
          </View>

          <TextInput
            value={text}
            onChangeText={setText}
            multiline
            placeholder="在此粘贴从 AI 对话、网页或文档复制的 Markdown / 纯文本内容..."
            placeholderTextColor={palette.textMuted}
            textAlignVertical="top"
            style={[
              styles.pasteInput,
              {
                backgroundColor: palette.bg,
                borderColor: palette.border,
                color: palette.textPrimary
              }
            ]}
          />

          <View style={styles.submitRow}>
            <Pressable
              disabled={!text.trim()}
              onPress={() => submit("read")}
              style={[
                styles.secondaryBtn,
                {
                  backgroundColor: palette.surfaceMuted,
                  borderColor: palette.border,
                  opacity: text.trim() ? 1 : 0.45
                }
              ]}
            >
              <Text style={[styles.secondaryBtnText, { color: palette.textPrimary }]}>
                保存并阅读
              </Text>
            </Pressable>
            <Pressable
              disabled={!text.trim()}
              onPress={() => submit("voice")}
              style={[
                styles.primaryBtn,
                {
                  backgroundColor: palette.accent,
                  opacity: text.trim() ? 1 : 0.45
                }
              ]}
            >
              <Text style={styles.primaryBtnText}>保存并听读</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// --- 2. Unified TOC Sheet (highlights ONLY current chapter) ---
interface TocSheetProps {
  visible: boolean;
  title: string;
  headings: HeadingItem[];
  activeSegmentIndex: number;
  palette: ThemePalette;
  onClose: () => void;
  onSelectHeading: (segmentIndex: number) => void;
}

export function TocSheet({
  visible,
  title,
  headings,
  activeSegmentIndex,
  palette,
  onClose,
  onSelectHeading
}: TocSheetProps) {
  const insets = useSafeAreaInsets();
  const currentHeadingIdx = useMemo(() => {
    let best = -1;
    for (let i = 0; i < headings.length; i++) {
      if (headings[i]!.segmentIndex <= activeSegmentIndex) best = i;
      else break;
    }
    return best;
  }, [headings, activeSegmentIndex]);

  const minLevel = useMemo(
    () => (headings.length > 0 ? Math.min(...headings.map((h) => h.level)) : 1),
    [headings]
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropDismiss} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: palette.surface,
              borderColor: palette.border,
              maxHeight: "74%",
              paddingBottom: Math.max(insets.bottom + 14, 26)
            }
          ]}
        >
          <View style={[styles.sheetHandle, { backgroundColor: palette.border }]} />
          <View style={styles.sheetHeader}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.sheetTitle, { color: palette.textPrimary }]}>文档目录</Text>
              <View style={styles.tocSubRow}>
                <Text style={[styles.sheetSub, { color: palette.textMuted, flexShrink: 1 }]} numberOfLines={1}>
                  {title}
                </Text>
                <Text style={[styles.sheetSub, { color: palette.textMuted, flexShrink: 0 }]}>
                  {" "}· 共 {headings.length} 节
                </Text>
              </View>
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <Text style={[styles.closeLink, { color: palette.textSecondary }]}>关闭</Text>
            </Pressable>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 4 }}>
            {headings.length === 0 ? (
              <Text style={[styles.emptyHint, { color: palette.textMuted }]}>
                本文档未检测到 Markdown 标题（# / ## / ###）。
              </Text>
            ) : (
              headings.map((h, i) => {
                const isCurrent = i === currentHeadingIdx;
                return (
                  <Pressable
                    key={h.id}
                    onPress={() => {
                      onSelectHeading(h.segmentIndex);
                      onClose();
                    }}
                    style={[
                      styles.tocRow,
                      {
                        paddingLeft: 12 + Math.max(0, h.level - minLevel) * 14,
                        backgroundColor: isCurrent ? palette.accentSoft : "transparent"
                      }
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.tocText,
                        {
                          color: isCurrent ? palette.accent : palette.textPrimary,
                          fontWeight: isCurrent || h.level === 1 ? "700" : "500"
                        }
                      ]}
                    >
                      {isCurrent ? "▶ " : ""}
                      {h.text}
                    </Text>
                    <Text style={[styles.tocSeg, { color: palette.textMuted }]}>
                      第 {h.segmentIndex + 1} 段
                    </Text>
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// --- 3. Unified Voice Picker Sheet (with inline audition) ---
interface VoicePickerSheetProps {
  visible: boolean;
  activeVoiceId: number;
  auditioningVoiceId?: number | null;
  palette: ThemePalette;
  onClose: () => void;
  onSelectVoice: (voiceId: number) => void;
  onAuditionVoice: (voiceId: number) => void;
}

export function VoicePickerSheet({
  visible,
  activeVoiceId,
  auditioningVoiceId = null,
  palette,
  onClose,
  onSelectVoice,
  onAuditionVoice
}: VoicePickerSheetProps) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropDismiss} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: palette.surface,
              borderColor: palette.border,
              maxHeight: "78%",
              paddingBottom: Math.max(insets.bottom + 14, 26)
            }
          ]}
        >
          <View style={[styles.sheetHandle, { backgroundColor: palette.border }]} />
          <View style={styles.sheetHeader}>
            <View>
              <Text style={[styles.sheetTitle, { color: palette.textPrimary }]}>选择朗读音色</Text>
              <Text style={[styles.sheetSub, { color: palette.textMuted }]}>
                纯离线 24kHz · 点右侧试听对比，点整行立即切换
              </Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <Text style={[styles.closeLink, { color: palette.textSecondary }]}>完成</Text>
            </Pressable>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {KOKORO_CURATED_VOICES.map((v) => {
              const selected = v.id === activeVoiceId;
              const badgeColor =
                v.group === "中文女声"
                  ? palette.accent
                  : v.group === "中文男声"
                    ? "#3B6B8C"
                    : "#9E6B38";
              const badgeBg =
                v.group === "中文女声"
                  ? palette.accentSoft
                  : v.group === "中文男声"
                    ? "rgba(59,107,140,0.12)"
                    : "rgba(158,107,56,0.14)";
              return (
                <Pressable
                  key={v.id}
                  onPress={() => {
                    onSelectVoice(v.id);
                    onClose();
                  }}
                  style={[
                    styles.voiceRow,
                    {
                      backgroundColor: selected ? palette.accentSoft : palette.bg,
                      borderColor: selected ? palette.accent : palette.border
                    }
                  ]}
                >
                  <View style={[styles.voiceAvatar, { backgroundColor: badgeBg }]}>
                    <Text style={[styles.voiceAvatarText, { color: badgeColor }]}>
                      {v.group === "中文女声" ? "女" : v.group === "中文男声" ? "男" : "EN"}
                    </Text>
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.voiceTitle,
                        { color: selected ? palette.accent : palette.textPrimary }
                      ]}
                    >
                      {v.label}
                    </Text>
                    <Text numberOfLines={1} style={[styles.voiceSub, { color: palette.textMuted }]}>
                      {v.subtitle}
                    </Text>
                  </View>
                  <Pressable
                    onPress={(e) => {
                      e.stopPropagation();
                      onAuditionVoice(v.id);
                    }}
                    hitSlop={6}
                    style={[
                      styles.auditionBtn,
                      {
                        backgroundColor:
                          auditioningVoiceId === v.id
                            ? palette.accent
                            : selected
                              ? palette.surface
                              : palette.surfaceMuted
                      }
                    ]}
                  >
                    <AppIcon
                      name={auditioningVoiceId === v.id ? "voice" : "play"}
                      size={11}
                      color={auditioningVoiceId === v.id ? "#FFFFFF" : palette.textPrimary}
                    />
                    <Text
                      style={[
                        styles.auditionBtnText,
                        { color: auditioningVoiceId === v.id ? "#FFFFFF" : palette.textPrimary }
                      ]}
                    >
                      {auditioningVoiceId === v.id ? "试听中" : "试听"}
                    </Text>
                  </Pressable>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// --- 4. Typography & Theme Sheet ---
interface TypographySheetProps {
  visible: boolean;
  readingTheme: ReadingTheme;
  fontSize: number;
  lineHeight: number;
  palette: ThemePalette;
  onClose: () => void;
  onChangeTheme: (theme: ReadingTheme) => void;
  onChangeTypography: (fontSize: number, lineHeight: number) => void;
}

export function TypographySheet({
  visible,
  readingTheme,
  fontSize,
  lineHeight,
  palette,
  onClose,
  onChangeTheme,
  onChangeTypography
}: TypographySheetProps) {
  const insets = useSafeAreaInsets();
  const themes: { id: ReadingTheme; label: string; bg: string; fg: string }[] = [
    { id: "light", label: "浅灰护眼", bg: "#F6F8F6", fg: "#1C241E" },
    { id: "paper", label: "暖纸阅读", bg: "#F5EFE1", fg: "#2E251A" },
    { id: "dark", label: "夜间深色", bg: "#171C19", fg: "#E6EFE9" }
  ];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropDismiss} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: palette.surface,
              borderColor: palette.border,
              paddingBottom: Math.max(insets.bottom + 14, 26)
            }
          ]}
        >
          <View style={[styles.sheetHandle, { backgroundColor: palette.border }]} />
          <View style={styles.sheetHeader}>
            <Text style={[styles.sheetTitle, { color: palette.textPrimary }]}>外观与排版</Text>
            <Pressable onPress={onClose} hitSlop={10}>
              <Text style={[styles.closeLink, { color: palette.textSecondary }]}>完成</Text>
            </Pressable>
          </View>

          <Text style={[styles.sectionLabel, { color: palette.textSecondary }]}>阅读主题</Text>
          <View style={styles.themeRow}>
            {themes.map((t) => {
              const selected = readingTheme === t.id;
              return (
                <Pressable
                  key={t.id}
                  onPress={() => onChangeTheme(t.id)}
                  style={[
                    styles.themeCard,
                    {
                      backgroundColor: t.bg,
                      borderColor: selected ? palette.accent : palette.border,
                      borderWidth: selected ? 2 : 1
                    }
                  ]}
                >
                  <Text style={[styles.themeCardLabel, { color: t.fg }]}>{t.label}</Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.controlRow}>
            <Text style={[styles.sectionLabel, { color: palette.textSecondary }]}>
              正文字号（{fontSize}px）
            </Text>
            <View style={styles.stepperRow}>
              <Pressable
                onPress={() => onChangeTypography(Math.max(13, fontSize - 1), lineHeight)}
                style={[styles.stepBtn, { backgroundColor: palette.surfaceMuted }]}
              >
                <Text style={[styles.stepBtnText, { color: palette.textPrimary }]}>A-</Text>
              </Pressable>
              <Pressable
                onPress={() => onChangeTypography(16, 1.75)}
                style={[styles.stepBtn, { backgroundColor: palette.surfaceMuted }]}
              >
                <Text style={[styles.stepBtnText, { color: palette.textSecondary }]}>默认</Text>
              </Pressable>
              <Pressable
                onPress={() => onChangeTypography(Math.min(24, fontSize + 1), lineHeight)}
                style={[styles.stepBtn, { backgroundColor: palette.surfaceMuted }]}
              >
                <Text style={[styles.stepBtnText, { color: palette.textPrimary }]}>A+</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.controlRow}>
            <Text style={[styles.sectionLabel, { color: palette.textSecondary }]}>
              行距倍率（{lineHeight.toFixed(2)}x）
            </Text>
            <View style={styles.stepperRow}>
              {[1.5, 1.75, 2.0].map((lh) => {
                const active = Math.abs(lineHeight - lh) < 0.05;
                return (
                  <Pressable
                    key={lh}
                    onPress={() => onChangeTypography(fontSize, lh)}
                    style={[
                      styles.stepBtn,
                      {
                        backgroundColor: active ? palette.accentSoft : palette.surfaceMuted,
                        borderColor: active ? palette.accent : "transparent",
                        borderWidth: 1
                      }
                    ]}
                  >
                    <Text
                      style={[
                        styles.stepBtnText,
                        { color: active ? palette.accent : palette.textPrimary }
                      ]}
                    >
                      {lh === 1.5 ? "紧凑" : lh === 1.75 ? "舒适" : "宽松"}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// --- 5. Unified Action Sheet for Menus & Folder Management ---
export interface ActionSheetOption {
  id: string;
  icon: AppIconName;
  title: string;
  subtitle: string;
  danger?: boolean;
  onPress: () => void;
}

interface ActionMenuSheetProps {
  visible: boolean;
  title: string;
  subtitle?: string;
  options: ActionSheetOption[];
  palette: ThemePalette;
  onClose: () => void;
}

export function ActionMenuSheet({
  visible,
  title,
  subtitle,
  options,
  palette,
  onClose
}: ActionMenuSheetProps) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropDismiss} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: palette.surface,
              borderColor: palette.border,
              paddingBottom: Math.max(insets.bottom + 14, 26)
            }
          ]}
        >
          <View style={[styles.sheetHandle, { backgroundColor: palette.border }]} />
          <View style={styles.sheetHeader}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.sheetTitle, { color: palette.textPrimary }]}>{title}</Text>
              {subtitle ? (
                <Text style={[styles.sheetSub, { color: palette.textMuted }]} numberOfLines={1}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <Text style={[styles.closeLink, { color: palette.textSecondary }]}>取消</Text>
            </Pressable>
          </View>

          <View style={{ gap: 8 }}>
            {options.map((opt) => (
              <Pressable
                key={opt.id}
                onPress={() => {
                  onClose();
                  opt.onPress();
                }}
                style={[
                  styles.actionMenuCard,
                  { backgroundColor: palette.bg, borderColor: palette.border }
                ]}
              >
                <View
                  style={[
                    styles.actionMenuIcon,
                    { backgroundColor: opt.danger ? palette.dangerSoft : palette.accentSoft }
                  ]}
                >
                  <AppIcon
                    name={opt.icon}
                    size={19}
                    color={opt.danger ? palette.danger : palette.accent}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    style={[
                      styles.actionMenuTitle,
                      { color: opt.danger ? palette.danger : palette.textPrimary }
                    ]}
                  >
                    {opt.title}
                  </Text>
                  <Text style={[styles.actionMenuSub, { color: palette.textMuted }]}>
                    {opt.subtitle}
                  </Text>
                </View>
                <AppIcon name="chevron-right" size={16} color={palette.textMuted} />
              </Pressable>
            ))}
          </View>
        </View>
      </View>
    </Modal>
  );
}

// --- 6. External Edit Conflict Modal ---
interface ConflictModalProps {
  visible: boolean;
  fileName: string;
  palette: ThemePalette;
  onCancel: () => void;
  onSaveAsCopy: () => void;
  onForceOverwrite: () => void;
}

export function ConflictModal({
  visible,
  fileName,
  palette,
  onCancel,
  onSaveAsCopy,
  onForceOverwrite
}: ConflictModalProps) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.centerBackdrop}>
        <View
          style={[
            styles.dialog,
            { backgroundColor: palette.surface, borderColor: palette.border }
          ]}
        >
          <Text style={[styles.dialogTitle, { color: palette.textPrimary }]}>
            检测到外部修改冲突
          </Text>
          <Text style={[styles.dialogDesc, { color: palette.textSecondary }]}>
            磁盘上的「{fileName}」在你编辑期间已被其他应用更新。为避免覆盖丢失内容，请选择处理方式：
          </Text>
          <View style={styles.dialogStack}>
            <Pressable
              onPress={onSaveAsCopy}
              style={[styles.primaryBtnFull, { backgroundColor: palette.accent }]}
            >
              <Text style={styles.primaryBtnText}>另存为新副本（推荐，保留双方）</Text>
            </Pressable>
            <Pressable
              onPress={onForceOverwrite}
              style={[styles.dangerBtnFull, { backgroundColor: palette.dangerSoft }]}
            >
              <Text style={[styles.dangerBtnText, { color: palette.danger }]}>
                强制覆盖磁盘原文件
              </Text>
            </Pressable>
            <Pressable
              onPress={onCancel}
              style={[styles.secondaryBtnFull, { backgroundColor: palette.surfaceMuted }]}
            >
              <Text style={[styles.secondaryBtnText, { color: palette.textPrimary }]}>
                取消返回编辑
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// --- 7. Create Folder Modal ---
interface CreateFolderModalProps {
  visible: boolean;
  parentPath: string;
  palette: ThemePalette;
  onClose: () => void;
  onConfirm: (folderName: string) => void;
}

export function CreateFolderModal({
  visible,
  parentPath,
  palette,
  onClose,
  onConfirm
}: CreateFolderModalProps) {
  const [name, setName] = useState("");

  useEffect(() => {
    if (!visible) setName("");
  }, [visible]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.centerBackdrop}>
        <View
          style={[
            styles.dialog,
            { backgroundColor: palette.surface, borderColor: palette.border }
          ]}
        >
          <Text style={[styles.dialogTitle, { color: palette.textPrimary }]}>新建文件夹</Text>
          <Text style={[styles.sheetSub, { color: palette.textMuted, marginBottom: 12 }]}>
            位置：{parentPath}
          </Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="例如：AI 论文笔记"
            placeholderTextColor={palette.textMuted}
            autoFocus
            style={[
              styles.singleInput,
              {
                backgroundColor: palette.bg,
                borderColor: palette.border,
                color: palette.textPrimary
              }
            ]}
          />
          <View style={styles.dialogRow}>
            <Pressable
              onPress={onClose}
              style={[
                styles.secondaryBtn,
                { backgroundColor: palette.surfaceMuted, borderColor: palette.border }
              ]}
            >
              <Text style={[styles.secondaryBtnText, { color: palette.textPrimary }]}>取消</Text>
            </Pressable>
            <Pressable
              disabled={!name.trim()}
              onPress={() => {
                if (!name.trim()) return;
                onConfirm(name.trim());
                onClose();
              }}
              style={[
                styles.primaryBtn,
                { backgroundColor: palette.accent, opacity: name.trim() ? 1 : 0.45 }
              ]}
            >
              <Text style={styles.primaryBtnText}>创建</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// --- 8. Rename Folder / File Modal ---
interface RenameFolderModalProps {
  visible: boolean;
  initialName: string;
  folderPath: string;
  titleLabel?: string;
  subtitlePrefix?: string;
  placeholder?: string;
  palette: ThemePalette;
  onClose: () => void;
  onConfirm: (newName: string) => void;
}

export function RenameFolderModal({
  visible,
  initialName,
  folderPath,
  titleLabel = "重命名目录",
  subtitlePrefix = "原路径：",
  placeholder = "输入新的目录名称",
  palette,
  onClose,
  onConfirm
}: RenameFolderModalProps) {
  const [name, setName] = useState(initialName);

  useEffect(() => {
    if (visible) setName(initialName);
  }, [visible, initialName]);

  const canSave = name.trim().length > 0 && name.trim() !== initialName;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.centerBackdrop}>
        <View
          style={[
            styles.dialog,
            { backgroundColor: palette.surface, borderColor: palette.border }
          ]}
        >
          <Text style={[styles.dialogTitle, { color: palette.textPrimary }]}>{titleLabel}</Text>
          <Text style={[styles.sheetSub, { color: palette.textMuted, marginBottom: 12 }]} numberOfLines={1}>
            {subtitlePrefix}
            {folderPath}
          </Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder={placeholder}
            placeholderTextColor={palette.textMuted}
            autoFocus
            selectTextOnFocus
            style={[
              styles.singleInput,
              {
                backgroundColor: palette.bg,
                borderColor: palette.border,
                color: palette.textPrimary
              }
            ]}
          />
          <View style={styles.dialogRow}>
            <Pressable
              onPress={onClose}
              style={[
                styles.secondaryBtn,
                { backgroundColor: palette.surfaceMuted, borderColor: palette.border }
              ]}
            >
              <Text style={[styles.secondaryBtnText, { color: palette.textPrimary }]}>取消</Text>
            </Pressable>
            <Pressable
              disabled={!canSave}
              onPress={() => {
                if (!canSave) return;
                onConfirm(name.trim());
                onClose();
              }}
              style={[
                styles.primaryBtn,
                { backgroundColor: palette.accent, opacity: canSave ? 1 : 0.45 }
              ]}
            >
              <Text style={styles.primaryBtnText}>保存</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// --- 9. Move Items To Folder Sheet ---
interface MoveToFolderModalProps {
  visible: boolean;
  itemCount: number;
  sourceFolderPaths: string[];
  folders: MobileFolderNode[];
  rootFolderPath: string;
  canCreateFolder: boolean;
  palette: ThemePalette;
  onClose: () => void;
  onSelectFolder: (targetFolderPath: string) => void;
  onCreateAndMove?: (parentPath: string, folderName: string) => Promise<void>;
}

export function MoveToFolderModal({
  visible,
  itemCount,
  sourceFolderPaths,
  folders,
  rootFolderPath,
  canCreateFolder,
  palette,
  onClose,
  onSelectFolder,
  onCreateAndMove
}: MoveToFolderModalProps) {
  const insets = useSafeAreaInsets();
  const [creatingInline, setCreatingInline] = useState(false);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) {
      setCreatingInline(false);
      setNewName("");
      setBusy(false);
    }
  }, [visible]);

  const orderedFolders = useMemo(() => {
    const byParent = new Map<string | null, MobileFolderNode[]>();
    for (const f of folders) {
      const list = byParent.get(f.parentPath) ?? [];
      list.push(f);
      byParent.set(f.parentPath, list);
    }
    for (const list of byParent.values()) {
      list.sort((a, b) => {
        const pa = a.isPinned ? 1 : 0;
        const pb = b.isPinned ? 1 : 0;
        if (pa !== pb) return pb - pa;
        return a.name.localeCompare(b.name, "zh-Hans");
      });
    }
    const out: { folder: MobileFolderNode; depth: number }[] = [];
    const walk = (parentPath: string | null, depth: number) => {
      const children = byParent.get(parentPath) ?? [];
      for (const child of children) {
        out.push({ folder: child, depth });
        walk(child.path, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  }, [folders]);

  const singleSourcePath =
    sourceFolderPaths.length > 0 && new Set(sourceFolderPaths).size === 1
      ? sourceFolderPaths[0]
      : null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropDismiss} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: palette.surface,
              borderColor: palette.border,
              maxHeight: "76%",
              paddingBottom: Math.max(insets.bottom + 14, 26)
            }
          ]}
        >
          <View style={[styles.sheetHandle, { backgroundColor: palette.border }]} />
          <View style={styles.sheetHeader}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.sheetTitle, { color: palette.textPrimary }]}>移动到目录</Text>
              <Text style={[styles.sheetSub, { color: palette.textMuted }]}>
                已选 {itemCount} 项资料 · 选择目标文件夹
              </Text>
            </View>
            {canCreateFolder && onCreateAndMove && (
              <Pressable
                onPress={() => setCreatingInline((v) => !v)}
                style={[styles.inlineCreateChip, { backgroundColor: palette.accentSoft }]}
              >
                <AppIcon name="folder-plus" size={14} color={palette.accent} />
                <Text style={[styles.inlineCreateChipText, { color: palette.accent }]}>
                  新建目录
                </Text>
              </Pressable>
            )}
            <Pressable onPress={onClose} hitSlop={10}>
              <Text style={[styles.closeLink, { color: palette.textSecondary }]}>取消</Text>
            </Pressable>
          </View>

          {creatingInline && onCreateAndMove && (
            <View
              style={[
                styles.inlineCreateBox,
                { backgroundColor: palette.bg, borderColor: palette.border }
              ]}
            >
              <TextInput
                value={newName}
                onChangeText={setNewName}
                placeholder="输入新目录名，创建并直接移入"
                placeholderTextColor={palette.textMuted}
                autoFocus
                style={[styles.inlineCreateInput, { color: palette.textPrimary }]}
              />
              <Pressable
                disabled={!newName.trim() || busy}
                onPress={async () => {
                  if (!newName.trim() || busy) return;
                  setBusy(true);
                  try {
                    await onCreateAndMove(rootFolderPath, newName.trim());
                    onClose();
                  } finally {
                    setBusy(false);
                  }
                }}
                style={[
                  styles.inlineCreateConfirm,
                  {
                    backgroundColor: palette.accent,
                    opacity: newName.trim() && !busy ? 1 : 0.45
                  }
                ]}
              >
                <Text style={styles.inlineCreateConfirmText}>
                  {busy ? "处理中" : "创建并移入"}
                </Text>
              </Pressable>
            </View>
          )}

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {orderedFolders.map(({ folder, depth }) => {
              const isSame = singleSourcePath === folder.path;
              return (
                <Pressable
                  key={folder.path}
                  disabled={isSame}
                  onPress={() => {
                    onSelectFolder(folder.path);
                    onClose();
                  }}
                  style={[
                    styles.moveFolderRow,
                    {
                      paddingLeft: 12 + Math.min(depth, 4) * 18,
                      backgroundColor: isSame ? palette.surfaceMuted : palette.bg,
                      borderColor: palette.border,
                      opacity: isSame ? 0.55 : 1
                    }
                  ]}
                >
                  <AppIcon
                    name="folder"
                    size={17}
                    color={folder.isPinned ? palette.accent : palette.textSecondary}
                  />
                  <Text
                    numberOfLines={1}
                    style={[styles.moveFolderName, { color: palette.textPrimary }]}
                  >
                    {depth === 0 ? `${folder.name}（根目录）` : folder.name}
                  </Text>
                  {folder.isPinned && (
                    <AppIcon name="pin" size={12} color={palette.accent} />
                  )}
                  {isSame && (
                    <Text style={[styles.moveFolderSame, { color: palette.textMuted }]}>
                      当前所在
                    </Text>
                  )}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end"
  },
  backdropDismiss: {
    flex: 1
  },
  centerBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.48)",
    justifyContent: "center",
    paddingHorizontal: 22
  },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 26
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 12
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
    gap: 10
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: "700"
  },
  sheetSub: {
    fontSize: 12,
    marginTop: 2
  },
  tocSubRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 2
  },
  closeLink: {
    fontSize: 14,
    fontWeight: "600"
  },
  pasteActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8
  },
  charCount: {
    fontSize: 12
  },
  tinyChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99
  },
  tinyChipText: {
    fontSize: 12,
    fontWeight: "600"
  },
  pasteInput: {
    height: 190,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 12
  },
  submitRow: {
    flexDirection: "row",
    gap: 10
  },
  primaryBtn: {
    flex: 1.2,
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center"
  },
  primaryBtnText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700"
  },
  secondaryBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center"
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: "600"
  },
  tocRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 11,
    paddingRight: 10,
    borderRadius: 10,
    gap: 8
  },
  tocText: {
    flex: 1,
    fontSize: 14
  },
  tocSeg: {
    fontSize: 11.5
  },
  emptyHint: {
    textAlign: "center",
    paddingVertical: 28,
    fontSize: 13
  },
  voiceRow: {
    flexDirection: "row",
    alignItems: "center",
    padding: 11,
    borderRadius: 14,
    borderWidth: 1,
    gap: 11
  },
  voiceAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center"
  },
  voiceAvatarText: {
    fontSize: 13,
    fontWeight: "800"
  },
  voiceTitle: {
    fontSize: 14.5,
    fontWeight: "700"
  },
  voiceSub: {
    fontSize: 11.5,
    marginTop: 2
  },
  auditionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99
  },
  auditionBtnText: {
    fontSize: 12,
    fontWeight: "700"
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: "600",
    marginBottom: 8
  },
  themeRow: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 16
  },
  themeCard: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center"
  },
  themeCardLabel: {
    fontSize: 13,
    fontWeight: "700"
  },
  controlRow: {
    marginBottom: 14
  },
  stepperRow: {
    flexDirection: "row",
    gap: 10
  },
  stepBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center"
  },
  stepBtnText: {
    fontSize: 13.5,
    fontWeight: "700"
  },
  actionMenuCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    gap: 12
  },
  actionMenuIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center"
  },
  actionMenuTitle: {
    fontSize: 14.5,
    fontWeight: "700"
  },
  actionMenuSub: {
    fontSize: 11.5,
    marginTop: 2
  },
  dialog: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 18
  },
  dialogTitle: {
    fontSize: 17,
    fontWeight: "700",
    marginBottom: 6
  },
  dialogDesc: {
    fontSize: 13.5,
    lineHeight: 20,
    marginBottom: 16
  },
  dialogStack: {
    gap: 10
  },
  primaryBtnFull: {
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center"
  },
  dangerBtnFull: {
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center"
  },
  dangerBtnText: {
    fontSize: 14,
    fontWeight: "700"
  },
  secondaryBtnFull: {
    height: 42,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center"
  },
  singleInput: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14.5,
    marginBottom: 14
  },
  dialogRow: {
    flexDirection: "row",
    gap: 10
  },
  inlineCreateChip: {
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 15,
    flexDirection: "row",
    alignItems: "center",
    gap: 4
  },
  inlineCreateChipText: {
    fontSize: 12,
    fontWeight: "700"
  },
  inlineCreateBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 8,
    marginBottom: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 8
  },
  inlineCreateInput: {
    flex: 1,
    height: 36,
    paddingHorizontal: 8,
    fontSize: 13.5
  },
  inlineCreateConfirm: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center"
  },
  inlineCreateConfirmText: {
    color: "#FFFFFF",
    fontSize: 12.5,
    fontWeight: "700"
  },
  moveFolderRow: {
    height: 46,
    paddingRight: 14,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 9
  },
  moveFolderName: {
    flex: 1,
    fontSize: 14,
    fontWeight: "600"
  },
  moveFolderSame: {
    fontSize: 11.5,
    fontWeight: "600"
  }
});
