import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  Vibration,
  View
} from "react-native";
import type { WorkspaceMode } from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import {
  ActionMenuSheet,
  CreateFolderModal,
  MoveToFolderModal,
  RenameFolderModal
} from "../components/Modals";
import { AppIcon } from "../components/AppIcons";
import { SwipeableRow } from "../components/SwipeableRow";
import {
  formatBytes,
  formatDurationMs,
  type LibrarySubTab,
  type MobileFolderNode,
  type MobileReaderItem
} from "../types";

interface LibraryScreenProps {
  items: MobileReaderItem[];
  folders: MobileFolderNode[];
  subTab: LibrarySubTab;
  currentPath: string;
  rootFolderPath: string;
  activePlaybackItemId: string | null;
  activePlaybackPlaying: boolean;
  palette: ThemePalette;
  safBound: boolean;
  safRootName: string;
  safScanning: boolean;
  safPermissionLost: boolean;
  selectionMode: boolean;
  onSubTabChange: (subTab: LibrarySubTab) => void;
  onChangePath: (path: string) => void;
  onSelectionModeChange: (active: boolean) => void;
  onBindSaf: () => void;
  onRefreshDirectory: () => void;
  onCreateFolder: (parentPath: string, name: string) => Promise<string | null>;
  onTogglePinFolder: (folderPath: string) => void;
  onRenameFolder: (folderPath: string, newName: string) => Promise<string | null>;
  onDeleteFolder: (folderPath: string) => Promise<boolean>;
  onMoveItems: (itemIds: string[], targetFolderPath: string) => Promise<number>;
  onOpenDocument: (itemId: string, mode: WorkspaceMode) => void;
  onOpenAudio: (itemId: string) => void;
  onOpenQuickPaste: (folderPath?: string) => void;
  onCreateBlankDoc: (folderPath?: string) => void;
  onImportAudio: () => void;
  onTogglePinItems: (itemIds: string[], explicitPin?: boolean) => void;
  onRenameItem: (itemId: string, newTitle: string) => Promise<boolean>;
  onDeleteItem: (itemId: string) => void;
  onBatchDeleteItems: (itemIds: string[]) => Promise<number>;
}

type FilterKind = "all" | "markdown" | "audio";

type UnifiedRow =
  | { rowType: "section"; key: string; title: string }
  | { rowType: "folder"; key: string; folder: MobileFolderNode }
  | { rowType: "file"; key: string; item: MobileReaderItem };

function interactionTimestamp(item: MobileReaderItem): number {
  return Math.max(item.lastOpenedAt ?? 0, item.lastListenedAt ?? 0);
}

function compareByRecentRule(a: MobileReaderItem, b: MobileReaderItem): number {
  const pinA = a.isPinned ? 1 : 0;
  const pinB = b.isPinned ? 1 : 0;
  if (pinA !== pinB) return pinB - pinA;

  const tsA = interactionTimestamp(a);
  const tsB = interactionTimestamp(b);
  const hasA = tsA > 0 ? 1 : 0;
  const hasB = tsB > 0 ? 1 : 0;
  if (hasA !== hasB) return hasB - hasA;
  if (tsA !== tsB) return tsB - tsA;

  const mA = a.fileModifiedMs ?? 0;
  const mB = b.fileModifiedMs ?? 0;
  if (mA !== mB) return mB - mA;

  return a.title.localeCompare(b.title, "zh-Hans");
}

