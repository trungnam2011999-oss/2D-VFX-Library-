/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ChevronDown,
  Columns2,
  FolderOpen,
  FolderPlus,
  History,
  Layers,
  Moon,
  PanelLeft,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Search,
  Star,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  ConflictRenameModal,
  ConfirmModal,
  OverwriteConfirmModal,
  TextInputModal,
} from './components/ActionDialogs';
import { BatchJobConfig, BatchModal } from './components/BatchModal';
import { ExplorerPanel } from './components/ExplorerPanel';
import { MultiCompareModal } from './components/MultiCompareModal';
import { PreviewPanel } from './components/PreviewPanel';
import { LibraryFilter, SidebarPanel } from './components/SidebarPanel';
import {
  AdvancedFilterState,
  BudgetConfig,
  OperationLogEntry,
  OverwriteSummary,
  PendingConflictItem,
  SavedToolPreset,
  SequenceMeta,
  ThumbFrameMode,
  VfxFolderGroup,
  VfxFrame,
  VfxSequence,
  WindowPaneId,
} from './types/vfx';
import { ActiveDragPayload } from './utils/dragState';
import {
  backupSequenceToVfxBackup,
  buildFrameFilename,
  buildRenamedSequence,
  deleteFilesFromLiveFolder,
  deleteSubfolderFromLiveDisk,
  ensureDirectoryHandle,
  fetchFrameBlob,
  LiveDiskContext,
  naturalSort,
  pickLiveRootDirectory,
  RawImageFile,
  renameSubfolderInLiveDisk,
  scanLiveDirectory,
  splitFolderFilesIntoSequences,
  suggestUniqueSequenceName,
  supportsFileSystemAccess,
  writeBlobsToLiveFolder,
} from './utils/fileSystemStream';
import { extractDroppedImageFiles, importFromFileList } from './utils/folderImporter';
import {
  applyPixelPostProcessing,
  createGradientStops,
  VFX_GRADIENT_PRESETS,
} from './utils/gradientMap';
import { resolveFrameBlob, thumbnailCache } from './utils/lruMediaCache';
import {
  appendOperationLog,
  DEFAULT_SEQUENCE_META,
  loadAllSequenceMeta,
  loadCollections,
  loadOperationLog,
  loadSavedPresets,
  saveAllSequenceMeta,
  saveCollections,
  savePresetsList,
} from './utils/qaAnalyzer';
import {
  clearRecentFolders,
  listRecentFolders,
  queryDirectoryPermission,
  RecentFolderRecord,
  removeRecentFolder,
  requestDirectoryPermission,
  saveRecentFolder,
  setDefaultRecentFolder,
} from './utils/recentFoldersDb';
import {
  computeSequenceTrimBounds,
  extractVideoToPngFrames,
  snapToMultipleOf4,
  snapToPow2,
} from './utils/spineVfxUtils';
import { consumeCrossWindowDragFiles } from '../utils/crossWindowTransfer';

interface PendingConflictFlow {
  mode: 'import' | 'move' | 'cross-copy' | 'cross-move';
  sourcePane?: WindowPaneId;
  targetPane: WindowPaneId;
  targetFolderPath: string;
  targetFolderName: string;
  sourceFolderPath?: string;
  sourceSeqId?: string;
  nonConflicting: VfxSequence[];
  conflicts: PendingConflictItem[];
}

interface PendingCreateNewFlow {
  paneId: WindowPaneId;
  sourceSeq: VfxSequence;
  renderFrames: () => Promise<{ name: string; blob: Blob; frameNumber: number | null }[]>;
  targetSize: { width: number; height: number };
}

interface PendingOverwriteFlow {
  paneId: WindowPaneId;
  seq: VfxSequence;
  renderFrames: () => Promise<{ name: string; blob: Blob; frameNumber: number | null }[]>;
  targetSize: { width: number; height: number };
  summary: OverwriteSummary;
}

const SESSION_PREFS_KEY = 'seqdeck_session_prefs_v1';

function loadSessionPrefs(): {
  columns: 2 | 3 | 4;
  thumbFrameMode: ThumbFrameMode;
  previewWidth: number;
  lightTheme: boolean;
} {
  try {
    const raw = localStorage.getItem(SESSION_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        columns: p.columns === 3 || p.columns === 4 ? p.columns : 2,
        thumbFrameMode: p.thumbFrameMode === 'middle' ? 'middle' : 'first',
        previewWidth: typeof p.previewWidth === 'number' ? Math.max(380, Math.min(840, p.previewWidth)) : 540,
        lightTheme: Boolean(p.lightTheme),
      };
    }
  } catch {
    // Ignore
  }
  return { columns: 2, thumbFrameMode: 'first', previewWidth: 540, lightTheme: false };
}

const DEFAULT_ADV_FILTER: AdvancedFilterState = {
  tag: '',
  status: 'all',
  minFrames: 0,
  maxFrames: 0,
  overBudgetOnly: false,
  collection: '',
};

