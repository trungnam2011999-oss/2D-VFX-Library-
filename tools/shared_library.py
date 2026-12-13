"""The shared library used by the app (see src/library/sharedLibrary.ts).

  <Library>/_library/spinestage-library.json   {version, libraries: {vfx: LibraryData, animation: LibraryData}}
      (the Library folder is set in the app, kept in %APPDATA%/SpineStage Studio/spinestage-settings.json;
       until then the older library-data/library.json of this project is used: same rules as electron/libraryStore.cjs)
  <pack>/_library/vfx-meta.json        {version, packId, name, items: {id in pack: ["Folder/Tag"]}, labels}

Spine item ids (asset UUID from _thumbs/meta.json) are the same everywhere. PNG sequence ids hold a folder path, so
the shared file stores them as seq::@<packId>/<path in pack>::<name>::<ext>.

  python tools/shared_library.py migrate     merge every old _library/library.json under VFXs into the shared file,
                                              write the pack metas, rename the old files to library.pre-shared.json
  python tools/shared_library.py metas       rewrite the pack metas from the shared file
"""
import json, os, shutil, sys, time, uuid

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)


def _central_file():
    if os.environ.get('SPINESTAGE_LIBRARY_DIR'):
        return os.path.join(os.path.abspath(os.environ['SPINESTAGE_LIBRARY_DIR']), 'library.json')
    appdata = os.environ.get('APPDATA') or os.path.join(os.path.expanduser('~'), 'AppData', 'Roaming')
    try:
        with open(os.path.join(appdata, 'SpineStage Studio', 'spinestage-settings.json'), encoding='utf-8') as f:
            home = json.load(f).get('libraryHome') or ''
    except (OSError, ValueError):
        home = ''
    if home and os.path.isabs(home) and os.path.isdir(home):
        return os.path.join(home, '_library', 'spinestage-library.json')
    return os.path.join(REPO, 'library-data', 'library.json')


CENTRAL = _central_file()
DATA_DIR = os.path.dirname(CENTRAL)
VFXS_ROOT = 'C:/Users/imglo/Downloads/VFXs'
# other folders that hold packs (sorted packs moved out of VFXs)
EXTRA_ROOTS = ['D:/SPINE/Library']
SKIP_PACKS = {'_library', '_TRUNG_LAP_co_the_xoa', '__MACOSX'}
SKIP_DIRS = {'_library', '_thumbs', '__MACOSX', 'node_modules'}
META = 'vfx-meta.json'
OLD_DONE = 'library.pre-shared.json'
TAG_COLORS = ['#F97316', '#EF4444', '#F59E0B', '#EAB308', '#84CC16', '#4ADE80', '#14B8A6', '#38BDF8', '#3B82F6',
              '#8B5CF6', '#C084FC', '#EC4899']


def load_json(path, default=None):
    if not os.path.exists(path): return default
    with open(path, encoding='utf-8') as f: return json.load(f)


def save_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f: json.dump(data, f, indent=1, ensure_ascii=False)
    os.replace(tmp, path)


def norm(p): return os.path.normcase(os.path.abspath(p))


# ---------- shared file ----------

def load_central(kind='vfx'):
    all_ = load_json(CENTRAL, {'version': 1, 'libraries': {}})
    lib = all_['libraries'].get(kind) or {'version': 1, 'tags': [], 'items': {}, 'labels': {}}
    lib.setdefault('labels', {}); lib.setdefault('tagGroups', [])
    return lib


def save_central(lib, kind='vfx'):
    all_ = load_json(CENTRAL, {'version': 1, 'libraries': {}})
    if os.path.exists(CENTRAL):
        os.makedirs(os.path.join(DATA_DIR, 'backups'), exist_ok=True)
        shutil.copy2(CENTRAL, os.path.join(DATA_DIR, 'backups', f'library-{time.strftime("%Y%m%d-%H%M%S")}-py.json'))
    all_['libraries'][kind] = lib
    save_json(CENTRAL, all_)


# ---------- packs ----------