export function LibraryScreen({
  items,
  folders,
  subTab,
  currentPath,
  rootFolderPath,
  activePlaybackItemId,
  activePlaybackPlaying,
  palette,
  safBound,
  safRootName,
  safScanning,
  safPermissionLost,
  selectionMode,
  onSubTabChange,
  onChangePath,
  onSelectionModeChange,
  onBindSaf,
  onRefreshDirectory,
  onCreateFolder,
  onTogglePinFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveItems,
  onOpenDocument,
  onOpenAudio,
  onOpenQuickPaste,
  onCreateBlankDoc,
  onImportAudio,
  onTogglePinItems,
  onRenameItem,
  onDeleteItem,
  onBatchDeleteItems
}: LibraryScreenProps) {
  const [filter, setFilter] = useState<FilterKind>("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [folderActionTarget, setFolderActionTarget] = useState<MobileFolderNode | null>(null);
  const [renameFolderTarget, setRenameFolderTarget] = useState<MobileFolderNode | null>(null);
  const [fileActionTarget, setFileActionTarget] = useState<MobileReaderItem | null>(null);
  const [renameFileTarget, setRenameFileTarget] = useState<MobileReaderItem | null>(null);
  const [singleMoveItem, setSingleMoveItem] = useState<MobileReaderItem | null>(null);
  const [moveSheetOpen, setMoveSheetOpen] = useState(false);
  const [openSwipeId, setOpenSwipeId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [batchMoving, setBatchMoving] = useState(false);

  useEffect(() => {
    if (!selectionMode) {
      setSelectedIds(new Set());
    } else {
      setOpenSwipeId(null);
    }
  }, [selectionMode]);

  useEffect(() => {
    setOpenSwipeId(null);
  }, [subTab, currentPath]);

  const effectivePath = useMemo(() => {
    const exists = folders.some((f) => f.path === currentPath);
    return exists ? currentPath : rootFolderPath;
  }, [folders, currentPath, rootFolderPath]);

  const targetCreateFolder = subTab === "directory" ? effectivePath : rootFolderPath;

  const audioCount = useMemo(() => items.filter((i) => i.kind === "audio").length, [items]);
  const markdownCount = useMemo(() => items.filter((i) => i.kind === "markdown").length, [items]);
  const isSearching = query.trim().length > 0;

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
        .sort((a, b) => {
          const pa = a.isPinned ? 1 : 0;
          const pb = b.isPinned ? 1 : 0;
          if (pa !== pb) return pb - pa;
          return a.name.localeCompare(b.name, "zh-Hans");
        }),
    [folders, effectivePath]
  );

  const childFiles = useMemo(
    () =>
      items
        .filter((it) => it.folderPath === effectivePath)
        .sort(compareByRecentRule),
    [items, effectivePath]
  );

  const countInSubtree = (folderPath: string): number =>
    items.filter((i) => i.folderPath === folderPath || i.folderPath.startsWith(`${folderPath}/`))
      .length;

  // Build unified FlatList rows for either Search, Recent Sub-Tab, or Directory Sub-Tab
  const rows: UnifiedRow[] = useMemo(() => {
    const q = query.trim().toLowerCase();

    // Searching always searches across entire library (both folders and files)
    if (q) {
      const matchedFolders = folders
        .filter(
          (f) =>
            f.parentPath !== null &&
            (f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q))
        )
        .sort((a, b) => {
          const pa = a.isPinned ? 1 : 0;
          const pb = b.isPinned ? 1 : 0;
          if (pa !== pb) return pb - pa;
          return a.name.localeCompare(b.name, "zh-Hans");
        });
      const matchedFiles = items
        .filter(
          (it) =>
            it.title.toLowerCase().includes(q) ||
            it.fileName.toLowerCase().includes(q) ||
            it.folderPath.toLowerCase().includes(q)
        )
        .sort(compareByRecentRule);
      const out: UnifiedRow[] = [];
      if (matchedFolders.length > 0) {
        out.push({
          rowType: "section",
          key: "sec:search-folders",
          title: `目录 (${matchedFolders.length})`
        });
        for (const folder of matchedFolders) {
          out.push({ rowType: "folder", key: `dir:${folder.path}`, folder });
        }
      }
      if (matchedFiles.length > 0) {
        if (matchedFolders.length > 0) {
          out.push({
            rowType: "section",
            key: "sec:search-files",
            title: `资料 (${matchedFiles.length})`
          });
        }
        for (const item of matchedFiles) {
          out.push({ rowType: "file", key: `file:${item.id}`, item });
        }
      }
      return out;
    }

    if (subTab === "directory") {
      return [
        ...childFolders.map((folder) => ({
          rowType: "folder" as const,
          key: `dir:${folder.path}`,
          folder
        })),
        ...childFiles.map((item) => ({
          rowType: "file" as const,
          key: `file:${item.id}`,
          item
        }))
      ];
    }

    // Recent Sub-Tab: Pinned -> Interacted (Recent open/listen) -> Unopened (separated cleanly)
    const filtered = items
      .filter((it) => filter === "all" || it.kind === filter)
      .sort(compareByRecentRule);

    const pinnedAndRecent = filtered.filter((it) => it.isPinned || interactionTimestamp(it) > 0);
    const unopened = filtered.filter((it) => !it.isPinned && interactionTimestamp(it) === 0);

    const out: UnifiedRow[] = [];
    for (const item of pinnedAndRecent) {
      out.push({ rowType: "file", key: `file:${item.id}`, item });
    }
    if (pinnedAndRecent.length > 0 && unopened.length > 0) {
      out.push({
        rowType: "section",
        key: "sec:unopened",
        title: `未打开资料 (${unopened.length})`
      });
    }
    for (const item of unopened) {
      out.push({ rowType: "file", key: `file:${item.id}`, item });
    }
    return out;
  }, [items, query, subTab, childFolders, childFiles, filter]);

  const selectableFileItems = useMemo(
    () =>
      rows
        .filter((r): r is Extract<UnifiedRow, { rowType: "file" }> => r.rowType === "file")
        .map((r) => r.item),
    [rows]
  );

  const selectedItems = useMemo(
    () => selectableFileItems.filter((it) => selectedIds.has(it.id)),
    [selectableFileItems, selectedIds]
  );

  const selectedMovableItems = useMemo(
    () => selectedItems.filter((it) => it.source !== "sample"),
    [selectedItems]
  );

  const selectedDeletableIds = useMemo(
    () => selectedMovableItems.map((it) => it.id),
    [selectedMovableItems]
  );

  const allSelectedPinned =
    selectedItems.length > 0 && selectedItems.every((it) => Boolean(it.isPinned));

  const allSelected =
    selectableFileItems.length > 0 &&
    selectableFileItems.every((it) => selectedIds.has(it.id));

  const toggleSelect = (item: MobileReaderItem) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
  };

  const enterSelectionWith = (item?: MobileReaderItem) => {
    setOpenSwipeId(null);
    Vibration.vibrate(15);
    onSelectionModeChange(true);
    if (item) {
      setSelectedIds(new Set([item.id]));
    } else {
      setSelectedIds(new Set());
    }
  };

  const handleToggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(selectableFileItems.map((it) => it.id)));
    }
  };

  const handleBatchPin = () => {
    if (selectedItems.length === 0) return;
    onTogglePinItems(
      selectedItems.map((it) => it.id),
      !allSelectedPinned
    );
    setSelectedIds(new Set());
    onSelectionModeChange(false);
  };

  const handleConfirmDeleteFolder = (folder: MobileFolderNode) => {
    const fileCount = countInSubtree(folder.path);
    const subFolderCount = folders.filter((f) =>
      f.path.startsWith(`${folder.path}/`)
    ).length;

    const executeDelete = async () => {
      const ok = await onDeleteFolder(folder.path);
      if (ok && (effectivePath === folder.path || effectivePath.startsWith(`${folder.path}/`))) {
        onChangePath(folder.parentPath || rootFolderPath);
      }
    };

    if (fileCount > 0) {
      // Folder contains actual files (not just empty subfolders) -> require TWO-STEP confirmation!
      Alert.alert(
        "目录内包含文件",
        `目录「${folder.name}」下共有 ${fileCount} 个文件${
          subFolderCount > 0 ? `（含子目录内文件）` : ""
        }。删除该目录会一并删除里面的全部文件，确定继续吗？`,
        [
          { text: "取消", style: "cancel" },
          {
            text: "继续删除",
            style: "destructive",
            onPress: () => {
              Alert.alert(
                "再次确认永久删除",
                `即将从手机本地永久删除目录「${folder.name}」及其中的 ${fileCount} 个文件，此操作不可撤销！确定彻底删除吗？`,
                [
                  { text: "我再想想", style: "cancel" },
                  {
                    text: `彻底删除 (${fileCount} 个文件)`,
                    style: "destructive",
                    onPress: () => void executeDelete()
                  }
                ]
              );
            }
          }
        ]
      );
      return;
    }

    // Empty folder or only empty subfolders -> single confirmation
    Alert.alert(
      "删除目录确认",
      subFolderCount > 0
        ? `目录「${folder.name}」不含资料文件（仅有 ${subFolderCount} 个空子目录），确定删除吗？`
        : `确定要删除空目录「${folder.name}」吗？`,
      [
        { text: "取消", style: "cancel" },
        {
          text: "删除目录",
          style: "destructive",
          onPress: () => void executeDelete()
        }
      ]
    );
  };

  const handleMoveSelectedTo = async (targetFolderPath: string) => {
    const moveTargets = singleMoveItem ? [singleMoveItem] : selectedMovableItems;
    if (moveTargets.length === 0 || batchMoving) return;
    setBatchMoving(true);
    try {
      await onMoveItems(
        moveTargets.map((it) => it.id),
        targetFolderPath
      );
      if (singleMoveItem) {
        setSingleMoveItem(null);
      } else {
        setSelectedIds(new Set());
        onSelectionModeChange(false);
      }
    } finally {
      setBatchMoving(false);
    }
  };

  const handleConfirmBatchDelete = () => {
    const count = selectedDeletableIds.length;
    if (count === 0 || batchDeleting) return;
    Alert.alert(
      "批量删除确认",
      `确定要永久删除已选中的 ${count} 个本地文件吗？此操作不可撤销。`,
      [
        { text: "取消", style: "cancel" },
        {
          text: `删除 (${count})`,
          style: "destructive",
          onPress: async () => {
            setBatchDeleting(true);
            try {
              await onBatchDeleteItems(selectedDeletableIds);
              setSelectedIds(new Set());
              onSelectionModeChange(false);
            } finally {
              setBatchDeleting(false);
            }
          }
        }
      ]
    );
  };

  const renderProgressText = (item: MobileReaderItem): string => {
    if (item.kind === "audio") {
      const pos = formatDurationMs(item.lastAudioPositionMs ?? 0);
      const dur = item.durationMs ? formatDurationMs(item.durationMs) : "--:--";
      return `${item.audioFormat ?? "AUDIO"} · ${pos} / ${dur}`;
    }
    const parts: string[] = [];
    if (item.totalSegments && item.totalSegments > 0) {
      if ((item.lastListenedAt ?? 0) >= (item.lastOpenedAt ?? 0) && (item.lastSegmentIndex ?? 0) > 0) {
        parts.push(`听 ${(item.lastSegmentIndex ?? 0) + 1}/${item.totalSegments}`);
      } else if ((item.lastReadSegmentIndex ?? 0) > 0) {
        parts.push(`读 ${(item.lastReadSegmentIndex ?? 0) + 1}/${item.totalSegments}`);
      } else if ((item.lastSegmentIndex ?? 0) > 0) {
        parts.push(`听 ${(item.lastSegmentIndex ?? 0) + 1}/${item.totalSegments}`);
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

  const filterChips: { id: FilterKind; label: string }[] = [
    { id: "all", label: `全部 (${items.length})` },
    { id: "markdown", label: `文档 (${markdownCount})` },
    { id: "audio", label: `音频 (${audioCount})` }
  ];

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      {/* Header: Switches cleanly into Multi-Select bar during batch mode */}
      {selectionMode ? (
        <View
          style={[
            styles.selectHeader,
            { backgroundColor: palette.surface, borderBottomColor: palette.border }
          ]}
        >
          <Pressable
            onPress={() => onSelectionModeChange(false)}
            hitSlop={10}
            style={styles.selectHeaderSide}
          >
            <Text style={[styles.selectHeaderLink, { color: palette.textSecondary }]}>取消</Text>
          </Pressable>
          <Text style={[styles.selectHeaderTitle, { color: palette.textPrimary }]}>
            已选 {selectedIds.size} 项
          </Text>
          <Pressable
            onPress={handleToggleSelectAll}
            hitSlop={10}
            style={[styles.selectHeaderSide, { alignItems: "flex-end" }]}
          >
            <Text style={[styles.selectHeaderLink, { color: palette.accent }]}>
              {allSelected ? "取消全选" : "全选"}
            </Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.headerTitle, { color: palette.textPrimary }]}>资料</Text>
            <Text style={[styles.headerSub, { color: palette.textMuted }]} numberOfLines={1}>
              {safBound
                ? `${safRootName} · 共 ${items.length} 项`
                : "纯离线 · 本地 AI 语音阅读"}
            </Text>
          </View>
          <View style={styles.headerActions}>
            <Pressable
              onPress={() => {
                setSearchOpen((v) => !v);
                if (searchOpen) setQuery("");
              }}
              accessibilityLabel="搜索资料"
              style={[styles.iconBtn, { backgroundColor: palette.surfaceMuted }]}
            >
              <AppIcon
                name={searchOpen ? "close" : "search"}
                size={18}
                color={palette.textPrimary}
              />
            </Pressable>
            {safBound && (
              <Pressable
                onPress={onRefreshDirectory}
                disabled={safScanning}
                accessibilityLabel="同步本地目录"
                style={[styles.iconBtn, { backgroundColor: palette.surfaceMuted }]}
              >
                {safScanning ? (
                  <ActivityIndicator size="small" color={palette.accent} />
                ) : (
                  <AppIcon name="refresh" size={17} color={palette.textPrimary} />
                )}
              </Pressable>
            )}
            <Pressable
              onPress={() => onOpenQuickPaste(targetCreateFolder)}
              accessibilityLabel="粘贴新建"
              style={[styles.pastePill, { backgroundColor: palette.accent }]}
            >
              <AppIcon name="clipboard" size={15} color="#FFFFFF" />
              <Text style={styles.pastePillText}>粘贴</Text>
            </Pressable>
            <Pressable
              onPress={() => setCreateMenuOpen(true)}
              accessibilityLabel="更多新建选项"
              style={[styles.iconBtn, { backgroundColor: palette.surfaceMuted }]}
            >
              <AppIcon name="plus" size={18} color={palette.textPrimary} />
            </Pressable>
          </View>
        </View>
      )}

      {searchOpen && !selectionMode && (
        <View style={styles.searchWrap}>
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
              value={query}
              onChangeText={setQuery}
              placeholder="搜索全部资料标题、文件名或目录..."
              placeholderTextColor={palette.textMuted}
              autoFocus
              style={[styles.searchInputInner, { color: palette.textPrimary }]}
            />
            {query.length > 0 && (
              <Pressable
                onPress={() => setQuery("")}
                hitSlop={8}
                accessibilityLabel="清空搜索"
                style={styles.searchClearBtn}
              >
                <AppIcon name="close" size={14} color={palette.textMuted} />
              </Pressable>
            )}
          </View>
        </View>
      )}

      {/* Read-only scope banner when multi-selecting inside active search results */}
      {selectionMode && isSearching && (
        <View
          style={[
            styles.selectScopeBanner,
            { backgroundColor: palette.surfaceMuted, borderBottomColor: palette.border }
          ]}
        >
          <Text numberOfLines={1} style={[styles.selectScopeText, { color: palette.textSecondary }]}>
            当前搜索范围：“{query.trim()}” · 共 {selectableFileItems.length} 项
          </Text>
        </View>
      )}

      {/* WeChat-Read Style Sub-Tab Bar: 最近 | 目录 + 选择 (hidden during search or multi-select) */}
      {!isSearching && !selectionMode && (
        <View style={[styles.subTabRow, { borderBottomColor: palette.border }]}>
          <View style={styles.subTabGroup}>
            {(
              [
                { id: "recent", label: "最近" },
                { id: "directory", label: "目录" }
              ] as { id: LibrarySubTab; label: string }[]
            ).map((t) => {
              const active = subTab === t.id;
              return (
                <Pressable
                  key={t.id}
                  onPress={() => onSubTabChange(t.id)}
                  style={styles.subTabBtn}
                >
                  <Text
                    style={[
                      styles.subTabText,
                      {
                        color: active ? palette.textPrimary : palette.textMuted,
                        fontWeight: active ? "800" : "600"
                      }
                    ]}
                  >
                    {t.label}
                  </Text>
                  <View
                    style={[
                      styles.subTabIndicator,
                      { backgroundColor: active ? palette.accent : "transparent" }
                    ]}
                  />
                </Pressable>
              );
            })}
          </View>

          {!selectionMode && selectableFileItems.length > 0 && (
            <Pressable
              onPress={() => enterSelectionWith()}
              hitSlop={8}
              style={[styles.manageChip, { backgroundColor: palette.surfaceMuted }]}
            >
              <AppIcon name="checklist" size={14} color={palette.textSecondary} />
              <Text style={[styles.manageChipText, { color: palette.textSecondary }]}>选择</Text>
            </Pressable>
          )}
        </View>
      )}

      {/* Directory Breadcrumbs + Quick "+ 目录" button (only in Directory sub-tab when not searching) */}
      {!isSearching && subTab === "directory" && (
        <View style={[styles.crumbBar, { borderBottomColor: palette.border }]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.crumbScroll}
            style={{ flex: 1 }}
          >
            {breadcrumbs.map((bc, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <View key={bc.path} style={styles.crumbItem}>
                  <Pressable
                    onPress={() => {
                      setOpenSwipeId(null);
                      onChangePath(bc.path);
                    }}
                  >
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
                  {!isLast && (
                    <Text style={{ color: palette.textMuted, marginHorizontal: 6 }}>/</Text>
                  )}
                </View>
              );
            })}
          </ScrollView>

          {safBound && !selectionMode && (
            <Pressable
              onPress={() => setCreateFolderOpen(true)}
              hitSlop={6}
              style={[styles.crumbAddBtn, { backgroundColor: palette.accentSoft }]}
            >
              <AppIcon name="folder-plus" size={13} color={palette.accent} />
              <Text style={[styles.crumbAddText, { color: palette.accent }]}>新建目录</Text>
            </Pressable>
          )}
        </View>
      )}

      {/* Unified List */}
      <FlatList
        data={rows}
        keyExtractor={(row) => row.key}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        onScrollBeginDrag={() => {
          if (openSwipeId) setOpenSwipeId(null);
        }}
        ListHeaderComponent={
          <View style={styles.topSection}>
            {!safBound && !selectionMode && (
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
                    关联本地文档文件夹
                  </Text>
                  <Text style={[styles.safBannerSub, { color: palette.textSecondary }]}>
                    一次授权持久读取你的 Markdown 笔记与本地音频
                  </Text>
                </View>
                <Text style={[styles.safBannerCta, { color: palette.accent }]}>去关联 →</Text>
              </Pressable>
            )}

            {safPermissionLost && !selectionMode && (
              <Pressable
                onPress={onBindSaf}
                style={[styles.warnBanner, { backgroundColor: palette.warningSoft }]}
              >
                <Text style={[styles.warnText, { color: palette.warning }]}>
                  本地目录访问权限已失效，点此重新授权即可恢复。
                </Text>
              </Pressable>
            )}

            {/* Type filter pills only when external audios exist in Recent view */}
            {!isSearching && subTab === "recent" && audioCount > 0 && (
              <View style={styles.filterRow}>
                {filterChips.map((chip) => {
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
            )}
          </View>
        }
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={[styles.emptyText, { color: palette.textMuted }]}>
              {isSearching
                ? "没有匹配的资料"
                : subTab === "directory"
                  ? "此文件夹暂无 Markdown 文档或音频文件"
                  : "还没有资料，点右上角「粘贴」或「＋」开始添加"}
            </Text>
          </View>
        }
        renderItem={({ item: row }) => {
          if (row.rowType === "section") {
            return (
              <View style={styles.sectionDivider}>
                <Text style={[styles.sectionDividerText, { color: palette.textMuted }]}>
                  {row.title}
                </Text>
              </View>
            );
          }

          if (row.rowType === "folder") {
            const folder = row.folder;
            const count = countInSubtree(folder.path);
            const canManageFolder = Boolean(safBound && folder.safDocumentId && folder.parentPath);
            return (
              <SwipeableRow
                rowId={`dir:${folder.path}`}
                isOpen={openSwipeId === `dir:${folder.path}`}
                disabled={selectionMode || !canManageFolder}
                dangerColor={palette.danger}
                onOpenChange={setOpenSwipeId}
                onDelete={() => handleConfirmDeleteFolder(folder)}
              >
                <Pressable
                  disabled={selectionMode}
                  onPress={() => {
                    if (openSwipeId) {
                      setOpenSwipeId(null);
                      return;
                    }
                    if (isSearching) {
                      setQuery("");
                      setSearchOpen(false);
                      onSubTabChange("directory");
                    }
                    onChangePath(folder.path);
                  }}
                  onLongPress={() => {
                    if (!selectionMode) {
                      Vibration.vibrate(15);
                      setFolderActionTarget(folder);
                    }
                  }}
                  style={[
                    styles.itemCard,
                    {
                      backgroundColor: palette.surface,
                      borderColor: folder.isPinned ? palette.accentHighlightBorder : palette.border,
                      opacity: selectionMode ? 0.45 : 1
                    }
                  ]}
                >
                  <View style={[styles.itemIcon, { backgroundColor: palette.surfaceMuted }]}>
                    <AppIcon name="folder" size={19} color={palette.accent} />
                    {folder.isPinned && (
                      <View style={[styles.pinCorner, { backgroundColor: palette.accent }]}>
                        <AppIcon name="pin" size={9} color="#FFFFFF" strokeWidth={2.2} />
                      </View>
                    )}
                  </View>
                  <View style={styles.itemBody}>
                    <Text numberOfLines={1} style={[styles.itemTitle, { color: palette.textPrimary }]}>
                      {folder.name}
                    </Text>
                    <Text style={[styles.itemMeta, { color: palette.textMuted }]}>
                      {count} 个项目{isSearching ? ` · ${folder.parentPath}` : ""}
                    </Text>
                  </View>
                  {!selectionMode && (
                    <Pressable
                      onPress={(e) => {
                        e.stopPropagation();
                        setOpenSwipeId(null);
                        setFolderActionTarget(folder);
                      }}
                      hitSlop={10}
                      accessibilityLabel={`管理目录 ${folder.name}`}
                      style={[styles.folderMoreBtn, { backgroundColor: palette.surfaceMuted }]}
                    >
                      <AppIcon name="more" size={15} color={palette.textSecondary} />
                    </Pressable>
                  )}
                  <AppIcon name="chevron-right" size={15} color={palette.textMuted} />
                </Pressable>
              </SwipeableRow>
            );
          }

          const item = row.item;
          const isSample = item.source === "sample";
          const isSelected = selectedIds.has(item.id);
          const isActivePlaying = item.id === activePlaybackItemId;
          const isCardHighlighted = (selectionMode && isSelected) || isActivePlaying;
          const showPathLine =
            isSearching || (subTab === "recent" && item.folderPath !== rootFolderPath);

          return (
            <SwipeableRow
              rowId={item.id}
              isOpen={openSwipeId === item.id}
              disabled={selectionMode || isSample}
              dangerColor={palette.danger}
              secondaryAction={{
                label: "更多",
                icon: "more",
                bgColor: palette.accent,
                textColor: "#FFFFFF",
                onPress: () => setFileActionTarget(item)
              }}
              onOpenChange={setOpenSwipeId}
              onDelete={() => onDeleteItem(item.id)}
            >
              <Pressable
                onPress={() => {
                  if (selectionMode) {
                    toggleSelect(item);
                    return;
                  }
                  if (openSwipeId) {
                    setOpenSwipeId(null);
                    return;
                  }
                  if (item.kind === "audio") onOpenAudio(item.id);
                  else onOpenDocument(item.id, "read");
                }}
                onLongPress={() => {
                  if (!selectionMode) enterSelectionWith(item);
                }}
                style={[
                  styles.itemCard,
                  {
                    backgroundColor:
                      selectionMode && isSelected
                        ? palette.accentSoft
                        : isActivePlaying
                          ? palette.accentHighlightBg
                          : palette.surface,
                    borderColor:
                      selectionMode && isSelected
                        ? palette.accent
                        : isActivePlaying
                          ? palette.accentHighlightBorder
                          : palette.border
                  }
                ]}
              >
                {selectionMode && (
                  <View
                    style={[
                      styles.checkbox,
                      {
                        borderColor: isSelected ? palette.accent : palette.textMuted,
                        backgroundColor: isSelected ? palette.accent : "transparent"
                      }
                    ]}
                  >
                    {isSelected && <AppIcon name="check" size={13} color="#FFFFFF" />}
                  </View>
                )}

                <View
                  style={[
                    styles.itemIcon,
                    {
                      backgroundColor:
                        item.kind === "audio"
                          ? palette.warningSoft
                          : isCardHighlighted
                            ? palette.surface
                            : palette.accentSoft
                    }
                  ]}
                >
                  {isActivePlaying ? (
                    <AppIcon
                      name="voice"
                      size={18}
                      color={item.kind === "audio" ? palette.warning : palette.accent}
                    />
                  ) : item.kind === "audio" ? (
                    <AppIcon name="music" size={18} color={palette.warning} />
                  ) : (
                    <Text style={{ fontSize: 13, fontWeight: "800", color: palette.accent }}>
                      MD
                    </Text>
                  )}
                  {item.isPinned && (
                    <View style={[styles.pinCorner, { backgroundColor: palette.accent }]}>
                      <AppIcon name="pin" size={9} color="#FFFFFF" strokeWidth={2.2} />
                    </View>
                  )}
                </View>

                <View style={styles.itemBody}>
                  <View style={styles.titleRow}>
                    <Text
                      numberOfLines={1}
                      style={[styles.itemTitle, { color: palette.textPrimary, flex: 1 }]}
                    >
                      {item.title}
                    </Text>
                    {isActivePlaying && (
                      <View
                        style={[
                          styles.playingBadge,
                          {
                            backgroundColor: isCardHighlighted
                              ? palette.surface
                              : palette.accentSoft
                          }
                        ]}
                      >
                        <Text style={[styles.playingBadgeText, { color: palette.accent }]}>
                          {activePlaybackPlaying ? "正在听" : "已暂停"}
                        </Text>
                      </View>
                    )}
                  </View>
                  <Text
                    numberOfLines={1}
                    style={[styles.itemMeta, { color: palette.textSecondary }]}
                  >
                    {renderProgressText(item)}
                  </Text>
                  {showPathLine && (
                    <Text numberOfLines={1} style={[styles.itemPath, { color: palette.textMuted }]}>
                      {item.folderPath}
                    </Text>
                  )}
                </View>

                {!selectionMode &&
                  (item.kind === "markdown" ? (
                    <Pressable
                      onPress={(e) => {
                        e.stopPropagation();
                        setOpenSwipeId(null);
                        onOpenDocument(item.id, "voice");
                      }}
                      hitSlop={8}
                      style={[
                        styles.listenChip,
                        {
                          backgroundColor: isCardHighlighted
                            ? palette.surface
                            : palette.accentSoft
                        }
                      ]}
                    >
                      <AppIcon name="headphones" size={13} color={palette.accent} />
                      <Text style={[styles.listenChipText, { color: palette.accent }]}>听读</Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      onPress={(e) => {
                        e.stopPropagation();
                        setOpenSwipeId(null);
                        onOpenAudio(item.id);
                      }}
                      hitSlop={8}
                      style={[styles.listenChip, { backgroundColor: palette.warningSoft }]}
                    >
                      <AppIcon name="play" size={12} color={palette.warning} />
                      <Text style={[styles.listenChipText, { color: palette.warning }]}>播放</Text>
                    </Pressable>
                  ))}
              </Pressable>
            </SwipeableRow>
          );
        }}
      />

      {/* Bottom Batch Bar (replaces BottomNav while selectionMode is active): Pin + Move + Delete */}
      {selectionMode && (
        <View
          style={[
            styles.batchBar,
            { backgroundColor: palette.surface, borderTopColor: palette.border }
          ]}
        >
          <Pressable
            disabled={selectedItems.length === 0}
            onPress={handleBatchPin}
            style={[
              styles.batchSecondaryBtn,
              {
                backgroundColor:
                  selectedItems.length > 0 ? palette.accentSoft : palette.surfaceMuted
              }
            ]}
          >
            <AppIcon
              name="pin"
              size={15}
              color={selectedItems.length > 0 ? palette.accent : palette.textMuted}
            />
            <Text
              style={[
                styles.batchSecondaryText,
                { color: selectedItems.length > 0 ? palette.accent : palette.textMuted }
              ]}
            >
              {allSelectedPinned ? "取消置顶" : "置顶"}
            </Text>
          </Pressable>

          <Pressable
            disabled={selectedMovableItems.length === 0 || batchMoving}
            onPress={() => setMoveSheetOpen(true)}
            style={[
              styles.batchSecondaryBtn,
              {
                backgroundColor:
                  selectedMovableItems.length > 0 ? palette.surfaceMuted : palette.surfaceMuted,
                opacity: selectedMovableItems.length > 0 && !batchMoving ? 1 : 0.45
              }
            ]}
          >
            {batchMoving ? (
              <ActivityIndicator size="small" color={palette.accent} />
            ) : (
              <>
                <AppIcon
                  name="folder"
                  size={15}
                  color={selectedMovableItems.length > 0 ? palette.textPrimary : palette.textMuted}
                />
                <Text
                  style={[
                    styles.batchSecondaryText,
                    {
                      color:
                        selectedMovableItems.length > 0 ? palette.textPrimary : palette.textMuted
                    }
                  ]}
                >
                  移动到
                </Text>
              </>
            )}
          </Pressable>

          <Pressable
            disabled={selectedDeletableIds.length === 0 || batchDeleting}
            onPress={handleConfirmBatchDelete}
            style={[
              styles.batchDeleteBtn,
              {
                backgroundColor:
                  selectedDeletableIds.length > 0 ? palette.danger : palette.surfaceMuted,
                opacity: batchDeleting ? 0.65 : 1
              }
            ]}
          >
            {batchDeleting ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <AppIcon
                  name="trash"
                  size={15}
                  color={selectedDeletableIds.length > 0 ? "#FFFFFF" : palette.textMuted}
                />
                <Text
                  style={[
                    styles.batchDeleteText,
                    { color: selectedDeletableIds.length > 0 ? "#FFFFFF" : palette.textMuted }
                  ]}
                >
                  {selectedDeletableIds.length > 0
                    ? `删除 (${selectedDeletableIds.length})`
                    : "删除"}
                </Text>
              </>
            )}
          </Pressable>
        </View>
      )}

      {/* Unified "+" Creation Action Sheet */}
      <ActionMenuSheet
        visible={createMenuOpen}
        title="新建或导入"
        subtitle={
          safBound
            ? `保存位置：${targetCreateFolder}`
            : "本地离线资料库"
        }
        palette={palette}
        onClose={() => setCreateMenuOpen(false)}
        options={[
          {
            id: "blank",
            icon: "edit",
            title: "新建空白笔记",
            subtitle: "进入纯文本专注编辑画布",
            onPress: () => onCreateBlankDoc(targetCreateFolder)
          },
          ...(safBound
            ? [
                {
                  id: "new-folder",
                  icon: "folder-plus" as const,
                  title: "新建子文件夹",
                  subtitle: `在 ${targetCreateFolder} 下整理分类`,
                  onPress: () => setCreateFolderOpen(true)
                }
              ]
            : []),
          {
            id: "audio",
            icon: "music",
            title: "导入本地音频",
            subtitle: "支持 MP3 / M4A / WAV 等格式",
            onPress: onImportAudio
          },
          {
            id: "folder",
            icon: "folder",
            title: safBound ? "更换关联本地文件夹" : "关联本地文档文件夹",
            subtitle: "持久同步你手机里的 Markdown 笔记目录",
            onPress: onBindSaf
          },
          {
            id: "paste",
            icon: "clipboard",
            title: "粘贴长文新建",
            subtitle: "一键读取剪贴板，支持 2 万字以上文章",
            onPress: () => onOpenQuickPaste(targetCreateFolder)
          }
        ]}
      />

      <CreateFolderModal
        visible={createFolderOpen}
        parentPath={targetCreateFolder}
        palette={palette}
        onClose={() => setCreateFolderOpen(false)}
        onConfirm={(name) => void onCreateFolder(targetCreateFolder, name)}
      />

      {/* Folder Management Sheet (Pin / Rename / Delete) */}
      <ActionMenuSheet
        visible={folderActionTarget !== null}
        title={folderActionTarget?.name || "目录管理"}
        subtitle={folderActionTarget?.path}
        palette={palette}
        onClose={() => setFolderActionTarget(null)}
        options={
          folderActionTarget
            ? [
                {
                  id: "pin-folder",
                  icon: "pin",
                  title: folderActionTarget.isPinned ? "取消置顶目录" : "置顶目录",
                  subtitle: folderActionTarget.isPinned
                    ? "恢复按名称顺序排列"
                    : "固定在当前目录列表最前方",
                  onPress: () => onTogglePinFolder(folderActionTarget.path)
                },
                ...(safBound && folderActionTarget.safDocumentId
                  ? [
                      {
                        id: "rename-folder",
                        icon: "edit" as const,
                        title: "重命名目录",
                        subtitle: "同步修改本地文件夹名称并保留进度",
                        onPress: () => setRenameFolderTarget(folderActionTarget)
                      },
                      {
                        id: "delete-folder",
                        icon: "trash" as const,
                        title: "删除目录",
                        subtitle:
                          countInSubtree(folderActionTarget.path) > 0
                            ? `含 ${countInSubtree(folderActionTarget.path)} 个文件（删除需二次确认）`
                            : "不含资料文件，可安全删除",
                        danger: true,
                        onPress: () => handleConfirmDeleteFolder(folderActionTarget)
                      }
                    ]
                  : [])
              ]
            : []
        }
      />

      <RenameFolderModal
        visible={renameFolderTarget !== null}
        initialName={renameFolderTarget?.name ?? ""}
        folderPath={renameFolderTarget?.path ?? ""}
        palette={palette}
        onClose={() => setRenameFolderTarget(null)}
        onConfirm={(newName) => {
          if (!renameFolderTarget) return;
          void onRenameFolder(renameFolderTarget.path, newName);
        }}
      />

      {/* Single-File Quick Management Sheet (Pin / Rename / Move / Batch / Delete) */}
      <ActionMenuSheet
        visible={fileActionTarget !== null}
        title={fileActionTarget?.title || "资料操作"}
        subtitle={fileActionTarget?.folderPath}
        palette={palette}
        onClose={() => setFileActionTarget(null)}
        options={
          fileActionTarget
            ? [
                {
                  id: "pin-file",
                  icon: "pin",
                  title: fileActionTarget.isPinned ? "取消置顶" : "置顶资料",
                  subtitle: fileActionTarget.isPinned
                    ? "恢复按最近阅读/听读顺序排列"
                    : "固定在列表最上方方便随时继续",
                  onPress: () => onTogglePinItems([fileActionTarget.id], !fileActionTarget.isPinned)
                },
                ...(fileActionTarget.source !== "sample"
                  ? [
                      {
                        id: "rename-file",
                        icon: "edit" as const,
                        title: "重命名",
                        subtitle: "修改标题并同步保留阅读与听读断点",
                        onPress: () => setRenameFileTarget(fileActionTarget)
                      },
                      {
                        id: "move-file",
                        icon: "folder" as const,
                        title: "移动到目录",
                        subtitle: "整理归档到指定文件夹",
                        onPress: () => {
                          setSingleMoveItem(fileActionTarget);
                          setMoveSheetOpen(true);
                        }
                      }
                    ]
                  : []),
                {
                  id: "batch-file",
                  icon: "checklist",
                  title: "进入批量选择",
                  subtitle: "同时整理多个文件",
                  onPress: () => enterSelectionWith(fileActionTarget)
                },
                ...(fileActionTarget.source !== "sample"
                  ? [
                      {
                        id: "delete-file",
                        icon: "trash" as const,
                        title: "删除文件",
                        subtitle: "从本地永久移除此资料",
                        danger: true,
                        onPress: () => onDeleteItem(fileActionTarget.id)
                      }
                    ]
                  : [])
              ]
            : []
        }
      />

      <RenameFolderModal
        visible={renameFileTarget !== null}
        initialName={renameFileTarget?.title ?? ""}
        folderPath={renameFileTarget?.fileName ?? ""}
        titleLabel="重命名资料"
        subtitlePrefix="当前文件："
        placeholder="输入新的资料名称"
        palette={palette}
        onClose={() => setRenameFileTarget(null)}
        onConfirm={(newTitle) => {
          if (!renameFileTarget) return;
          void onRenameItem(renameFileTarget.id, newTitle);
        }}
      />

      <MoveToFolderModal
        visible={moveSheetOpen}
        itemCount={singleMoveItem ? 1 : selectedMovableItems.length}
        sourceFolderPaths={
          singleMoveItem
            ? [singleMoveItem.folderPath]
            : selectedMovableItems.map((it) => it.folderPath)
        }
        folders={folders}
        rootFolderPath={rootFolderPath}
        canCreateFolder={safBound}
        palette={palette}
        onClose={() => {
          setMoveSheetOpen(false);
          setSingleMoveItem(null);
        }}
        onSelectFolder={(targetPath) => void handleMoveSelectedTo(targetPath)}
        onCreateAndMove={async (parentPath, folderName) => {
          const createdPath = await onCreateFolder(parentPath, folderName);
          if (createdPath) {
            await handleMoveSelectedTo(createdPath);
          }
        }}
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
    paddingBottom: 8,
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
    gap: 7
  },
  iconBtn: {
    width: 35,
    height: 35,
    borderRadius: 17.5,
    alignItems: "center",
    justifyContent: "center"
  },
  pastePill: {
    height: 35,
    paddingHorizontal: 12,
    borderRadius: 17.5,
    flexDirection: "row",
    alignItems: "center",
    gap: 5
  },
  pastePillText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700"
  },
  selectHeader: {
    height: 56,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  selectHeaderSide: {
    minWidth: 72
  },
  selectHeaderTitle: {
    fontSize: 16,
    fontWeight: "800"
  },
  selectHeaderLink: {
    fontSize: 14.5,
    fontWeight: "700"
  },
  searchWrap: {
    paddingHorizontal: 16,
    paddingBottom: 8
  },
  searchInputWrap: {
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    paddingLeft: 12,
    paddingRight: 6,
    flexDirection: "row",
    alignItems: "center"
  },
  searchInputInner: {
    flex: 1,
    height: "100%",
    fontSize: 14
  },
  searchClearBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center"
  },
  selectScopeBanner: {
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  selectScopeText: {
    fontSize: 12,
    fontWeight: "600"
  },
  subTabRow: {
    paddingHorizontal: 16,
    height: 42,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  subTabGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 22,
    height: "100%"
  },
  subTabBtn: {
    height: "100%",
    justifyContent: "center",
    alignItems: "center",
    position: "relative"
  },
  subTabText: {
    fontSize: 15
  },
  subTabIndicator: {
    position: "absolute",
    bottom: 0,
    width: 22,
    height: 3,
    borderRadius: 2
  },
  manageChip: {
    height: 29,
    paddingHorizontal: 10,
    borderRadius: 14.5,
    flexDirection: "row",
    alignItems: "center",
    gap: 4
  },
  manageChipText: {
    fontSize: 12.5,
    fontWeight: "700"
  },
  crumbBar: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 7,
    paddingRight: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 8
  },
  crumbScroll: {
    paddingLeft: 16,
    paddingRight: 6,
    alignItems: "center"
  },
  crumbAddBtn: {
    height: 27,
    paddingHorizontal: 9,
    borderRadius: 13.5,
    flexDirection: "row",
    alignItems: "center",
    gap: 4
  },
  crumbAddText: {
    fontSize: 11.5,
    fontWeight: "700"
  },
  folderMoreBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center"
  },
  crumbItem: {
    flexDirection: "row",
    alignItems: "center"
  },
  crumbText: {
    fontSize: 13
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 20
  },
  topSection: {
    gap: 10,
    marginBottom: 8
  },
  safBanner: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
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
  warnBanner: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  warnText: {
    fontSize: 12.5,
    fontWeight: "600"
  },
  filterRow: {
    flexDirection: "row",
    gap: 8
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 1
  },
  filterChipText: {
    fontSize: 12.5,
    fontWeight: "600"
  },
  sectionDivider: {
    paddingTop: 8,
    paddingBottom: 8,
    paddingHorizontal: 4
  },
  sectionDividerText: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.2
  },
  itemCard: {
    borderRadius: 15,
    borderWidth: 1,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 11
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.8,
    alignItems: "center",
    justifyContent: "center"
  },
  itemIcon: {
    width: 40,
    height: 40,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    position: "relative"
  },
  pinCorner: {
    position: "absolute",
    top: -4,
    left: -4,
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center"
  },
  itemBody: {
    flex: 1,
    minWidth: 0
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6
  },
  itemTitle: {
    fontSize: 14.5,
    fontWeight: "700"
  },
  playingBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6
  },
  playingBadgeText: {
    fontSize: 10.5,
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
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 4
  },
  listenChipText: {
    fontSize: 12,
    fontWeight: "700"
  },
  emptyBox: {
    paddingVertical: 56,
    alignItems: "center"
  },
  emptyText: {
    fontSize: 13.5,
    textAlign: "center"
  },
  batchBar: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 8
  },
  batchSecondaryBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5
  },
  batchSecondaryText: {
    fontSize: 13.5,
    fontWeight: "700"
  },
  batchDeleteBtn: {
    flex: 1.15,
    height: 44,
    borderRadius: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5
  },
  batchDeleteText: {
    fontSize: 14,
    fontWeight: "700"
  }
});
