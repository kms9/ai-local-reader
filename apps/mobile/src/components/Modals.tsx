import React, { useEffect, useState } from "react";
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
import {
  buildTwentyThousandCharSample,
  type HeadingItem,
  type ReadingTheme,
  type WorkspaceMode
} from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";

// --- 1. Quick Paste Modal (IME-safe) ---
interface QuickPasteModalProps {
  visible: boolean;
  targetFolderName: string;
  palette: ThemePalette;
  onClose: () => void;
  onCreate: (text: string, openMode: WorkspaceMode) => void;
}

export function QuickPasteModal({
  visible,
  targetFolderName,
  palette,
  onClose,
  onCreate
}: QuickPasteModalProps) {
  const [text, setText] = useState("");
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    const showEv = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEv = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const s1 = Keyboard.addListener(showEv, (e) => setKeyboardHeight(e.endCoordinates.height));
    const s2 = Keyboard.addListener(hideEv, () => setKeyboardHeight(0));
    return () => {
      s1.remove();
      s2.remove();
    };
  }, []);

  useEffect(() => {
    if (!visible) setText("");
  }, [visible]);

  const submit = (mode: WorkspaceMode) => {
    if (!text.trim()) return;
    const payload = text;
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
            { backgroundColor: palette.surface, borderColor: palette.border }
          ]}
        >
          <View style={styles.sheetHeader}>
            <View>
              <Text style={[styles.sheetTitle, { color: palette.textPrimary }]}>粘贴长文新建笔记</Text>
              <Text style={[styles.sheetSub, { color: palette.textMuted }]}>
                将保存到：{targetFolderName} · 支持 20,000+ 字直接粘贴
              </Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <Text style={[styles.closeLink, { color: palette.textSecondary }]}>关闭</Text>
            </Pressable>
          </View>

          <View style={styles.pasteActionsRow}>
            <Text style={[styles.charCount, { color: palette.textMuted }]}>
              当前 {text.length.toLocaleString()} 字
            </Text>
            <Pressable
              onPress={() => setText(buildTwentyThousandCharSample())}
              style={[styles.tinyChip, { backgroundColor: palette.accentSoft }]}
            >
              <Text style={[styles.tinyChipText, { color: palette.accent }]}>
                填入 2万字压测样本
              </Text>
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
              onPress={() => submit("edit")}
              style={[
                styles.secondaryBtn,
                {
                  borderColor: palette.border,
                  backgroundColor: palette.surfaceMuted,
                  opacity: text.trim() ? 1 : 0.45
                }
              ]}
            >
              <Text style={[styles.secondaryBtnText, { color: palette.textPrimary }]}>进入编辑</Text>
            </Pressable>

            <Pressable
              disabled={!text.trim()}
              onPress={() => submit("read")}
              style={[
                styles.secondaryBtn,
                {
                  borderColor: palette.accent,
                  backgroundColor: palette.accentSoft,
                  opacity: text.trim() ? 1 : 0.45
                }
              ]}
            >
              <Text style={[styles.secondaryBtnText, { color: palette.accent }]}>保存并阅读</Text>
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
              <Text style={styles.primaryBtnText}>直接朗读</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// --- 2. TOC Sheet ---
interface TocSheetProps {
  visible: boolean;
  headings: HeadingItem[];
  activeSegmentIndex: number;
  palette: ThemePalette;
  onClose: () => void;
  onSelectHeading: (segmentIndex: number) => void;
}

