import {
  BudgetConfig,
  OperationLogEntry,
  SavedToolPreset,
  SequenceMeta,
  VfxFolderGroup,
  VfxSequence,
} from '../types/vfx';
import { computeVramBytes } from './spineVfxUtils';

export interface SequenceQaIssue {
  code:
    | 'frame-gap'
    | 'over-budget-size'
    | 'over-budget-frames'
    | 'over-budget-vram'
    | 'non-mod4'
    | 'zero-byte-frame';
  severity: 'error' | 'warn';
  message: string;
}

export interface SequenceQaReport {
  sequence: VfxSequence;
  vramBytes: number;
  diskBytes: number;
  issues: SequenceQaIssue[];
  isOverBudget: boolean;
  overBudget: boolean;
}

export interface DuplicateCandidateGroup {
  signature: string;
  sequences: VfxSequence[];
  reason: string;
}

export interface LibraryQaSummary {
  totalSequences: number;
  totalFolders: number;
  emptyFolders: number;
  totalFrames: number;
  totalDiskBytes: number;
  totalEstimatedVramBytes: number;
  overBudgetCount: number;
  frameGapCount: number;
  nonMod4Count: number;
  zeroByteCount: number;
  reports: SequenceQaReport[];
  topHeaviest: SequenceQaReport[];
  duplicateGroups: DuplicateCandidateGroup[];
}

export const DEFAULT_BUDGET_CONFIG: BudgetConfig = {
  enabled: true,
  maxWidth: 512,
  maxHeight: 512,
  maxFrames: 24,
  maxVramMb: 8,
};

export const DEFAULT_SEQUENCE_META: SequenceMeta = {
  tags: [],
  rating: 0,
  status: 'none',
  notes: '',
  collections: [],
};

const META_STORAGE_KEY = 'seqdeck_seq_meta_v1';
const BUDGET_STORAGE_KEY = 'seqdeck_budget_v1';
const PRESETS_STORAGE_KEY = 'seqdeck_tool_presets_v1';
const LOG_STORAGE_KEY = 'seqdeck_operation_log_v1';
const COLLECTIONS_STORAGE_KEY = 'seqdeck_collections_v1';

