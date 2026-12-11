import type {
  WorkspaceFileItem,
  WorkspaceFileKind,
  WorkspaceFolderNode,
} from '../types/spine';

const KIND_ORDER: Record<WorkspaceFileKind, number> = {
  'spine-binary': 0,
  'spine-json': 1,
  atlas: 2,
  image: 3,
  other: 4,
};

const NAME_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

function joinPath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name;
}

export function recomputeTreeCounts(node: WorkspaceFolderNode): WorkspaceFolderNode {
  const folders = node.folders
    .map((sub) => recomputeTreeCounts(sub))
    .sort((a, b) => NAME_COLLATOR.compare(a.name, b.name));

  const files = [...node.files].sort((a, b) => {
    const kDiff = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    if (kDiff !== 0) return kDiff;
    return NAME_COLLATOR.compare(a.name, b.name);
  });

  let skelCount = files.filter((f) => Boolean(f.bundleId)).length;
  let totalCount = files.length;

  for (const sub of folders) {
    skelCount += sub.skeletonCount;
    totalCount += sub.totalFileCount;
  }

  return {
    ...node,
    folders,
    files,
    skeletonCount: skelCount,
    totalFileCount: totalCount,
  };
}

function updateFolderSubtreePaths(
  folder: WorkspaceFolderNode,
  newParentPath: string,
  pathUpdates: Map<string, string>
): WorkspaceFolderNode {
  const oldPath = folder.path;
  const newPath = joinPath(newParentPath, folder.name);
  if (oldPath !== newPath) {
    pathUpdates.set(oldPath, newPath);
  }

  const nextFiles = folder.files.map((f) => {
    const nextFilePath = joinPath(newPath, f.name);
    if (f.path !== nextFilePath) {
      pathUpdates.set(f.path, nextFilePath);
    }
    return {
      ...f,
      path: nextFilePath,
      folderPath: newPath,
    };
  });

  const nextFolders = folder.folders.map((sub) =>
    updateFolderSubtreePaths(sub, newPath, pathUpdates)
  );

  return {
    ...folder,
    path: newPath,
    files: nextFiles,
    folders: nextFolders,
  };
}

function detachFolderByPath(
  node: WorkspaceFolderNode,
  targetPath: string
): { node: WorkspaceFolderNode; detached: WorkspaceFolderNode | null } {
  let detached: WorkspaceFolderNode | null = null;
  const remainingFolders: WorkspaceFolderNode[] = [];

  for (const sub of node.folders) {
    if (sub.path === targetPath) {
      detached = sub;
    } else {
      const res = detachFolderByPath(sub, targetPath);
      if (res.detached) detached = res.detached;
      remainingFolders.push(res.node);
    }
  }

  if (!detached) return { node, detached: null };
  return {
    node: { ...node, folders: remainingFolders },
    detached,
  };
}

function detachFileByPath(
  node: WorkspaceFolderNode,
  targetPath: string
): { node: WorkspaceFolderNode; detached: WorkspaceFileItem | null } {
  const idx = node.files.findIndex((f) => f.path === targetPath);
  if (idx >= 0) {
    const detached = node.files[idx];
    const remainingFiles = [...node.files.slice(0, idx), ...node.files.slice(idx + 1)];
    return { node: { ...node, files: remainingFiles }, detached };
  }

  let detached: WorkspaceFileItem | null = null;
  const nextFolders = node.folders.map((sub) => {
    if (detached) return sub;
    const res = detachFileByPath(sub, targetPath);
    if (res.detached) detached = res.detached;
    return res.node;
  });

  if (!detached) return { node, detached: null };
  return { node: { ...node, folders: nextFolders }, detached };
}

function insertFolderAt(
  node: WorkspaceFolderNode,
  targetParentPath: string,
  folderToInsert: WorkspaceFolderNode,
  pathUpdates: Map<string, string>
): WorkspaceFolderNode {
  if (node.path === targetParentPath) {
    // Avoid duplicate folder name in destination
    const existingNames = new Set(node.folders.map((f) => f.name.toLowerCase()));
    let finalName = folderToInsert.name;
    let counter = 2;
    while (existingNames.has(finalName.toLowerCase())) {
      finalName = `${folderToInsert.name} (${counter++})`;
    }
    const updated = updateFolderSubtreePaths(
      { ...folderToInsert, name: finalName },
      targetParentPath,
      pathUpdates
    );
    return {
      ...node,
      folders: [...node.folders, updated],
    };
  }

  return {
    ...node,
    folders: node.folders.map((sub) =>
      insertFolderAt(sub, targetParentPath, folderToInsert, pathUpdates)
    ),
  };
}

