import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  Download,
  ExternalLink,
  Film,
  FolderOpen,
  History,
  Loader2,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Pencil,
  Pin,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  Upload,
  X,
  MoreHorizontal,
  File as FileIcon,
} from 'lucide-react';
import {
  FolderExplorerSidebar,
  SPINESTAGE_DRAG_BUNDLE_MIME,
  SPINESTAGE_DRAG_NODE_MIME,
} from './components/FolderExplorerSidebar';
import { BatchExportModal } from './components/BatchExportModal';
import { SpineStageCanvas, type SpineStageHandle } from './components/SpineStageCanvas';
import AnimationLibraryApp from './library/AnimationLibraryApp';
import { RenderQueuePanel } from './library/RenderQueuePanel';
import { getSourceModified, readAssetThumbs, resolveFolderHandle } from './library/thumbFs';
import { preferredSkin, readSkeletonInfo } from './library/skeletonInfo';
import { getBundleKey, makeMarkKey, type RenderMark } from './library/types';
import {
  generateThumbnailsSequentially,
  renderBundleThumbnail,
} from './engine/thumbnailGenerator';
import type {
  BackgroundMode,
  BundleThumbnailInfo,
  DebugOverlayOptions,
  PmaMode,
  RenderTransformOptions,
  SpineAnimationInfo,
  SpineBundleFiles,
  SpineVersionTag,
  StageCameraFrame,
  WorkspaceFolderNode,
} from './types/spine';
import {
  createEmptyWorkspaceTree,
  extractFilesFromDataTransfer,
  parseSpineFilesInput,
} from './utils/spineFileLoader';
import { StudioSlider } from './components/StudioSlider';
import {
  createFolderInTree,
  deleteNodeFromTree,
  mergeIncomingTreeIntoFolder,
  moveNodeInTree,
  renameFilesBatchInTree,
  renameNodeInTree,
} from './utils/workspaceTreeOps';
import {
  buildSnapshotEntries,
  clearDefaultFolderRecord,
  filesFromSnapshot,
  loadDefaultFolderRecord,
  pickDirectoryHandle,
  queryHandleReadPermission,
  requestHandleReadPermission,
  saveDefaultFolderFromHandle,
  saveDefaultFolderSnapshot,
  scanDirectoryHandleToFiles,
  supportsDirectoryPicker,
  type DefaultFolderRecord,
} from './utils/defaultFolderStore';
import {
  clearSpineRecentFolders,
  listSpineRecentFolders,
  removeSpineRecentFolder,
  saveSpineRecentFolder,
  setSpineDefaultRecentFolder,
  type SpineRecentFolderRecord,
} from './utils/recentFoldersStore';
import {
  consumeCrossWindowDragFiles,
  getForeignCrossWindowDrag,
  getForeignTransferIdFromDrop,
  SPINESTAGE_XWIN_DRAG_MIME,
} from './utils/crossWindowTransfer';

type MainAppTab = 'spine' | 'library';

const RENDER_MARKS_STORAGE_KEY = 'spinestage_render_marks_v1';

function transportBtn(active: boolean): React.CSSProperties {
  return {
    display: 'flex',
    padding: 7,
    borderRadius: 8,
    cursor: 'pointer',
    background: active ? 'rgba(249,115,22,.15)' : '#171B24',
    border: active ? '1px solid rgba(249,115,22,.5)' : '1px solid rgba(255,255,255,.12)',
    color: active ? '#FED7AA' : '#E2E8F0',
  };
}