export function loadAllSequenceMeta(): Record<string, SequenceMeta> {
  try {
    const raw = localStorage.getItem(META_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, SequenceMeta>;
  } catch {
    return {};
  }
}

export function saveAllSequenceMeta(meta: Record<string, SequenceMeta>): void {
  try {
    localStorage.setItem(META_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // Quota fallback
  }
}

export function loadBudgetConfig(): BudgetConfig {
  try {
    const raw = localStorage.getItem(BUDGET_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_BUDGET_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      enabled: parsed.enabled !== false,
      maxWidth: Number(parsed.maxWidth) || DEFAULT_BUDGET_CONFIG.maxWidth,
      maxHeight: Number(parsed.maxHeight) || DEFAULT_BUDGET_CONFIG.maxHeight,
      maxFrames: Number(parsed.maxFrames) || DEFAULT_BUDGET_CONFIG.maxFrames,
      maxVramMb: Number(parsed.maxVramMb) || DEFAULT_BUDGET_CONFIG.maxVramMb,
    };
  } catch {
    return { ...DEFAULT_BUDGET_CONFIG };
  }
}

export function saveBudgetConfig(cfg: BudgetConfig): void {
  try {
    localStorage.setItem(BUDGET_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore
  }
}

export function loadSavedPresets(): SavedToolPreset[] {
  try {
    const raw = localStorage.getItem(PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function savePresetsList(presets: SavedToolPreset[]): void {
  try {
    localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(presets));
  } catch {
    // Ignore
  }
}

export function loadOperationLog(): OperationLogEntry[] {
  try {
    const raw = localStorage.getItem(LOG_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function appendOperationLog(
  action: OperationLogEntry['action'],
  target: string,
  detail: string
): OperationLogEntry[] {
  const current = loadOperationLog();
  const next: OperationLogEntry[] = [
    {
      id: `op_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      action,
      target,
      detail,
    },
    ...current,
  ].slice(0, 120);
  try {
    localStorage.setItem(LOG_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

export function loadCollections(): string[] {
  try {
    const raw = localStorage.getItem(COLLECTIONS_STORAGE_KEY);
    if (!raw) return ['Hero Skills', 'Boss Attacks', 'UI Polish'];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : ['Hero Skills', 'Boss Attacks', 'UI Polish'];
  } catch {
    return ['Hero Skills', 'Boss Attacks', 'UI Polish'];
  }
}

export function saveCollections(list: string[]): void {
  try {
    localStorage.setItem(COLLECTIONS_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Ignore
  }
}

export function evaluateSequenceQa(seq: VfxSequence, budget: BudgetConfig): SequenceQaReport {
  const issues: SequenceQaIssue[] = [];
  const w = seq.width ?? 0;
  const h = seq.height ?? 0;
  const frameCount = seq.frames.length;
  const diskBytes = seq.frames.reduce((acc, f) => acc + (f.sizeBytes ?? 0), 0);
  const vramBytes = w > 0 && h > 0 ? computeVramBytes(frameCount, w, h) : 0;

  let isOverBudget = false;

  if (frameCount > budget.maxFrames) {
    isOverBudget = true;
    issues.push({
      code: 'over-budget-frames',
      severity: 'error',
      message: `${frameCount} frames exceeds budget (${budget.maxFrames}f)`,
    });
  }

  if (w > 0 && h > 0 && (w > budget.maxWidth || h > budget.maxHeight)) {
    isOverBudget = true;
    issues.push({
      code: 'over-budget-size',
      severity: 'error',
      message: `${w}×${h}px exceeds ${budget.maxWidth}×${budget.maxHeight}px`,
    });
  }

  const maxVramBytes = budget.maxVramMb * 1024 * 1024;
  if (vramBytes > maxVramBytes) {
    isOverBudget = true;
    issues.push({
      code: 'over-budget-vram',
      severity: 'error',
      message: `${(vramBytes / (1024 * 1024)).toFixed(2)} MB VRAM > ${budget.maxVramMb} MB`,
    });
  }

  if (w > 0 && h > 0 && (w % 4 !== 0 || h % 4 !== 0)) {
    issues.push({
      code: 'non-mod4',
      severity: 'warn',
      message: `Dimensions ${w}×${h} not divisible by 4 (ASTC/ETC2 unfriendly)`,
    });
  }

  const nums = seq.frames
    .map((f) => f.frameNumber)
    .filter((n): n is number => n !== null)
    .sort((a, b) => a - b);
  if (nums.length >= 2) {
    const missing: number[] = [];
    for (let i = 1; i < nums.length; i++) {
      const diff = nums[i] - nums[i - 1];
      if (diff > 1) {
        missing.push(nums[i - 1] + 1);
      }
    }
    if (missing.length > 0) {
      issues.push({
        code: 'frame-gap',
        severity: 'warn',
        message: `Missing frame number(s) near #${missing.slice(0, 3).join(', #')}`,
      });
    }
  }

  const zeroFrames = seq.frames.filter((f) => typeof f.sizeBytes === 'number' && f.sizeBytes === 0);
  if (zeroFrames.length > 0) {
    issues.push({
      code: 'zero-byte-frame',
      severity: 'error',
      message: `${zeroFrames.length} corrupted 0-byte frame(s)`,
    });
  }

  return {
    sequence: seq,
    vramBytes,
    diskBytes,
    issues,
    isOverBudget,
    overBudget: isOverBudget,
  };
}

export function analyzeLibraryQa(
  groups: VfxFolderGroup[],
  budget: BudgetConfig
): LibraryQaSummary {
  const reports: SequenceQaReport[] = [];
  let totalFrames = 0;
  let totalDiskBytes = 0;
  let totalEstimatedVramBytes = 0;
  let emptyFolders = 0;
  let overBudgetCount = 0;
  let frameGapCount = 0;
  let nonMod4Count = 0;
  let zeroByteCount = 0;

  const sigBuckets = new Map<string, VfxSequence[]>();

  for (const g of groups) {
    if (g.sequences.length === 0) emptyFolders++;
    for (const seq of g.sequences) {
      const rep = evaluateSequenceQa(seq, budget);
      reports.push(rep);
      totalFrames += seq.frames.length;
      totalDiskBytes += rep.diskBytes;
      totalEstimatedVramBytes += rep.vramBytes;
      if (rep.isOverBudget) overBudgetCount++;
      if (rep.issues.some((i) => i.code === 'frame-gap')) frameGapCount++;
      if (rep.issues.some((i) => i.code === 'non-mod4')) nonMod4Count++;
      if (rep.issues.some((i) => i.code === 'zero-byte-frame')) zeroByteCount++;

      const normName = seq.name.toLowerCase().replace(/[\s_-]+/g, '');
      const f0Size = seq.frames[0]?.sizeBytes ?? 0;
      const sig = `${normName}|${seq.frames.length}|${f0Size > 0 ? Math.round(f0Size / 512) : 'x'}`;
      const list = sigBuckets.get(sig) || [];
      list.push(seq);
      sigBuckets.set(sig, list);
    }
  }

  const topHeaviest = [...reports]
    .sort((a, b) => {
      if (b.vramBytes !== a.vramBytes) return b.vramBytes - a.vramBytes;
      if (b.diskBytes !== a.diskBytes) return b.diskBytes - a.diskBytes;
      return b.sequence.frames.length - a.sequence.frames.length;
    })
    .slice(0, 25);

  const duplicateGroups: DuplicateCandidateGroup[] = [];
  for (const [signature, seqs] of sigBuckets.entries()) {
    if (seqs.length >= 2) {
      duplicateGroups.push({
        signature,
        sequences: seqs,
        reason: `Matching name & ${seqs[0].frames.length} frames`,
      });
    }
  }
  duplicateGroups.sort((a, b) => b.sequences.length - a.sequences.length);

  return {
    totalSequences: reports.length,
    totalFolders: groups.length,
    emptyFolders,
    totalFrames,
    totalDiskBytes,
    totalEstimatedVramBytes,
    overBudgetCount,
    frameGapCount,
    nonMod4Count,
    zeroByteCount,
    reports,
    topHeaviest,
    duplicateGroups: duplicateGroups.slice(0, 40),
  };
}