class Packs:
    """Pack folders under VFXs: every top folder of VFXs (a meta is made when missing) and any folder that has one."""

    def __init__(self, create=True):
        self.by_path = {}   # normcase path -> (path, meta)
        def deeper(p, depth):
            for sub in self._subdirs(p):
                if os.path.isdir(os.path.join(sub, '_thumbs')): continue
                self._add(sub, False)
                if depth < 4: deeper(sub, depth + 1)
        if os.path.isdir(VFXS_ROOT):
            for d in sorted(os.listdir(VFXS_ROOT)):
                full = os.path.join(VFXS_ROOT, d)
                if os.path.isdir(full) and d not in SKIP_PACKS and not d.startswith('VFXs.'):
                    self._add(full, create)
            # metas deeper down (up to four levels below VFXs, like the app looks; skeleton folders hold none)
            for d in list(self.by_path.values()): deeper(d[0], 2)
        for extra in EXTRA_ROOTS:
            if os.path.isdir(extra):
                self._add(extra, False)
                for sub in self._subdirs(extra):
                    self._add(sub, False)
                    if not os.path.isdir(os.path.join(sub, '_thumbs')):
                        for sub2 in self._subdirs(sub): self._add(sub2, False)
        self.by_id = {m['packId']: (p, m) for p, m in self.by_path.values()}

    @staticmethod
    def _subdirs(p):
        try: return [os.path.join(p, d) for d in os.listdir(p) if d not in SKIP_DIRS and os.path.isdir(os.path.join(p, d))]
        except OSError: return []

    def _add(self, path, create):
        if os.path.isdir(os.path.join(path, '_thumbs')): return   # a skeleton folder is never a pack
        mp = os.path.join(path, '_library', META)
        meta = load_json(mp)
        if not meta:
            if not create: return
            meta = {'version': 1, 'packId': str(uuid.uuid4()), 'name': os.path.basename(path), 'items': {}, 'labels': {}}
        self.by_path[norm(path)] = (path, meta)

    def pack_of(self, folder):
        """(path, meta) of the deepest pack that holds folder, or None."""
        f = norm(folder)
        best = None
        for k, v in self.by_path.items():
            if f == k or f.startswith(k + os.sep):
                if best is None or len(k) > len(norm(best[0])): best = v
        return best

    def global_seq(self, folder, rest):
        """seq id for a sequence in absolute folder; rest = '::name::ext'."""
        pk = self.pack_of(folder)
        if not pk: return None
        rel = os.path.relpath(folder, pk[0]).replace('\\', '/')
        return f"seq::@{pk[1]['packId']}" + ('' if rel == '.' else '/' + rel) + rest

    def local_seq(self, gid):
        """(pack path, pack-relative seq id) for a shared seq id."""
        parts = gid.split('::')
        at = parts[1][1:]
        pid, _, rel = at.partition('/')
        pk = self.by_id.get(pid)
        if not pk: return None, None
        parts[1] = rel
        return pk[0], '::'.join(parts)


def to_global(packs, root, iid):
    """id as stored in a library opened at root -> shared id (None when the folder is in no pack)."""
    if not iid.startswith('seq::') or iid.startswith('seq::@'): return iid
    parts = iid.split('::')
    folder = os.path.join(root, *parts[1].split('/')) if parts[1] else root
    return packs.global_seq(folder, '::' + '::'.join(parts[2:]))


def spine_folders(packs):
    """asset id -> folder, from every _thumbs/meta.json in the packs."""
    out = {}
    tops = [p for k, (p, _) in packs.by_path.items() if not any(k != o and k.startswith(o + os.sep) for o in packs.by_path)]
    for top in tops:
        for dp, dns, fns in os.walk(top):
            dns[:] = [d for d in dns if d not in ('_library', '__MACOSX', 'node_modules')]
            if os.path.basename(dp) == '_thumbs' and 'meta.json' in fns:
                m = load_json(os.path.join(dp, 'meta.json'), {}) or {}
                for a in m.get('assets', []):
                    if a.get('assetId'): out[a['assetId']] = os.path.dirname(dp)
                dns[:] = []
    return out


def tag_ref(lib, tag_id):
    t = next((x for x in lib['tags'] if x['id'] == tag_id), None)
    if not t: return None
    g = next((x for x in lib.get('tagGroups', []) if x['id'] == t.get('group')), None)
    return f"{g['name']}/{t['name']}" if g else t['name']


def resolve_ref(lib, ref, like=None):
    """tag id in lib for 'Folder/Tag', made when missing (copying colour/key from like = (group, tag) dicts)."""
    gname, _, tname = ref.partition('/') if '/' in ref else ('', '', ref)
    group = None
    if gname:
        group = next((g for g in lib['tagGroups'] if g['name'].lower() == gname.lower()), None)
        if not group:
            src = (like or (None, None))[0] or {}
            group = {'id': str(uuid.uuid4()), 'name': gname, 'color': src.get('color') or TAG_COLORS[len(lib['tagGroups']) % 12]}
            if src.get('key') and not any(g.get('key') == src['key'] for g in lib['tagGroups']): group['key'] = src['key']
            lib['tagGroups'].append(group)
    gid = group['id'] if group else None
    same = [t for t in lib['tags'] if t['name'].lower() == tname.lower()]
    tag = next((t for t in same if t.get('group') == gid), None) or (same[0] if same else None)
    if not tag:
        src = (like or (None, None))[1] or {}
        tag = {'id': str(uuid.uuid4()), 'name': tname, 'color': src.get('color') or (group or {}).get('color') or TAG_COLORS[len(lib['tags']) % 12]}
        if gid: tag['group'] = gid
        if src.get('key') and not any(t.get('key') == src['key'] for t in lib['tags']): tag['key'] = src['key']
        lib['tags'].append(tag)
    return tag['id']