export default function App() {
  const [mainApp, setMainApp] = useState<MainAppTab>(() => {
    if (typeof window !== 'undefined') {
      const tab = new URLSearchParams(window.location.search).get('tab');
      if (tab === 'library') return 'library';
    }
    return 'spine';
  });
  const [bundles, setBundles] = useState<SpineBundleFiles[]>([]);
  const [workspaceTree, setWorkspaceTree] = useState<WorkspaceFolderNode>(() =>
    createEmptyWorkspaceTree()
  );
  const [explorerOpen, setExplorerOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [activeBundleId, setActiveBundleId] = useState<string>('');
  const [thumbnails, setThumbnails] = useState<Record<string, BundleThumbnailInfo>>({});
  const [isGeneratingThumbnails, setIsGeneratingThumbnails] = useState(false);

  const activeBundle = useMemo(
    () => bundles.find((b) => b.id === activeBundleId) || bundles[0] || null,
    [bundles, activeBundleId]
  );

  // Loaded metadata from active runtime
  const [animations, setAnimations] = useState<SpineAnimationInfo[]>([]);
  const [skins, setSkins] = useState<string[]>([]);
  const [bonesCount, setBonesCount] = useState(0);
  const [slotsCount, setSlotsCount] = useState(0);
  const [spineVersion, setSpineVersion] = useState('');
  const [activeRuntimeVersion, setActiveRuntimeVersion] = useState('4.3');
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [uploadWarnings, setUploadWarnings] = useState<string[]>([]);

  // Playback state
  const [activeAnimation, setActiveAnimation] = useState<string>('');
  const [activeSkin, setActiveSkin] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [mixDuration, setMixDuration] = useState(0.2);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [animSearch, setAnimSearch] = useState('');

  // Animations ticked to be rendered as library thumbnails (kept across sessions)
  const [queueCollapsed, setQueueCollapsed] = useState(
    () => localStorage.getItem('spinestage_queue_collapsed') === '1'
  );
  useEffect(() => {
    localStorage.setItem('spinestage_queue_collapsed', queueCollapsed ? '1' : '0');
  }, [queueCollapsed]);
  /** Bumped after a thumbnail render so the animation status dots re-read `_thumbs`. */
  const [thumbRefresh, setThumbRefresh] = useState(0);
  const [zoomPct, setZoomPct] = useState(100);
  const [moreOpen, setMoreOpen] = useState(false);
  const [renderMarks, setRenderMarks] = useState<RenderMark[]>(() => {
    try {
      const raw = localStorage.getItem(RENDER_MARKS_STORAGE_KEY);
      const parsed = raw ? (JSON.parse(raw) as RenderMark[]) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(RENDER_MARKS_STORAGE_KEY, JSON.stringify(renderMarks));
    } catch {
      // storage unavailable
    }
  }, [renderMarks]);

  // Inspector state
  const [versionPref, setVersionPref] = useState<SpineVersionTag>('auto');
  const [debugOptions, setDebugOptions] = useState<DebugOverlayOptions>({
    bones: false,
    regions: false,
    meshes: false,
    bounds: false,
    origin: false,
  });
  const [showGrid, setShowGrid] = useState(false);
  const [cameraFrame, setCameraFrame] = useState<StageCameraFrame>('off');
  const [setupPosePreview, setSetupPosePreview] = useState(false);
  const [timelineFps, setTimelineFps] = useState<12 | 24 | 30 | 60>(30);
  const [transformOptions, setTransformOptions] = useState<RenderTransformOptions>({
    pmaMode: 'auto',
    flipX: false,
    flipY: false,
    scale: 1,
    backgroundMode: 'dark',
    customBgColor: '#1e293b',
    customBgImageUrl: null,
    customBgImageFit: 'cover',
  });

  // Drag & drop + modals + exports
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchInitialSelected, setBatchInitialSelected] = useState<string[] | undefined>(
    undefined
  );
  const [windowsBuild, setWindowsBuild] = useState<{
    available: boolean;
    sizeBytes: number;
    chunkSize?: number;
    totalChunks?: number;
    preparing?: boolean;
    prepareError?: string | null;
    downloadUrl: string;
  } | null>(null);
  const [winDownloadPct, setWinDownloadPct] = useState<number | null>(null);
  const [isPreparingWinBuild, setIsPreparingWinBuild] = useState(false);
  const [readyZipUrl, setReadyZipUrl] = useState<string | null>(null);

  const isRunningInElectron = useMemo(
    () =>
      typeof window !== 'undefined' &&
      ((typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron')) ||
        window.location.protocol === 'file:'),
    []
  );

  useEffect(() => {
    if (isRunningInElectron) return;
    let cancelled = false;
    let timer: number | null = null;

    const pollStatus = async () => {
      try {
        const res = await fetch('/api/windows-build', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (cancelled) return;
        setWindowsBuild(data);
        if (data?.preparing) {
          setIsPreparingWinBuild(true);
          timer = window.setTimeout(() => void pollStatus(), 3000);
        } else {
          setIsPreparingWinBuild(false);
        }
      } catch {
        // ignore
      }
    };

    void pollStatus();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [isRunningInElectron]);

  useEffect(() => {
    return () => {
      if (readyZipUrl) URL.revokeObjectURL(readyZipUrl);
    };
  }, [readyZipUrl]);

  const downloadChunksAndSave = useCallback(
    async (totalChunks: number) => {
      setWinDownloadPct(0);
      setReadyZipUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      const parts: BlobPart[] = [];
      for (let i = 0; i < totalChunks; i += 1) {
        const res = await fetch(`/api/windows-build-chunk?index=${i}`, {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (!res.ok) {
          throw new Error(`Chunk ${i + 1}/${totalChunks} failed (HTTP ${res.status})`);
        }
        const buf = await res.arrayBuffer();
        parts.push(buf);
        setWinDownloadPct(Math.round(((i + 1) / totalChunks) * 100));
      }

      const zipBlob = new Blob(parts, { type: 'application/zip' });
      const blobUrl = URL.createObjectURL(zipBlob);
      setReadyZipUrl(blobUrl);

      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = 'SpineStage-Studio-win-x64.zip';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    },
    []
  );

  const handleDownloadWindowsBuild = useCallback(async () => {
    if (winDownloadPct !== null || isPreparingWinBuild) return;
    setLoadError(null);
    try {
      let current = windowsBuild;
      if (!current?.available) {
        const checkRes = await fetch('/api/windows-build', { cache: 'no-store' });
        if (checkRes.ok) {
          current = await checkRes.json();
          setWindowsBuild(current);
        }
      }

      if (!current?.available) {
        setIsPreparingWinBuild(true);
        const prepRes = await fetch('/api/windows-build-prepare', { cache: 'no-store' });
        if (!prepRes.ok) {
          throw new Error(`Unable to start Windows package build (HTTP ${prepRes.status})`);
        }

        // Poll until pack:win-folder finishes creating the .zip
        for (let attempt = 0; attempt < 120; attempt += 1) {
          await new Promise((r) => window.setTimeout(r, 2500));
          const pollRes = await fetch('/api/windows-build', { cache: 'no-store' });
          if (!pollRes.ok) continue;
          const pollData = await pollRes.json();
          setWindowsBuild(pollData);
          if (pollData.available) {
            current = pollData;
            break;
          }
          if (!pollData.preparing && pollData.prepareError) {
            throw new Error(pollData.prepareError);
          }
        }
        setIsPreparingWinBuild(false);
      }

      if (!current?.available) {
        throw new Error('Windows package build is still in progress or unavailable.');
      }

      await downloadChunksAndSave(current.totalChunks || 1);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download failed';
      setLoadError(`Could not download Windows package: ${msg}`);
    } finally {
      setIsPreparingWinBuild(false);
      setWinDownloadPct(null);
    }
  }, [windowsBuild, winDownloadPct, isPreparingWinBuild, downloadChunksAndSave]);

  const [defaultFolder, setDefaultFolder] = useState<DefaultFolderRecord | null>(null);
  const [defaultFolderNeedsSync, setDefaultFolderNeedsSync] = useState(false);
  const [recentFolders, setRecentFolders] = useState<SpineRecentFolderRecord[]>([]);
  const [isRecentMenuOpen, setIsRecentMenuOpen] = useState(false);
  const [currentRootHandle, setCurrentRootHandle] = useState<FileSystemDirectoryHandle | null>(
    null
  );
  const [currentRootName, setCurrentRootName] = useState<string>('');
  const [folderScanStatus, setFolderScanStatus] = useState<string | null>(null);

  const stageRef = useRef<SpineStageHandle>(null);
  const recentMenuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const defaultFolderInputRef = useRef<HTMLInputElement>(null);
  const missingTexInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);
  const onDemandThumbPendingRef = useRef<Set<string>>(new Set());
  const onDemandThumbRunningRef = useRef(false);
  const thumbnailsRef = useRef(thumbnails);
  thumbnailsRef.current = thumbnails;
  const bundlesRef = useRef(bundles);
  bundlesRef.current = bundles;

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

  // Generate crisp WebGL thumbnails in batched idle chunks (first 24 upfront; remaining on demand)
  useEffect(() => {
    if (bundles.length === 0) {
      setIsGeneratingThumbnails(false);
      return;
    }

    const existingIds = new Set(Object.keys(thumbnailsRef.current));
    const pending = bundles.filter((b) => !existingIds.has(b.id));
    if (pending.length === 0) {
      setIsGeneratingThumbnails(false);
      return;
    }

    let cancelled = false;
    setIsGeneratingThumbnails(true);

    generateThumbnailsSequentially(bundles, {
      priorityBundleId: activeBundle?.id,
      existingIds,
      maxAutoCount: 24,
      isCancelled: () => cancelled,
      onThumbnailsBatch: (batch) => {
        if (cancelled) return;
        setThumbnails((prev) => {
          const next = { ...prev };
          for (const info of batch) {
            next[info.bundleId] = info;
          }
          return next;
        });
      },
    }).finally(() => {
      if (!cancelled) {
        setIsGeneratingThumbnails(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [bundles]);

  // Lazy on-demand thumbnail generation when hovering or expanding folders in huge workspaces
  const handleEnsureThumbnails = useCallback((bundleIds: string[]) => {
    let added = false;
    for (const id of bundleIds) {
      if (!thumbnailsRef.current[id] && !onDemandThumbPendingRef.current.has(id)) {
        onDemandThumbPendingRef.current.add(id);
        added = true;
      }
    }
    if (!added || onDemandThumbRunningRef.current) return;

    onDemandThumbRunningRef.current = true;
    const drain = async () => {
      try {
        while (onDemandThumbPendingRef.current.size > 0) {
          const nextId = onDemandThumbPendingRef.current.values().next().value as string;
          onDemandThumbPendingRef.current.delete(nextId);
          if (thumbnailsRef.current[nextId]) continue;
          const bundle = bundlesRef.current.find((b) => b.id === nextId);
          if (!bundle) continue;
          try {
            const info = await renderBundleThumbnail(bundle);
            setThumbnails((prev) => (prev[nextId] ? prev : { ...prev, [nextId]: info }));
          } catch {
            setThumbnails((prev) =>
              prev[nextId]
                ? prev
                : {
                    ...prev,
                    [nextId]: {
                      bundleId: nextId,
                      dataUrl: '',
                      spineVersion: bundle.detectedVersion || '',
                      animationsCount: 0,
                      bonesCount: 0,
                      firstAnimation: '',
                      status: 'error',
                    },
                  }
            );
          }
          await new Promise((r) => setTimeout(r, 40));
        }
      } finally {
        onDemandThumbRunningRef.current = false;
      }
    };
    void drain();
  }, []);

  const handleSelectBundle = useCallback((bundleId: string) => {
    setActiveBundleId(bundleId);
    setVersionPref('auto');
    setActiveSkin(null);
    setActiveAnimation('');
    setLoadError(null);
    setSetupPosePreview(false);
    setIsPlaying(true);
  }, []);

  const handleIncomingFiles = useCallback(async (files: File[]) => {
    if (files.length === 0) return { skeletonCount: 0, totalFileCount: 0 };
    setLoadError(null);
    setUploadWarnings([]);
    setFolderScanStatus(`Indexing ${files.length.toLocaleString()} files...`);
    await new Promise((r) => setTimeout(r, 0));

    try {
      const { bundles: parsed, tree, warnings } = await parseSpineFilesInput(files);
      if (warnings.length > 0) {
        setUploadWarnings(warnings);
      }
      if (tree.totalFileCount > 0) {
        setWorkspaceTree(tree);
        setExplorerOpen(true);
      }
      if (parsed.length > 0) {
        onDemandThumbPendingRef.current.clear();
        setThumbnails({});
        setBundles(parsed);
        setActiveBundleId(parsed[0].id);
        setVersionPref('auto');
        setActiveSkin(null);
        setActiveAnimation('');
        setIsPlaying(true);
      }
      return { skeletonCount: parsed.length, totalFileCount: tree.totalFileCount };
    } finally {
      setFolderScanStatus(null);
    }
  }, []);

  const openDirectoryHandleAndLoad = useCallback(
    async (
      handle: FileSystemDirectoryHandle,
      options: { markAsDefault?: boolean } = {}
    ) => {
      setFolderScanStatus(`Scanning "${handle.name}"...`);
      const files = await scanDirectoryHandleToFiles(handle, (count) => {
        setFolderScanStatus(`Scanning "${handle.name}" (${count.toLocaleString()} files)...`);
      });
      const stats = await handleIncomingFiles(files);
      setCurrentRootHandle(handle);
      setCurrentRootName(handle.name);

      const updatedRecent = await saveSpineRecentFolder({
        name: handle.name,
        handle,
        totalSkeletons: stats.skeletonCount,
        totalFiles: stats.totalFileCount,
        markAsDefault: options.markAsDefault,
      });
      setRecentFolders(updatedRecent);

      if (options.markAsDefault) {
        // Defer snapshot persistence slightly so UI finishes painting immediately
        window.setTimeout(() => {
          void saveDefaultFolderFromHandle(handle, files).then((saved) => {
            setDefaultFolder(saved);
            setDefaultFolderNeedsSync(false);
          });
        }, 60);
      }
      return { files, stats };
    },
    [handleIncomingFiles]
  );

  // Auto-load saved Default Folder on startup (checks recent list + default store)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [recentList, record] = await Promise.all([
        listSpineRecentFolders(),
        loadDefaultFolderRecord(),
      ]);
      if (cancelled) return;
      setRecentFolders(recentList);

      const defaultRecent = recentList.find((r) => r.isDefault);
      const effectiveHandle = defaultRecent?.handle || record?.handle;
      const effectiveName = defaultRecent?.name || record?.folderName;
      const effectiveSnapshot = record?.snapshotFiles || defaultRecent?.snapshotFiles;

      if (record) {
        setDefaultFolder(record);
      } else if (defaultRecent) {
        setDefaultFolder({
          id: 'spine_default',
          folderName: defaultRecent.name,
          savedAt: defaultRecent.lastOpenedAt,
          handle: defaultRecent.handle,
          snapshotFiles: defaultRecent.snapshotFiles,
        });
      }

      if (effectiveHandle) {
        const perm = await queryHandleReadPermission(effectiveHandle);
        if (cancelled) return;
        if (perm === 'granted') {
          try {
            await openDirectoryHandleAndLoad(effectiveHandle, { markAsDefault: true });
            if (!cancelled) setDefaultFolderNeedsSync(false);
            return;
          } catch {
            // Fall through to cached snapshot if live read fails
          }
        }
      }

      if (effectiveSnapshot && effectiveSnapshot.length > 0) {
        const files = filesFromSnapshot(effectiveSnapshot);
        if (cancelled) return;
        if (files.length > 0) {
          await handleIncomingFiles(files);
          if (!cancelled) {
            if (effectiveName) setCurrentRootName(effectiveName);
            setDefaultFolderNeedsSync(Boolean(effectiveHandle));
          }
          return;
        }
      }

      if (effectiveHandle && !cancelled) {
        setDefaultFolderNeedsSync(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [handleIncomingFiles, openDirectoryHandleAndLoad]);

  // Test hook: `?testRoot=<path inside the origin private file system>` (Electron: `--test-root=<path>`)
  // opens that folder as if it was picked with "Open Folder". Used by tools/real_test.py; no effect otherwise.
  const testRootDone = useRef(false);
  useEffect(() => {
    const name = new URLSearchParams(window.location.search).get('testRoot');
    if (!name || testRootDone.current || !navigator.storage?.getDirectory) return;
    testRootDone.current = true;
    void (async () => {
      try {
        let dir = await navigator.storage.getDirectory();
        for (const part of name.split('/').filter(Boolean)) dir = await dir.getDirectoryHandle(part);
        await openDirectoryHandleAndLoad(dir);
      } catch (err) {
        console.error('testRoot failed', err);
      }
    })();
  }, [openDirectoryHandleAndLoad]);

  const handleOpenRootFolder = useCallback(async () => {
    if (supportsDirectoryPicker()) {
      try {
        const handle = await pickDirectoryHandle();
        await openDirectoryHandleAndLoad(handle);
        return;
      } catch (err) {
        const errName = err instanceof Error ? err.name : '';
        if (errName === 'AbortError') return;
        // Fall through to webkitdirectory input in embedded/cross-origin frames
      }
    }
    folderInputRef.current?.click();
  }, [openDirectoryHandleAndLoad]);

  const handleRootFolderInputPicked = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const firstRel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const rootName = firstRel.split('/')[0] || files[0].name || 'Folder';
      setCurrentRootHandle(null);
      setCurrentRootName(rootName);
      const stats = await handleIncomingFiles(files);
      const snap = buildSnapshotEntries(files, rootName);
      const updatedRecent = await saveSpineRecentFolder({
        name: rootName,
        snapshotFiles: snap.entries,
        totalSkeletons: stats.skeletonCount,
        totalFiles: stats.totalFileCount,
      });
      setRecentFolders(updatedRecent);
    },
    [handleIncomingFiles]
  );

  const handleOpenRecentEntry = useCallback(
    async (record: SpineRecentFolderRecord) => {
      setIsRecentMenuOpen(false);
      setLoadError(null);
      if (record.handle) {
        const granted = await requestHandleReadPermission(record.handle);
        if (!granted) {
          setLoadError(`Permission denied for folder "${record.name}".`);
          return;
        }
        try {
          await openDirectoryHandleAndLoad(record.handle);
          return;
        } catch {
          if (!record.snapshotFiles || record.snapshotFiles.length === 0) {
            setLoadError(`Could not open folder "${record.name}" (it may have been moved or renamed).`);
            return;
          }
        }
      }

      if (record.snapshotFiles && record.snapshotFiles.length > 0) {
        const files = filesFromSnapshot(record.snapshotFiles);
        setCurrentRootHandle(null);
        setCurrentRootName(record.name);
        const stats = await handleIncomingFiles(files);
        const updatedRecent = await saveSpineRecentFolder({
          name: record.name,
          snapshotFiles: record.snapshotFiles,
          totalSkeletons: stats.skeletonCount,
          totalFiles: stats.totalFileCount,
        });
        setRecentFolders(updatedRecent);
        return;
      }

      setLoadError(
        `Folder "${record.name}" is too large to cache offline without disk permission. Click "Open Root Folder" to re-select it.`
      );
    },
    [handleIncomingFiles, openDirectoryHandleAndLoad]
  );

  const handleChooseDefaultFolder = useCallback(async () => {
    if (supportsDirectoryPicker()) {
      try {
        const handle = await pickDirectoryHandle();
        await openDirectoryHandleAndLoad(handle, { markAsDefault: true });
        return;
      } catch (err) {
        const errName = err instanceof Error ? err.name : '';
        if (errName === 'AbortError') return;
        // Fall through to webkitdirectory input in embedded/cross-origin frames
      }
    }
    defaultFolderInputRef.current?.click();
  }, [openDirectoryHandleAndLoad]);

  const handleSetCurrentAsDefault = useCallback(async () => {
    setIsRecentMenuOpen(false);
    if (!currentRootHandle) {
      await handleChooseDefaultFolder();
      return;
    }
    const updated = await saveSpineRecentFolder({
      name: currentRootHandle.name,
      handle: currentRootHandle,
      totalSkeletons: bundles.length,
      totalFiles: workspaceTree.totalFileCount,
      markAsDefault: true,
    });
    setRecentFolders(updated);
    const saved = await saveDefaultFolderFromHandle(currentRootHandle, []);
    setDefaultFolder(saved);
    setDefaultFolderNeedsSync(false);
  }, [currentRootHandle, handleChooseDefaultFolder, bundles.length, workspaceTree.totalFileCount]);

  const handleToggleDefaultRecent = useCallback(
    async (record: SpineRecentFolderRecord) => {
      const nextId = record.isDefault ? null : record.id;
      const updated = await setSpineDefaultRecentFolder(nextId);
      setRecentFolders(updated);
      if (nextId === null) {
        await clearDefaultFolderRecord();
        setDefaultFolder(null);
        setDefaultFolderNeedsSync(false);
      } else {
        setDefaultFolder({
          id: 'spine_default',
          folderName: record.name,
          savedAt: Date.now(),
          handle: record.handle,
          snapshotFiles: record.snapshotFiles,
        });
        if (record.handle) {
          await saveDefaultFolderFromHandle(record.handle, []);
        } else if (record.snapshotFiles) {
          const files = filesFromSnapshot(record.snapshotFiles);
          await saveDefaultFolderSnapshot(record.name, files);
        }
      }
    },
    []
  );

  const handleRemoveRecentEntry = useCallback(async (id: string) => {
    const updated = await removeSpineRecentFolder(id);
    setRecentFolders(updated);
  }, []);

  const handleClearRecent = useCallback(async () => {
    const updated = await clearSpineRecentFolders();
    setRecentFolders(updated);
    setIsRecentMenuOpen(false);
  }, []);

  const handleDefaultFolderInputPicked = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const firstRel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const rootFolderName = firstRel.split('/')[0] || files[0].name || 'Default Folder';
      setCurrentRootHandle(null);
      setCurrentRootName(rootFolderName);
      const stats = await handleIncomingFiles(files);
      const saved = await saveDefaultFolderSnapshot(rootFolderName, files);
      setDefaultFolder(saved);
      setDefaultFolderNeedsSync(false);
      const snap = buildSnapshotEntries(files, rootFolderName);
      const updatedRecent = await saveSpineRecentFolder({
        name: rootFolderName,
        snapshotFiles: snap.entries,
        totalSkeletons: stats.skeletonCount,
        totalFiles: stats.totalFileCount,
        markAsDefault: true,
      });
      setRecentFolders(updatedRecent);
    },
    [handleIncomingFiles]
  );

  const handleReloadDefaultFolder = useCallback(async () => {
    const record = defaultFolder || (await loadDefaultFolderRecord());
    if (!record) {
      await handleChooseDefaultFolder();
      return;
    }

    if (record.handle) {
      const granted = await requestHandleReadPermission(record.handle);
      if (granted) {
        try {
          await openDirectoryHandleAndLoad(record.handle, { markAsDefault: true });
          return;
        } catch {
          // Fall back to snapshot below if live handle became stale
        }
      }
    }

    if (record.snapshotFiles && record.snapshotFiles.length > 0) {
      const files = filesFromSnapshot(record.snapshotFiles);
      await handleIncomingFiles(files);
      return;
    }

    await handleChooseDefaultFolder();
  }, [defaultFolder, handleChooseDefaultFolder, handleIncomingFiles, openDirectoryHandleAndLoad]);

  const handleClearDefaultFolder = useCallback(async () => {
    await clearDefaultFolderRecord();
    const updated = await setSpineDefaultRecentFolder(null);
    setRecentFolders(updated);
    setDefaultFolder(null);
    setDefaultFolderNeedsSync(false);
  }, []);

  const handleDropExternalFilesIntoFolder = useCallback(
    async (files: File[], targetFolderPath: string) => {
      if (files.length === 0) return;
      setLoadError(null);
      setUploadWarnings([]);

      const { bundles: parsed, tree: incomingTree, warnings } = await parseSpineFilesInput(files);
      if (warnings.length > 0) {
        setUploadWarnings(warnings);
      }

      if (incomingTree.totalFileCount > 0) {
        setWorkspaceTree((prev) =>
          mergeIncomingTreeIntoFolder(prev, targetFolderPath, incomingTree)
        );
        setExplorerOpen(true);
      }

      if (parsed.length > 0) {
        const adjusted = parsed.map((b) => {
          const nextSourcePath = targetFolderPath
            ? b.sourcePath
              ? `${targetFolderPath}/${b.sourcePath}`
              : `${targetFolderPath}/${b.skeletonFileName}`
            : b.sourcePath;
          const nextFolderPath = targetFolderPath
            ? b.folderPath
              ? `${targetFolderPath}/${b.folderPath}`
              : targetFolderPath
            : b.folderPath;
          return {
            ...b,
            sourcePath: nextSourcePath,
            folderPath: nextFolderPath,
          };
        });
        setBundles((prev) => [...prev, ...adjusted]);
        if (!activeBundleId) {
          setActiveBundleId(adjusted[0].id);
          setVersionPref('auto');
          setActiveSkin(null);
          setActiveAnimation('');
          setIsPlaying(true);
        }
      }
    },
    [activeBundleId]
  );

  const handleMoveNode = useCallback(
    (sourceType: 'folder' | 'file', sourcePath: string, targetFolderPath: string) => {
      const { tree, pathUpdates } = moveNodeInTree(
        workspaceTree,
        sourceType,
        sourcePath,
        targetFolderPath
      );
      setWorkspaceTree(tree);
      if (pathUpdates.size > 0) {
        setBundles((prevBundles) =>
          prevBundles.map((b) => {
            if (b.sourcePath && pathUpdates.has(b.sourcePath)) {
              const updatedPath = pathUpdates.get(b.sourcePath)!;
              const idx = updatedPath.lastIndexOf('/');
              return {
                ...b,
                sourcePath: updatedPath,
                folderPath: idx >= 0 ? updatedPath.slice(0, idx) : '',
              };
            }
            return b;
          })
        );
      }
    },
    [workspaceTree]
  );

  const handleRenameNode = useCallback(
    (targetType: 'folder' | 'file', targetPath: string, newName: string) => {
      const { tree, pathUpdates, renamedBundleId, newFileName } = renameNodeInTree(
        workspaceTree,
        targetType,
        targetPath,
        newName
      );
      setWorkspaceTree(tree);
      if (pathUpdates.size > 0) {
        setBundles((prevBundles) =>
          prevBundles.map((b) => {
            const updatedSource =
              b.sourcePath && pathUpdates.has(b.sourcePath)
                ? pathUpdates.get(b.sourcePath)!
                : b.sourcePath;
            const isThisBundle = renamedBundleId && b.id === renamedBundleId;
            const updatedName =
              isThisBundle && newFileName
                ? newFileName.replace(/\.(json|skel(?:\.bytes)?)$/i, '')
                : b.name;
            const updatedFileName =
              isThisBundle && newFileName ? newFileName : b.skeletonFileName;
            const idx = updatedSource ? updatedSource.lastIndexOf('/') : -1;
            return {
              ...b,
              name: updatedName,
              skeletonFileName: updatedFileName,
              sourcePath: updatedSource,
              folderPath:
                updatedSource !== undefined
                  ? idx >= 0
                    ? updatedSource.slice(0, idx)
                    : ''
                  : b.folderPath,
            };
          })
        );
      }
    },
    [workspaceTree]
  );

  const handleRenameFilesBatch = useCallback(
    (renames: Array<{ path: string; newName: string }>) => {
      if (renames.length === 0) return;
      setWorkspaceTree((prev) => renameFilesBatchInTree(prev, renames));
    },
    []
  );

  const handleDeleteNode = useCallback(
    (targetType: 'folder' | 'file', targetPath: string) => {
      const { tree, removedBundleIds } = deleteNodeFromTree(
        workspaceTree,
        targetType,
        targetPath
      );
      setWorkspaceTree(tree);
      if (removedBundleIds.size > 0) {
        setBundles((prevBundles) => {
          const remaining = prevBundles.filter((b) => !removedBundleIds.has(b.id));
          if (removedBundleIds.has(activeBundleId)) {
            setActiveBundleId(remaining[0]?.id || '');
            setActiveAnimation('');
            setActiveSkin(null);
          }
          return remaining;
        });
      }
    },
    [workspaceTree, activeBundleId]
  );

  const handleCreateFolder = useCallback(
    (parentFolderPath: string): string => {
      const res = createFolderInTree(workspaceTree, parentFolderPath, 'New Folder');
      setWorkspaceTree(res.tree);
      return res.createdPath;
    },
    [workspaceTree]
  );

  const clearGlobalDragOverlay = useCallback(() => {
    dragCounterRef.current = 0;
    setIsDraggingOver(false);
  }, []);

  // Global drag and drop listeners for SpineStage tab (never pop up over folder sidebar, internal drags, or cross-window drags)
  useEffect(() => {
    if (mainApp !== 'spine') {
      dragCounterRef.current = 0;
      setIsDraggingOver(false);
      return;
    }

    const isSidebarTarget = (target: EventTarget | null) =>
      Boolean((target as HTMLElement | null)?.closest?.('[data-folder-explorer="true"]'));

    const isAppManagedDrag = (e: DragEvent) => {
      const types = Array.from(e.dataTransfer?.types || []);
      return (
        types.includes(SPINESTAGE_DRAG_NODE_MIME) ||
        types.includes(SPINESTAGE_XWIN_DRAG_MIME) ||
        Boolean(getForeignCrossWindowDrag(e.dataTransfer))
      );
    };

    const onDragEnter = (e: DragEvent) => {
      if (isAppManagedDrag(e) || isSidebarTarget(e.target)) {
        dragCounterRef.current = 0;
        setIsDraggingOver(false);
        return;
      }
      const types = Array.from(e.dataTransfer?.types || []);
      if (!types.includes('Files')) return;
      e.preventDefault();
      dragCounterRef.current += 1;
      setIsDraggingOver(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (isSidebarTarget(e.target)) {
        dragCounterRef.current = 0;
        setIsDraggingOver(false);
        return;
      }
      if (isAppManagedDrag(e)) return;
      const types = Array.from(e.dataTransfer?.types || []);
      if (!types.includes('Files')) return;
      e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      if (isAppManagedDrag(e) || isSidebarTarget(e.target)) return;
      e.preventDefault();
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) {
        setIsDraggingOver(false);
      }
    };
    const onDrop = async (e: DragEvent) => {
      if (isSidebarTarget(e.target)) {
        dragCounterRef.current = 0;
        setIsDraggingOver(false);
        return;
      }
      const types = Array.from(e.dataTransfer?.types || []);
      if (types.includes(SPINESTAGE_DRAG_NODE_MIME) && !getForeignCrossWindowDrag(e.dataTransfer)) {
        return;
      }
      const foreignTransferId = getForeignTransferIdFromDrop(e.dataTransfer, 'spine-node');
      if (foreignTransferId) {
        e.preventDefault();
        dragCounterRef.current = 0;
        setIsDraggingOver(false);
        const files = await consumeCrossWindowDragFiles(foreignTransferId);
        if (files.length > 0) {
          await handleIncomingFiles(files);
        }
        return;
      }
      if (!types.includes('Files')) return;
      e.preventDefault();
      dragCounterRef.current = 0;
      setIsDraggingOver(false);
      if (e.dataTransfer) {
        const files = await extractFilesFromDataTransfer(e.dataTransfer);
        await handleIncomingFiles(files);
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);

    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleIncomingFiles, mainApp]);

  const handleAttachMissingTextures = async (files: FileList | null) => {
    if (!activeBundle || !files || files.length === 0) return;
    const updatedTextures = { ...activeBundle.textures };
    for (const f of Array.from(files)) {
      const url = URL.createObjectURL(f);
      updatedTextures[f.name.toLowerCase()] = { url, fileName: f.name };
    }
    const missingPages = activeBundle.requiredPages.filter((page) => {
      const pLower = page.replace(/\\/g, '/').toLowerCase();
      const pBase = pLower.split('/').pop() || pLower;
      return !updatedTextures[pLower] && !updatedTextures[pBase];
    });

    const oldId = activeBundle.id;
    const newId = `${oldId}-tex-${Date.now()}`;
    setBundles((prev) =>
      prev.map((b) =>
        b.id === oldId
          ? {
              ...b,
              id: newId,
              textures: updatedTextures,
              missingPages,
            }
          : b
      )
    );
    const updateTreeBundleId = (node: WorkspaceFolderNode): WorkspaceFolderNode => ({
      ...node,
      files: node.files.map((f) =>
        f.bundleId === oldId
          ? {
              ...f,
              bundleId: newId,
              hasMissingTextures: missingPages.length > 0,
            }
          : f
      ),
      folders: node.folders.map(updateTreeBundleId),
    });
    setWorkspaceTree((prev) => updateTreeBundleId(prev));
    setActiveBundleId(newId);
  };

  // JSON Preview keyboard shortcuts (Space, Left/Right, F Fit, R Reset, B Bones, G Grid)
  useEffect(() => {
    if (mainApp !== 'spine' || !activeBundle) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === ' ') {
        e.preventDefault();
        setSetupPosePreview(false);
        setIsPlaying((p) => !p);
      } else if (e.key === 'ArrowLeft' || e.key === ',') {
        e.preventDefault();
        setSetupPosePreview(false);
        setIsPlaying(false);
        stageRef.current?.stepFrame(-1, timelineFps);
      } else if (e.key === 'ArrowRight' || e.key === '.') {
        e.preventDefault();
        setSetupPosePreview(false);
        setIsPlaying(false);
        stageRef.current?.stepFrame(1, timelineFps);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        stageRef.current?.fitToView();
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        stageRef.current?.resetView();
      } else if (e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setDebugOptions((d) => ({ ...d, bones: !d.bones }));
      } else if (e.key.toLowerCase() === 'g') {
        e.preventDefault();
        setShowGrid((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mainApp, activeBundle, timelineFps]);

  const filteredAnimations = useMemo(() => {
    const q = animSearch.trim().toLowerCase();
    return q
      ? animations.filter((a) => a.name.toLowerCase().includes(q))
      : animations;
  }, [animations, animSearch]);

  // The skin the stage is really showing (matches the fallback used by SpineStageCanvas)
  const effectiveSkin = useMemo(() => {
    if (activeSkin && skins.includes(activeSkin)) return activeSkin;
    return skins.find((s) => s !== 'default') || skins[0] || 'default';
  }, [activeSkin, skins]);

  const activeBundleKey = activeBundle ? getBundleKey(activeBundle) : '';
  const markedKeys = useMemo(() => new Set(renderMarks.map((m) => m.key)), [renderMarks]);

  const toggleRenderMark = useCallback(
    (animationName: string) => {
      if (!activeBundle) return;
      const bundleKey = getBundleKey(activeBundle);
      const key = makeMarkKey(bundleKey, effectiveSkin, animationName);
      setRenderMarks((prev) =>
        prev.some((m) => m.key === key)
          ? prev.filter((m) => m.key !== key)
          : [
              ...prev,
              {
                key,
                bundleKey,
                bundleName: activeBundle.name,
                folderPath: activeBundle.folderPath ?? '',
                skeletonFileName: activeBundle.skeletonFileName,
                animation: animationName,
                skin: effectiveSkin,
              },
            ]
      );
    },
    [activeBundle, effectiveSkin]
  );

  const setAllRenderMarks = useCallback(
    (names: string[], on: boolean) => {
      if (!activeBundle) return;
      const bundleKey = getBundleKey(activeBundle);
      setRenderMarks((prev) => {
        const keys = new Set(names.map((n) => makeMarkKey(bundleKey, effectiveSkin, n)));
        if (!on) return prev.filter((m) => !keys.has(m.key));
        const have = new Set(prev.map((m) => m.key));
        const added = names
          .filter((n) => !have.has(makeMarkKey(bundleKey, effectiveSkin, n)))
          .map((n) => ({
            key: makeMarkKey(bundleKey, effectiveSkin, n),
            bundleKey,
            bundleName: activeBundle.name,
            folderPath: activeBundle.folderPath ?? '',
            skeletonFileName: activeBundle.skeletonFileName,
            animation: n,
            skin: effectiveSkin,
          }));
        return [...prev, ...added];
      });
    },
    [activeBundle, effectiveSkin]
  );
  // "Queue all animations" on a folder: every animation of every skeleton in it (subfolders included).
  const [bulkStatus, setBulkStatus] = useState<string | null>(null);
  const renderMarksRef = useRef(renderMarks);
  renderMarksRef.current = renderMarks;
  const bulkDurations = useRef(new Map<string, number>());
  const queueAllAnimations = useCallback(
    async (bundleIds: string[], label: string) => {
      const targets = bundleIds
        .map((id) => bundles.find((b) => b.id === id))
        .filter((b): b is SpineBundleFiles => Boolean(b));
      if (targets.length === 0) return;
      const added: RenderMark[] = [];
      const failed: string[] = [];
      let lastStatus = 0;
      for (let i = 0; i < targets.length; i++) {
        const b = targets[i];
        // Yield to the browser now and then and throttle the status line: hundreds of back-to-back state updates
        // without a pause make React stop with "Maximum update depth exceeded".
        const now = performance.now();
        if (i === 0 || now - lastStatus > 200) {
          lastStatus = now;
          setBulkStatus(`Reading animations ${i + 1}/${targets.length}…`);
          await new Promise((r) => setTimeout(r, 0));
        }
        try {
          const info = await readSkeletonInfo(b, versionPref);
          // The skin shown on the stage for the open skeleton, otherwise the same default rule.
          const skin = b.id === activeBundle?.id ? effectiveSkin : preferredSkin(info.skins);
          const bundleKey = getBundleKey(b);
          for (const a of info.animations) {
            const key = makeMarkKey(bundleKey, skin, a.name);
            if (a.duration) bulkDurations.current.set(key, a.duration);
            added.push({
              key,
              bundleKey,
              bundleName: b.name,
              folderPath: b.folderPath ?? '',
              skeletonFileName: b.skeletonFileName,
              animation: a.name,
              skin,
            });
          }
        } catch {
          failed.push(b.name);
        }
      }
      const already = new Set(renderMarksRef.current.map((m) => m.key));
      const count = added.filter((m) => !already.has(m.key)).length;
      setRenderMarks((prev) => {
        const have = new Set(prev.map((m) => m.key));
        const fresh = added.filter((m) => !have.has(m.key) && (have.add(m.key), true));
        return [...prev, ...fresh];
      });
      setQueueCollapsed(false);
      setBulkStatus(
        `${label}: ${added.length} animation${added.length === 1 ? '' : 's'} from ${targets.length - failed.length} skeleton${targets.length - failed.length === 1 ? '' : 's'} in the Render Queue` +
          (count < added.length ? ` (${added.length - count} already there)` : '') +
          (failed.length ? ` · could not read ${failed.join(', ')}` : '')
      );
      window.setTimeout(() => setBulkStatus(null), 6000);
    },
    [bundles, versionPref, activeBundle, effectiveSkin]
  );

  const allFilteredMarked =
    filteredAnimations.length > 0 &&
    filteredAnimations.every((a) => markedKeys.has(makeMarkKey(activeBundleKey, effectiveSkin, a.name)));

  // Rendered / stale state of each animation's thumbnail for the current skin (status dots).
  const [thumbStatus, setThumbStatus] = useState<Record<string, 'done' | 'stale'>>({});
  useEffect(() => {
    let cancelled = false;
    setThumbStatus({});
    if (!activeBundle || !currentRootHandle) return;
    void (async () => {
      try {
        const dir = await resolveFolderHandle(currentRootHandle, activeBundle.folderPath ?? '');
        const asset = await readAssetThumbs(dir, activeBundle.skeletonFileName);
        if (!asset) return;
        const modified = await getSourceModified(dir, activeBundle.skeletonFileName);
        const next: Record<string, 'done' | 'stale'> = {};
        for (const t of asset.thumbs) {
          if (t.skin !== effectiveSkin) continue;
          next[t.animation] = modified > t.sourceModified ? 'stale' : 'done';
        }
        if (!cancelled) setThumbStatus(next);
      } catch {
        // folder not readable: no dots
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeBundle, currentRootHandle, effectiveSkin, thumbRefresh]);

  const timelinePct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  const totalFramesAtFps = Math.max(1, Math.round(duration * timelineFps));
  const currentFrameAtFps = Math.min(
    totalFramesAtFps,
    Math.max(0, Math.round(currentTime * timelineFps))
  );

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0B0D11] text-slate-100 overflow-hidden select-none">
      {/* Top Bar (3-zone contract: Wordmark — 2 App Switching Tabs — Primary Action) */}
      <header className="flex items-center justify-between gap-8 px-6 border-b border-white/[0.08] bg-[#11141B] shrink-0" style={{ height: 56, boxSizing: 'content-box', lineHeight: 'normal' }}>
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setMainApp('spine');
          }}
          className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
        >
          SpineStage Studio
        </a>

        <nav className="flex items-center gap-7 text-sm font-medium">
          <button
            type="button"
            onClick={() => setMainApp('spine')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              mainApp === 'spine'
                ? 'border-orange-500 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-100'
            }`}
          >
            JSON Preview
          </button>
          <button
            type="button"
            onClick={() => setMainApp('library')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              mainApp === 'library'
                ? 'border-orange-500 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-100'
            }`}
          >
            Animation Library
          </button>
        </nav>

        <div className="flex items-center justify-end gap-2 shrink-0 min-w-[110px]">
          <a
            href={(() => {
              const url = new URL(window.location.href);
              url.searchParams.set('tab', mainApp);
              return url.toString();
            })()}
            target="_blank"
            rel="noopener noreferrer"
            title="Open a second window to drag & drop folders or files between windows"
            className="lib-btn"
            style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px', background: '#171B24', border: '1px solid rgba(255,255,255,.1)', borderRadius: 8, color: '#E2E8F0', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', flex: 'none' }}
          >
            <ExternalLink className="w-3.5 h-3.5 text-orange-400" />
            New Window
          </a>
          {mainApp === 'spine' && (
            <button
              type="button"
              disabled={!activeBundle || animations.length === 0}
              onClick={() => {
                setBatchInitialSelected(undefined);
                setBatchModalOpen(true);
              }}
              className="disabled:opacity-40"
              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px', background: '#F97316', border: 0, borderRadius: 8, color: '#0B0D11', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', flex: 'none' }}
            >
              <Film className="w-3.5 h-3.5" />
              Export All
            </button>
          )}
          <div className={`relative shrink-0 ${mainApp === 'library' ? 'hidden' : ''}`}>
            <button
              type="button"
              onClick={() => setMoreOpen((o) => !o)}
              aria-label="More"
              title={isRunningInElectron ? 'More' : 'Download Windows App (.zip)'}
              className="lib-btn"
              style={{ display: 'flex', padding: 8, background: '#171B24', border: '1px solid rgba(255,255,255,.1)', borderRadius: 8, color: '#E2E8F0' }}
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>
            {moreOpen && (
              <div className="absolute right-0 top-full mt-2 z-50 w-64 p-2 rounded-lg border border-white/10 bg-[#171B24] shadow-xl flex flex-col gap-1.5" onClick={() => setMoreOpen(false)}>
          {!isRunningInElectron && (
            <div className="flex flex-col gap-1.5">
              {readyZipUrl ? (
                <div className="flex items-center rounded-lg bg-emerald-500/20 border border-emerald-400/50 overflow-hidden">
                  <a
                    href={readyZipUrl}
                    download="SpineStage-Studio-win-x64.zip"
                    title="Click to save SpineStage-Studio-win-x64.zip"
                    className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 transition-colors whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Save .zip ({windowsBuild?.sizeBytes ? `${Math.round(windowsBuild.sizeBytes / (1024 * 1024))} MB` : 'Ready'})
                  </a>
                  <button
                    type="button"
                    onClick={() => setReadyZipUrl(null)}
                    title="Dismiss"
                    className="px-1.5 py-2 text-emerald-300/80 hover:text-white border-l border-emerald-400/30"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={winDownloadPct !== null || isPreparingWinBuild}
                  onClick={() => void handleDownloadWindowsBuild()}
                  title="Download Windows x64 1-Folder Package (.zip)"
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#171B24] hover:bg-white/10 disabled:opacity-80 text-emerald-300 border border-emerald-500/30 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  {winDownloadPct !== null
                    ? `Downloading ${winDownloadPct}%...`
                    : isPreparingWinBuild
                      ? 'Building Windows .exe...'
                      : windowsBuild?.available
                        ? `Windows App (${Math.round(windowsBuild.sizeBytes / (1024 * 1024))} MB)`
                        : 'Download Windows App (.zip)'}
                </button>
              )}
            </div>
          )}
          {isRunningInElectron && <p className="px-2 py-1.5 text-xs text-slate-400">Nothing else here in the desktop app.</p>}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* SpineStage Studio View */}
      {mainApp === 'spine' && (
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Workspace File Toolbar */}
      <div style={{ height: 48, boxSizing: 'content-box', flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '0 24px', background: '#0E1117', borderBottom: '1px solid rgba(255,255,255,.08)', lineHeight: 'normal', minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, overflow: 'hidden' }}>
          {!explorerOpen && (
            <button
              type="button"
              onClick={() => setExplorerOpen(true)}
              title="Show left folder explorer"
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#171B24] hover:bg-white/10 text-orange-300 border border-orange-500/30 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <PanelLeftOpen className="w-3.5 h-3.5" />
              Folders
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleOpenRootFolder()}
            title="Open a root folder of Spine projects"
            className="lib-btn"
            style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', background: '#171B24', border: '1px solid rgba(255,255,255,.12)', borderRadius: 8, color: '#E2E8F0', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', flex: 'none' }}
          >
            <FolderOpen className="w-3.5 h-3.5 text-orange-400" />
            Open Folder
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Open Spine files (.json / .skel / .atlas / images) or a .zip"
            className="lib-btn"
            style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', background: '#171B24', border: '1px solid rgba(255,255,255,.12)', borderRadius: 8, color: '#E2E8F0', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', flex: 'none' }}
          >
            <FileIcon className="w-3.5 h-3.5 text-orange-400" />
            Open Files
          </button>

          {/* Open Recent & Default Folder Menu (matching VFX Sequence) */}
          <div ref={recentMenuRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setIsRecentMenuOpen((v) => !v)}
              title="Open recent folders & configure Default startup folder"
              aria-expanded={isRecentMenuOpen}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                isRecentMenuOpen
                  ? 'bg-orange-500/20 border-orange-500 text-orange-200'
                  : 'bg-[#171B24] hover:bg-white/10 text-slate-200 border-white/10'
              }`}
            >
              <History className="w-3.5 h-3.5 text-orange-400" />
              <span>Recent</span>
              <ChevronDown className="w-3 h-3 text-slate-400" />
            </button>

            {isRecentMenuOpen && (
              <div className="absolute left-0 mt-1.5 w-80 rounded-lg bg-[#14171F] border border-white/15 shadow-2xl z-50 overflow-hidden">
                <div className="px-3 py-2 border-b border-white/[0.08] flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Open Recent &amp; Default
                  </span>
                  {recentFolders.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleClearRecent()}
                      className="text-[11px] text-slate-400 hover:text-rose-400 transition-colors"
                    >
                      Clear History
                    </button>
                  )}
                </div>

                <div className="p-2 border-b border-white/[0.08] space-y-1 bg-[#0E1117]/70">
                  {currentRootHandle && (
                    <button
                      type="button"
                      onClick={() => void handleSetCurrentAsDefault()}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-slate-100 hover:bg-white/[0.06] transition-colors text-left"
                    >
                      <Pin className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                      <span className="truncate">
                        Set &ldquo;{currentRootName || currentRootHandle.name}&rdquo; as Default Folder
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setIsRecentMenuOpen(false);
                      void handleChooseDefaultFolder();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-slate-300 hover:text-white hover:bg-white/[0.06] transition-colors text-left"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>Choose New Default Folder...</span>
                  </button>
                </div>

                <div className="max-h-64 overflow-y-auto p-1.5 space-y-0.5">
                  {recentFolders.length === 0 ? (
                    <div className="px-3 py-5 text-center text-xs text-slate-500">
                      No recently opened folders yet.
                      <div className="mt-1 text-[11px] text-slate-600">
                        Open a folder via Open Root Folder to save it automatically.
                      </div>
                    </div>
                  ) : (
                    recentFolders.map((rec) => (
                      <div
                        key={rec.id}
                        className="group flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-md hover:bg-white/[0.06] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => void handleOpenRecentEntry(rec)}
                          className="flex-1 min-w-0 flex items-center gap-2 text-left"
                          title={`Reopen folder ${rec.name}`}
                        >
                          <Star
                            className={`w-3.5 h-3.5 shrink-0 ${
                              rec.isDefault
                                ? 'text-amber-400 fill-amber-400'
                                : 'text-slate-600'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-medium text-slate-100 truncate">
                                {rec.name}
                              </span>
                              {rec.isDefault && (
                                <span className="text-[10px] font-mono text-amber-300 shrink-0">
                                  DEFAULT
                                </span>
                              )}
                            </div>
                            {(typeof rec.totalSkeletons === 'number' ||
                              typeof rec.totalFiles === 'number') && (
                              <div className="text-[10px] font-mono text-slate-500">
                                {rec.totalSkeletons ?? 0} spine · {rec.totalFiles ?? 0} files
                              </div>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-0.5 shrink-0">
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
                                ? 'text-amber-400 hover:bg-white/10'
                                : 'text-slate-500 hover:text-amber-300 hover:bg-white/10'
                            }`}
                          >
                            <Pin className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRemoveRecentEntry(rec.id)}
                            title="Remove from recent list"
                            aria-label="Remove from recent list"
                            className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-white/10 opacity-0 group-hover:opacity-100 transition-opacity"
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

          {folderScanStatus && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-orange-500/15 border border-orange-500/30 text-[11px] font-mono text-orange-200 whitespace-nowrap shrink-0">
              <Loader2 className="w-3 h-3 animate-spin text-orange-400" />
              <span>{folderScanStatus}</span>
            </div>
          )}

          {defaultFolder ? (
            <div className="flex items-center overflow-hidden shrink-0" style={{ borderRadius: 8, background: 'rgba(245,158,11,.1)', border: '1px solid rgba(245,158,11,.35)' }}>
              <button
                type="button"
                onClick={() => void handleReloadDefaultFolder()}
                title={
                  defaultFolderNeedsSync && defaultFolder.handle
                    ? `Sync live disk changes from default folder "${defaultFolder.folderName}"`
                    : `Load default folder "${defaultFolder.folderName}"`
                }
                className="flex items-center gap-1.5 hover:bg-amber-500/15 transition-colors whitespace-nowrap"
                style={{ padding: '5px 6px 5px 10px', color: '#FCD34D', fontSize: 12, fontWeight: 600 }}
              >
                <Pin className="w-3.5 h-3.5 shrink-0" style={{ color: '#FCD34D' }} />
                <span className="max-w-[180px] truncate">
                  Default: {defaultFolder.folderName}
                </span>
                {defaultFolderNeedsSync && defaultFolder.handle && (
                  <RefreshCw className="w-3 h-3 text-amber-300" />
                )}
              </button>
              <button
                type="button"
                onClick={() => void handleChooseDefaultFolder()}
                title="Change default folder path"
                className="px-1.5 py-1.5 text-amber-300/80 hover:text-white hover:bg-amber-500/15 border-l border-amber-500/20 transition-colors"
              >
                <Pencil className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => void handleClearDefaultFolder()}
                title="Clear default folder"
                className="px-1.5 py-1.5 text-amber-300/70 hover:text-rose-300 hover:bg-amber-500/15 border-l border-amber-500/20 transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void handleChooseDefaultFolder()}
              title="Choose a default folder path to auto-load whenever you open the app"
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#171B24] hover:bg-amber-500/15 text-amber-200 border border-amber-500/30 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Pin className="w-3.5 h-3.5 text-amber-400" />
              Set Default Folder
            </button>
          )}

          {activeBundle && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 8, fontSize: 12, color: '#94A3B8', flex: 'none' }}>
              Skeleton
              <label title={activeBundle.sourcePath || activeBundle.name} style={{ position: 'relative', height: 30, boxSizing: 'border-box', display: 'flex', alignItems: 'center', padding: '0 10px', borderRadius: 8, background: '#171B24', border: '1px solid rgba(255,255,255,.1)', color: '#F1F5F9', cursor: bundles.length > 1 ? 'pointer' : 'default', whiteSpace: 'nowrap', maxWidth: 220 }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{activeBundle.skeletonFileName}</span>
                {bundles.length > 1 && <span style={{ marginLeft: 4 }}>▾</span>}
                {bundles.length > 1 && (
                  <select
                    value={activeBundle.id}
                    aria-label="Skeleton"
                    onChange={(e) => handleSelectBundle(e.target.value)}
                    style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
                  >
                    {bundles.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.skeletonFileName})
                      </option>
                    ))}
                  </select>
                )}
              </label>
            </span>
          )}
        </div>

        {/* Clean Unboxed File Metadata + Right Inspector Toggle */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flex: 'none' }}>
          {activeBundle ? (
            <div title={activeBundle.sourcePath || activeBundle.name} style={{ display: 'flex', alignItems: 'center', gap: 10, fontFamily: "'JetBrains Mono', monospace", fontSize: 12, color: '#94A3B8', whiteSpace: 'nowrap' }}>
              <span>Spine {spineVersion || activeRuntimeVersion}</span>
              <span aria-hidden="true">·</span>
              <span>{animations.length} anims</span>
              <span aria-hidden="true">·</span>
              <span>{bonesCount} bones</span>
              <span aria-hidden="true">·</span>
              <span>{slotsCount} slots</span>
            </div>
          ) : (
            <div className="text-xs text-slate-500 font-mono">
              No Spine skeleton loaded
            </div>
          )}

          {activeBundle && (
            <button
              type="button"
              onClick={() => setInspectorOpen((v) => !v)}
              title={inspectorOpen ? 'Hide Inspector & Controls' : 'Show Inspector & Controls'}
              className="lib-btn"
              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', background: inspectorOpen ? 'rgba(249,115,22,.18)' : '#171B24', border: inspectorOpen ? '1px solid rgba(249,115,22,.6)' : '1px solid rgba(255,255,255,.12)', borderRadius: 8, color: inspectorOpen ? '#FED7AA' : '#E2E8F0', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', flex: 'none' }}
            >
              {inspectorOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
              Inspector
            </button>
          )}
        </div>

        {/* Hidden file inputs */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".json,.skel,.bytes,.atlas,.txt,.png,.webp,.jpg,.jpeg,.zip"
          onChange={(e) => {
            if (e.target.files) {
              handleIncomingFiles(Array.from(e.target.files));
              e.target.value = '';
            }
          }}
          className="hidden"
        />
        <input
          ref={folderInputRef}
          type="file"
          webkitdirectory=""
          multiple
          onChange={(e) => {
            if (e.target.files) {
              void handleRootFolderInputPicked(Array.from(e.target.files));
              e.target.value = '';
            }
          }}
          className="hidden"
        />
        <input
          ref={defaultFolderInputRef}
          type="file"
          webkitdirectory=""
          multiple
          onChange={(e) => {
            if (e.target.files) {
              void handleDefaultFolderInputPicked(Array.from(e.target.files));
              e.target.value = '';
            }
          }}
          className="hidden"
        />
        <input
          ref={missingTexInputRef}
          type="file"
          multiple
          accept=".png,.webp,.jpg,.jpeg"
          onChange={(e) => {
            handleAttachMissingTextures(e.target.files);
            e.target.value = '';
          }}
          className="hidden"
        />
      </div>

      {/* Default Folder Pending Permission Banner (for oversized folders without cached snapshot) */}
      {defaultFolder && defaultFolderNeedsSync && defaultFolder.handle && bundles.length === 0 && (
        <div className="px-6 py-2 bg-amber-500/10 border-b border-amber-500/25 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-100 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Pin className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="truncate">
              Default folder <strong className="text-white">{defaultFolder.folderName}</strong> is saved — click to grant disk access and load automatically.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleReloadDefaultFolder()}
              className="px-3 py-1 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-md transition-colors whitespace-nowrap"
            >
              Load Default Folder
            </button>
            <button
              type="button"
              onClick={() => void handleChooseDefaultFolder()}
              className="px-2.5 py-1 text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-200 rounded-md transition-colors whitespace-nowrap"
            >
              Change
            </button>
          </div>
        </div>
      )}

      {/* Warning / Error Notices */}
      {(uploadWarnings.length > 0 ||
        (activeBundle && activeBundle.missingPages.length > 0) ||
        fallbackNotice ||
        loadError) && (
        <div className="px-6 py-2 bg-amber-500/10 border-b border-amber-500/20 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="truncate">
              {loadError ||
                (activeBundle && activeBundle.missingPages.length > 0
                  ? `Missing texture images from .atlas: ${activeBundle.missingPages.join(', ')}`
                  : uploadWarnings[0] || fallbackNotice)}
            </span>
          </div>
          {activeBundle && activeBundle.missingPages.length > 0 && (
            <button
              type="button"
              onClick={() => missingTexInputRef.current?.click()}
              className="px-2.5 py-1 text-xs font-semibold bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 rounded border border-amber-400/30 whitespace-nowrap shrink-0"
            >
              Attach PNG Textures
            </button>
          )}
        </div>
      )}

      {/* Main Content Area with Left Folder Explorer */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {explorerOpen && (
          <FolderExplorerSidebar
            tree={workspaceTree}
            bundles={bundles}
            activeBundleId={activeBundle?.id || ''}
            thumbnails={thumbnails}
            isGeneratingThumbnails={isGeneratingThumbnails}
            onEnsureThumbnails={handleEnsureThumbnails}
            onSelectBundle={handleSelectBundle}
            onOpenFolder={() => void handleOpenRootFolder()}
            onOpenFiles={() => fileInputRef.current?.click()}
            onCollapse={() => setExplorerOpen(false)}
            onMoveNode={handleMoveNode}
            onRenameNode={handleRenameNode}
            onRenameFilesBatch={handleRenameFilesBatch}
            onDeleteNode={handleDeleteNode}
            onCreateFolder={handleCreateFolder}
            onDropExternalFilesIntoFolder={handleDropExternalFilesIntoFolder}
            onSidebarDragActivity={clearGlobalDragOverlay}
            defaultFolderName={defaultFolder?.folderName || null}
            onChooseDefaultFolder={() => void handleChooseDefaultFolder()}
            onOpenDefaultFolder={() => void handleReloadDefaultFolder()}
            onClearDefaultFolder={() => void handleClearDefaultFolder()}
            recentFolders={recentFolders}
            onQueueAllAnimations={(ids, label) => void queueAllAnimations(ids, label)}
            onOpenRecent={(id) => {
              const rec = recentFolders.find((r) => r.id === id);
              if (rec) void handleOpenRecentEntry(rec);
            }}
          />
        )}

        {!activeBundle && (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-[#0B0D11]">
            <div className="max-w-md w-full border border-dashed border-white/15 rounded-2xl bg-[#11141B]/70 px-8 py-12 space-y-5">
              <div className="w-12 h-12 rounded-xl bg-orange-500/15 border border-orange-500/30 flex items-center justify-center mx-auto">
                <FolderOpen className="w-6 h-6 text-orange-400" />
              </div>
              <div className="space-y-2">
                <h2 className="text-lg font-semibold text-white">
                  Open a Spine 2D Folder or File
                </h2>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Select a root project folder, set a Default Folder for automatic loading on startup, or open .zip / individual Spine files.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                {defaultFolder ? (
                  <button
                    type="button"
                    onClick={() => void handleReloadDefaultFolder()}
                    className="flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors"
                  >
                    <Pin className="w-4 h-4" />
                    Load Default: {defaultFolder.folderName}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleChooseDefaultFolder()}
                    className="flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40 rounded-lg transition-colors"
                  >
                    <Pin className="w-4 h-4 text-amber-400" />
                    Set Default Folder
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleOpenRootFolder()}
                  className="flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-orange-500 hover:bg-orange-400 text-white rounded-lg transition-colors"
                >
                  <FolderOpen className="w-4 h-4" />
                  Open Root Folder
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#171B24] hover:bg-white/10 text-slate-100 border border-white/10 rounded-lg transition-colors"
                >
                  <Upload className="w-4 h-4 text-orange-400" />
                  Open Files / ZIP
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Or drag and drop a folder or Spine bundle anywhere in the window
              </p>
            </div>
          </div>
        )}

        {activeBundle && (
          <div className="flex-1 flex min-w-0 min-h-0 overflow-hidden">
            {/* Inner Left Sidebar: Skins & Animation List (JsonQueue board) */}
            <aside
              onDragStart={(e) => e.preventDefault()}
              className="select-none"
              style={{ width: 240, flex: 'none', boxSizing: 'border-box', background: '#0E1117', borderRight: '1px solid rgba(255,255,255,.08)', display: 'flex', flexDirection: 'column', lineHeight: 'normal', fontSize: 13, color: '#F1F5F9', minHeight: 0 }}
            >
            {/* Skins Section */}
            {skins.length > 0 && (
              <div style={{ padding: '12px 14px', borderBottom: '1px solid rgba(255,255,255,.08)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                  <span style={{ fontWeight: 700 }}>
                    Skins <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 11, color: '#94A3B8' }}>({skins.length})</span>
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {skins.map((skin) => {
                    const selected = skin === effectiveSkin;
                    return (
                      <button
                        key={skin}
                        type="button"
                        onClick={() => setActiveSkin(skin)}
                        className="lib-btn"
                        style={{
                          padding: '5px 11px',
                          borderRadius: 8,
                          background: selected ? 'rgba(249,115,22,.15)' : '#171B24',
                          border: selected ? '1px solid rgba(249,115,22,.5)' : '1px solid rgba(255,255,255,.1)',
                          color: selected ? '#FED7AA' : '#CBD5E1',
                          fontWeight: 600,
                          fontSize: 12,
                          cursor: 'pointer',
                          maxWidth: '100%',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {skin}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Animations header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px 6px' }}>
              <span style={{ fontWeight: 700 }}>
                Animations <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 11, color: '#94A3B8' }}>({animations.length})</span>
              </span>
              {filteredAnimations.length > 0 && (
                <button
                  type="button"
                  onClick={() => setAllRenderMarks(filteredAnimations.map((a) => a.name), !allFilteredMarked)}
                  title={`Tick every animation for the Render Queue (skin ${effectiveSkin})`}
                  style={{ padding: '3px 8px', background: 'transparent', border: 0, borderRadius: 6, color: '#FB923C', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                >
                  {allFilteredMarked ? 'Clear all' : 'Select all'}
                </button>
              )}
            </div>
            {animations.length > 8 && (
              <div style={{ position: 'relative', padding: '0 14px 8px' }}>
                <Search className="w-3.5 h-3.5 text-slate-500 absolute pointer-events-none" style={{ left: 24, top: 8 }} />
                <input
                  type="text"
                  value={animSearch}
                  onChange={(e) => setAnimSearch(e.target.value)}
                  placeholder="Filter animations…"
                  aria-label="Filter animations"
                  style={{ width: '100%', boxSizing: 'border-box', height: 30, padding: '0 10px 0 30px', background: '#171B24', border: '1px solid rgba(255,255,255,.1)', borderRadius: 8, color: '#F1F5F9', fontSize: 12, outline: 'none' }}
                />
              </div>
            )}

            {/* Animation Items */}
            <div style={{ padding: '0 8px', flex: 1, minHeight: 0, overflowY: 'auto' }}>
              {filteredAnimations.map((anim) => {
                const isActive = activeAnimation === anim.name;
                const isMarked = markedKeys.has(
                  makeMarkKey(activeBundleKey, effectiveSkin, anim.name)
                );
                const st = thumbStatus[anim.name];
                const dot = st === 'done' ? '#4ADE80' : st === 'stale' ? '#FBBF24' : '#475569';
                return (
                  <div
                    key={anim.name}
                    role="button"
                    tabIndex={0}
                    data-active={isActive}
                    className="anim-row"
                    onClick={() => {
                      setActiveAnimation(anim.name);
                      setSetupPosePreview(false);
                      setIsPlaying(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        setActiveAnimation(anim.name);
                        setSetupPosePreview(false);
                        setIsPlaying(true);
                      } else if (e.key === ' ') {
                        e.preventDefault();
                        toggleRenderMark(anim.name);
                      }
                    }}
                    style={{ display: 'flex', alignItems: 'center', gap: 10, height: 40, boxSizing: 'border-box', padding: '0 8px', borderRadius: 8, marginBottom: 2, background: isActive ? 'rgba(249,115,22,.12)' : 'transparent', color: isActive ? '#fff' : '#CBD5E1', fontWeight: isActive ? 700 : 500, cursor: 'pointer', outline: 'none' }}
                  >
                    <span
                      role="checkbox"
                      aria-checked={isMarked}
                      aria-label={`Render thumbnail for ${anim.name}`}
                      title={`Render thumbnail (skin: ${effectiveSkin})`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleRenderMark(anim.name);
                      }}
                      style={{ flex: 'none', width: 16, height: 16, borderRadius: 4, boxSizing: 'border-box', border: `1.5px solid ${isMarked ? '#F97316' : '#64748B'}`, background: isMarked ? '#F97316' : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    >
                      {isMarked && (
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#0B0D11" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7" /></svg>
                      )}
                    </span>
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={anim.name}>{anim.name}</span>
                    <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 11, color: '#94A3B8', fontWeight: 400 }}>{anim.duration.toFixed(2)}s</span>
                    <span
                      title={st === 'done' ? 'Thumbnail rendered' : st === 'stale' ? 'Thumbnail is older than the skeleton' : 'No thumbnail'}
                      style={{ width: 8, height: 8, borderRadius: '50%', background: dot, flex: 'none' }}
                    />
                  </div>
                );
              })}

              {filteredAnimations.length === 0 && (
                <p className="text-xs text-slate-500 text-center py-8">
                  No matching animations.
                </p>
              )}
            </div>

            {/* Legend */}
            <div style={{ padding: '10px 14px', borderTop: '1px solid rgba(255,255,255,.08)', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11, color: '#94A3B8' }}>
              <div style={{ display: 'flex', gap: 12 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ width: 7, height: 7, borderRadius: '50%', background: '#4ADE80' }} />Rendered</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ width: 7, height: 7, borderRadius: '50%', background: '#FBBF24' }} />Stale</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ width: 7, height: 7, borderRadius: '50%', background: '#475569' }} />None</span>
              </div>
              <div>Tick to add to Render Queue; applies to skin <b style={{ color: '#E2E8F0' }}>{effectiveSkin}</b>.</div>
              <div style={{ color: '#64748B' }}>Right-click a folder → <b style={{ color: '#CBD5E1', fontWeight: 600 }}>Queue all animations</b> to add a whole folder.</div>
            </div>
          </aside>

          {/* Center Viewport + Timeline (supports dragging a Spine item from Explorer directly onto Stage) */}
          <main
            className="flex-1 flex flex-col min-w-0 min-h-0"
            onDragOver={(e) => {
              const foreign = getForeignCrossWindowDrag(e.dataTransfer, 'spine-node');
              if (foreign) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                return;
              }
              if (e.dataTransfer.types.includes(SPINESTAGE_DRAG_BUNDLE_MIME)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
              }
            }}
            onDrop={async (e) => {
              const foreignTransferId = getForeignTransferIdFromDrop(e.dataTransfer, 'spine-node');
              if (foreignTransferId) {
                e.preventDefault();
                e.stopPropagation();
                const files = await consumeCrossWindowDragFiles(foreignTransferId);
                if (files.length > 0) {
                  await handleIncomingFiles(files);
                }
                return;
              }
              const bundleId = e.dataTransfer.getData(SPINESTAGE_DRAG_BUNDLE_MIME);
              if (bundleId) {
                e.preventDefault();
                e.stopPropagation();
                handleSelectBundle(bundleId);
              }
            }}
          >
            <div className="flex-1 min-h-0 relative">
              <SpineStageCanvas
                ref={stageRef}
                bundle={activeBundle}
                versionPref={versionPref}
                activeAnimation={activeAnimation}
                activeSkin={activeSkin}
                isPlaying={isPlaying}
                loop={loop}
                speed={speed}
                mixDuration={mixDuration}
                debugOptions={debugOptions}
                transformOptions={transformOptions}
                showGrid={showGrid}
                cameraFrame={cameraFrame}
                setupPosePreview={setupPosePreview}
                onChangeDebugOptions={setDebugOptions}
                onChangeTransformOptions={setTransformOptions}
                onToggleGrid={() => setShowGrid((v) => !v)}
                onCycleCameraFrame={() =>
                  setCameraFrame((f) =>
                    f === 'off' ? '9:16' : f === '9:16' ? '16:9' : 'off'
                  )
                }
                onToggleSetupPose={() =>
                  setSetupPosePreview((v) => {
                    const next = !v;
                    if (next) setIsPlaying(false);
                    return next;
                  })
                }
                onSkeletonLoaded={(meta) => {
                  setAnimations(meta.animations);
                  setSkins(meta.skins);
                  setBonesCount(meta.bonesCount);
                  setSlotsCount(meta.slotsCount);
                  setSpineVersion(meta.spineVersion);
                  setActiveRuntimeVersion(meta.activeRuntimeVersion);
                  setFallbackNotice(meta.fallbackNotice || null);
                  setLoadError(null);
                  if (
                    meta.animations.length > 0 &&
                    !meta.animations.some((a) => a.name === activeAnimation)
                  ) {
                    setActiveAnimation(meta.animations[0].name);
                  }
                  if (meta.skins.length > 0 && (!activeSkin || !meta.skins.includes(activeSkin))) {
                    const preferred =
                      meta.skins.find((s) => s !== 'default') || meta.skins[0];
                    setActiveSkin(preferred);
                  }
                }}
                onLoadError={(msg) => setLoadError(msg)}
                onTimeUpdate={(t, dur) => {
                  setCurrentTime(t);
                  setDuration(dur);
                }}
                onAnimationCompleted={() => setIsPlaying(false)}
                boardChrome
                onZoomChange={setZoomPct}
                breadcrumb={
                  <>
                    <b style={{ fontFamily: "'JetBrains Mono',monospace", fontWeight: 500, color: '#F1F5F9', overflow: 'hidden', textOverflow: 'ellipsis' }}>{activeBundle.skeletonFileName}</b>
                    <span style={{ color: '#475569' }}>/</span>
                    <span style={{ color: '#CBD5E1' }}>{effectiveSkin}</span>
                    {activeAnimation && (
                      <>
                        <span style={{ color: '#475569' }}>/</span>
                        <span style={{ color: '#FED7AA', fontWeight: 600 }}>{activeAnimation}</span>
                      </>
                    )}
                  </>
                }
              >
                {bulkStatus && (
                  <div
                    role="status"
                    className="absolute z-40"
                    style={{ left: '50%', top: 56, transform: 'translateX(-50%)', maxWidth: 'calc(100% - 28px)', padding: '8px 14px', borderRadius: 10, background: 'rgba(17,20,27,.96)', border: '1px solid rgba(249,115,22,.5)', color: '#FED7AA', fontSize: 12, fontWeight: 600, lineHeight: 'normal', boxShadow: '0 8px 24px rgba(0,0,0,.4)' }}
                  >
                    {bulkStatus}
                  </div>
                )}
                {/* Floating transport (JsonQueue board) */}
                <div
                  onDragStart={(e) => e.preventDefault()}
                  className="absolute z-30 select-none"
                  style={{ left: '50%', bottom: 14, transform: 'translateX(-50%)', width: 'min(560px, calc(100% - 28px))', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 12, background: 'rgba(17,20,27,.94)', border: '1px solid rgba(255,255,255,.12)', display: 'flex', flexDirection: 'column', gap: 8, lineHeight: 'normal' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div style={{ flex: 1, height: 14, position: 'relative', display: 'flex', alignItems: 'center' }}>
                      <div style={{ position: 'absolute', left: 0, right: 0, height: 6, borderRadius: 3, background: '#2A3040' }} />
                      <div style={{ position: 'absolute', left: 0, width: `${timelinePct}%`, height: 6, borderRadius: 3, background: '#FB923C' }} />
                      <div style={{ position: 'absolute', left: `${timelinePct}%`, width: 14, height: 14, marginLeft: -7, borderRadius: '50%', background: '#F1F5F9', pointerEvents: 'none' }} />
                      <input
                        type="range"
                        aria-label="Timeline time"
                        min={0}
                        max={Math.max(0.01, duration)}
                        step={0.005}
                        value={Math.min(currentTime, Math.max(0.01, duration))}
                        onChange={(e) => {
                          const nextTime = Number(e.target.value);
                          setSetupPosePreview(false);
                          setIsPlaying(false);
                          setCurrentTime(nextTime);
                          stageRef.current?.seekTo(nextTime);
                        }}
                        style={{ position: 'absolute', inset: 0, width: '100%', height: 14, margin: 0, opacity: 0, cursor: 'pointer' }}
                      />
                    </div>
                    <span
                      title={`Frame ${currentFrameAtFps} / ${totalFramesAtFps} at ${timelineFps} fps`}
                      style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 11, color: '#CBD5E1', whiteSpace: 'nowrap' }}
                    >
                      {Math.min(currentTime, duration).toFixed(2)} / {duration.toFixed(2)} s
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      aria-label="Previous frame"
                      title="Previous frame [←]"
                      className="lib-btn"
                      onClick={() => {
                        setSetupPosePreview(false);
                        setIsPlaying(false);
                        stageRef.current?.stepFrame(-1, timelineFps);
                      }}
                      style={transportBtn(false)}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg>
                    </button>
                    <button
                      type="button"
                      aria-label={isPlaying ? 'Pause' : 'Play'}
                      title={isPlaying ? 'Pause [Space]' : 'Play [Space]'}
                      className="lib-btn"
                      onClick={() => {
                        setSetupPosePreview(false);
                        setIsPlaying((p) => !p);
                      }}
                      style={transportBtn(true)}
                    >
                      {isPlaying ? (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 5v14M16 5v14" /></svg>
                      ) : (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 4v16l13-8z" /></svg>
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label="Next frame"
                      title="Next frame [→]"
                      className="lib-btn"
                      onClick={() => {
                        setSetupPosePreview(false);
                        setIsPlaying(false);
                        stageRef.current?.stepFrame(1, timelineFps);
                      }}
                      style={transportBtn(false)}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
                    </button>
                    <button
                      type="button"
                      aria-label="Restart animation"
                      title="Restart animation"
                      className="lib-btn"
                      onClick={() => {
                        setSetupPosePreview(false);
                        stageRef.current?.seekTo(0);
                        setIsPlaying(true);
                      }}
                      style={transportBtn(false)}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>
                    </button>
                    <label
                      title="Frame step rate (FPS)"
                      className="lib-btn"
                      style={{ position: 'relative', padding: '6px 10px', borderRadius: 8, background: '#171B24', border: '1px solid rgba(255,255,255,.12)', fontSize: 12, fontWeight: 600, color: '#CBD5E1', cursor: 'pointer', whiteSpace: 'nowrap' }}
                    >
                      {timelineFps} fps ▾
                      <select
                        aria-label="Frame step rate"
                        value={timelineFps}
                        onChange={(e) => setTimelineFps(Number(e.target.value) as 12 | 24 | 30 | 60)}
                        style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
                      >
                        {[12, 24, 30, 60].map((f) => (
                          <option key={f} value={f}>{f} fps</option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      aria-pressed={loop}
                      onClick={() => setLoop((l) => !l)}
                      className="lib-btn"
                      style={{ padding: '6px 10px', borderRadius: 8, background: loop ? 'rgba(249,115,22,.15)' : '#171B24', border: loop ? '1px solid rgba(249,115,22,.5)' : '1px solid rgba(255,255,255,.12)', fontSize: 12, fontWeight: 600, color: loop ? '#FED7AA' : '#CBD5E1', cursor: 'pointer' }}
                    >
                      Loop
                    </button>
                    <div style={{ display: 'flex', padding: 3, background: '#0B0D11', border: '1px solid rgba(255,255,255,.1)', borderRadius: 8 }}>
                      {[0.5, 1, 2].map((sp) => (
                        <button
                          key={sp}
                          type="button"
                          aria-pressed={speed === sp}
                          onClick={() => setSpeed(sp)}
                          style={{ padding: '4px 10px', borderRadius: 6, border: 0, background: speed === sp ? 'rgba(249,115,22,.2)' : 'transparent', color: speed === sp ? '#FED7AA' : '#94A3B8', fontSize: 12, fontWeight: speed === sp ? 700 : 600, cursor: 'pointer' }}
                        >
                          {sp}x
                        </button>
                      ))}
                    </div>
                    <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        title="Fit to viewport [F]"
                        className="lib-btn"
                        onClick={() => stageRef.current?.fitToView()}
                        style={{ padding: '6px 10px', borderRadius: 8, background: '#171B24', border: '1px solid rgba(255,255,255,.12)', fontSize: 12, fontWeight: 600, color: '#CBD5E1', cursor: 'pointer' }}
                      >
                        Fit
                      </button>
                      <button
                        type="button"
                        title="Reset zoom to 100% [R]"
                        onClick={() => stageRef.current?.resetView()}
                        style={{ padding: '6px 8px', fontFamily: "'JetBrains Mono',monospace", fontSize: 11, color: '#94A3B8', alignSelf: 'center', background: 'transparent', border: 0, cursor: 'pointer' }}
                      >
                        {zoomPct}%
                      </button>
                    </span>
                  </div>
                </div>
              </SpineStageCanvas>
            </div>

            {renderMarks.length > 0 && (
              <RenderQueuePanel
                marks={renderMarks}
                bundles={bundles}
                rootHandle={currentRootHandle}
                versionPref={versionPref}
                onRemove={(key) => setRenderMarks((prev) => prev.filter((m) => m.key !== key))}
                onClear={() => setRenderMarks([])}
                collapsed={queueCollapsed}
                onToggleCollapsed={() => setQueueCollapsed((v) => !v)}
                onRendered={() => setThumbRefresh((n) => n + 1)}
                estimateSec={(m) =>
                  m.bundleKey === activeBundleKey
                    ? animations.find((a) => a.name === m.animation)?.duration
                    : bulkDurations.current.get(m.key)
                }
              />
            )}
          </main>

          {/* Right Inspector: Debug, Background, Transform, Runtime (hidden until Inspector button clicked) */}
          {inspectorOpen && (
          <aside
            onDragStart={(e) => e.preventDefault()}
            className="flex w-60 xl:w-68 border-l border-white/[0.08] bg-[#11141B] flex-col overflow-y-auto shrink-0 divide-y divide-white/[0.06] select-none"
          >
            <div className="px-4 py-2.5 flex items-center justify-between bg-[#0E1117] shrink-0">
              <span className="text-xs font-semibold text-slate-200">Inspector</span>
              <button
                type="button"
                onClick={() => setInspectorOpen(false)}
                title="Hide Inspector"
                className="p-1 text-slate-400 hover:text-white hover:bg-white/[0.06] rounded-md transition-colors"
              >
                <PanelRightClose className="w-3.5 h-3.5" />
              </button>
            </div>
            {/* Background Mode */}
            <div className="p-4 space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-300">Stage Background</h3>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'checker', label: 'Transparent' },
                    { id: 'dark', label: 'Dark' },
                    { id: 'slate', label: 'Neutral Slate' },
                    { id: 'light', label: 'Light' },
                    { id: 'green', label: 'Chroma Green' },
                    { id: 'split', label: '3-Col Split' },
                  ] as Array<{ id: BackgroundMode; label: string }>
                ).map((bg) => (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() =>
                      setTransformOptions((prev) => ({
                        ...prev,
                        backgroundMode: bg.id,
                      }))
                    }
                    className={`px-2.5 py-1.5 text-xs rounded-md border text-left transition-colors ${
                      transformOptions.backgroundMode === bg.id
                        ? 'bg-orange-500/15 border-orange-500 text-white font-medium'
                        : 'bg-[#171B24] border-white/[0.08] text-slate-300 hover:border-white/20'
                    }`}
                  >
                    {bg.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => stageRef.current?.uploadBackgroundImage()}
                  className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${
                    transformOptions.backgroundMode === 'custom-image'
                      ? 'bg-orange-500/15 border-orange-500 text-orange-200 font-medium'
                      : 'bg-[#171B24] border-white/[0.08] text-slate-300 hover:border-white/20'
                  }`}
                >
                  {transformOptions.customBgImageUrl ? 'Change BG Image' : 'Upload BG Image'}
                </button>
                {transformOptions.customBgImageUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      setTransformOptions((prev) => ({
                        ...prev,
                        backgroundMode:
                          prev.backgroundMode === 'custom-image' ? 'checker' : prev.backgroundMode,
                        customBgImageUrl: null,
                      }))
                    }
                    className="text-[11px] text-rose-300 hover:text-rose-200"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() =>
                    setTransformOptions((prev) => ({
                      ...prev,
                      backgroundMode: 'custom',
                    }))
                  }
                  className={`text-xs ${
                    transformOptions.backgroundMode === 'custom'
                      ? 'text-orange-400 font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Custom Color
                </button>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={transformOptions.customBgColor}
                    onChange={(e) =>
                      setTransformOptions((prev) => ({
                        ...prev,
                        backgroundMode: 'custom',
                        customBgColor: e.target.value,
                      }))
                    }
                    className="w-6 h-6 rounded border border-white/10 bg-transparent cursor-pointer"
                  />
                  <span className="text-xs font-mono text-slate-400">
                    {transformOptions.customBgColor}
                  </span>
                </div>
              </div>
            </div>

            {/* Debug Overlays */}
            <div className="p-4 space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-300">Debug Overlays</h3>
              <div className="space-y-1.5">
                {(
                  [
                    { key: 'bones', label: 'Bones & Paths' },
                    { key: 'regions', label: 'Region Bounds' },
                    { key: 'meshes', label: 'Mesh Triangles & Hull' },
                    { key: 'bounds', label: 'Bounding Boxes' },
                    { key: 'origin', label: 'Origin Crosshair (0, 0)' },
                  ] as Array<{ key: keyof DebugOverlayOptions; label: string }>
                ).map((item) => (
                  <label
                    key={item.key}
                    className="flex items-center justify-between py-1 text-xs text-slate-300 cursor-pointer hover:text-white"
                  >
                    <span>{item.label}</span>
                    <input
                      type="checkbox"
                      checked={debugOptions[item.key]}
                      onChange={(e) =>
                        setDebugOptions((prev) => ({
                          ...prev,
                          [item.key]: e.target.checked,
                        }))
                      }
                      className="w-4 h-4 accent-orange-500"
                    />
                  </label>
                ))}
                <label className="flex items-center justify-between py-1 text-xs text-slate-300 cursor-pointer hover:text-white">
                  <span>Stage Reference Grid</span>
                  <input
                    type="checkbox"
                    checked={showGrid}
                    onChange={(e) => setShowGrid(e.target.checked)}
                    className="w-4 h-4 accent-orange-500"
                  />
                </label>
                <div className="flex items-center justify-between pt-1 text-xs text-slate-300">
                  <span>Camera Safe Frame</span>
                  <div className="flex items-center gap-1 bg-[#171B24] border border-white/[0.08] rounded p-0.5">
                    {(['off', '9:16', '16:9'] as const).map((cf) => (
                      <button
                        key={cf}
                        type="button"
                        onClick={() => setCameraFrame(cf)}
                        className={`px-1.5 py-0.5 text-[10px] font-mono rounded ${
                          cameraFrame === cf
                            ? 'bg-amber-500/25 text-amber-200 font-semibold'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {cf}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Transform & Blend */}
            <div className="p-4 space-y-3">
              <h3 className="text-xs font-semibold text-slate-300">Transform & Texture</h3>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setTransformOptions((p) => ({ ...p, flipX: !p.flipX }))
                  }
                  className={`py-1.5 px-2.5 text-xs rounded-md border transition-colors ${
                    transformOptions.flipX
                      ? 'bg-orange-500/15 border-orange-500 text-white font-medium'
                      : 'bg-[#171B24] border-white/[0.08] text-slate-300'
                  }`}
                >
                  Flip X
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setTransformOptions((p) => ({ ...p, flipY: !p.flipY }))
                  }
                  className={`py-1.5 px-2.5 text-xs rounded-md border transition-colors ${
                    transformOptions.flipY
                      ? 'bg-orange-500/15 border-orange-500 text-white font-medium'
                      : 'bg-[#171B24] border-white/[0.08] text-slate-300'
                  }`}
                >
                  Flip Y
                </button>
              </div>

              <StudioSlider
                variant="spine"
                label="Skeleton Scale"
                value={transformOptions.scale}
                min={0.25}
                max={2.5}
                step={0.05}
                decimals={2}
                unit="x"
                onChange={(val) =>
                  setTransformOptions((p) => ({
                    ...p,
                    scale: val,
                  }))
                }
              />

              <div className="space-y-1.5 pt-1">
                <label className="block text-xs text-slate-400">
                  Premultiplied Alpha (PMA)
                </label>
                <div className="grid grid-cols-3 gap-1 p-1 bg-[#171B24] border border-white/[0.08] rounded-lg">
                  {(
                    [
                      { id: 'auto', label: 'Auto' },
                      { id: 'on', label: 'On' },
                      { id: 'off', label: 'Off' },
                    ] as Array<{ id: PmaMode; label: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        setTransformOptions((p) => ({ ...p, pmaMode: m.id }))
                      }
                      className={`py-1 text-xs rounded transition-colors ${
                        transformOptions.pmaMode === m.id
                          ? 'bg-white/15 text-white font-medium'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Transition mix between animations */}
            <div className="p-4">
              <StudioSlider
                variant="spine"
                label="Transition Mix"
                value={mixDuration}
                min={0}
                max={0.6}
                step={0.05}
                decimals={2}
                unit="s"
                onChange={setMixDuration}
              />
            </div>

            {/* Spine Runtime Version Override */}
            <div className="p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-300">Spine Runtime</h3>
                <span className="text-xs font-mono text-slate-400">
                  v{activeRuntimeVersion}
                </span>
              </div>
              <select
                value={versionPref}
                onChange={(e) => setVersionPref(e.target.value as SpineVersionTag)}
                className="w-full px-3 py-1.5 text-xs bg-[#171B24] border border-white/10 rounded-lg text-slate-100 focus:outline-none focus:border-orange-500/60"
              >
                <option value="auto">Auto-detect ({spineVersion || '4.3'})</option>
                <option value="4.3">Spine 4.3 (Built-in)</option>
                <option value="4.2">Spine 4.2</option>
                <option value="4.1">Spine 4.1 (Built-in)</option>
                <option value="4.0">Spine 4.0 (Built-in)</option>
                <option value="3.8">Spine 3.8 (Built-in)</option>
                <option value="3.7">Spine 3.3 – 3.7 (Built-in)</option>
              </select>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Supports dragging & dropping .json, .skel, .atlas, .png, folders, or .zip archives.
              </p>
            </div>
          </aside>
          )}
        </div>
      )}

      </div>

      {/* Batch Render Modal */}
      {activeBundle && (
        <BatchExportModal
          open={batchModalOpen}
          onClose={() => setBatchModalOpen(false)}
          bundle={activeBundle}
          animations={animations}
          initialSelected={batchInitialSelected}
          activeSkin={activeSkin}
          versionPref={versionPref}
          pmaMode={transformOptions.pmaMode}
          flipX={transformOptions.flipX}
          flipY={transformOptions.flipY}
          onExportCompleted={() => {}}
        />
      )}
      </div>
      )}

      {/* Animation Library (kept mounted so scanned folders, tags and previews persist across tab switches) */}
      <div
        className={
          mainApp === 'library'
            ? 'flex-1 flex min-h-0 overflow-hidden'
            : 'hidden'
        }
      >
        <AnimationLibraryApp isActive={mainApp === 'library'} onOpenJsonPreview={() => setMainApp('spine')} />
      </div>

      {/* Global Drag & Drop Overlay (SpineStage Tab) */}
      {mainApp === 'spine' && isDraggingOver && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0D11]/85 backdrop-blur-sm border-2 border-dashed border-orange-500 m-4 rounded-2xl pointer-events-none">
          <div className="flex flex-col items-center text-center gap-3 px-6">
            <Upload className="w-12 h-12 text-orange-400" />
            <h2 className="text-xl font-semibold text-white">
              Drop Spine 2D Files or Folder Here
            </h2>
            <p className="text-sm text-slate-300 max-w-md">
              Supports (.json or .skel + .atlas + .png), root export folders, or .zip archives
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