function insertFileAt(
  node: WorkspaceFolderNode,
  targetParentPath: string,
  fileToInsert: WorkspaceFileItem,
  pathUpdates: Map<string, string>
): WorkspaceFolderNode {
  if (node.path === targetParentPath) {
    const nextPath = joinPath(targetParentPath, fileToInsert.name);
    if (fileToInsert.path !== nextPath) {
      pathUpdates.set(fileToInsert.path, nextPath);
    }
    const updatedFile: WorkspaceFileItem = {
      ...fileToInsert,
      path: nextPath,
      folderPath: targetParentPath,
    };
    return {
      ...node,
      files: [...node.files, updatedFile],
    };
  }

  return {
    ...node,
    folders: node.folders.map((sub) =>
      insertFileAt(sub, targetParentPath, fileToInsert, pathUpdates)
    ),
  };
}

export function moveNodeInTree(
  root: WorkspaceFolderNode,
  sourceType: 'folder' | 'file',
  sourcePath: string,
  targetFolderPath: string
): { tree: WorkspaceFolderNode; pathUpdates: Map<string, string> } {
  const pathUpdates = new Map<string, string>();
  if (!sourcePath) return { tree: root, pathUpdates };

  if (sourceType === 'folder') {
    // Cannot drop a folder into itself or its descendant
    if (
      targetFolderPath === sourcePath ||
      targetFolderPath.startsWith(`${sourcePath}/`)
    ) {
      return { tree: root, pathUpdates };
    }
    // Check if already in targetFolderPath
    const currentParent = sourcePath.includes('/')
      ? sourcePath.slice(0, sourcePath.lastIndexOf('/'))
      : '';
    if (currentParent === targetFolderPath) {
      return { tree: root, pathUpdates };
    }

    const { node: withoutSource, detached } = detachFolderByPath(root, sourcePath);
    if (!detached) return { tree: root, pathUpdates };

    const inserted = insertFolderAt(
      withoutSource,
      targetFolderPath,
      detached,
      pathUpdates
    );
    return { tree: recomputeTreeCounts(inserted), pathUpdates };
  }

  // File move
  const currentParent = sourcePath.includes('/')
    ? sourcePath.slice(0, sourcePath.lastIndexOf('/'))
    : '';
  if (currentParent === targetFolderPath) {
    return { tree: root, pathUpdates };
  }

  const { node: withoutFile, detached } = detachFileByPath(root, sourcePath);
  if (!detached) return { tree: root, pathUpdates };

  const inserted = insertFileAt(withoutFile, targetFolderPath, detached, pathUpdates);
  return { tree: recomputeTreeCounts(inserted), pathUpdates };
}

export function renameNodeInTree(
  root: WorkspaceFolderNode,
  targetType: 'folder' | 'file',
  targetPath: string,
  rawNewName: string
): {
  tree: WorkspaceFolderNode;
  pathUpdates: Map<string, string>;
  renamedBundleId?: string;
  newFileName?: string;
} {
  const newName = rawNewName.trim().replace(/[\\/]/g, '');
  const pathUpdates = new Map<string, string>();
  if (!newName || !targetPath) return { tree: root, pathUpdates };

  let renamedBundleId: string | undefined;

  const visit = (node: WorkspaceFolderNode): WorkspaceFolderNode => {
    if (targetType === 'folder') {
      const nextFolders = node.folders.map((sub) => {
        if (sub.path === targetPath) {
          if (sub.name === newName) return sub;
          return updateFolderSubtreePaths({ ...sub, name: newName }, node.path, pathUpdates);
        }
        return visit(sub);
      });
      return { ...node, folders: nextFolders };
    }

    // File rename
    const nextFiles = node.files.map((f) => {
      if (f.path === targetPath) {
        if (f.name === newName) return f;
        const nextPath = joinPath(node.path, newName);
        pathUpdates.set(f.path, nextPath);
        if (f.bundleId) renamedBundleId = f.bundleId;
        return {
          ...f,
          name: newName,
          path: nextPath,
        };
      }
      return f;
    });

    return {
      ...node,
      files: nextFiles,
      folders: node.folders.map(visit),
    };
  };

  return {
    tree: recomputeTreeCounts(visit(root)),
    pathUpdates,
    renamedBundleId,
    newFileName: newName,
  };
}