export function TocSheet({
  visible,
  headings,
  activeSegmentIndex,
  palette,
  onClose,
  onSelectHeading
}: TocSheetProps) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropDismiss} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            { backgroundColor: palette.surface, borderColor: palette.border, maxHeight: "72%" }
          ]}
        >
          <View style={styles.sheetHeader}>
            <Text style={[styles.sheetTitle, { color: palette.textPrimary }]}>
              文档目录（{headings.length}）
            </Text>
            <Pressable onPress={onClose} hitSlop={10}>
              <Text style={[styles.closeLink, { color: palette.textSecondary }]}>关闭</Text>
            </Pressable>
          </View>

          {headings.length === 0 ? (
            <Text style={[styles.emptyHint, { color: palette.textMuted }]}>
              当前文档未检测到 Markdown 标题（# / ## / ###）。
            </Text>
          ) : (
            <ScrollView style={styles.tocList} showsVerticalScrollIndicator={false}>
              {headings.map((h) => {
                const isNear = h.segmentIndex <= activeSegmentIndex;
                return (
                  <Pressable
                    key={h.id}
                    onPress={() => {
                      onSelectHeading(h.segmentIndex);
                      onClose();
                    }}
                    style={[
                      styles.tocItem,
                      {
                        paddingLeft: 12 + Math.max(0, h.level - 1) * 14,
                        borderBottomColor: palette.border
                      }
                    ]}
                  >
                    <Text
                      numberOfLines={2}
                      style={[
                        styles.tocText,
                        {
                          color: isNear ? palette.accent : palette.textPrimary,
                          fontWeight: h.level <= 2 ? "700" : "500"
                        }
                      ]}
                    >
                      {h.text}
                    </Text>
                    <Text style={[styles.tocSeg, { color: palette.textMuted }]}>
                      第 {h.segmentIndex + 1} 段
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

// --- 3. Typography & Theme Sheet ---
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
  const themes: { id: ReadingTheme; label: string; bg: string; fg: string }[] = [
    { id: "light", label: "浅灰护眼", bg: "#F6F7F5", fg: "#1A221E" },
    { id: "paper", label: "暖纸阅读", bg: "#F5F1E8", fg: "#2A241B" },
    { id: "dark", label: "夜间深色", bg: "#121614", fg: "#E9EFEA" }
  ];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropDismiss} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            { backgroundColor: palette.surface, borderColor: palette.border }
          ]}
        >
          <View style={styles.sheetHeader}>
            <Text style={[styles.sheetTitle, { color: palette.textPrimary }]}>外观与阅读排版</Text>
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

// --- 4. External Edit Conflict Modal ---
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
          <Text style={[styles.dialogTitle, { color: palette.warning }]}>
            检测到外部修改冲突
          </Text>
          <Text style={[styles.dialogDesc, { color: palette.textSecondary }]}>
            「{fileName}」在磁盘上已被其他应用修改（mtime 发生变化）。为防止覆盖他人或云盘同步内容，请选择处理方式：
          </Text>

          <View style={styles.dialogActions}>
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

// --- 5. Create Folder Modal ---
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
              style={[styles.secondaryBtn, { backgroundColor: palette.surfaceMuted, borderColor: palette.border }]}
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
    paddingTop: 16,
    paddingBottom: 24
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: "700"
  },
  sheetSub: {
    fontSize: 12,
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
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    fontSize: 14,
    lineHeight: 21,
    marginBottom: 14
  },
  submitRow: {
    flexDirection: "row",
    gap: 8
  },
  primaryBtn: {
    flex: 1,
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
    fontSize: 13.5,
    fontWeight: "600"
  },
  tocList: {
    maxHeight: 380
  },
  tocItem: {
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10
  },
  tocText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20
  },
  tocSeg: {
    fontSize: 11.5
  },
  emptyHint: {
    fontSize: 13,
    paddingVertical: 24,
    textAlign: "center"
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: "600",
    marginBottom: 8
  },
  themeRow: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 18
  },
  themeCard: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center"
  },
  themeCardLabel: {
    fontSize: 13,
    fontWeight: "700"
  },
  controlRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14
  },
  stepperRow: {
    flexDirection: "row",
    gap: 8
  },
  stepBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10
  },
  stepBtnText: {
    fontSize: 13,
    fontWeight: "700"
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
    lineHeight: 21,
    marginBottom: 16
  },
  dialogActions: {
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
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    fontSize: 14.5,
    marginBottom: 14
  },
  dialogRow: {
    flexDirection: "row",
    gap: 10
  }
});