def write_metas(lib, packs, folders=None):
    """Rewrites every pack's _library/vfx-meta.json from the shared library. Returns {pack path: item count}."""
    folders = folders if folders is not None else spine_folders(packs)
    per = {k: ({}, {}) for k in packs.by_path}
    def place(gid):
        if gid.startswith('seq::@'):
            p, rid = packs.local_seq(gid)
            return (norm(p), rid) if p else (None, None)
        f = folders.get(gid.split('::')[0])
        pk = packs.pack_of(f) if f else None
        return (norm(pk[0]), gid) if pk else (None, None)
    for gid, tag_ids in lib['items'].items():
        k, rid = place(gid)
        if not k or not tag_ids: continue
        refs = [r for r in (tag_ref(lib, t) for t in tag_ids) if r]
        if refs: per[k][0][rid] = refs
    for gid, name in lib.get('labels', {}).items():
        k, rid = place(gid)
        if k: per[k][1][rid] = name
    out = {}
    for k, (path, meta) in packs.by_path.items():
        items, labels = per[k]
        new = {**meta, 'items': items, 'labels': labels}
        mp = os.path.join(path, '_library', META)
        if not items and not labels and not os.path.exists(mp): continue
        if load_json(mp) != new: save_json(mp, new)
        packs.by_path[k] = (path, new)
        out[path] = len(items)
    return out


# ---------- one-time migration ----------

def old_libraries():
    """Every _library/library.json under VFXs (four levels), the VFXs one first."""
    out = []
    for dp, dns, fns in os.walk(VFXS_ROOT):
        depth = len(os.path.relpath(dp, VFXS_ROOT).split(os.sep)) if dp != VFXS_ROOT else 0
        dns[:] = [d for d in dns if d not in SKIP_DIRS and d not in SKIP_PACKS and not (depth == 0 and d.startswith('VFXs.'))]
        if depth >= 4: dns[:] = []
        lp = os.path.join(dp, '_library', 'library.json')
        if os.path.isfile(lp): out.append((lp, dp))
    out.sort(key=lambda x: (norm(x[1]) != norm(VFXS_ROOT), x[1]))
    return out


def migrate():
    packs = Packs(create=True)
    lib = load_central('vfx')
    stamp = time.strftime('%Y%m%d-%H%M%S')
    backups = os.path.join(REPO, 'fx_sort', 'backups')
    os.makedirs(backups, exist_ok=True)
    sources = old_libraries()
    lost = 0
    for lp, root in sources:
        old = load_json(lp)
        if not old or old.get('version') != 1: continue
        tid = {}
        for t in old.get('tags', []):
            g = next((x for x in old.get('tagGroups', []) if x['id'] == t.get('group')), None)
            ref = f"{g['name']}/{t['name']}" if g else t['name']
            tid[t['id']] = resolve_ref(lib, ref, (g, t))
        for g in old.get('tagGroups', []):   # empty folders too
            if not any(x['name'].lower() == g['name'].lower() for x in lib['tagGroups']):
                ng = {'id': str(uuid.uuid4()), 'name': g['name'], 'color': g.get('color') or TAG_COLORS[0]}
                if g.get('key') and not any(x.get('key') == g['key'] for x in lib['tagGroups']): ng['key'] = g['key']
                lib['tagGroups'].append(ng)
        n = 0
        for iid, tags in old.get('items', {}).items():
            gid = to_global(packs, root, iid)
            if gid is None: lost += 1; continue
            cur = lib['items'].setdefault(gid, [])
            for t in tags:
                if t in tid and tid[t] not in cur: cur.append(tid[t])
            if not cur: del lib['items'][gid]
            n += 1
        for iid, name in old.get('labels', {}).items():
            gid = to_global(packs, root, iid)
            if gid and gid not in lib['labels']: lib['labels'][gid] = name
        print(f'{n:6d} items  <- {lp}')
    # folders in category order (cat1..cat8), others after
    lib['tagGroups'].sort(key=lambda g: (0, int(g['key'][3:])) if str(g.get('key', '')).startswith('cat') else (1, 0))
    save_central(lib)
    print(f'shared library: {len(lib["items"])} items, {len(lib["tags"])} tags, {len(lib["tagGroups"])} folders -> {CENTRAL}'
          + (f' ({lost} sequence ids outside every pack skipped)' if lost else ''))
    counts = write_metas(lib, packs)
    for p, c in counts.items(): print(f'{c:6d} items  -> {os.path.join(p, "_library", META)}')
    for lp, root in sources:
        tag = ''.join(ch if ch.isalnum() else '_' for ch in os.path.relpath(root, 'C:/Users/imglo/Downloads'))
        shutil.copy2(lp, os.path.join(backups, f'library-{tag}-pre-shared-{stamp}.json'))
        os.replace(lp, os.path.join(os.path.dirname(lp), OLD_DONE))
    print(f'{len(sources)} old library.json renamed to {OLD_DONE} (copies in fx_sort/backups)')


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    if cmd == 'migrate': migrate()
    elif cmd == 'metas':
        for p, c in write_metas(load_central('vfx'), Packs(create=False)).items(): print(f'{c:6d}  {p}')
    else: print(__doc__)
