var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// tools/seqscan/scan_seqs.ts
var fs = __toESM(require("node:fs"), 1);
var path = __toESM(require("node:path"), 1);

// src/vfxStudio/utils/thumbDiskCache.ts
var DB_NAME = "seqdeck_thumb_cache_v1";
var STORE_NAME = "thumbs";
var MAX_STORED_ENTRIES = 4500;
var dbPromise = null;
function openThumbDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "key" });
        store.createIndex("ts", "ts", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Failed to open thumb cache DB"));
  });
  return dbPromise;
}
async function getDiskCachedThumb(key) {
  try {
    const db = await openThumbDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => {
        const rec = req.result;
        resolve(rec?.blob ?? null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}
var writeCounter = 0;
async function putDiskCachedThumb(key, blob) {
  try {
    const db = await openThumbDb();
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put({ key, blob, ts: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    writeCounter++;
    if (writeCounter % 150 === 0) {
      void pruneDiskThumbCache(MAX_STORED_ENTRIES);
    }
  } catch {
  }
}
async function deleteDiskCachedThumbPrefix(prefix) {
  try {
    const db = await openThumbDb();
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const k = String(cursor.key);
        if (k.startsWith(prefix)) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
  }
}
async function pruneDiskThumbCache(limit) {
  try {
    const db = await openThumbDb();
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const countReq = store.count();
      countReq.onsuccess = () => {
        const total = countReq.result;
        if (total <= limit) return;
        const toDelete = total - Math.floor(limit * 0.85);
        let deleted = 0;
        const idx = store.index("ts");
        const curReq = idx.openCursor();
        curReq.onsuccess = () => {
          const cursor = curReq.result;
          if (!cursor || deleted >= toDelete) return;
          cursor.delete();
          deleted++;
          cursor.continue();
        };
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
  }
}

// src/vfxStudio/utils/lruMediaCache.ts
var ThumbnailLruCache = class {
  constructor(maxEntries = 220) {
    this.map = /* @__PURE__ */ new Map();
    this.inflight = /* @__PURE__ */ new Map();
    this.maxEntries = maxEntries;
  }
  get(key) {
    const val = this.map.get(key);
    if (val !== void 0) {
      this.map.delete(key);
      this.map.set(key, val);
    }
    return val;
  }
  set(key, url) {
    if (this.map.has(key)) {
      const prev = this.map.get(key);
      if (prev !== url && prev.startsWith("blob:")) {
        URL.revokeObjectURL(prev);
      }
      this.map.delete(key);
    }
    this.map.set(key, url);
    while (this.map.size > this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === void 0) break;
      const oldestUrl = this.map.get(oldestKey);
      this.map.delete(oldestKey);
      if (oldestUrl && oldestUrl.startsWith("blob:")) {
        URL.revokeObjectURL(oldestUrl);
      }
    }
  }
  invalidatePrefix(prefix) {
    for (const [k, url] of Array.from(this.map.entries())) {
      if (k.startsWith(prefix)) {
        this.map.delete(k);
        if (url.startsWith("blob:")) {
          URL.revokeObjectURL(url);
        }
      }
    }
    void deleteDiskCachedThumbPrefix(prefix);
  }
  clear() {
    for (const url of this.map.values()) {
      if (url.startsWith("blob:")) {
        URL.revokeObjectURL(url);
      }
    }
    this.map.clear();
    this.inflight.clear();
  }
  async loadThumbnail(key, frame) {
    const cached = this.get(key);
    if (cached) return cached;
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const promise = (async () => {
      try {
        if (frame.url && frame.url.startsWith("data:")) {
          this.set(key, frame.url);
          return frame.url;
        }
        const diskKey = `${key}|${frame.name}|${frame.sizeBytes ?? 0}`;
        const diskBlob = await getDiskCachedThumb(diskKey);
        if (diskBlob) {
          const url = URL.createObjectURL(diskBlob);
          this.set(key, url);
          return url;
        }
        const blob = await resolveFrameBlob(frame);
        if (!blob) return null;
        const thumbBlob = await downscaleBlobToThumbBlob(blob, 240, 150);
        const thumbUrl = URL.createObjectURL(thumbBlob);
        this.set(key, thumbUrl);
        void putDiskCachedThumb(diskKey, thumbBlob);
        return thumbUrl;
      } catch {
        return null;
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, promise);
    return promise;
  }
};
var thumbnailCache = new ThumbnailLruCache(220);
async function resolveFrameBlob(frame) {
  if (frame.file) return frame.file;
  if (frame.fileHandle) {
    try {
      return await frame.fileHandle.getFile();
    } catch {
      return null;
    }
  }
  if (frame.url) {
    const resp = await fetch(frame.url);
    return await resp.blob();
  }
  return null;
}
async function downscaleBlobToThumbBlob(blob, maxW = 240, maxH = 150) {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(blob);
    try {
      const scale = Math.min(maxW / bitmap.width, maxH / bitmap.height, 1);
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, w, h);
      }
      const outBlob = await new Promise(
        (resolve) => canvas.toBlob((b) => resolve(b), "image/webp", 0.84)
      );
      if (outBlob) return outBlob;
      const pngFallback = await new Promise(
        (resolve) => canvas.toBlob((b) => resolve(b), "image/png")
      );
      if (pngFallback) return pngFallback;
    } finally {
      bitmap.close();
    }
  }
  return blob;
}

// src/vfxStudio/utils/fileSystemStream.ts
var IMAGE_EXTENSIONS = /* @__PURE__ */ new Set([".png", ".webp", ".jpg", ".jpeg"]);
var naturalCollator = new Intl.Collator(void 0, {
  numeric: true,
  sensitivity: "base"
});
function naturalSort(a, b) {
  return naturalCollator.compare(a, b);
}
function isSupportedImage(filename) {
  const dot = filename.lastIndexOf(".");
  if (dot < 0) return false;
  return IMAGE_EXTENSIONS.has(filename.slice(dot).toLowerCase());
}
function parseSequenceFilename(filename, fallbackFolderName = "sequence") {
  const dotIdx = filename.lastIndexOf(".");
  const rawBase = dotIdx >= 0 ? filename.slice(0, dotIdx) : filename;
  const extension = dotIdx >= 0 ? filename.slice(dotIdx).toLowerCase() : ".png";
  const pureDigits = /^(\d+)$/.exec(rawBase);
  if (pureDigits) {
    const digits = pureDigits[1];
    const stem = fallbackFolderName || "sequence";
    return {
      stem,
      separator: "_",
      frameNumber: parseInt(digits, 10),
      padding: digits.length,
      tailSuffix: "",
      extension,
      groupKey: `${stem.toLowerCase()}||${extension}`,
      baseDisplayName: stem
    };
  }
  const parenMatch = /^(.*?)(\s*)\((\d+)\)(.*)$/.exec(rawBase);
  if (parenMatch && parenMatch[1].trim().length > 0) {
    const stem = parenMatch[1].trimEnd();
    const digits = parenMatch[3];
    const tailSuffix = parenMatch[4] || "";
    const baseDisplayName = `${stem}${tailSuffix}`;
    return {
      stem,
      separator: "_",
      frameNumber: parseInt(digits, 10),
      padding: digits.length,
      tailSuffix,
      extension,
      groupKey: `${stem.toLowerCase()}|${tailSuffix.toLowerCase()}|${extension}`,
      baseDisplayName
    };
  }
  const sepDigitsMatch = /^(.*)([._\-\s]+)(\d+)$/.exec(rawBase);
  if (sepDigitsMatch && sepDigitsMatch[1].length > 0) {
    const stem = sepDigitsMatch[1];
    const separator = sepDigitsMatch[2];
    const digits = sepDigitsMatch[3];
    return {
      stem,
      separator,
      frameNumber: parseInt(digits, 10),
      padding: digits.length,
      tailSuffix: "",
      extension,
      groupKey: `${stem.toLowerCase()}||${extension}`,
      baseDisplayName: stem
    };
  }
  const attachedDigitsMatch = /^(.*[^\d])(\d+)$/.exec(rawBase);
  if (attachedDigitsMatch && attachedDigitsMatch[1].length > 0) {
    const stem = attachedDigitsMatch[1];
    const digits = attachedDigitsMatch[2];
    return {
      stem,
      separator: "",
      frameNumber: parseInt(digits, 10),
      padding: digits.length,
      tailSuffix: "",
      extension,
      groupKey: `${stem.toLowerCase()}||${extension}`,
      baseDisplayName: stem
    };
  }
  const embeddedMatch = /^(.*?)([._\-\s]+)(\d+)([._\-\s]+[a-zA-Z][a-zA-Z0-9._\-\s]*)$/.exec(rawBase);
  if (embeddedMatch && embeddedMatch[1].length > 0) {
    const stem = embeddedMatch[1];
    const separator = embeddedMatch[2];
    const digits = embeddedMatch[3];
    const tailSuffix = embeddedMatch[4];
    const baseDisplayName = `${stem}${tailSuffix}`;
    return {
      stem,
      separator,
      frameNumber: parseInt(digits, 10),
      padding: digits.length,
      tailSuffix,
      extension,
      groupKey: `${stem.toLowerCase()}|${tailSuffix.toLowerCase()}|${extension}`,
      baseDisplayName
    };
  }
  return {
    stem: rawBase,
    separator: "_",
    frameNumber: null,
    padding: 4,
    tailSuffix: "",
    extension,
    groupKey: `${rawBase.toLowerCase()}||${extension}`,
    baseDisplayName: rawBase
  };
}
function splitFolderFilesIntoSequences(folderPath, folderDisplayName, rawFiles) {
  const validFiles = rawFiles.filter((item) => isSupportedImage(item.name));
  if (validFiles.length === 0) return [];
  const buckets = /* @__PURE__ */ new Map();
  for (const raw of validFiles) {
    const parsed = parseSequenceFilename(raw.name, folderDisplayName);
    const existing = buckets.get(parsed.groupKey);
    if (existing) {
      existing.items.push({ raw, parsed });
    } else {
      buckets.set(parsed.groupKey, { parsed, items: [{ raw, parsed }] });
    }
  }
  const displayNameCounts = /* @__PURE__ */ new Map();
  for (const bucket of buckets.values()) {
    const key = bucket.parsed.baseDisplayName.toLowerCase();
    displayNameCounts.set(key, (displayNameCounts.get(key) || 0) + 1);
  }
  const sequences = [];
  for (const bucket of buckets.values()) {
    bucket.items.sort((a, b) => {
      if (a.parsed.frameNumber !== null && b.parsed.frameNumber !== null) {
        if (a.parsed.frameNumber !== b.parsed.frameNumber) {
          return a.parsed.frameNumber - b.parsed.frameNumber;
        }
      }
      return naturalSort(a.raw.name, b.raw.name);
    });
    const frames = bucket.items.map(({ raw, parsed }) => ({
      name: raw.name,
      url: raw.url,
      sizeBytes: raw.sizeBytes ?? raw.file?.size,
      frameNumber: parsed.frameNumber,
      file: raw.file,
      fileHandle: raw.fileHandle
    }));
    const hasDupExt = (displayNameCounts.get(bucket.parsed.baseDisplayName.toLowerCase()) || 0) > 1;
    const seqName = hasDupExt ? `${bucket.parsed.baseDisplayName}${bucket.parsed.extension}` : bucket.parsed.baseDisplayName;
    const maxPad = bucket.items.reduce((max, it) => Math.max(max, it.parsed.padding), 0);
    const id = `${folderPath}::${seqName.toLowerCase()}::${bucket.parsed.extension}`;
    sequences.push({
      id,
      name: seqName,
      stem: bucket.parsed.stem,
      separator: bucket.parsed.separator,
      padding: maxPad || 4,
      tailSuffix: bucket.parsed.tailSuffix,
      extension: bucket.parsed.extension,
      folderPath,
      groupName: folderDisplayName,
      relativePath: folderPath ? `${folderPath}/${seqName}` : seqName,
      frames
    });
  }
  sequences.sort((a, b) => naturalSort(a.name, b.name));
  return sequences;
}

// tools/seqscan/scan_seqs.ts
var [root, outFile, ...rest] = process.argv.slice(2);
var skip = /* @__PURE__ */ new Set(["node_modules", "__MACOSX", "_thumbs", "_library"]);
for (let i = 0; i < rest.length; i++) if (rest[i] === "--skip" && rest[i + 1]) skip.add(rest[++i]);
var out = [];
var spineFolders = 0;
function walk(dir, rel, spineAbove) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  const spineHere = entries.some((e) => e.isFile() && /\.(json|skel|atlas)$/i.test(e.name));
  const spine = spineAbove || spineHere;
  if (spine) spineFolders++;
  if (!spine) {
    const raws = entries.filter((e) => e.isFile() && isSupportedImage(e.name)).map((e) => ({ name: e.name }));
    if (raws.length > 0) {
      const folderPath = rel.join("/");
      for (const seq of splitFolderFilesIntoSequences(folderPath, rel[rel.length - 1] ?? path.basename(root), raws)) {
        out.push({ id: `seq::${seq.id}`, folder: folderPath, name: seq.name, frames: seq.frames.map((f) => f.name) });
      }
    }
  }
  for (const e of entries) {
    if (e.isDirectory() && !e.name.startsWith(".") && !skip.has(e.name)) walk(path.join(dir, e.name), [...rel, e.name], spine);
  }
}
walk(root, [], false);
fs.writeFileSync(outFile, JSON.stringify(out));
console.log(`${out.length} image sequences/single images outside spine folders (${spineFolders} spine folders skipped)`);