export default function VfxStudioApp({ isActive = true }: { isActive?: boolean }) {
  const initialPrefs = useMemo(() => loadSessionPrefs(), []);

  // Primary Window A state
  const [rootName, setRootName] = useState('No Folder Connected');
  const [groups, setGroups] = useState<VfxFolderGroup[]>([]);
  const [isLiveDiskMode, setIsLiveDiskMode] = useState(false);
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>({ type: 'all' });
  const [activeFolderPath, setActiveFolderPath] = useState<string>('');
  const [advancedFilter, setAdvancedFilter] = useState<AdvancedFilterState>(DEFAULT_ADV_FILTER);

  // Secondary Window B state (2 Windows mode for cross-window drag & drop)
  const [isDualWindow, setIsDualWindow] = useState(false);
  const [crossDragAction, setCrossDragAction] = useState<'copy' | 'move'>('copy');
  const [rootNameB, setRootNameB] = useState('Spine_Project_Images');
  const [groupsB, setGroupsB] = useState<VfxFolderGroup[]>([
    { path: 'fx_hero', name: 'fx_hero', sequences: [] },
    { path: 'fx_boss', name: 'fx_boss', sequences: [] },
  ]);
  const [isLiveDiskModeB, setIsLiveDiskModeB] = useState(false);
  const [activeFolderPathB, setActiveFolderPathB] = useState<string>('fx_hero');
  const [selectedIdB, setSelectedIdB] = useState<string | null>(null);

  // Shared UI, Theme & Selection state
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [lightTheme, setLightTheme] = useState(initialPrefs.lightTheme);
  const [selectedRef, setSelectedRef] = useState<{ pane: WindowPaneId; id: string } | null>(null);
  const [multiSelectedIds, setMultiSelectedIds] = useState<Set<string>>(() => new Set());
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(() => new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [columns, setColumns] = useState<2 | 3 | 4>(initialPrefs.columns);
  const [thumbFrameMode, setThumbFrameMode] = useState<ThumbFrameMode>(initialPrefs.thumbFrameMode);
  const [hoverPreviewEnabled, setHoverPreviewEnabled] = useState(true);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [cacheVersion, setCacheVersion] = useState(1);

  // Persistent Metadata, Presets, Collections, Audit Log
  const budgetConfig = useMemo<BudgetConfig>(
    () => ({
      enabled: false,
      maxWidth: Number.MAX_SAFE_INTEGER,
      maxHeight: Number.MAX_SAFE_INTEGER,
      maxFrames: Number.MAX_SAFE_INTEGER,
      maxVramMb: Number.MAX_SAFE_INTEGER,
    }),
    []
  );
  const [metaMap, setMetaMap] = useState<Record<string, SequenceMeta>>(() => loadAllSequenceMeta());
  const [savedPresets, setSavedPresets] = useState<SavedToolPreset[]>(() => loadSavedPresets());
  const [collections, setCollections] = useState<string[]>(() => loadCollections());
  const [, setOperationLog] = useState<OperationLogEntry[]>(() => loadOperationLog());

  // Studio Modals
  const [compareSeqIds, setCompareSeqIds] = useState<string[] | null>(null);
  const [batchSeqIds, setBatchSeqIds] = useState<string[] | null>(null);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    current: number;
    total: number;
    label: string;
  } | null>(null);

  // Dialog states
  const [conflictFlow, setConflictFlow] = useState<PendingConflictFlow | null>(null);
  const [createFolderPane, setCreateFolderPane] = useState<WindowPaneId | null>(null);
  const [renamingTarget, setRenamingTarget] = useState<{ pane: WindowPaneId; seq: VfxSequence } | null>(
    null
  );
  const [deletingTarget, setDeletingTarget] = useState<{ pane: WindowPaneId; seq: VfxSequence } | null>(
    null
  );
  const [deletingFolder, setDeletingFolder] = useState<VfxFolderGroup | null>(null);
  const [createNewFlow, setCreateNewFlow] = useState<PendingCreateNewFlow | null>(null);
  const [overwriteFlow, setOverwriteFlow] = useState<PendingOverwriteFlow | null>(null);

  // Open Recent & Default Folder state
  const [recentFolders, setRecentFolders] = useState<RecentFolderRecord[]>([]);
  const [isRecentMenuOpen, setIsRecentMenuOpen] = useState(false);
  const [pendingDefaultFolder, setPendingDefaultFolder] = useState<RecentFolderRecord | null>(null);
  const recentMenuRef = useRef<HTMLDivElement | null>(null);

  // Right preview panel resize
  const [previewWidth, setPreviewWidth] = useState(initialPrefs.previewWidth);
  const isResizingRef = useRef(false);

  // Hidden file inputs & Live Disk handles for Window A and Window B
  const rootDirInputRef = useRef<HTMLInputElement | null>(null);
  const rootDirTargetPaneRef = useRef<WindowPaneId>('A');
  const addFilesInputRef = useRef<HTMLInputElement | null>(null);
  const addFilesTargetRef = useRef<{ pane: WindowPaneId; folderPath: string }>({
    pane: 'A',
    folderPath: '',
  });
  const liveDiskARef = useRef<LiveDiskContext | null>(null);
  const liveDiskBRef = useRef<LiveDiskContext | null>(null);

  // Persist session UI prefs (theme class is scoped to VFX studio root container)
  useEffect(() => {
    try {
      localStorage.setItem(
        SESSION_PREFS_KEY,
        JSON.stringify({ columns, thumbFrameMode, previewWidth, lightTheme })
      );
    } catch {
      // Ignore
    }
  }, [columns, thumbFrameMode, previewWidth, lightTheme]);

  const showToast = useCallback((msg: string) => {
    setStatusBanner(msg);
  }, []);

  const recordLog = useCallback(
    (action: OperationLogEntry['action'], target: string, detail: string) => {
      const updated = appendOperationLog(action, target, detail);
      setOperationLog(updated);
    },
    []
  );

  const getPaneGroups = useCallback(
    (pane: WindowPaneId) => (pane === 'A' ? groups : groupsB),
    [groups, groupsB]
  );

  const getPaneLiveCtx = (pane: WindowPaneId) =>
    pane === 'A' ? liveDiskARef.current : liveDiskBRef.current;

  const setPaneGroups = useCallback(
    (pane: WindowPaneId, updater: (prev: VfxFolderGroup[]) => VfxFolderGroup[]) => {
      if (pane === 'A') setGroups(updater);
      else setGroupsB(updater);
    },
    []
  );

  const openLiveDirectoryHandle = useCallback(
    async (
      pane: WindowPaneId,
      handle: FileSystemDirectoryHandle,
      options?: { markAsDefault?: boolean; skipRecentSave?: boolean }
    ) => {
      const scanned = await scanLiveDirectory(handle);
      const ctx: LiveDiskContext = { rootHandle: handle, dirHandles: scanned.dirHandles };

      if (pane === 'A') {
        thumbnailCache.clear();
        liveDiskARef.current = ctx;
        setIsLiveDiskMode(true);
        setRootName(scanned.rootName);
        setGroups(scanned.groups);
        setLibraryFilter({ type: 'all' });
        setAdvancedFilter(DEFAULT_ADV_FILTER);
        setFavoriteIds(new Set());
        setMultiSelectedIds(new Set());
        setSearchQuery('');
        const firstGroup = scanned.groups[0];
        setActiveFolderPath(firstGroup?.path ?? '');
        setSelectedRef(
          firstGroup?.sequences[0] ? { pane: 'A', id: firstGroup.sequences[0].id } : null
        );
        setPendingDefaultFolder(null);
      } else {
        liveDiskBRef.current = ctx;
        setIsLiveDiskModeB(true);
        setRootNameB(scanned.rootName);
        setGroupsB(scanned.groups);
        setActiveFolderPathB(scanned.groups[0]?.path ?? '');
        setSelectedIdB(scanned.groups[0]?.sequences[0]?.id ?? null);
      }

      if (!options?.skipRecentSave) {
        const updatedRecent = await saveRecentFolder(
          handle,
          scanned.totalSequences,
          options?.markAsDefault
        );
        setRecentFolders(updatedRecent);
      }
      setCacheVersion((v) => v + 1);
      showToast(
        `Window ${pane === 'A' ? '1' : '2'} opened "${scanned.rootName}" (${scanned.totalSequences} FX)`
      );
    },
    [showToast]
  );

  // Startup: restore Default Folder automatically if permission granted
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const savedList = await listRecentFolders();
      if (cancelled) return;
      setRecentFolders(savedList);

      const defaultRec = savedList.find((r) => r.isDefault);
      if (defaultRec && supportsFileSystemAccess()) {
        const perm = await queryDirectoryPermission(defaultRec.handle, 'readwrite');
        if (cancelled) return;
        if (perm === 'granted') {
          try {
            await openLiveDirectoryHandle('A', defaultRec.handle);
            return;
          } catch {
            // Fall through to empty state
          }
        } else {
          setPendingDefaultFolder(defaultRec);
        }
      }
    })();
    return () => {
      cancelled = true;
      thumbnailCache.clear();
    };
  }, [openLiveDirectoryHandle]);

  // Close Open Recent dropdown on outside click
  useEffect(() => {
    if (!isRecentMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (recentMenuRef.current && !recentMenuRef.current.contains(e.target as Node)) {
        setIsRecentMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [isRecentMenuOpen]);

  // Fast counts & derived tags
  const { totalSequences, favoritesCount, allTags } = useMemo(() => {
    let seqs = 0;
    let favs = 0;
    const tagSet = new Set<string>();
    for (const g of groups) {
      seqs += g.sequences.length;
      for (const s of g.sequences) {
        if (favoriteIds.has(s.id)) favs++;
        const m = metaMap[s.id];
        if (m?.tags) {
          for (const t of m.tags) tagSet.add(t);
        }
      }
    }
    return {
      totalSequences: seqs,
      favoritesCount: favs,
      allTags: Array.from(tagSet).sort(),
    };
  }, [groups, favoriteIds, metaMap]);

  const toggleFavorite = useCallback((seqId: string) => {
    setFavoriteIds((prev) => {
      const next = new Set(prev);
      if (next.has(seqId)) next.delete(seqId);
      else next.add(seqId);
      return next;
    });
  }, []);

  const handleUpdateMeta = useCallback((seqId: string, patch: Partial<SequenceMeta>) => {
    setMetaMap((prev) => {
      const cur = prev[seqId] || DEFAULT_SEQUENCE_META;
      const next = { ...prev, [seqId]: { ...cur, ...patch } };
      saveAllSequenceMeta(next);
      return next;
    });
  }, []);

  const handleSavePreset = useCallback((preset: SavedToolPreset) => {
    setSavedPresets((prev) => {
      const next = [preset, ...prev.filter((p) => p.name !== preset.name)];
      savePresetsList(next);
      return next;
    });
  }, []);

  const handleDeletePreset = useCallback((id: string) => {
    setSavedPresets((prev) => {
      const next = prev.filter((p) => p.id !== id);
      savePresetsList(next);
      return next;
    });
  }, []);

  const handleCreateCollection = useCallback((name: string) => {
    setCollections((prev) => {
      if (prev.includes(name)) return prev;
      const next = [...prev, name];
      saveCollections(next);
      return next;
    });
  }, []);

  const handleSelectFilter = useCallback((filter: LibraryFilter) => {
    setLibraryFilter(filter);
    if (filter.type === 'folder') {
      setActiveFolderPath(filter.path);
    }
  }, []);

  const handleSelectSequence = useCallback((pane: WindowPaneId, seq: VfxSequence) => {
    startTransition(() => {
      setSelectedRef({ pane, id: seq.id });
      if (pane === 'B') setSelectedIdB(seq.id);
    });
  }, []);

  const getExistingNamesInFolder = useCallback(
    (pane: WindowPaneId, folderPath: string): Set<string> => {
      const folder = getPaneGroups(pane).find((g) => g.path === folderPath);
      return new Set((folder?.sequences ?? []).map((s) => s.name));
    },
    [getPaneGroups]
  );

  const getFolderNameByPath = useCallback(
    (pane: WindowPaneId, folderPath: string): string => {
      const found = getPaneGroups(pane).find((g) => g.path === folderPath);
      return found ? found.name : folderPath || (pane === 'A' ? rootName : rootNameB);
    },
    [getPaneGroups, rootName, rootNameB]
  );

  // =========================================================================
  // OPEN ROOT FOLDER, OPEN RECENT & DEFAULT FOLDER
  // =========================================================================
  const handleOpenRootFolderForPane = async (pane: WindowPaneId, markAsDefault = false) => {
    if (supportsFileSystemAccess()) {
      try {
        const handle = await pickLiveRootDirectory();
        if (!handle) return;
        await openLiveDirectoryHandle(pane, handle, { markAsDefault });
        return;
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'AbortError') return;
      }
    }
    rootDirTargetPaneRef.current = pane;
    rootDirInputRef.current?.click();
  };

  const handleOpenRecentEntry = async (record: RecentFolderRecord, pane: WindowPaneId = 'A') => {
    setIsRecentMenuOpen(false);
    const granted = await requestDirectoryPermission(record.handle, 'readwrite');
    if (!granted) {
      showToast(`Permission denied for folder "${record.name}".`);
      return;
    }
    try {
      await openLiveDirectoryHandle(pane, record.handle);
    } catch {
      showToast(`Could not open folder "${record.name}" (it may have been moved or renamed).`);
    }
  };

  const handleSetCurrentAsDefault = async () => {
    if (!liveDiskARef.current) {
      await handleOpenRootFolderForPane('A', true);
      setIsRecentMenuOpen(false);
      return;
    }
    const updated = await saveRecentFolder(liveDiskARef.current.rootHandle, totalSequences, true);
    setRecentFolders(updated);
    setPendingDefaultFolder(null);
    setIsRecentMenuOpen(false);
    showToast(`Set "${rootName}" as the default startup folder`);
  };

  const handleToggleDefaultRecent = async (record: RecentFolderRecord) => {
    const nextId = record.isDefault ? null : record.id;
    const updated = await setDefaultRecentFolder(nextId);
    setRecentFolders(updated);
    if (nextId === null) {
      setPendingDefaultFolder(null);
      showToast(`Unpinned default folder "${record.name}"`);
    } else {
      showToast(`Set "${record.name}" as default folder`);
    }
  };

  const handleRemoveRecentEntry = async (id: string) => {
    const updated = await removeRecentFolder(id);
    setRecentFolders(updated);
    setPendingDefaultFolder((cur) => (cur?.id === id ? null : cur));
  };

  const handleClearRecent = async () => {
    const updated = await clearRecentFolders();
    setRecentFolders(updated);
    setPendingDefaultFolder(null);
    setIsRecentMenuOpen(false);
    showToast('Cleared recent folders history');
  };

  const handleRootDirInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    const pane = rootDirTargetPaneRef.current;
    if (files && files.length > 0) {
      const imported = importFromFileList(files);
      if (imported.totalSequences === 0) {
        showToast('No PNG image sequences found in the selected folder.');
      } else {
        if (pane === 'A') {
          thumbnailCache.clear();
          liveDiskARef.current = null;
          setIsLiveDiskMode(false);
          setRootName(imported.rootName);
          setGroups(imported.groups);
          setLibraryFilter({ type: 'all' });
          setAdvancedFilter(DEFAULT_ADV_FILTER);
          setFavoriteIds(new Set());
          setMultiSelectedIds(new Set());
          setSearchQuery('');
          const firstGroup = imported.groups[0];
          setActiveFolderPath(firstGroup?.path ?? '');
          setSelectedRef(
            firstGroup?.sequences[0] ? { pane: 'A', id: firstGroup.sequences[0].id } : null
          );
        } else {
          liveDiskBRef.current = null;
          setIsLiveDiskModeB(false);
          setRootNameB(imported.rootName);
          setGroupsB(imported.groups);
          setActiveFolderPathB(imported.groups[0]?.path ?? '');
          setSelectedIdB(imported.groups[0]?.sequences[0]?.id ?? null);
        }
        setCacheVersion((v) => v + 1);
        showToast(
          `Window ${pane === 'A' ? '1' : '2'}: loaded ${imported.totalSequences} FX (${imported.totalFrames} files)`
        );
      }
    }
    e.target.value = '';
  };

  const handleRefreshLiveDisk = async () => {
    if (!liveDiskARef.current) return;
    thumbnailCache.clear();
    const scanned = await scanLiveDirectory(liveDiskARef.current.rootHandle);
    liveDiskARef.current.dirHandles = scanned.dirHandles;
    setGroups(scanned.groups);
    setCacheVersion((v) => v + 1);
    showToast(`Synced from disk: ${scanned.totalSequences} FX`);
  };

  // =========================================================================
  // COMMIT SEQUENCES INTO ANY PANE & FOLDER
  // =========================================================================
  const commitSequencesToFolder = useCallback(
    async (
      targetPane: WindowPaneId,
      targetFolderPath: string,
      incoming: { sequence: VfxSequence; overwriteExistingName?: string }[],
      removeSource?: {
        pane: WindowPaneId;
        folderPath: string;
        sequenceId: string;
        oldFileNames: string[];
      }
    ) => {
      if (incoming.length === 0 && !removeSource) return;

      const targetName = getFolderNameByPath(targetPane, targetFolderPath);
      const targetLiveCtx = getPaneLiveCtx(targetPane);
      const preparedSequences: { seq: VfxSequence; overwriteName?: string }[] = [];

      for (const item of incoming) {
        const seq = item.sequence;
        let updatedFrames: VfxFrame[] = seq.frames;

        if (targetLiveCtx) {
          if (item.overwriteExistingName) {
            const targetFolder = getPaneGroups(targetPane).find((g) => g.path === targetFolderPath);
            const oldSeq = targetFolder?.sequences.find(
              (s) => s.name.toLowerCase() === item.overwriteExistingName!.toLowerCase()
            );
            if (oldSeq) {
              await backupSequenceToVfxBackup(targetLiveCtx, oldSeq);
              await deleteFilesFromLiveFolder(
                targetLiveCtx,
                targetFolderPath,
                oldSeq.frames.map((f) => f.name)
              );
            }
          }

          const blobsToWrite: { name: string; blob: Blob }[] = [];
          for (const frame of seq.frames) {
            const blob = await fetchFrameBlob(frame);
            blobsToWrite.push({ name: frame.name, blob });
          }
          const handles = await writeBlobsToLiveFolder(
            targetLiveCtx,
            targetFolderPath,
            blobsToWrite
          );
          updatedFrames = seq.frames.map((f, idx) => ({
            ...f,
            file: undefined,
            url: undefined,
            fileHandle: handles[idx],
          }));
        }

        preparedSequences.push({
          seq: {
            ...seq,
            id: `${targetPane}::${targetFolderPath}::${seq.name.toLowerCase()}::${seq.extension}`,
            folderPath: targetFolderPath,
            groupName: targetName,
            relativePath: targetFolderPath ? `${targetFolderPath}/${seq.name}` : seq.name,
            frames: updatedFrames,
          },
          overwriteName: item.overwriteExistingName,
        });
      }

      if (removeSource) {
        const srcLiveCtx = getPaneLiveCtx(removeSource.pane);
        if (srcLiveCtx) {
          await deleteFilesFromLiveFolder(
            srcLiveCtx,
            removeSource.folderPath,
            removeSource.oldFileNames
          );
        }
        setPaneGroups(removeSource.pane, (prev) =>
          prev.map((g) =>
            g.path === removeSource.folderPath
              ? { ...g, sequences: g.sequences.filter((s) => s.id !== removeSource.sequenceId) }
              : g
          )
        );
      }

      setPaneGroups(targetPane, (prev) => {
        const nextGroups = prev.map((g) => ({ ...g, sequences: [...g.sequences] }));
        let targetIdx = nextGroups.findIndex((g) => g.path === targetFolderPath);
        if (targetIdx < 0) {
          nextGroups.push({ path: targetFolderPath, name: targetName, sequences: [] });
          targetIdx = nextGroups.length - 1;
        }
        const targetSeqs = [...nextGroups[targetIdx].sequences];
        for (const { seq, overwriteName } of preparedSequences) {
          const matchName = (overwriteName || seq.name).toLowerCase();
          const existIdx = targetSeqs.findIndex((s) => s.name.toLowerCase() === matchName);
          if (existIdx >= 0) {
            thumbnailCache.invalidatePrefix(`${targetSeqs[existIdx].id}|`);
            targetSeqs[existIdx] = seq;
          } else {
            targetSeqs.push(seq);
          }
        }
        targetSeqs.sort((a, b) => naturalSort(a.name, b.name));
        nextGroups[targetIdx] = { ...nextGroups[targetIdx], sequences: targetSeqs };
        return nextGroups;
      });

      const lastImported = preparedSequences[preparedSequences.length - 1]?.seq;
      if (lastImported) {
        if (targetPane === 'A') setActiveFolderPath(targetFolderPath);
        else {
          setActiveFolderPathB(targetFolderPath);
          setSelectedIdB(lastImported.id);
        }
        setSelectedRef({ pane: targetPane, id: lastImported.id });
      }
      setCacheVersion((v) => v + 1);
    },
    [getFolderNameByPath, getPaneGroups, setPaneGroups]
  );

  // =========================================================================
  // IMPORT EXTERNAL FILES (PNG + MP4/WebM VIDEO EXTRACTION) DIRECTLY INTO FOLDER
  // =========================================================================
  const processIncomingRawFilesToFolder = useCallback(
    async (pane: WindowPaneId, rawFiles: RawImageFile[], targetFolderPath: string) => {
      if (rawFiles.length === 0) {
        showToast('No valid PNG/WebP or MP4/WebM files were dropped.');
        return;
      }
      const targetName = getFolderNameByPath(pane, targetFolderPath);
      const parsedSeqs = splitFolderFilesIntoSequences(targetFolderPath, targetName, rawFiles);
      if (parsedSeqs.length === 0) return;

      const existingNames = getExistingNamesInFolder(pane, targetFolderPath);
      const lowerExisting = new Set(Array.from(existingNames).map((s) => s.toLowerCase()));
      const runningNames = new Set(existingNames);

      const nonConflicting: VfxSequence[] = [];
      const conflicts: PendingConflictItem[] = [];

      for (const seq of parsedSeqs) {
        if (lowerExisting.has(seq.name.toLowerCase())) {
          const suggested = suggestUniqueSequenceName(seq.name, runningNames);
          runningNames.add(suggested);
          conflicts.push({
            id: seq.id,
            originalName: seq.name,
            proposedName: suggested,
            resolution: 'rename',
            frameCount: seq.frames.length,
            extension: seq.extension,
            sequence: seq,
          });
        } else {
          runningNames.add(seq.name);
          nonConflicting.push(seq);
        }
      }

      if (conflicts.length === 0) {
        await commitSequencesToFolder(
          pane,
          targetFolderPath,
          nonConflicting.map((s) => ({ sequence: s }))
        );
        recordLog('import', targetName, `Imported ${nonConflicting.length} FX sequence(s)`);
        showToast(`Imported ${nonConflicting.length} FX into ${targetName}`);
      } else {
        setConflictFlow({
          mode: 'import',
          targetPane: pane,
          targetFolderPath,
          targetFolderName: targetName,
          nonConflicting,
          conflicts,
        });
      }
    },
    [commitSequencesToFolder, getExistingNamesInFolder, getFolderNameByPath, recordLog, showToast]
  );

  const importVideoFilesToFolder = useCallback(
    async (pane: WindowPaneId, videoFiles: File[], targetFolderPath: string) => {
      const convertedRaw: RawImageFile[] = [];
      for (const vf of videoFiles) {
        showToast(`Extracting PNG frames from video "${vf.name}" (24fps)...`);
        try {
          const extracted = await extractVideoToPngFrames(vf, 24, 120);
          for (const f of extracted.frames) {
            convertedRaw.push({
              name: f.name,
              file: new File([f.blob], f.name, { type: 'image/png' }),
              sizeBytes: f.blob.size,
            });
          }
        } catch (err) {
          showToast(err instanceof Error ? err.message : `Failed to decode video ${vf.name}`);
        }
      }
      if (convertedRaw.length > 0) {
        await processIncomingRawFilesToFolder(pane, convertedRaw, targetFolderPath);
      }
    },
    [processIncomingRawFilesToFolder, showToast]
  );

  const handleDropExternalToFolder = useCallback(
    async (pane: WindowPaneId, dt: DataTransfer, targetFolderPath: string) => {
      const droppedFiles = Array.from(dt.files || []);
      const videoFiles = droppedFiles.filter(
        (f) => f.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(f.name)
      );
      if (videoFiles.length > 0) {
        await importVideoFilesToFolder(pane, videoFiles, targetFolderPath);
      }
      const rawFiles = await extractDroppedImageFiles(dt);
      if (rawFiles.length > 0) {
        await processIncomingRawFilesToFolder(pane, rawFiles, targetFolderPath);
      }
    },
    [importVideoFilesToFolder, processIncomingRawFilesToFolder]
  );

  const handleAddFilesToFolderClick = useCallback((pane: WindowPaneId, folderPath: string) => {
    addFilesTargetRef.current = { pane, folderPath };
    addFilesInputRef.current?.click();
  }, []);

  const handleAddFilesInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      const videoFiles = files.filter(
        (f) => f.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(f.name)
      );
      const imgFiles = files.filter((f) => !videoFiles.includes(f));
      if (videoFiles.length > 0) {
        await importVideoFilesToFolder(
          addFilesTargetRef.current.pane,
          videoFiles,
          addFilesTargetRef.current.folderPath
        );
      }
      if (imgFiles.length > 0) {
        const rawFiles: RawImageFile[] = imgFiles.map((f) => ({
          name: f.name,
          file: f,
          sizeBytes: f.size,
        }));
        await processIncomingRawFilesToFolder(
          addFilesTargetRef.current.pane,
          rawFiles,
          addFilesTargetRef.current.folderPath
        );
      }
    }
    e.target.value = '';
  };

  // =========================================================================
  // DRAG & DROP SEQUENCE (SAME-WINDOW MOVE OR CROSS-WINDOW COPY/MOVE)
  // =========================================================================
  const handleDropSequenceToFolder = useCallback(
    async (
      payload: ActiveDragPayload,
      targetPane: WindowPaneId,
      targetFolderPath: string
    ) => {
      const sourceGroups = getPaneGroups(payload.sourcePane);
      let sourceSeq: VfxSequence | null = null;
      for (const g of sourceGroups) {
        const found = g.sequences.find((s) => s.id === payload.sequenceId);
        if (found) {
          sourceSeq = found;
          break;
        }
      }
      if (!sourceSeq) return;

      const isCrossPane = payload.sourcePane !== targetPane;
      if (!isCrossPane && sourceSeq.folderPath === targetFolderPath) return;

      const isCopyAction = isCrossPane && crossDragAction === 'copy';
      const shouldRemoveSource = !isCopyAction;
      const targetName = getFolderNameByPath(targetPane, targetFolderPath);
      const existingNames = getExistingNamesInFolder(targetPane, targetFolderPath);
      const lowerExisting = new Set(Array.from(existingNames).map((n) => n.toLowerCase()));

      if (lowerExisting.has(sourceSeq.name.toLowerCase())) {
        const suggested = suggestUniqueSequenceName(sourceSeq.name, existingNames);
        setConflictFlow({
          mode: isCrossPane
            ? isCopyAction
              ? 'cross-copy'
              : 'cross-move'
            : 'move',
          sourcePane: payload.sourcePane,
          targetPane,
          targetFolderPath,
          targetFolderName: targetName,
          sourceFolderPath: sourceSeq.folderPath,
          sourceSeqId: sourceSeq.id,
          nonConflicting: [],
          conflicts: [
            {
              id: sourceSeq.id,
              originalName: sourceSeq.name,
              proposedName: suggested,
              resolution: 'rename',
              frameCount: sourceSeq.frames.length,
              extension: sourceSeq.extension,
              sequence: sourceSeq,
            },
          ],
        });
        return;
      }

      await commitSequencesToFolder(
        targetPane,
        targetFolderPath,
        [{ sequence: sourceSeq }],
        shouldRemoveSource
          ? {
              pane: payload.sourcePane,
              folderPath: sourceSeq.folderPath,
              sequenceId: sourceSeq.id,
              oldFileNames: sourceSeq.frames.map((f) => f.name),
            }
          : undefined
      );
      showToast(
        isCrossPane
          ? `${isCopyAction ? 'Copied' : 'Moved'} "${sourceSeq.name}" to Window ${targetPane === 'A' ? '1' : '2'} (${targetName})`
          : `Moved "${sourceSeq.name}" to folder ${targetName}`
      );
    },
    [
      commitSequencesToFolder,
      crossDragAction,
      getExistingNamesInFolder,
      getFolderNameByPath,
      getPaneGroups,
      showToast,
    ]
  );

  const handleConfirmConflicts = async (resolved: PendingConflictItem[]) => {
    if (!conflictFlow) return;
    const {
      mode,
      sourcePane,
      targetPane,
      targetFolderPath,
      targetFolderName,
      sourceFolderPath,
      sourceSeqId,
      nonConflicting,
    } = conflictFlow;
    setConflictFlow(null);

    const toCommit: { sequence: VfxSequence; overwriteExistingName?: string }[] =
      nonConflicting.map((s) => ({ sequence: s }));

    let didApply = false;
    for (const item of resolved) {
      if (item.resolution === 'skip') continue;
      didApply = true;
      if (item.resolution === 'overwrite') {
        toCommit.push({ sequence: item.sequence, overwriteExistingName: item.originalName });
      } else {
        const renamed = buildRenamedSequence(
          item.sequence,
          item.proposedName.trim(),
          targetFolderPath,
          targetFolderName
        );
        toCommit.push({ sequence: renamed });
      }
    }

    const shouldRemoveSrc =
      (mode === 'move' || mode === 'cross-move') &&
      sourcePane !== undefined &&
      sourceFolderPath !== undefined &&
      sourceSeqId &&
      didApply;

    if (toCommit.length > 0) {
      const srcSeq = resolved[0]?.sequence;
      await commitSequencesToFolder(
        targetPane,
        targetFolderPath,
        toCommit,
        shouldRemoveSrc
          ? {
              pane: sourcePane,
              folderPath: sourceFolderPath,
              sequenceId: sourceSeqId,
              oldFileNames: srcSeq ? srcSeq.frames.map((f) => f.name) : [],
            }
          : undefined
      );
      showToast(`Processed ${toCommit.length} FX into ${targetFolderName}`);
    }
  };

  // =========================================================================
  // FOLDER & SEQUENCE MANAGEMENT
  // =========================================================================
  const handleCreateFolderConfirm = async (folderName: string) => {
    const pane = createFolderPane || 'A';
    setCreateFolderPane(null);
    const liveCtx = getPaneLiveCtx(pane);
    if (liveCtx) {
      await ensureDirectoryHandle(liveCtx, folderName);
    }
    setPaneGroups(pane, (prev) => {
      if (prev.some((g) => g.path.toLowerCase() === folderName.toLowerCase())) return prev;
      const next = [...prev, { path: folderName, name: folderName, sequences: [] }];
      next.sort((a, b) => {
        if (a.path === '') return -1;
        if (b.path === '') return 1;
        return naturalSort(a.path, b.path);
      });
      return next;
    });
    if (pane === 'A') {
      setActiveFolderPath(folderName);
      setLibraryFilter({ type: 'folder', path: folderName });
    } else {
      setActiveFolderPathB(folderName);
    }
    showToast(`Created folder: ${folderName}`);
  };

  const handleDeleteFolderConfirm = async () => {
    if (!deletingFolder) return;
    const target = deletingFolder;
    setDeletingFolder(null);

    if (liveDiskARef.current && target.path) {
      await deleteSubfolderFromLiveDisk(liveDiskARef.current, target.path);
    }
    for (const seq of target.sequences) {
      thumbnailCache.invalidatePrefix(`${seq.id}|`);
    }

    setGroups((prev) => {
      const next = prev.filter((g) => g.path !== target.path);
      if (activeFolderPath === target.path) setActiveFolderPath(next[0]?.path ?? '');
      if (libraryFilter.type === 'folder' && libraryFilter.path === target.path) {
        setLibraryFilter({ type: 'all' });
      }
      return next;
    });
    recordLog('delete', target.name, `Deleted folder (${target.sequences.length} FX)`);
    showToast(`Deleted folder: ${target.name}`);
  };

  const handleRenameSequenceDirect = useCallback(
    async (pane: WindowPaneId, targetSeq: VfxSequence, rawNewName: string) => {
      const cleanName = rawNewName.trim().replace(/[\\/]/g, '');
      if (!cleanName || cleanName === targetSeq.name) return;

      const existing = getExistingNamesInFolder(pane, targetSeq.folderPath);
      const hasDup = Array.from(existing).some(
        (n) => n.toLowerCase() !== targetSeq.name.toLowerCase() && n.toLowerCase() === cleanName.toLowerCase()
      );
      if (hasDup) {
        showToast(`Name "${cleanName}" already exists in this folder.`);
        return;
      }

      const renamed = buildRenamedSequence(
        targetSeq,
        cleanName,
        targetSeq.folderPath,
        targetSeq.groupName
      );
      const liveCtx = getPaneLiveCtx(pane);
      let finalSeq: VfxSequence = {
        ...renamed,
        id: `${pane}::${targetSeq.folderPath}::${cleanName.toLowerCase()}::${targetSeq.extension}`,
      };

      if (liveCtx) {
        const blobsToWrite: { name: string; blob: Blob }[] = [];
        for (let i = 0; i < targetSeq.frames.length; i++) {
          const blob = await fetchFrameBlob(targetSeq.frames[i]);
          blobsToWrite.push({ name: renamed.frames[i].name, blob });
        }
        const handles = await writeBlobsToLiveFolder(liveCtx, targetSeq.folderPath, blobsToWrite);
        await deleteFilesFromLiveFolder(
          liveCtx,
          targetSeq.folderPath,
          targetSeq.frames.map((f) => f.name)
        );
        finalSeq = {
          ...finalSeq,
          frames: renamed.frames.map((f, idx) => ({
            ...f,
            file: undefined,
            url: undefined,
            fileHandle: handles[idx],
          })),
        };
      }

      thumbnailCache.invalidatePrefix(`${targetSeq.id}|`);
      setPaneGroups(pane, (prev) =>
        prev.map((g) => {
          if (g.path !== targetSeq.folderPath) return g;
          const nextSeqs = g.sequences
            .map((s) => (s.id === targetSeq.id ? finalSeq : s))
            .sort((a, b) => naturalSort(a.name, b.name));
          return { ...g, sequences: nextSeqs };
        })
      );
      if (selectedRef?.pane === pane && selectedRef.id === targetSeq.id) {
        setSelectedRef({ pane, id: finalSeq.id });
      }
      if (pane === 'B' && selectedIdB === targetSeq.id) {
        setSelectedIdB(finalSeq.id);
      }
      setFavoriteIds((prev) => {
        if (!prev.has(targetSeq.id)) return prev;
        const next = new Set(prev);
        next.delete(targetSeq.id);
        next.add(finalSeq.id);
        return next;
      });
      setMultiSelectedIds((prev) => {
        if (!prev.has(targetSeq.id)) return prev;
        const next = new Set(prev);
        next.delete(targetSeq.id);
        next.add(finalSeq.id);
        return next;
      });
      setMetaMap((prev) => {
        if (!prev[targetSeq.id]) return prev;
        const next = { ...prev, [finalSeq.id]: prev[targetSeq.id] };
        delete next[targetSeq.id];
        saveAllSequenceMeta(next);
        return next;
      });
      setCacheVersion((v) => v + 1);
      recordLog('rename', targetSeq.name, `Renamed to "${finalSeq.name}"`);
      showToast(`Renamed "${targetSeq.name}" to "${finalSeq.name}"`);
    },
    [getExistingNamesInFolder, recordLog, selectedIdB, selectedRef, setPaneGroups, showToast]
  );

  const handleRenameSequenceConfirm = async (newName: string) => {
    if (!renamingTarget) return;
    const { pane, seq: targetSeq } = renamingTarget;
    setRenamingTarget(null);
    await handleRenameSequenceDirect(pane, targetSeq, newName);
  };

  const handleRenameFolder = useCallback(
    async (pane: WindowPaneId, oldFolderPath: string, rawNewLeafName: string) => {
      if (!oldFolderPath) return;
      const cleanLeaf = rawNewLeafName.trim().replace(/[\\/]/g, '');
      const segments = oldFolderPath.split('/').filter(Boolean);
      if (segments.length === 0) return;
      const oldLeaf = segments[segments.length - 1];
      if (!cleanLeaf || cleanLeaf === oldLeaf) return;

      const parentPath = segments.slice(0, -1).join('/');
      const newFolderPath = parentPath ? `${parentPath}/${cleanLeaf}` : cleanLeaf;
      const paneGroups = getPaneGroups(pane);
      const hasCollision = paneGroups.some(
        (g) => g.path !== oldFolderPath && g.path.toLowerCase() === newFolderPath.toLowerCase()
      );
      if (hasCollision) {
        showToast(`Folder "${newFolderPath}" already exists.`);
        return;
      }

      const liveCtx = getPaneLiveCtx(pane);
      let fileHandlesByFolder = new Map<string, Map<string, FileSystemFileHandle>>();
      if (liveCtx) {
        try {
          const res = await renameSubfolderInLiveDisk(liveCtx, oldFolderPath, cleanLeaf);
          fileHandlesByFolder = res.fileHandlesByFolder;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Unable to rename folder on disk';
          showToast(msg);
          return;
        }
      }

      const seqIdMap = new Map<string, string>();
      const remapPath = (p: string) =>
        p === oldFolderPath
          ? newFolderPath
          : p.startsWith(`${oldFolderPath}/`)
            ? `${newFolderPath}${p.slice(oldFolderPath.length)}`
            : p;

      setPaneGroups(pane, (prev) => {
        const mapped = prev.map((g) => {
          const nextPath = remapPath(g.path);
          if (nextPath === g.path) return g;
          const nextName = nextPath;
          const diskHandles = fileHandlesByFolder.get(nextPath);
          const nextSeqs = g.sequences.map((seq) => {
            thumbnailCache.invalidatePrefix(`${seq.id}|`);
            const nextSeqId = `${pane}::${nextPath}::${seq.name.toLowerCase()}::${seq.extension}`;
            seqIdMap.set(seq.id, nextSeqId);
            return {
              ...seq,
              id: nextSeqId,
              folderPath: nextPath,
              groupName: nextName,
              relativePath: nextPath ? `${nextPath}/${seq.name}` : seq.name,
              frames: diskHandles
                ? seq.frames.map((f) => ({
                    ...f,
                    fileHandle: diskHandles.get(f.name) ?? f.fileHandle,
                  }))
                : seq.frames,
            };
          });
          return {
            ...g,
            path: nextPath,
            name: nextName,
            sequences: nextSeqs,
          };
        });
        mapped.sort((a, b) => {
          if (a.path === '') return -1;
          if (b.path === '') return 1;
          return naturalSort(a.path, b.path);
        });
        return mapped;
      });

      if (pane === 'A') {
        setActiveFolderPath((cur) => remapPath(cur));
        setLibraryFilter((cur) =>
          cur.type === 'folder' ? { type: 'folder', path: remapPath(cur.path) } : cur
        );
      } else {
        setActiveFolderPathB((cur) => remapPath(cur));
      }

      if (seqIdMap.size > 0) {
        if (selectedRef?.pane === pane && seqIdMap.has(selectedRef.id)) {
          setSelectedRef({ pane, id: seqIdMap.get(selectedRef.id)! });
        }
        if (pane === 'B' && selectedIdB && seqIdMap.has(selectedIdB)) {
          setSelectedIdB(seqIdMap.get(selectedIdB)!);
        }
        setFavoriteIds((prev) => {
          const next = new Set<string>();
          for (const id of prev) next.add(seqIdMap.get(id) ?? id);
          return next;
        });
        setMultiSelectedIds((prev) => {
          const next = new Set<string>();
          for (const id of prev) next.add(seqIdMap.get(id) ?? id);
          return next;
        });
        setMetaMap((prev) => {
          let changed = false;
          const next: Record<string, SequenceMeta> = {};
          for (const [k, v] of Object.entries(prev)) {
            const mappedKey = seqIdMap.get(k);
            if (mappedKey) {
              changed = true;
              next[mappedKey] = v;
            } else {
              next[k] = v;
            }
          }
          if (changed) saveAllSequenceMeta(next);
          return changed ? next : prev;
        });
      }

      setCacheVersion((v) => v + 1);
      recordLog('rename', oldFolderPath, `Renamed folder to "${newFolderPath}"`);
      showToast(`Renamed folder "${oldLeaf}" to "${cleanLeaf}"`);
    },
    [getPaneGroups, recordLog, selectedIdB, selectedRef, setPaneGroups, showToast]
  );

  const handleDeleteSequenceConfirm = async () => {
    if (!deletingTarget) return;
    const { pane, seq: target } = deletingTarget;
    setDeletingTarget(null);

    const liveCtx = getPaneLiveCtx(pane);
    if (liveCtx) {
      await backupSequenceToVfxBackup(liveCtx, target);
      await deleteFilesFromLiveFolder(
        liveCtx,
        target.folderPath,
        target.frames.map((f) => f.name)
      );
    }
    thumbnailCache.invalidatePrefix(`${target.id}|`);

    setPaneGroups(pane, (prev) =>
      prev.map((g) =>
        g.path === target.folderPath
          ? { ...g, sequences: g.sequences.filter((s) => s.id !== target.id) }
          : g
      )
    );
    recordLog('delete', target.name, `Deleted ${target.frames.length}f (backed up to .vfx_backup)`);
    showToast(`Deleted sequence "${target.name}" (${target.frames.length} frames)`);
  };

  // =========================================================================
  // PREVIEW TOOLS: AUTO-BACKUP + OVERWRITE & SAVE AS NEW
  // =========================================================================
  const activePane: WindowPaneId = selectedRef?.pane ?? 'A';

  const handleConfirmOverwrite = async () => {
    if (!overwriteFlow) return;
    const { paneId, seq, renderFrames, targetSize, summary } = overwriteFlow;
    setOverwriteFlow(null);

    const rendered = await renderFrames();
    if (rendered.length === 0) return;

    const liveCtx = getPaneLiveCtx(paneId);
    let newFrames: VfxFrame[];
    let backupDir: string | null = null;

    if (liveCtx) {
      // 1. Automatic data-safety backup to .vfx_backup/ before touching original disk files
      backupDir = await backupSequenceToVfxBackup(liveCtx, seq);
      if (backupDir) {
        recordLog('backup', seq.name, `Saved original ${seq.frames.length}f to ${backupDir}`);
      }

      // 2. Remove excess old frames if frame count or naming changed
      const keptNames = new Set(rendered.map((r) => r.name));
      const toRemove = seq.frames.filter((f) => !keptNames.has(f.name)).map((f) => f.name);
      if (toRemove.length > 0) {
        await deleteFilesFromLiveFolder(liveCtx, seq.folderPath, toRemove);
      }

      const handles = await writeBlobsToLiveFolder(
        liveCtx,
        seq.folderPath,
        rendered.map((r) => ({ name: r.name, blob: r.blob }))
      );
      newFrames = rendered.map((r, idx) => ({
        name: r.name,
        frameNumber: r.frameNumber,
        sizeBytes: r.blob.size,
        fileHandle: handles[idx],
      }));
    } else {
      newFrames = rendered.map((r) => ({
        name: r.name,
        frameNumber: r.frameNumber,
        sizeBytes: r.blob.size,
        file: new File([r.blob], r.name, { type: 'image/png' }),
      }));
    }

    thumbnailCache.invalidatePrefix(`${seq.id}|`);
    const updatedSeq: VfxSequence = {
      ...seq,
      width: targetSize.width,
      height: targetSize.height,
      frames: newFrames,
    };

    setPaneGroups(paneId, (prev) =>
      prev.map((g) =>
        g.path === seq.folderPath
          ? { ...g, sequences: g.sequences.map((s) => (s.id === seq.id ? updatedSeq : s)) }
          : g
      )
    );
    setCacheVersion((v) => v + 1);
    recordLog(
      'overwrite',
      seq.name,
      `${summary.frameCountBefore}f→${newFrames.length}f · ${summary.oldWidth}×${summary.oldHeight}→${targetSize.width}×${targetSize.height}`
    );
    showToast(
      backupDir
        ? `Backed up to .vfx_backup & overwrote ${newFrames.length}f in "${seq.name}"`
        : `Overwrote ${newFrames.length} frames in "${seq.name}"`
    );
  };

  const handleCreateNewSequenceConfirm = async (newName: string) => {
    if (!createNewFlow) return;
    const { paneId, sourceSeq, renderFrames, targetSize } = createNewFlow;
    setCreateNewFlow(null);

    const rendered = await renderFrames();
    if (rendered.length === 0) return;

    const total = rendered.length;
    const namedBlobs = rendered.map((r, idx) => {
      const fname = buildFrameFilename(
        newName,
        idx,
        r.frameNumber,
        sourceSeq.separator || '_',
        sourceSeq.padding || 4,
        '',
        '.png',
        total
      );
      return { name: fname, blob: r.blob, frameNumber: r.frameNumber };
    });

    const liveCtx = getPaneLiveCtx(paneId);
    let newFrames: VfxFrame[];

    if (liveCtx) {
      const handles = await writeBlobsToLiveFolder(
        liveCtx,
        sourceSeq.folderPath,
        namedBlobs.map((b) => ({ name: b.name, blob: b.blob }))
      );
      newFrames = namedBlobs.map((b, idx) => ({
        name: b.name,
        frameNumber: b.frameNumber,
        sizeBytes: b.blob.size,
        fileHandle: handles[idx],
      }));
    } else {
      newFrames = namedBlobs.map((b) => ({
        name: b.name,
        frameNumber: b.frameNumber,
        sizeBytes: b.blob.size,
        file: new File([b.blob], b.name, { type: 'image/png' }),
      }));
    }

    const newSeq: VfxSequence = {
      id: `${paneId}::${sourceSeq.folderPath}::${newName.toLowerCase()}::.png`,
      name: newName,
      stem: newName,
      separator: sourceSeq.separator || '_',
      padding: sourceSeq.padding || 4,
      tailSuffix: '',
      extension: '.png',
      folderPath: sourceSeq.folderPath,
      groupName: sourceSeq.groupName,
      relativePath: sourceSeq.folderPath ? `${sourceSeq.folderPath}/${newName}` : newName,
      width: targetSize.width,
      height: targetSize.height,
      frames: newFrames,
    };

    setPaneGroups(paneId, (prev) =>
      prev.map((g) => {
        if (g.path !== sourceSeq.folderPath) return g;
        const nextSeqs = [...g.sequences, newSeq].sort((a, b) => naturalSort(a.name, b.name));
        return { ...g, sequences: nextSeqs };
      })
    );
    setSelectedRef({ pane: paneId, id: newSeq.id });
    setCacheVersion((v) => v + 1);
    recordLog('export', newName, `Saved as new FX (${newFrames.length}f, ${targetSize.width}×${targetSize.height})`);
    showToast(`Created new FX "${newName}" in ${sourceSeq.groupName}`);
  };

  // =========================================================================
  // BATCH PROCESSOR (Multi-Selected Sequences)
  // =========================================================================
  const allSequencesById = useMemo(() => {
    const map = new Map<string, VfxSequence>();
    for (const g of groups) {
      for (const s of g.sequences) map.set(s.id, s);
    }
    for (const g of groupsB) {
      for (const s of g.sequences) map.set(s.id, s);
    }
    return map;
  }, [groups, groupsB]);

  const handleRunBatch = async (cfg: BatchJobConfig) => {
    if (!batchSeqIds || batchSeqIds.length === 0) return;
    setIsBatchRunning(true);
    const liveCtx = liveDiskARef.current;
    const targetSeqs = batchSeqIds
      .map((id) => allSequencesById.get(id))
      .filter((s): s is VfxSequence => Boolean(s));

    const needsPixelRender =
      cfg.autoTrim ||
      cfg.resizeMode !== 'none' ||
      cfg.gradientPresetId !== '' ||
      cfg.alphaCleanup !== 'none' ||
      cfg.normalizeNaming;

    const gradPreset = VFX_GRADIENT_PRESETS.find((p) => p.id === cfg.gradientPresetId) || null;
    const gradSettings = gradPreset
      ? {
          enabled: true,
          strength: cfg.gradientStrength,
          channel: 'luminance' as const,
          stops: createGradientStops(gradPreset.stops),
        }
      : {
          enabled: false,
          strength: 0,
          channel: 'luminance' as const,
          stops: [],
        };

    const updatedMap = new Map<string, VfxSequence>();

    try {
      for (let i = 0; i < targetSeqs.length; i++) {
        const seq = targetSeqs[i];
        setBatchProgress({
          current: i + 1,
          total: targetSeqs.length,
          label: `Processing ${seq.name} (${seq.frames.length}f)...`,
        });

        // Metadata updates
        if (cfg.addTag.trim() || cfg.setStatus || cfg.addToCollection) {
          const cur = metaMap[seq.id] || DEFAULT_SEQUENCE_META;
          const cleanTag = cfg.addTag.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
          const nextTags =
            cleanTag && !cur.tags.includes(cleanTag) ? [...cur.tags, cleanTag] : cur.tags;
          const nextCols =
            cfg.addToCollection && !cur.collections.includes(cfg.addToCollection)
              ? [...cur.collections, cfg.addToCollection]
              : cur.collections;
          handleUpdateMeta(seq.id, {
            tags: nextTags,
            status: cfg.setStatus || cur.status,
            collections: nextCols,
          });
        }

        if (!needsPixelRender) continue;

        const trimBounds = cfg.autoTrim
          ? await computeSequenceTrimBounds(seq, cfg.keepPivotCentered, 2)
          : null;

        let baseW = trimBounds?.width || seq.width || 256;
        let baseH = trimBounds?.height || seq.height || 256;
        if (!trimBounds && (!seq.width || !seq.height) && seq.frames[0]) {
          const firstBlob = await resolveFrameBlob(seq.frames[0]);
          if (firstBlob) {
            const bmp = await createImageBitmap(firstBlob);
            baseW = bmp.width;
            baseH = bmp.height;
            bmp.close();
          }
        }

        let outW = baseW;
        let outH = baseH;
        if (cfg.resizeMode === 'scale') {
          outW = Math.max(16, Math.round((baseW * cfg.scalePercent) / 100));
          outH = Math.max(16, Math.round((baseH * cfg.scalePercent) / 100));
        } else if (cfg.resizeMode === 'mod4') {
          outW = snapToMultipleOf4(baseW);
          outH = snapToMultipleOf4(baseH);
        } else if (cfg.resizeMode === 'pow2') {
          outW = snapToPow2(baseW);
          outH = snapToPow2(baseH);
        }

        const workCanvas = document.createElement('canvas');
        workCanvas.width = outW;
        workCanvas.height = outH;
        const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });
        if (!workCtx) continue;

        const rendered: { name: string; blob: Blob; frameNumber: number | null }[] = [];
        for (let fi = 0; fi < seq.frames.length; fi++) {
          const frame = seq.frames[fi];
          const rawBlob = await resolveFrameBlob(frame);
          if (!rawBlob) continue;
          const bmp = await createImageBitmap(rawBlob);
          try {
            workCtx.clearRect(0, 0, outW, outH);
            workCtx.imageSmoothingEnabled = true;
            workCtx.imageSmoothingQuality = 'high';
            const sx = trimBounds ? trimBounds.x : 0;
            const sy = trimBounds ? trimBounds.y : 0;
            const sw = trimBounds ? trimBounds.width : bmp.width;
            const sh = trimBounds ? trimBounds.height : bmp.height;
            workCtx.drawImage(bmp, sx, sy, sw, sh, 0, 0, outW, outH);

            if (gradSettings.enabled || cfg.alphaCleanup !== 'none') {
              applyPixelPostProcessing(workCtx, outW, outH, {
                curves: { shadows: 0, midtones: 0, highlights: 0 },
                gradientMap: gradSettings,
                alphaCleanup: cfg.alphaCleanup,
              });
            }
          } finally {
            bmp.close();
          }
          const outBlob = await new Promise<Blob | null>((resolve) =>
            workCanvas.toBlob((b) => resolve(b), 'image/png')
          );
          if (outBlob) {
            const num = fi + 1;
            const outName = cfg.normalizeNaming
              ? `${seq.stem}_${String(num).padStart(cfg.zeroPadding, '0')}.png`
              : frame.name;
            rendered.push({ name: outName, blob: outBlob, frameNumber: cfg.normalizeNaming ? num : frame.frameNumber });
          }
        }

        if (rendered.length === 0) continue;

        let newFrames: VfxFrame[];
        if (liveCtx) {
          await backupSequenceToVfxBackup(liveCtx, seq);
          if (cfg.normalizeNaming) {
            const kept = new Set(rendered.map((r) => r.name));
            const oldNames = seq.frames.filter((f) => !kept.has(f.name)).map((f) => f.name);
            if (oldNames.length > 0) {
              await deleteFilesFromLiveFolder(liveCtx, seq.folderPath, oldNames);
            }
          }
          const handles = await writeBlobsToLiveFolder(
            liveCtx,
            seq.folderPath,
            rendered.map((r) => ({ name: r.name, blob: r.blob }))
          );
          newFrames = rendered.map((r, idx) => ({
            name: r.name,
            frameNumber: r.frameNumber,
            sizeBytes: r.blob.size,
            fileHandle: handles[idx],
          }));
        } else {
          newFrames = rendered.map((r) => ({
            name: r.name,
            frameNumber: r.frameNumber,
            sizeBytes: r.blob.size,
            file: new File([r.blob], r.name, { type: 'image/png' }),
          }));
        }

        thumbnailCache.invalidatePrefix(`${seq.id}|`);
        updatedMap.set(seq.id, {
          ...seq,
          width: outW,
          height: outH,
          frames: newFrames,
        });
      }

      if (updatedMap.size > 0) {
        setGroups((prev) =>
          prev.map((g) => ({
            ...g,
            sequences: g.sequences.map((s) => updatedMap.get(s.id) || s),
          }))
        );
        setCacheVersion((v) => v + 1);
      }

      recordLog('batch', `${targetSeqs.length} sequences`, 'Completed batch optimization job');
      showToast(`Batch finished on ${targetSeqs.length} FX sequences`);
      setMultiSelectedIds(new Set());
      setBatchSeqIds(null);
    } finally {
      setIsBatchRunning(false);
      setBatchProgress(null);
    }
  };

  // Drag-resize right preview panel
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!isResizingRef.current) return;
      const nextWidth = window.innerWidth - e.clientX;
      setPreviewWidth(Math.max(380, Math.min(840, nextWidth)));
    };
    const onMouseUp = () => {
      if (isResizingRef.current) {
        isResizingRef.current = false;
        document.body.style.cursor = '';
      }
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, []);

  const visibleGroupsA = useMemo(() => {
    if (libraryFilter.type === 'folder') {
      return groups.filter((g) => g.path === libraryFilter.path);
    }
    return groups;
  }, [groups, libraryFilter]);

  const selectedSequence: VfxSequence | null = useMemo(() => {
    if (selectedRef) {
      const list = selectedRef.pane === 'A' ? groups : groupsB;
      for (const g of list) {
        const found = g.sequences.find((s) => s.id === selectedRef.id);
        if (found) return found;
      }
    }
    return groups.find((g) => g.sequences.length > 0)?.sequences[0] ?? null;
  }, [groups, groupsB, selectedRef]);

  const handleFocusFolder = useCallback(
    (folderPath: string) => {
      if (activePane === 'A') {
        setActiveFolderPath(folderPath);
        setLibraryFilter({ type: 'folder', path: folderPath });
      } else {
        setActiveFolderPathB(folderPath);
      }
    },
    [activePane]
  );

  // Stable callbacks for Explorer A & B
  const handleSelectSeqA = useCallback(
    (seq: VfxSequence) => handleSelectSequence('A', seq),
    [handleSelectSequence]
  );
  const handleSelectSeqB = useCallback(
    (seq: VfxSequence) => handleSelectSequence('B', seq),
    [handleSelectSequence]
  );
  const handleAddFilesA = useCallback(
    (fp: string) => handleAddFilesToFolderClick('A', fp),
    [handleAddFilesToFolderClick]
  );
  const handleAddFilesB = useCallback(
    (fp: string) => handleAddFilesToFolderClick('B', fp),
    [handleAddFilesToFolderClick]
  );
  const handleRenameA = useCallback(
    (seq: VfxSequence) => setRenamingTarget({ pane: 'A', seq }),
    []
  );
  const handleRenameB = useCallback(
    (seq: VfxSequence) => setRenamingTarget({ pane: 'B', seq }),
    []
  );
  const handleDeleteA = useCallback(
    (seq: VfxSequence) => setDeletingTarget({ pane: 'A', seq }),
    []
  );
  const handleDeleteB = useCallback(
    (seq: VfxSequence) => setDeletingTarget({ pane: 'B', seq }),
    []
  );
  const handleDropExternalA = useCallback(
    (dt: DataTransfer, fp: string) => void handleDropExternalToFolder('A', dt, fp),
    [handleDropExternalToFolder]
  );
  const handleDropExternalB = useCallback(
    (dt: DataTransfer, fp: string) => void handleDropExternalToFolder('B', dt, fp),
    [handleDropExternalToFolder]
  );
  const handleDropCrossWindowToFolder = useCallback(
    async (transferId: string, targetPane: WindowPaneId, targetFolderPath: string) => {
      const files = await consumeCrossWindowDragFiles(transferId);
      if (files.length === 0) return;
      const rawFiles: RawImageFile[] = files.map((f) => ({
        name: f.name,
        file: f,
        sizeBytes: f.size,
      }));
      await processIncomingRawFilesToFolder(targetPane, rawFiles, targetFolderPath);
    },
    [processIncomingRawFilesToFolder]
  );

  const compareSequences = useMemo(() => {
    if (!compareSeqIds) return [];
    return compareSeqIds
      .map((id) => allSequencesById.get(id))
      .filter((s): s is VfxSequence => Boolean(s));
  }, [compareSeqIds, allSequencesById]);

  const batchSequences = useMemo(() => {
    if (!batchSeqIds) return [];
    return batchSeqIds
      .map((id) => allSequencesById.get(id))
      .filter((s): s is VfxSequence => Boolean(s));
  }, [batchSeqIds, allSequencesById]);

  const handleOpenDualSyncCompare = () => {
    const seqA =
      selectedRef?.pane === 'A'
        ? allSequencesById.get(selectedRef.id)
        : groups.find((g) => g.sequences.length > 0)?.sequences[0];
    const seqB =
      (selectedIdB ? allSequencesById.get(selectedIdB) : null) ||
      groupsB.find((g) => g.sequences.length > 0)?.sequences[0];
    const ids = [seqA?.id, seqB?.id].filter((x): x is string => Boolean(x));
    if (ids.length >= 2) {
      setCompareSeqIds(ids);
    } else if (selectedSequence) {
      // Fallback: compare active + next sequence in Window 1
      const allA = groups.flatMap((g) => g.sequences);
      const idx = allA.findIndex((s) => s.id === selectedSequence.id);
      const next = allA[(idx + 1) % allA.length];
      if (next && next.id !== selectedSequence.id) {
        setCompareSeqIds([selectedSequence.id, next.id]);
      } else {
        showToast('Select at least 2 sequences (Ctrl+Click) to compare side-by-side.');
      }
    }
  };

  return (
    <div
      className={`flex-1 min-h-0 w-full flex flex-col bg-[var(--c-0d0f13)] text-[var(--c-e6eaf2)] overflow-hidden select-none vfx-shell-root ${
        lightTheme ? 'vfx-light-theme' : ''
      }`}
    >
      <input
        ref={rootDirInputRef}
        type="file"
        multiple
        webkitdirectory=""
        onChange={handleRootDirInputChange}
        className="hidden"
      />
      <input
        ref={addFilesInputRef}
        type="file"
        multiple
        accept=".png,.webp,.jpg,.jpeg,.gif,.mp4,.webm,image/*,video/mp4,video/webm"
        onChange={handleAddFilesInputChange}
        className="hidden"
      />

      {/* Top Header Bar */}
      <header className="shrink-0 h-[52px] px-3.5 flex items-center justify-between gap-2.5 border-b border-[var(--c-1f242e)] bg-[var(--c-101217)]">
        <div className="flex items-center gap-2.5 min-w-0 shrink-0">
          <button
            type="button"
            onClick={() => setIsSidebarOpen((v) => !v)}
            title={isSidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
            aria-label="Toggle sidebar"
            className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors shrink-0 ${
              isSidebarOpen
                ? 'text-[var(--c-c8d0df)] hover:bg-[var(--c-1a1f29)]'
                : 'bg-[var(--c-1d222d)] text-[var(--c-3b82f6)]'
            }`}
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          {/* Open Recent & Default Folder Menu (moved to left side) */}
          <div ref={recentMenuRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setIsRecentMenuOpen((v) => !v)}
              title="Open recent folders & configure Default startup folder"
              aria-expanded={isRecentMenuOpen}
              className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                isRecentMenuOpen
                  ? 'bg-[var(--c-1d3557)] border-[var(--c-3b82f6)] text-[var(--c-bfdbfe)]'
                  : 'bg-[var(--c-161a22)] border-[var(--c-252b37)] text-[var(--c-d8dfec)] hover:bg-[var(--c-1d222d)] hover:border-[var(--c-343c4d)]'
              }`}
            >
              <History className="w-3.5 h-3.5 text-[var(--c-60a5fa)]" />
              <span>Recent</span>
              <ChevronDown className="w-3 h-3 text-[var(--c-7e8799)]" />
            </button>

            {isRecentMenuOpen && (
              <div className="absolute left-0 mt-1.5 w-80 rounded-lg bg-[var(--c-14171f)] border border-[var(--c-252b37)] shadow-2xl z-50 overflow-hidden">
                <div className="px-3 py-2 border-b border-[var(--c-1f242e)] flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--c-8b95a7)]">
                    Open Recent &amp; Default
                  </span>
                  {recentFolders.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearRecent}
                      className="text-[11px] text-[var(--c-7e8799)] hover:text-[var(--c-f87171)] transition-colors"
                    >
                      Clear History
                    </button>
                  )}
                </div>

                <div className="p-2 border-b border-[var(--c-1f242e)] space-y-1 bg-[var(--c-101217)]/60">
                  {isLiveDiskMode && (
                    <button
                      type="button"
                      onClick={handleSetCurrentAsDefault}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-[var(--c-e6eaf2)] hover:bg-[var(--c-1d222d)] transition-colors text-left"
                    >
                      <Pin className="w-3.5 h-3.5 text-[var(--c-3b82f6)] shrink-0" />
                      <span className="truncate">
                        Set &ldquo;{rootName}&rdquo; as Default Folder
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setIsRecentMenuOpen(false);
                      void handleOpenRootFolderForPane('A', true);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-1d222d)] transition-colors text-left"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[var(--c-60a5fa)] shrink-0" />
                    <span>Choose New Default Folder...</span>
                  </button>
                </div>

                <div className="max-h-64 overflow-y-auto p-1.5 space-y-0.5">
                  {recentFolders.length === 0 ? (
                    <div className="px-3 py-5 text-center text-xs text-[var(--c-6b7280)]">
                      No recently opened folders yet.
                      <div className="mt-1 text-[11px] text-[var(--c-555d6e)]">
                        Open a folder via Connect / Import Root to save it automatically.
                      </div>
                    </div>
                  ) : (
                    recentFolders.map((rec) => (
                      <div
                        key={rec.id}
                        className="group flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-md hover:bg-[var(--c-1a1f2b)] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => void handleOpenRecentEntry(rec, 'A')}
                          className="flex-1 min-w-0 flex items-center gap-2 text-left"
                          title={`Reopen folder ${rec.name}`}
                        >
                          <Star
                            className={`w-3.5 h-3.5 shrink-0 ${
                              rec.isDefault
                                ? 'text-[var(--c-fbbf24)] fill-[var(--c-fbbf24)]'
                                : 'text-[var(--c-555d6e)]'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-medium text-[var(--c-e6eaf2)] truncate">
                                {rec.name}
                              </span>
                              {rec.isDefault && (
                                <span className="text-[10px] font-mono text-[var(--c-fcd34d)] shrink-0">
                                  DEFAULT
                                </span>
                              )}
                            </div>
                            {typeof rec.totalSequences === 'number' && (
                              <div className="text-[10px] font-mono text-[var(--c-6b7280)]">
                                {rec.totalSequences} fx
                              </div>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-0.5 shrink-0">
                          {isDualWindow && (
                            <button
                              type="button"
                              onClick={() => void handleOpenRecentEntry(rec, 'B')}
                              title="Open in Window 2"
                              className="px-1.5 h-6 rounded text-[10px] font-mono text-[var(--c-8b95a7)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-252b37)]"
                            >
                              W2
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleToggleDefaultRecent(rec)}
                            title={
                              rec.isDefault
                                ? 'Unpin as default folder'
                                : 'Pin as default startup folder'
                            }
                            aria-label="Pin as default folder"
                            className={`p-1 rounded transition-colors ${
                              rec.isDefault
                                ? 'text-[var(--c-fbbf24)] hover:bg-[var(--c-252b37)]'
                                : 'text-[var(--c-6b7280)] hover:text-[var(--c-fcd34d)] hover:bg-[var(--c-252b37)]'
                            }`}
                          >
                            <Pin className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRemoveRecentEntry(rec.id)}
                            title="Remove from recent list"
                            aria-label="Remove from recent list"
                            className="p-1 rounded text-[var(--c-6b7280)] hover:text-[var(--c-f87171)] hover:bg-[var(--c-252b37)] opacity-0 group-hover:opacity-100 transition-opacity"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="w-7 h-7 rounded-md bg-[var(--c-3b82f6)] flex items-center justify-center text-white shrink-0">
            <Layers className="w-4 h-4" />
          </div>

          <span className="text-[14px] font-semibold tracking-tight text-[var(--c-f3f6fc)] whitespace-nowrap shrink-0">
            VFX Sequence
          </span>

          <div className="hidden sm:flex items-center gap-1.5 text-xs text-[var(--c-6b7280)] font-mono tabular-nums truncate max-w-[230px]">
            <span>/</span>
            <span className="truncate font-sans text-[var(--c-9ba3b4)]">{rootName}</span>
            <span>·</span>
            <span className="whitespace-nowrap">{totalSequences} fx</span>
            <span>·</span>
            <span className="font-sans whitespace-nowrap text-[var(--c-7e8799)]">
              {isLiveDiskMode ? 'Live Sync' : groups.length > 0 ? 'Saved' : 'Empty'}
            </span>
          </div>
        </div>

        {/* Center Controls */}
        <div className="flex items-center gap-2 min-w-0">
          <div className="relative w-40 md:w-52 lg:w-64">
            <Search className="w-3.5 h-3.5 text-[var(--c-6b7280)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter FX, tag, note..."
              aria-label="Filter VFX sequence"
              className="w-full h-8 pl-8 pr-7 rounded-md bg-[var(--c-14171f)] border border-[var(--c-232834)] text-xs text-[var(--c-e6eaf2)] placeholder:text-[var(--c-6b7280)] focus:outline-none focus:border-[var(--c-3b82f6)] transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--c-6b7280)] hover:text-[var(--c-e6eaf2)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* 2 Windows Split Mode Toggle */}
          <button
            type="button"
            onClick={() => setIsDualWindow((v) => !v)}
            title="Open 2 side-by-side folder panes for cross-window VFX drag & drop"
            className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              isDualWindow
                ? 'bg-[var(--c-1d3557)] border-[var(--c-3b82f6)] text-[var(--c-bfdbfe)]'
                : 'bg-[var(--c-14171f)] border-[var(--c-232834)] text-[var(--c-9ba3b4)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-1d222d)]'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            2 Windows
          </button>

          {/* Hover Preview Toggle */}
          <button
            type="button"
            onClick={() => setHoverPreviewEnabled((v) => !v)}
            title="Toggle lightweight animation preview when hovering thumbnails"
            className={`hidden xl:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              hoverPreviewEnabled
                ? 'bg-[var(--c-172133)] border-[var(--c-2c4875)] text-[var(--c-93c5fd)]'
                : 'bg-[var(--c-14171f)] border-[var(--c-232834)] text-[var(--c-7e8799)] hover:text-[var(--c-d0d7e3)]'
            }`}
          >
            <Play className="w-3 h-3" />
            Hover
          </button>
        </div>

        {/* Right Primary Actions */}
        <div className="flex items-center gap-2 shrink-0">
          {isLiveDiskMode && (
            <button
              type="button"
              onClick={handleRefreshLiveDisk}
              title="Resync changes from disk folder"
              aria-label="Resync from disk"
              className="w-8 h-8 rounded-md bg-[var(--c-14171f)] border border-[var(--c-232834)] flex items-center justify-center text-[var(--c-8b95a7)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-1d222d)] transition-colors shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Theme Toggle (Dark / Light) */}
          <button
            type="button"
            onClick={() => setLightTheme((v) => !v)}
            title={lightTheme ? 'Switch to Dark Studio Theme' : 'Switch to Light Theme'}
            aria-label="Toggle Light/Dark theme"
            className="w-8 h-8 rounded-md bg-[var(--c-14171f)] border border-[var(--c-232834)] flex items-center justify-center text-[var(--c-8b95a7)] hover:text-[var(--ink-hi)] hover:bg-[var(--c-1d222d)] transition-colors shrink-0"
          >
            {lightTheme ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
          </button>
        </div>
      </header>

      {/* Default Folder 1-Click Reconnect Bar */}
      {pendingDefaultFolder && (
        <div className="shrink-0 px-4 py-2 bg-[var(--c-131c2e)] border-b border-[var(--c-243b63)] flex items-center justify-between gap-3 text-xs text-[var(--c-dbeafe)]">
          <div className="flex items-center gap-2 min-w-0">
            <Star className="w-3.5 h-3.5 text-[var(--c-fbbf24)] fill-[var(--c-fbbf24)] shrink-0" />
            <span className="truncate">
              Default folder <strong className="text-[var(--ink-hi)]">{pendingDefaultFolder.name}</strong> is
              ready — click to reopen immediately without browsing.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleOpenRecentEntry(pendingDefaultFolder, 'A')}
              className="h-7 px-3 rounded-md bg-[var(--c-3b82f6)] hover:bg-[var(--c-2563eb)] text-xs font-semibold text-white transition-colors whitespace-nowrap"
            >
              Open Default Folder
            </button>
            <button
              type="button"
              onClick={() => setPendingDefaultFolder(null)}
              aria-label="Dismiss"
              className="p-1 rounded text-[var(--c-93c5fd)] hover:text-[var(--ink-hi)] hover:bg-[rgba(var(--ov),0.1)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Slim Notification Banner */}
      {statusBanner && (
        <div className="shrink-0 px-4 py-1.5 bg-[var(--c-121926)] border-b border-[var(--c-1e2e4a)] flex items-center justify-between gap-3 text-xs text-[var(--c-bfdbfe)]">
          <span className="truncate">{statusBanner}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            aria-label="Close notification"
            className="p-0.5 rounded text-[var(--c-93c5fd)] hover:text-[var(--ink-hi)] hover:bg-[rgba(var(--ov),0.1)] shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Workspace: Sidebar + Explorer 1 (+ optional Explorer 2) + Preview */}
      <main className="flex-1 min-h-0 flex overflow-hidden">
        {isSidebarOpen && (
          <SidebarPanel
            paneId="A"
            groups={groups}
            totalSequences={totalSequences}
            favoritesCount={favoritesCount}
            overBudgetCount={0}
            libraryFilter={libraryFilter}
            activeFolderPath={activeFolderPath}
            advancedFilter={advancedFilter}
            collections={collections}
            allTags={allTags}
            onChangeAdvancedFilter={(patch) =>
              setAdvancedFilter((prev) => ({ ...prev, ...patch }))
            }
            onCreateCollection={handleCreateCollection}
            onSelectFilter={handleSelectFilter}
            onCreateFolder={() => setCreateFolderPane('A')}
            onRenameFolder={(folderPath, newName) => void handleRenameFolder('A', folderPath, newName)}
            onDeleteFolder={(folder) => setDeletingFolder(folder)}
            onOpenRootFolder={() => handleOpenRootFolderForPane('A')}
            crossDragAction={crossDragAction}
            onDropInternalToFolder={handleDropSequenceToFolder}
            onDropCrossWindowToFolder={(tid, pane, fp) =>
              void handleDropCrossWindowToFolder(tid, pane, fp)
            }
            onDropExternalToFolder={handleDropExternalA}
          />
        )}

        {/* Explorer Pane A (Window 1) */}
        <ExplorerPanel
          paneId="A"
          rootName={rootName}
          groups={visibleGroupsA}
          activeFolderPath={activeFolderPath}
          onSetActiveFolder={setActiveFolderPath}
          selectedSequenceId={selectedRef?.pane === 'A' ? selectedRef.id : null}
          multiSelectedIds={multiSelectedIds}
          onChangeMultiSelectedIds={setMultiSelectedIds}
          onOpenBatchModal={(ids) => setBatchSeqIds(ids)}
          onOpenMultiCompare={(ids) => setCompareSeqIds(ids)}
          favoriteIds={favoriteIds}
          onToggleFavorite={toggleFavorite}
          metaMap={metaMap}
          budgetConfig={budgetConfig}
          advancedFilter={advancedFilter}
          searchQuery={searchQuery}
          columns={isDualWindow ? 2 : columns}
          thumbFrameMode={thumbFrameMode}
          hoverPreviewEnabled={hoverPreviewEnabled}
          cacheVersion={cacheVersion}
          crossDragAction={crossDragAction}
          onSelectSequence={handleSelectSeqA}
          onAddFilesToFolder={handleAddFilesA}
          onRenameSequence={handleRenameA}
          onRenameSequenceInline={(seq, newName) => void handleRenameSequenceDirect('A', seq, newName)}
          onRenameFolder={(folderPath, newName) => void handleRenameFolder('A', folderPath, newName)}
          onDeleteSequence={handleDeleteA}
          onDropSequenceToFolder={handleDropSequenceToFolder}
          onDropCrossWindowToFolder={(tid, pane, fp) =>
            void handleDropCrossWindowToFolder(tid, pane, fp)
          }
          onDropExternalToFolder={handleDropExternalA}
          isFavoritesView={libraryFilter.type === 'favorites'}
          onChangeColumns={setColumns}
          onChangeThumbFrameMode={setThumbFrameMode}
        />

        {/* Explorer Pane B (Window 2 — Cross-Window Drag & Drop + Sync Compare) */}
        {isDualWindow && (
          <div className="flex-1 min-w-0 h-full flex flex-col border-l border-[var(--c-1f242e)] bg-[var(--c-0d0f13)]">
            <div className="shrink-0 h-10 px-3 bg-[var(--c-101217)] border-b border-[var(--c-1f242e)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[10px] font-mono font-semibold text-[var(--c-93c5fd)] shrink-0">
                  WIN 2
                </span>
                <span className="text-xs font-semibold text-[var(--c-e6eaf2)] truncate">{rootNameB}</span>
                {isLiveDiskModeB && (
                  <span className="text-[10px] font-mono text-[var(--c-34d399)] shrink-0">Live</span>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleOpenDualSyncCompare}
                  title="Compare Window 1 & Window 2 selected FX side-by-side with synced playback"
                  className="inline-flex items-center gap-1 h-6 px-2 rounded bg-[var(--c-1d3557)] border border-[var(--c-3b82f6)]/60 text-[11px] font-medium text-[var(--c-dbeafe)] hover:bg-[var(--c-254570)]"
                >
                  <Columns2 className="w-3 h-3" />
                  Sync Compare
                </button>

                <div className="flex items-center p-0.5 rounded bg-[var(--c-14171f)] border border-[var(--c-232834)]">
                  {(['copy', 'move'] as const).map((act) => (
                    <button
                      key={act}
                      type="button"
                      onClick={() => setCrossDragAction(act)}
                      className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
                        crossDragAction === act
                          ? 'bg-[var(--c-252b37)] text-[var(--ink-hi)]'
                          : 'text-[var(--c-7e8799)] hover:text-[var(--ink-hi)]'
                      }`}
                    >
                      {act === 'copy' ? 'Copy' : 'Move'}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setCreateFolderPane('B')}
                  title="Create new folder in Window 2"
                  className="inline-flex items-center gap-1 h-6 px-2 rounded bg-[var(--c-161a22)] border border-[var(--c-252b37)] text-[11px] text-[var(--c-c8d0df)] hover:text-[var(--ink-hi)]"
                >
                  <Plus className="w-3 h-3" />
                  New
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenRootFolderForPane('B')}
                  className="inline-flex items-center gap-1 h-6 px-2 rounded bg-[var(--c-3b82f6)] hover:bg-[var(--c-2563eb)] text-[11px] font-semibold text-white"
                >
                  <FolderPlus className="w-3 h-3" />
                  Open Folder 2
                </button>
              </div>
            </div>

            <ExplorerPanel
              paneId="B"
              rootName={rootNameB}
              groups={groupsB}
              activeFolderPath={activeFolderPathB}
              onSetActiveFolder={setActiveFolderPathB}
              selectedSequenceId={selectedRef?.pane === 'B' ? selectedRef.id : null}
              multiSelectedIds={new Set()}
              onChangeMultiSelectedIds={() => {}}
              onOpenBatchModal={(ids) => setBatchSeqIds(ids)}
              onOpenMultiCompare={(ids) => setCompareSeqIds(ids)}
              favoriteIds={favoriteIds}
              onToggleFavorite={toggleFavorite}
              metaMap={metaMap}
              budgetConfig={budgetConfig}
              advancedFilter={DEFAULT_ADV_FILTER}
              searchQuery={searchQuery}
              columns={2}
              thumbFrameMode={thumbFrameMode}
              hoverPreviewEnabled={hoverPreviewEnabled}
              cacheVersion={cacheVersion}
              crossDragAction={crossDragAction}
              onSelectSequence={handleSelectSeqB}
              onAddFilesToFolder={handleAddFilesB}
              onRenameSequence={handleRenameB}
              onRenameSequenceInline={(seq, newName) => void handleRenameSequenceDirect('B', seq, newName)}
              onRenameFolder={(folderPath, newName) => void handleRenameFolder('B', folderPath, newName)}
              onDeleteSequence={handleDeleteB}
              onDropSequenceToFolder={handleDropSequenceToFolder}
              onDropCrossWindowToFolder={(tid, pane, fp) =>
                void handleDropCrossWindowToFolder(tid, pane, fp)
              }
              onDropExternalToFolder={handleDropExternalB}
              isFavoritesView={false}
            />
          </div>
        )}

        {/* Vertical Resize Handle */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize Preview width"
          onMouseDown={() => {
            isResizingRef.current = true;
            document.body.style.cursor = 'col-resize';
          }}
          className="hidden md:flex w-1 shrink-0 cursor-col-resize bg-[var(--c-0d0f13)] hover:bg-[var(--c-3b82f6)]/60 transition-colors"
        />

        {/* Right Preview & Spine Tools Inspector */}
        <div
          style={{ width: `${previewWidth}px` }}
          className="hidden md:block shrink-0 h-full min-h-0"
        >
          <PreviewPanel
            isActive={isActive}
            sequence={selectedSequence}
            cacheVersion={cacheVersion}
            thumbCache={thumbnailCache}
            hasLiveFsHandle={Boolean(getPaneLiveCtx(activePane))}
            sequenceMeta={selectedSequence ? metaMap[selectedSequence.id] : undefined}
            availableCollections={collections}
            savedPresets={savedPresets}
            onUpdateMeta={handleUpdateMeta}
            onSavePreset={handleSavePreset}
            onDeletePreset={handleDeletePreset}
            onFocusFolder={handleFocusFolder}
            onRequestOverwrite={(seq, renderFrames, targetSize, summary) =>
              setOverwriteFlow({ paneId: activePane, seq, renderFrames, targetSize, summary })
            }
            onCreateNewFromSequence={(sourceSeq, renderFrames, targetSize) =>
              setCreateNewFlow({ paneId: activePane, sourceSeq, renderFrames, targetSize })
            }
            onRenameSequenceInline={(seq, newName) =>
              void handleRenameSequenceDirect(activePane, seq, newName)
            }
          />
        </div>
      </main>

      {/* Bottom Status Bar */}
      <footer className="shrink-0 h-9 px-4 border-t border-[var(--c-1f242e)] bg-[var(--c-101217)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[11px] text-[var(--c-7e8799)] font-mono tabular-nums truncate">
          <span className="truncate font-sans text-[var(--c-9ba3b4)]">{rootName}</span>
          <span aria-hidden="true">·</span>
          <span>{groups.length} folders</span>
          <span aria-hidden="true">·</span>
          <span>{totalSequences} fx</span>
          <span className="hidden lg:inline text-[var(--c-555d6e)]">
            · Shortcuts: Space, ←/→, J/K/L, O (Onion), B (Alpha Box), P (Pixels), \ (Before/After), Ctrl+Z
          </span>
        </div>
      </footer>

      {/* Modals */}
      <MultiCompareModal
        isOpen={compareSeqIds !== null && compareSequences.length > 0}
        sequences={compareSequences}
        onRemoveSequence={(id) =>
          setCompareSeqIds((prev) => {
            if (!prev) return null;
            const next = prev.filter((x) => x !== id);
            return next.length > 0 ? next : null;
          })
        }
        onClose={() => setCompareSeqIds(null)}
      />

      <BatchModal
        isOpen={batchSeqIds !== null && batchSequences.length > 0}
        sequences={batchSequences}
        hasLiveFsHandle={Boolean(liveDiskARef.current)}
        collections={collections}
        isRunning={isBatchRunning}
        progress={batchProgress}
        onRunBatch={handleRunBatch}
        onClose={() => setBatchSeqIds(null)}
      />

      <OverwriteConfirmModal
        isOpen={overwriteFlow !== null}
        summary={overwriteFlow?.summary ?? null}
        onCancel={() => setOverwriteFlow(null)}
        onConfirm={() => void handleConfirmOverwrite()}
      />

      <ConflictRenameModal
        isOpen={conflictFlow !== null}
        title={
          conflictFlow?.mode === 'import'
            ? 'Sequence Name Conflict on Import'
            : 'Sequence Name Conflict on Move'
        }
        targetFolderName={conflictFlow?.targetFolderName ?? ''}
        existingNamesInTarget={
          conflictFlow
            ? getExistingNamesInFolder(conflictFlow.targetPane, conflictFlow.targetFolderPath)
            : new Set()
        }
        items={conflictFlow?.conflicts ?? []}
        onCancel={() => setConflictFlow(null)}
        onConfirm={handleConfirmConflicts}
      />

      <TextInputModal
        isOpen={createFolderPane !== null}
        title="Create New VFX Folder"
        description={`A new subfolder will be created inside ${
          createFolderPane === 'B' ? rootNameB : rootName
        }`}
        label="Folder name"
        initialValue=""
        confirmLabel="Create Folder"
        icon="folder"
        validate={(val) =>
          getPaneGroups(createFolderPane || 'A').some(
            (g) => g.path.toLowerCase() === val.toLowerCase()
          )
            ? 'This folder already exists'
            : null
        }
        onCancel={() => setCreateFolderPane(null)}
        onConfirm={handleCreateFolderConfirm}
      />

      <TextInputModal
        isOpen={renamingTarget !== null}
        title="Rename Sequence"
        description={
          renamingTarget
            ? `Automatically rename all ${renamingTarget.seq.frames.length} frame files in ${renamingTarget.seq.groupName}`
            : ''
        }
        label="New sequence name"
        initialValue={renamingTarget?.seq.name ?? ''}
        confirmLabel="Save Name"
        icon="rename"
        validate={(val) => {
          if (!renamingTarget) return null;
          if (val.toLowerCase() === renamingTarget.seq.name.toLowerCase()) return null;
          const existing = getExistingNamesInFolder(
            renamingTarget.pane,
            renamingTarget.seq.folderPath
          );
          const hasDup = Array.from(existing).some((n) => n.toLowerCase() === val.toLowerCase());
          return hasDup ? `Name "${val}" already exists in this folder` : null;
        }}
        onCancel={() => setRenamingTarget(null)}
        onConfirm={handleRenameSequenceConfirm}
      />

      <TextInputModal
        isOpen={createNewFlow !== null}
        title="Save as New FX in Current Folder"
        description={
          createNewFlow
            ? `Create a new PNG sequence in ${createNewFlow.sourceSeq.groupName} (${createNewFlow.targetSize.width}×${createNewFlow.targetSize.height}px)`
            : ''
        }
        label="New sequence name"
        initialValue={
          createNewFlow
            ? suggestUniqueSequenceName(
                `${createNewFlow.sourceSeq.name}_edit`,
                getExistingNamesInFolder(createNewFlow.paneId, createNewFlow.sourceSeq.folderPath)
              )
            : ''
        }
        confirmLabel="Save as New"
        icon="rename"
        validate={(val) => {
          if (!createNewFlow) return null;
          const existing = getExistingNamesInFolder(
            createNewFlow.paneId,
            createNewFlow.sourceSeq.folderPath
          );
          const hasDup = Array.from(existing).some((n) => n.toLowerCase() === val.toLowerCase());
          return hasDup ? `Name "${val}" already exists in this folder` : null;
        }}
        onCancel={() => setCreateNewFlow(null)}
        onConfirm={handleCreateNewSequenceConfirm}
      />

      <ConfirmModal
        isOpen={deletingTarget !== null}
        title="Delete Sequence"
        message={
          deletingTarget
            ? `Delete "${deletingTarget.seq.name}" (${deletingTarget.seq.frames.length} image files) from ${deletingTarget.seq.groupName}? Original files will be backed up to .vfx_backup/ if connected to disk.`
            : ''
        }
        confirmLabel="Delete Sequence"
        destructive
        onCancel={() => setDeletingTarget(null)}
        onConfirm={handleDeleteSequenceConfirm}
      />

      <ConfirmModal
        isOpen={deletingFolder !== null}
        title="Delete VFX Folder"
        message={
          deletingFolder
            ? `Are you sure you want to delete folder "${deletingFolder.name}" and all ${deletingFolder.sequences.length} FX sequences inside?`
            : ''
        }
        confirmLabel="Delete Folder"
        destructive
        onCancel={() => setDeletingFolder(null)}
        onConfirm={handleDeleteFolderConfirm}
      />
    </div>
  );
}
