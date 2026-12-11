import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View
} from "react-native";
import type { WorkspaceMode } from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import { CreateFolderModal } from "../components/Modals";
import {
  formatBytes,
  type MobileFolderNode,
  type MobileReaderItem
} from "../types";

interface FileBrowserScreenProps {
  folders: MobileFolderNode[];
  items: MobileReaderItem[];
  currentPath: string;
  rootFolderPath: string;
  safBound: boolean;
  safRootName: string;
  safScanning: boolean;
  safPermissionLost: boolean;
  lastScanMs?: number;
  palette: ThemePalette;
  onChangePath: (path: string) => void;
  onPickDirectory: () => void;
  onRefreshDirectory: () => void;
  onCreateFolder: (parentPath: string, name: string) => void;
  onCreateBlankDoc: (folderPath: string) => void;
  onOpenQuickPaste: (folderPath: string) => void;
  onImportAudio: () => void;
  onOpenDocument: (itemId: string, mode: WorkspaceMode) => void;
  onOpenAudio: (itemId: string) => void;
  onDeleteItem: (itemId: string) => void;
}

export function FileBrowserScreen({
  folders,
  items,
  currentPath,
  rootFolderPath,
  safBound,
  safRootName,
  safScanning,
  safPermissionLost,
  lastScanMs,
  palette,
  onChangePath,
  onPickDirectory,
  onRefreshDirectory,
  onCreateFolder,
  onCreateBlankDoc,
  onOpenQuickPaste,
  onImportAudio,
  onOpenDocument,
  onOpenAudio,
  onDeleteItem
}: FileBrowserScreenProps) {
  const [createFolderOpen, setCreateFolderOpen] = useState(false);

  const effectivePath = useMemo(() => {
    const exists = folders.some((f) => f.path === currentPath);
    return exists ? currentPath : rootFolderPath;
  }, [folders, currentPath, rootFolderPath]);

  const breadcrumbs = useMemo(() => {
    const parts = effectivePath.split("/");
    return parts.map((name, idx) => ({
      name,
      path: parts.slice(0, idx + 1).join("/")
    }));
  }, [effectivePath]);

  const childFolders = useMemo(
    () =>
      folders
        .filter((f) => f.parentPath === effectivePath)
        .sort((a, b) => a.name.localeCompare(b.name, "zh-Hans")),
    [folders, effectivePath]
  );

  const childFiles = useMemo(
    () =>
      items
        .filter((it) => it.folderPath === effectivePath)
        .sort((a, b) => a.fileName.localeCompare(b.fileName, "zh-Hans")),
    [items, effectivePath]
  );

  const countInSubtree = (folderPath: string): number =>
    items.filter((i) => i.folderPath === folderPath || i.folderPath.startsWith(`${folderPath}/`))
      .length;

  const confirmDelete = (item: MobileReaderItem) => {
    if (item.source === "sample") return;
    Alert.alert("删除文件", `确定要永久删除「${item.fileName}」吗？`, [
      { text: "取消", style: "cancel" },
      { text: "删除", style: "destructive", onPress: () => onDeleteItem(item.id) }
    ]);
  };

  type RowItem =
    | { rowType: "folder"; folder: MobileFolderNode }
    | { rowType: "file"; item: MobileReaderItem };

  const rows: RowItem[] = useMemo(
    () => [
      ...childFolders.map((folder) => ({ rowType: "folder" as const, folder })),
      ...childFiles.map((item) => ({ rowType: "file" as const, item }))
    ],
    [childFolders, childFiles]
  );

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      {/* Header */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { color: palette.textPrimary }]}>文件目录</Text>
          <Text style={[styles.headerSub, { color: palette.textMuted }]}>
            {safBound
              ? `${safRootName}${lastScanMs !== undefined ? ` · 扫描 ${lastScanMs}ms` : ""}`
              : "未绑定默认 SAF 目录"}
          </Text>
        </View>
        <View style={styles.headerActions}>
          {safBound && (
            <Pressable
              onPress={onRefreshDirectory}
              disabled={safScanning}
              style={[styles.smallBtn, { backgroundColor: palette.surfaceMuted }]}
            >
              {safScanning ? (
                <ActivityIndicator size="small" color={palette.accent} />
              ) : (
                <Text style={[styles.smallBtnText, { color: palette.textPrimary }]}>同步</Text>
              )}
            </Pressable>
          )}
          <Pressable
            onPress={onPickDirectory}
            style={[styles.primarySmallBtn, { backgroundColor: palette.accent }]}
          >
            <Text style={styles.primarySmallBtnText}>{safBound ? "更换目录" : "选定目录"}</Text>
          </Pressable>
        </View>
      </View>

      {safPermissionLost && (
        <Pressable
          onPress={onPickDirectory}
          style={[styles.warnBanner, { backgroundColor: palette.warningSoft }]}
        >
          <Text style={[styles.warnText, { color: palette.warning }]}>
            默认目录持久授权已失效，点此重新授权即可恢复。
          </Text>
        </Pressable>
      )}

      {/* Breadcrumbs */}
      <View style={[styles.crumbBar, { borderColor: palette.border }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.crumbScroll}>
          {breadcrumbs.map((bc, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return (
              <View key={bc.path} style={styles.crumbItem}>
                <Pressable onPress={() => onChangePath(bc.path)}>
                  <Text
                    style={[
                      styles.crumbText,
                      {
                        color: isLast ? palette.accent : palette.textSecondary,
                        fontWeight: isLast ? "700" : "500"
                      }
                    ]}
                  >
                    {bc.name}
                  </Text>
                </Pressable>
                {!isLast && <Text style={{ color: palette.textMuted, marginHorizontal: 5 }}>/</Text>}
              </View>
            );
          })}
        </ScrollView>
      </View>

      {/* Current Folder Action Bar */}
      <View style={styles.actionRow}>
        <Pressable
          onPress={() => setCreateFolderOpen(true)}
          style={[styles.actionChip, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <Text style={[styles.actionChipText, { color: palette.textPrimary }]}>+ 文件夹</Text>
        </Pressable>
        <Pressable
          onPress={() => onOpenQuickPaste(effectivePath)}
          style={[styles.actionChip, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <Text style={[styles.actionChipText, { color: palette.textPrimary }]}>+ 粘贴笔记</Text>
        </Pressable>
        <Pressable
          onPress={() => onCreateBlankDoc(effectivePath)}
          style={[styles.actionChip, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <Text style={[styles.actionChipText, { color: palette.textPrimary }]}>+ 空白文档</Text>
        </Pressable>
        <Pressable
          onPress={onImportAudio}
          style={[styles.actionChip, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <Text style={[styles.actionChipText, { color: palette.textPrimary }]}>+ 导入音频</Text>
        </Pressable>
      </View>

      {/* Folder + File List */}
      <FlatList
        data={rows}
        keyExtractor={(row) =>
          row.rowType === "folder" ? `dir:${row.folder.path}` : `file:${row.item.id}`
        }
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={[styles.emptyText, { color: palette.textMuted }]}>
              此文件夹暂无 Markdown 文档或音频文件
            </Text>
          </View>
        }
        renderItem={({ item: row }) => {
          if (row.rowType === "folder") {
            const count = countInSubtree(row.folder.path);
            return (
              <Pressable
                onPress={() => onChangePath(row.folder.path)}
                style={[
                  styles.entryCard,
                  { backgroundColor: palette.surface, borderColor: palette.border }
                ]}
              >
                <View style={[styles.folderIcon, { backgroundColor: palette.surfaceMuted }]}>
                  <Text style={[styles.folderIconText, { color: palette.accent }]}>▤</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={[styles.entryTitle, { color: palette.textPrimary }]}>
                    {row.folder.name}
                  </Text>
                  <Text style={[styles.entryMeta, { color: palette.textMuted }]}>
                    {count} 个项目
                  </Text>
                </View>
                <Text style={{ color: palette.textMuted, fontSize: 16 }}>›</Text>
              </Pressable>
            );
          }

          const f = row.item;
          return (
            <Pressable
              onPress={() => {
                if (f.kind === "audio") onOpenAudio(f.id);
                else onOpenDocument(f.id, f.lastMode ?? "read");
              }}
              onLongPress={() => confirmDelete(f)}
              style={[
                styles.entryCard,
                { backgroundColor: palette.surface, borderColor: palette.border }
              ]}
            >
              <View
                style={[
                  styles.folderIcon,
                  {
                    backgroundColor:
                      f.kind === "audio" ? palette.warningSoft : palette.accentSoft
                  }
                ]}
              >
                <Text
                  style={{
                    fontSize: 12.5,
                    fontWeight: "700",
                    color: f.kind === "audio" ? palette.warning : palette.accent
                  }}
                >
                  {f.kind === "audio" ? "♪" : "MD"}
                </Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={[styles.entryTitle, { color: palette.textPrimary }]}>
                  {f.fileName}
                </Text>
                <Text style={[styles.entryMeta, { color: palette.textMuted }]}>
                  {formatBytes(f.sizeBytes)} · {f.updatedAt}
                </Text>
              </View>
              {f.kind === "markdown" && (
                <Pressable
                  onPress={(e) => {
                    e.stopPropagation();
                    onOpenDocument(f.id, "edit");
                  }}
                  hitSlop={8}
                  style={[styles.editTag, { backgroundColor: palette.surfaceMuted }]}
                >
                  <Text style={[styles.editTagText, { color: palette.textSecondary }]}>编辑</Text>
                </Pressable>
              )}
            </Pressable>
          );
        }}
      />

      <CreateFolderModal
        visible={createFolderOpen}
        parentPath={effectivePath}
        palette={palette}
        onClose={() => setCreateFolderOpen(false)}
        onConfirm={(name) => onCreateFolder(effectivePath, name)}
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
    justifyContent: "space-between",
    gap: 10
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
  smallBtn: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center"
  },
  smallBtnText: {
    fontSize: 12.5,
    fontWeight: "700"
  },
  primarySmallBtn: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center"
  },
  primarySmallBtnText: {
    color: "#FFFFFF",
    fontSize: 12.5,
    fontWeight: "700"
  },
  warnBanner: {
    marginHorizontal: 16,
    marginBottom: 8,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  warnText: {
    fontSize: 12.5,
    fontWeight: "600"
  },
  crumbBar: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 8
  },
  crumbScroll: {
    paddingHorizontal: 16,
    alignItems: "center"
  },
  crumbItem: {
    flexDirection: "row",
    alignItems: "center"
  },
  crumbText: {
    fontSize: 13
  },
  actionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10
  },
  actionChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1
  },
  actionChipText: {
    fontSize: 12,
    fontWeight: "600"
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 24
  },
  entryCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 11
  },
  folderIcon: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center"
  },
  folderIconText: {
    fontSize: 16,
    fontWeight: "700"
  },
  entryTitle: {
    fontSize: 14.5,
    fontWeight: "700"
  },
  entryMeta: {
    fontSize: 11.5,
    marginTop: 2
  },
  editTag: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8
  },
  editTagText: {
    fontSize: 12,
    fontWeight: "600"
  },
  emptyBox: {
    paddingVertical: 48,
    alignItems: "center"
  },
  emptyText: {
    fontSize: 13.5
  }
});