export function renameFilesBatchInTree(
  root: WorkspaceFolderNode,
  renames: Array<{ path: string; newName: string }>
): WorkspaceFolderNode {
  let current = root;
  for (const item of renames) {
    const res = renameNodeInTree(current, 'file', item.path, item.newName);
    current = res.tree;
  }
  return current;
}

function collectBundleIds(node: WorkspaceFolderNode, out: Set<string>): void {
  for (const f of node.files) {
    if (f.bundleId) out.add(f.bundleId);
  }
  for (const sub of node.folders) {
    collectBundleIds(sub, out);
  }
}

export function deleteNodeFromTree(
  root: WorkspaceFolderNode,
  targetType: 'folder' | 'file',
  targetPath: string
): { tree: WorkspaceFolderNode; removedBundleIds: Set<string> } {
  const removedBundleIds = new Set<string>();
  if (!targetPath) return { tree: root, removedBundleIds };

  if (targetType === 'folder') {
    const { node: withoutFolder, detached } = detachFolderByPath(root, targetPath);
    if (!detached) return { tree: root, removedBundleIds };
    collectBundleIds(detached, removedBundleIds);
    return { tree: recomputeTreeCounts(withoutFolder), removedBundleIds };
  }

  const { node: withoutFile, detached } = detachFileByPath(root, targetPath);
  if (!detached) return { tree: root, removedBundleIds };
  if (detached.bundleId) removedBundleIds.add(detached.bundleId);
  return { tree: recomputeTreeCounts(withoutFile), removedBundleIds };
}

export function createFolderInTree(
  root: WorkspaceFolderNode,
  parentFolderPath: string,
  desiredName = 'New Folder'
): { tree: WorkspaceFolderNode; createdPath: string } {
  let createdPath = '';

  const visit = (node: WorkspaceFolderNode): WorkspaceFolderNode => {
    if (node.path === parentFolderPath) {
      const existing = new Set(node.folders.map((f) => f.name.toLowerCase()));
      const base = desiredName.trim().replace(/[\\/]/g, '') || 'New Folder';
      let finalName = base;
      let counter = 2;
      while (existing.has(finalName.toLowerCase())) {
        finalName = `${base} (${counter++})`;
      }
      createdPath = joinPath(parentFolderPath, finalName);
      const created: WorkspaceFolderNode = {
        id: `dir-${createdPath}-${Date.now()}`,
        name: finalName,
        path: createdPath,
        folders: [],
        files: [],
        skeletonCount: 0,
        totalFileCount: 0,
      };
      return {
        ...node,
        folders: [...node.folders, created],
      };
    }

    return {
      ...node,
      folders: node.folders.map(visit),
    };
  };

  return {
    tree: recomputeTreeCounts(visit(root)),
    createdPath,
  };
}

export function mergeIncomingTreeIntoFolder(
  root: WorkspaceFolderNode,
  targetFolderPath: string,
  incomingRoot: WorkspaceFolderNode
): WorkspaceFolderNode {
  const pathUpdates = new Map<string, string>();

  const visit = (node: WorkspaceFolderNode): WorkspaceFolderNode => {
    if (node.path === targetFolderPath) {
      const nextFiles = [...node.files];
      for (const f of incomingRoot.files) {
        const nextPath = joinPath(targetFolderPath, f.name);
        nextFiles.push({
          ...f,
          id: `file-${nextPath}-${Math.random().toString(36).slice(2, 6)}`,
          path: nextPath,
          folderPath: targetFolderPath,
        });
      }

      let updatedNode: WorkspaceFolderNode = {
        ...node,
        files: nextFiles,
      };
      for (const incFolder of incomingRoot.folders) {
        updatedNode = insertFolderAt(
          updatedNode,
          targetFolderPath,
          incFolder,
          pathUpdates
        );
      }
      return updatedNode;
    }

    return {
      ...node,
      folders: node.folders.map(visit),
    };
  };

  return recomputeTreeCounts(visit(root));
}

export function findFolderNodeByPath(
  node: WorkspaceFolderNode,
  targetPath: string
): WorkspaceFolderNode | null {
  if (node.path === targetPath) return node;
  for (const sub of node.folders) {
    const found = findFolderNodeByPath(sub, targetPath);
    if (found) return found;
  }
  return null;
}

export function findFileItemByPath(
  node: WorkspaceFolderNode,
  targetPath: string
): WorkspaceFileItem | null {
  for (const f of node.files) {
    if (f.path === targetPath) return f;
  }
  for (const sub of node.folders) {
    const found = findFileItemByPath(sub, targetPath);
    if (found) return found;
  }
  return null;
}

