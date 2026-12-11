import React, { useMemo, useState } from "react";
import {
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import type { WorkspaceMode } from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import {
  formatBytes,
  formatDurationMs,
  type MobileReaderItem
} from "../types";

interface LibraryScreenProps {
  items: MobileReaderItem[];
  palette: ThemePalette;
  safBound: boolean;
  safRootName: string;
  onBindSaf: () => void;
  onOpenDocument: (itemId: string, mode: WorkspaceMode) => void;
  onOpenAudio: (itemId: string) => void;
  onOpenQuickPaste: () => void;
  onCreateBlankDoc: () => void;
  onImportAudio: () => void;
  onDeleteItem: (itemId: string) => void;
}

type FilterKind = "all" | "markdown" | "audio";

export function LibraryScreen({
  items,
  palette,
  safBound,
  safRootName,
  onBindSaf,
  onOpenDocument,
  onOpenAudio,
  onOpenQuickPaste,
  onCreateBlankDoc,
  onImportAudio,
  onDeleteItem
}: LibraryScreenProps) {
  const [filter, setFilter] = useState<FilterKind>("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");

  const sortedItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items
      .filter((it) => {
        if (filter !== "all" && it.kind !== filter) return false;
        if (!q) return true;
        return (
          it.title.toLowerCase().includes(q) ||
          it.fileName.toLowerCase().includes(q) ||
          it.folderPath.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0));
  }, [items, filter, query]);

  const continueItem = useMemo(() => {
    if (items.length === 0) return null;
    return [...items].sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))[0] ?? null;
  }, [items]);

  const confirmDelete = (item: MobileReaderItem) => {
    if (item.source === "sample") return;
    Alert.alert("删除确认", `确定要删除「${item.fileName}」吗？`, [
      { text: "取消", style: "cancel" },
      {
        text: "删除",
        style: "destructive",
        onPress: () => onDeleteItem(item.id)
      }
    ]);
  };

  const renderProgressText = (item: MobileReaderItem): string => {
    if (item.kind === "audio") {
      const pos = formatDurationMs(item.lastAudioPositionMs ?? 0);
      const dur = item.durationMs ? formatDurationMs(item.durationMs) : "--:--";
      return `${item.audioFormat ?? "AUDIO"} · ${pos} / ${dur}`;
    }
    const parts: string[] = [];
    if (item.totalSegments && item.totalSegments > 0) {
      if ((item.lastSegmentIndex ?? 0) > 0) {
        parts.push(`听读 第 ${(item.lastSegmentIndex ?? 0) + 1}/${item.totalSegments} 段`);
      } else if ((item.lastReadSegmentIndex ?? 0) > 0) {
        parts.push(`阅读 第 ${(item.lastReadSegmentIndex ?? 0) + 1}/${item.totalSegments} 段`);
      }
    }
    if (item.charCount) {
      parts.push(`${item.charCount.toLocaleString()} 字`);
    } else {
      parts.push(formatBytes(item.sizeBytes));
    }
    parts.push(item.updatedAt);
    return parts.join(" · ");
  };

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={[styles.headerTitle, { color: palette.textPrimary }]}>资料库</Text>
          <Text style={[styles.headerSub, { color: palette.textMuted }]}>
            {safBound ? `已关联目录：${safRootName}` : "离线优先 · 本地 AI 语音阅读"}
          </Text>
        </View>
        <View style={styles.headerActions}>
          <Pressable
            onPress={() => {
              setSearchOpen((v) => !v);
              if (searchOpen) setQuery("");
            }}
            style={[styles.iconBtn, { backgroundColor: palette.surfaceMuted }]}
          >
            <Text style={[styles.iconBtnText, { color: palette.textPrimary }]}>
              {searchOpen ? "✕" : "⌕"}
            </Text>
          </Pressable>
          <Pressable
            onPress={onOpenQuickPaste}
            style={[styles.pastePill, { backgroundColor: palette.accent }]}
          >
            <Text style={styles.pastePillText}>+ 粘贴新建</Text>
          </Pressable>
        </View>
      </View>

      {searchOpen && (
        <View style={styles.searchWrap}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="搜索标题、文件名或目录..."
            placeholderTextColor={palette.textMuted}
            autoFocus
            style={[
              styles.searchInput,
              {
                backgroundColor: palette.surface,
                borderColor: palette.border,
                color: palette.textPrimary
              }
            ]}
          />
        </View>
      )}

      <FlatList
        data={sortedItems}
        keyExtractor={(it) => it.id}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <View style={styles.topSection}>
            {/* SAF Onboarding Banner when not yet bound */}
            {!safBound && (
              <Pressable
                onPress={onBindSaf}
                style={[
                  styles.safBanner,
                  {
                    backgroundColor: palette.accentSoft,
                    borderColor: palette.accentHighlightBorder
                  }
                ]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.safBannerTitle, { color: palette.accentDark }]}>
                    绑定本地默认文档目录（Android SAF）
                  </Text>
                  <Text style={[styles.safBannerSub, { color: palette.textSecondary }]}>
                    一次授权持久访问您的 Markdown 笔记与本地音频文件夹
                  </Text>
                </View>
                <Text style={[styles.safBannerCta, { color: palette.accent }]}>去绑定 →</Text>
              </Pressable>
            )}

            {/* Continue Reading / Listening Hero Card */}
            {continueItem && !query.trim() && (
              <View
                style={[
                  styles.heroCard,
                  { backgroundColor: palette.surface, borderColor: palette.border }
                ]}
              >
                <View style={styles.heroTopRow}>
                  <Text style={[styles.heroLabel, { color: palette.accent }]}>
                    {continueItem.kind === "audio" ? "继续收听音频" : "继续阅读 / 听读"}
                  </Text>
                  <Text style={[styles.heroFolder, { color: palette.textMuted }]} numberOfLines={1}>
                    {continueItem.folderPath.split("/").pop()}
                  </Text>
                </View>
                <Text style={[styles.heroTitle, { color: palette.textPrimary }]} numberOfLines={2}>
                  {continueItem.title}
                </Text>
                <Text style={[styles.heroMeta, { color: palette.textSecondary }]}>
                  {renderProgressText(continueItem)}
                </Text>

                <View style={styles.heroBtnRow}>
                  {continueItem.kind === "markdown" ? (
                    <>
                      <Pressable
                        onPress={() => onOpenDocument(continueItem.id, "read")}
                        style={[
                          styles.heroBtnSecondary,
                          { backgroundColor: palette.surfaceMuted }
                        ]}
                      >
                        <Text style={[styles.heroBtnSecondaryText, { color: palette.textPrimary }]}>
                          阅读文档
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => onOpenDocument(continueItem.id, "voice")}
                        style={[styles.heroBtnPrimary, { backgroundColor: palette.accent }]}
                      >
                        <Text style={styles.heroBtnPrimaryText}>▶ 继续语音听读</Text>
                      </Pressable>
                    </>
                  ) : (
                    <Pressable
                      onPress={() => onOpenAudio(continueItem.id)}
                      style={[styles.heroBtnPrimary, { backgroundColor: palette.accent }]}
                    >
                      <Text style={styles.heroBtnPrimaryText}>▶ 继续播放音频</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            )}

            {/* Quick Actions Row */}
            <View style={styles.quickRow}>
              <Pressable
                onPress={onCreateBlankDoc}
                style={[
                  styles.quickCard,
                  { backgroundColor: palette.surface, borderColor: palette.border }
                ]}
              >
                <Text style={[styles.quickTitle, { color: palette.textPrimary }]}>✎ 新建空白笔记</Text>
                <Text style={[styles.quickSub, { color: palette.textMuted }]}>纯文本极速编辑</Text>
              </Pressable>
              <Pressable
                onPress={onImportAudio}
                style={[
                  styles.quickCard,
                  { backgroundColor: palette.surface, borderColor: palette.border }
                ]}
              >
                <Text style={[styles.quickTitle, { color: palette.textPrimary }]}>♪ 导入本地音频</Text>
                <Text style={[styles.quickSub, { color: palette.textMuted }]}>MP3 / M4A / WAV</Text>
              </Pressable>
            </View>

            {/* Filter Chips */}
            <View style={styles.filterRow}>
              {(
                [
                  { id: "all", label: `全部 (${items.length})` },
                  {
                    id: "markdown",
                    label: `文档 (${items.filter((i) => i.kind === "markdown").length})`
                  },
                  {
                    id: "audio",
                    label: `音频 (${items.filter((i) => i.kind === "audio").length})`
                  }
                ] as { id: FilterKind; label: string }[]
              ).map((chip) => {
                const active = filter === chip.id;
                return (
                  <Pressable
                    key={chip.id}
                    onPress={() => setFilter(chip.id)}
                    style={[
                      styles.filterChip,
                      {
                        backgroundColor: active ? palette.accent : palette.surface,
                        borderColor: active ? palette.accent : palette.border
                      }
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        { color: active ? "#FFFFFF" : palette.textSecondary }
                      ]}
                    >
                      {chip.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        }
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={[styles.emptyText, { color: palette.textMuted }]}>
              没有匹配的内容，点击右上角「+ 粘贴新建」或绑定本地目录。
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => {
              if (item.kind === "audio") onOpenAudio(item.id);
              else onOpenDocument(item.id, item.lastMode ?? "read");
            }}
            onLongPress={() => confirmDelete(item)}
            style={[
              styles.itemCard,
              { backgroundColor: palette.surface, borderColor: palette.border }
            ]}
          >
            <View
              style={[
                styles.itemIcon,
                {
                  backgroundColor:
                    item.kind === "audio" ? palette.warningSoft : palette.accentSoft
                }
              ]}
            >
              <Text
                style={{
                  fontSize: 15,
                  fontWeight: "700",
                  color: item.kind === "audio" ? palette.warning : palette.accent
                }}
              >
                {item.kind === "audio" ? "♪" : "MD"}
              </Text>
            </View>

            <View style={styles.itemBody}>
              <Text numberOfLines={1} style={[styles.itemTitle, { color: palette.textPrimary }]}>
                {item.title}
              </Text>
              <Text numberOfLines={1} style={[styles.itemMeta, { color: palette.textSecondary }]}>
                {renderProgressText(item)}
              </Text>
              <Text numberOfLines={1} style={[styles.itemPath, { color: palette.textMuted }]}>
                {item.folderPath}
              </Text>
            </View>

            {item.kind === "markdown" ? (
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  onOpenDocument(item.id, "voice");
                }}
                hitSlop={8}
                style={[styles.listenChip, { backgroundColor: palette.accentSoft }]}
              >
                <Text style={[styles.listenChipText, { color: palette.accent }]}>听读</Text>
              </Pressable>
            ) : (
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  onOpenAudio(item.id);
                }}
                hitSlop={8}
                style={[styles.listenChip, { backgroundColor: palette.warningSoft }]}
              >
                <Text style={[styles.listenChipText, { color: palette.warning }]}>播放</Text>
              </Pressable>
            )}
          </Pressable>
        )}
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
    paddingBottom: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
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
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center"
  },
  iconBtnText: {
    fontSize: 16,
    fontWeight: "700"
  },
  pastePill: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center"
  },
  pastePillText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700"
  },
  searchWrap: {
    paddingHorizontal: 16,
    paddingBottom: 10
  },
  searchInput: {
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 24
  },
  topSection: {
    gap: 12,
    marginBottom: 12
  },
  safBanner: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 10
  },
  safBannerTitle: {
    fontSize: 13.5,
    fontWeight: "700"
  },
  safBannerSub: {
    fontSize: 11.5,
    marginTop: 2,
    lineHeight: 16
  },
  safBannerCta: {
    fontSize: 13,
    fontWeight: "700"
  },
  heroCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 15
  },
  heroTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 6
  },
  heroLabel: {
    fontSize: 12,
    fontWeight: "700"
  },
  heroFolder: {
    fontSize: 11.5,
    maxWidth: 150
  },
  heroTitle: {
    fontSize: 17,
    fontWeight: "800",
    lineHeight: 23
  },
  heroMeta: {
    fontSize: 12,
    marginTop: 5
  },
  heroBtnRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 14
  },
  heroBtnPrimary: {
    flex: 1.2,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center"
  },
  heroBtnPrimaryText: {
    color: "#FFFFFF",
    fontSize: 13.5,
    fontWeight: "700"
  },
  heroBtnSecondary: {
    flex: 1,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center"
  },
  heroBtnSecondaryText: {
    fontSize: 13.5,
    fontWeight: "600"
  },
  quickRow: {
    flexDirection: "row",
    gap: 10
  },
  quickCard: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 11
  },
  quickTitle: {
    fontSize: 13.5,
    fontWeight: "700"
  },
  quickSub: {
    fontSize: 11.5,
    marginTop: 3
  },
  filterRow: {
    flexDirection: "row",
    gap: 8
  },
  filterChip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 99,
    borderWidth: 1
  },
  filterChipText: {
    fontSize: 12.5,
    fontWeight: "600"
  },
  itemCard: {
    borderRadius: 15,
    borderWidth: 1,
    padding: 12,
    marginBottom: 9,
    flexDirection: "row",
    alignItems: "center",
    gap: 11
  },
  itemIcon: {
    width: 40,
    height: 40,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center"
  },
  itemBody: {
    flex: 1,
    minWidth: 0
  },
  itemTitle: {
    fontSize: 14.5,
    fontWeight: "700"
  },
  itemMeta: {
    fontSize: 12,
    marginTop: 3
  },
  itemPath: {
    fontSize: 11,
    marginTop: 2
  },
  listenChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10
  },
  listenChipText: {
    fontSize: 12,
    fontWeight: "700"
  },
  emptyBox: {
    paddingVertical: 40,
    alignItems: "center"
  },
  emptyText: {
    fontSize: 13.5,
    textAlign: "center",
    lineHeight: 20
  }
});
