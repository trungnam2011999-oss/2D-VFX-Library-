import { parseSpineFilesInput } from '../utils/spineFileLoader';
import type { SpineBundleFiles } from '../types/spine';
import type { LibraryAsset } from './types';

const RELEVANT = /\.(json|skel|bytes|atlas|txt|png|jpe?g|webp|avif)$/i;

type HandleEx = FileSystemDirectoryHandle & { values?: () => AsyncIterable<FileSystemHandle> };

/** Loads the original spine files (json/skel + atlas + textures) that sit in the asset's folder. */
export async function loadBundleForAsset(asset: LibraryAsset): Promise<SpineBundleFiles | null> {
  const h = asset.dir as HandleEx;
  if (typeof h.values !== 'function') return null;

  const files: File[] = [];
  for await (const entry of h.values()) {
    if (entry.kind !== 'file' || !RELEVANT.test(entry.name)) continue;
    try {
      const file = await (entry as FileSystemFileHandle).getFile();
      Object.defineProperty(file, 'webkitRelativePath', {
        value: `${asset.dir.name}/${file.name}`,
        configurable: true,
      });
      files.push(file);
    } catch {
      // unreadable file, skip
    }
  }

  const { bundles } = await parseSpineFilesInput(files);
  return (
    bundles.find((b) => b.skeletonFileName === asset.skeletonFile) ?? bundles[0] ?? null
  );
}
