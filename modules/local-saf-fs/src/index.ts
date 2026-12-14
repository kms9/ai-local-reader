import { requireNativeModule } from "expo-modules-core";

export interface PickedDirectoryResult {
  treeUri: string;
  displayName: string;
  persisted: boolean;
}

export interface PickedAudioResult {
  uri: string;
  displayName: string;
  sizeBytes: number;
  mimeType: string;
  persisted: boolean;
}

export interface SafFolderEntry {
  documentId: string;
  path: string;
  name: string;
  parentPath: string | null;
}

export interface SafFileEntry {
  documentId: string;
  uri: string;
  relativePath: string;
  folderPath: string;
  name: string;
  sizeBytes: number;
  lastModifiedMs: number;
  mimeType: string;
  kind: "markdown" | "audio";
}

export interface SafScanResult {
  treeUri: string;
  files: SafFileEntry[];
  folders: string[];
  folderEntries: SafFolderEntry[];
  totalFiles: number;
  totalFolders: number;
  scanDurationMs: number;
}

export interface SafReadResult {
  documentId: string;
  content: string;
  lastModifiedMs: number;
  sizeBytes: number;
}

export interface SafWriteResult {
  ok: boolean;
  conflict: boolean;
  lastModifiedMs: number;
  externalLastModifiedMs?: number;
}

export interface SafCreateResult {
  documentId: string;
  uri: string;
  name: string;
  lastModifiedMs: number;
}

export interface SafSeedResult {
  createdFiles: number;
  createdFolders: number;
  elapsedMs: number;
}

interface LocalSafFsNativeModule {
  ping(): string;
  readClipboardText(): string;
  writeClipboardText(text: string): boolean;
  pickRootDirectory(): Promise<PickedDirectoryResult | null>;
  pickAudioFile(): Promise<PickedAudioResult | null>;
  hasPersistedPermission(treeUri: string): Promise<boolean>;
  getPersistedTreeUris(): Promise<string[]>;
  scanMarkdownTree(treeUri: string): Promise<SafScanResult>;
  readTextFile(treeUri: string, documentId: string): Promise<SafReadResult>;
  writeTextFileWithConflictCheck(
    treeUri: string,
    documentId: string,
    content: string,
    expectedLastModifiedMs: number,
    forceOverwrite: boolean
  ): Promise<SafWriteResult>;
  createMarkdownFile(
    treeUri: string,
    parentDocumentId: string,
    fileName: string,
    content: string
  ): Promise<SafCreateResult>;
  createFolder(
    treeUri: string,
    parentDocumentId: string,
    folderName: string
  ): Promise<SafCreateResult>;
  renameDocument(
    treeUri: string,
    documentId: string,
    newName: string
  ): Promise<SafCreateResult>;
  moveDocument(
    treeUri: string,
    sourceDocumentId: string,
    sourceParentDocumentId: string,
    targetParentDocumentId: string
  ): Promise<SafCreateResult>;
  deleteDocument(treeUri: string, documentId: string): Promise<boolean>;
  seedBenchmarkTree(treeUri: string, fileCount: number): Promise<SafSeedResult>;
}

const NativeSafFs = requireNativeModule<LocalSafFsNativeModule>("LocalSafFs");

export default NativeSafFs;
