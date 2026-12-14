import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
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
import type { ThemePalette } from "@local-ai-reader/app-host";
import type { WordAudioCacheEntry } from "local-media-tts";

interface WordFixSheetProps {
  visible: boolean;
  sentenceText: string;
  initialWord?: string;
  wordAudioEntries: WordAudioCacheEntry[];
  palette: ThemePalette;
  onClose: () => void;
  onAuditionWord: (wordOrFileName: string) => void;
  onFixWord: (word: string, spokenPrompt: string, replayCurrent: boolean) => Promise<boolean>;
}

/** Extract unique English tokens from a mixed Chinese/English sentence. */
export function extractEnglishTokens(text: string): string[] {
  const matches = text.match(/[A-Za-z][A-Za-z0-9_-]{1,}/g) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    const key = m.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(m);
    }
  }
  return out;
}

function smartSpellOut(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  const camelMatch = s.match(/^([A-Za-z]+[a-z])([A-Z][a-z]{1,3})$/);
  if (camelMatch?.[1] && camelMatch[2]) {
    return `${camelMatch[1]} ${camelMatch[2].toUpperCase().split("").join(" ")}`;
  }
  return s.replace(/\s+/g, "").toUpperCase().split("").join(" ");
}

/**
 * 1-tap in-player English pronunciation correction sheet:
 * lets the user pick a word from the current sentence, audition it,
 * split letters or enter a custom pronunciation, and immediately re-record & replay.
 */
export function WordFixSheet({
  visible,
  sentenceText,
  initialWord,
  wordAudioEntries,
  palette,
  onClose,
  onAuditionWord,
  onFixWord
}: WordFixSheetProps) {
  const insets = useSafeAreaInsets();
  // Freeze sentence tokens when opening so background playback advancing to the next segment
  // NEVER overwrites the user's in-progress typing!
  const [frozenSentence, setFrozenSentence] = useState("");
  const tokens = useMemo(() => extractEnglishTokens(frozenSentence), [frozenSentence]);
  const [selectedWord, setSelectedWord] = useState("");
  const [spokenPrompt, setSpokenPrompt] = useState("");
  const [saving, setSaving] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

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

  const wasVisibleRef = React.useRef(false);
  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      setFrozenSentence(sentenceText);
      const initialTokens = extractEnglishTokens(sentenceText);
      const picked = initialWord || initialTokens[0] || "";
      setSelectedWord(picked);
      const cached = wordAudioEntries.find(
        (e) => e.word.toLowerCase() === picked.toLowerCase()
      );
      setSpokenPrompt(cached?.spokenPrompt || picked);
    }
    wasVisibleRef.current = visible;
  }, [visible, sentenceText, initialWord, wordAudioEntries]);

  const matchedEntry = useMemo(() => {
    if (!selectedWord.trim()) return null;
    return (
      wordAudioEntries.find(
        (e) => e.word.toLowerCase() === selectedWord.trim().toLowerCase()
      ) ?? null
    );
  }, [selectedWord, wordAudioEntries]);

  const handleSelectToken = (tok: string) => {
    setSelectedWord(tok);
    const cached = wordAudioEntries.find((e) => e.word.toLowerCase() === tok.toLowerCase());
    setSpokenPrompt(cached?.spokenPrompt || tok);
  };

  const handleApply = async () => {
    const w = selectedWord.trim();
    if (!w) return;
    setSaving(true);
    try {
      const ok = await onFixWord(w, spokenPrompt.trim() || w, true);
      if (ok) {
        Keyboard.dismiss();
        onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.backdrop, { paddingBottom: keyboardHeight }]}>
        <Pressable style={styles.dismiss} onPress={onClose} />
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
          <View style={[styles.handle, { backgroundColor: palette.border }]} />

          <View style={styles.headerRow}>
            <View>
              <Text style={[styles.title, { color: palette.textPrimary }]}>原地纠正英文读音</Text>
              <Text style={[styles.sub, { color: palette.textMuted }]}>
                修改后立即重录词音并重播当前段，无需离开听读页
              </Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <Text style={[styles.closeText, { color: palette.textSecondary }]}>关闭</Text>
            </Pressable>
          </View>

          {tokens.length > 0 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.tokenRow}
            >
              {tokens.map((tok) => {
                const active = selectedWord.toLowerCase() === tok.toLowerCase();
                return (
                  <Pressable
                    key={tok}
                    onPress={() => handleSelectToken(tok)}
                    style={[
                      styles.tokenPill,
                      {
                        backgroundColor: active ? palette.accent : palette.surfaceMuted,
                        borderColor: active ? palette.accent : palette.border
                      }
                    ]}
                  >
                    <Text
                      style={[
                        styles.tokenText,
                        { color: active ? "#FFFFFF" : palette.textPrimary }
                      ]}
                    >
                      {tok}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          <View style={styles.fieldGroup}>
            <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>英文原词</Text>
            <TextInput
              value={selectedWord}
              onChangeText={setSelectedWord}
              placeholder="英文单词（如 SkillOpt、GEPA）"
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
          </View>

          <View style={styles.fieldGroup}>
            <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
              期望读法（支持空格拼读或谐音）
            </Text>
            <TextInput
              value={spokenPrompt}
              onChangeText={setSpokenPrompt}
              placeholder="如 Skill O P T 或中文谐音"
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
          </View>

          <View style={styles.helperRow}>
            <Pressable
              disabled={!selectedWord.trim()}
              onPress={() => setSpokenPrompt(smartSpellOut(selectedWord))}
              style={[
                styles.chipBtn,
                {
                  backgroundColor: palette.accentSoft,
                  opacity: selectedWord.trim() ? 1 : 0.45
                }
              ]}
            >
              <Text style={[styles.chipText, { color: palette.accent }]}>一键按字母拆开</Text>
            </Pressable>

            {matchedEntry && (
              <Pressable
                onPress={() => onAuditionWord(matchedEntry.fileName)}
                style={[styles.chipBtn, { backgroundColor: palette.surfaceMuted }]}
              >
                <Text style={[styles.chipText, { color: palette.textPrimary }]}>
                  试听当前词音
                </Text>
              </Pressable>
            )}
          </View>

          <Pressable
            disabled={!selectedWord.trim() || saving}
            onPress={() => void handleApply()}
            style={[
              styles.primaryBtn,
              {
                backgroundColor: palette.accent,
                opacity: selectedWord.trim() && !saving ? 1 : 0.45
              }
            ]}
          >
            {saving ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.primaryBtnText}>保存纠音并重播本段</Text>
            )}
          </Pressable>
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
  dismiss: {
    flex: 1
  },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 26,
    gap: 10
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 4
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 2
  },
  title: {
    fontSize: 16.5,
    fontWeight: "700"
  },
  sub: {
    fontSize: 12,
    marginTop: 2
  },
  closeText: {
    fontSize: 14,
    fontWeight: "600"
  },
  tokenRow: {
    gap: 8,
    paddingVertical: 2
  },
  tokenPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 1
  },
  tokenText: {
    fontSize: 13,
    fontWeight: "700"
  },
  fieldGroup: {
    gap: 5
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: "600",
    paddingLeft: 2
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
    gap: 8
  },
  chipBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10
  },
  chipText: {
    fontSize: 12.5,
    fontWeight: "700"
  },
  primaryBtn: {
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2
  },
  primaryBtnText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700"
  }
});
