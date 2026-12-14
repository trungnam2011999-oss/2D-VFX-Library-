"""Split the VFXs library into parts of at most N GB (VFXs.01, VFXs.02 ... next to it), and merge them back.

Each part is a library of its own: open it with "Change folder" in the app. A part keeps the folder layout of the
original library (pack/sub/folder), so item ids stay the same: spine ids come from _thumbs/meta.json, which moves
with its folder, and PNG sequence ids are the path from the library root. Its _library/library.json holds the tag
folders, the tags and the tagged items of that part. Merging moves everything back and unites the libraries.

Units that are never cut: a folder holding a .json/.skel/.atlas moves whole (with its images and _thumbs); other
folders move their own files (PNG sequences, demos ...). Units are ordered by category (the most common category of
their FX), then by path, and filled into parts in that order, so a part holds mostly one or two categories.
A part can be split again later with a smaller size: python tools/vfx_split.py plan --root <part> --max-gb 0.5

  python tools/vfx_split.py plan  [--root DIR] [--max-gb 2]      shows the parts, moves nothing
  python tools/vfx_split.py split [--root DIR] [--max-gb 2]      moves the files (render must not be running)
  python tools/vfx_split.py merge [--root DIR]                   moves the parts back into DIR
"""
import argparse, collections, glob, json, os, re, shutil, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import vfx_sort as vs

ROOT = 'C:/Users/imglo/Downloads/VFXs'
SKIP = {'_library', '_TRUNG_LAP_co_the_xoa', '__MACOSX'}
SKELETON = re.compile(r'\.(json|skel|atlas)$', re.I)
GB = 1024 ** 3

def dir_size(path):
    n = 0
    for dp, _, fn in os.walk(path):
        for f in fn:
            try: n += os.path.getsize(os.path.join(dp, f))
            except OSError: pass
    return n

def units(root):
    """[(kind, rel, size)]: kind 'tree' = whole folder, 'files' = only the files directly in the folder."""
    out = []
    def walk(rel):
        full = os.path.join(root, rel)
        try: entries = list(os.scandir(full))
        except OSError: return
        files = [e for e in entries if e.is_file()]
        if any(SKELETON.search(e.name) for e in files):
            out.append(('tree', rel, dir_size(full))); return
        if files and rel:
            out.append(('files', rel, sum(e.stat().st_size for e in files)))
        for e in sorted(entries, key=lambda e: e.name):
            if e.is_dir() and e.name not in SKIP and not (not rel and e.name.startswith('VFXs.')):
                walk(os.path.join(rel, e.name) if rel else e.name)
    walk('')
    return out

def item_folders(tx, root):
    """{folder path relative to root: [item ids]} for every rendered FX / PNG sequence under root."""
    m = collections.defaultdict(list)
    base = os.path.normcase(os.path.abspath(root))
    for it in vs.items(tx.cfg):
        if not it['root']: continue
        p = os.path.normcase(os.path.abspath(os.path.join(it['root'], it['rel'])))
        if p == base or p.startswith(base + os.sep):
            m[os.path.relpath(p, base)].append(it['id'])
    return m

def plan(tx, root, max_gb):
    us = units(root)
    folders = item_folders(tx, root)
    dec = vs.decisions()
    norm = lambda p: os.path.normcase(os.path.normpath(p))
    by_unit = []
    for kind, rel, size in us:
        r = norm(rel)
        ids = [i for f, l in folders.items() for i in l if (norm(f) == r if kind == 'files' else (norm(f) == r or norm(f).startswith(r + os.sep)))]
        cats = collections.Counter(tx.tag_of(dec.get(i))[0] for i in ids if tx.tag_of(dec.get(i)))
        cat = cats.most_common(1)[0][0] if cats else 99
        by_unit.append({'kind': kind, 'rel': rel, 'size': size, 'cat': cat, 'ids': ids})
    by_unit.sort(key=lambda u: (u['cat'], u['rel'].lower()))
    parts, cur, cur_size = [], [], 0
    for u in by_unit:
        if cur and cur_size + u['size'] > max_gb * GB:
            parts.append(cur); cur, cur_size = [], 0
        cur.append(u); cur_size += u['size']
    if cur: parts.append(cur)
    return parts

def describe(tx, parts):
    total = 0
    for k, p in enumerate(parts, 1):
        size = sum(u['size'] for u in p); total += size
        cats = collections.Counter()
        for u in p: cats[u['cat']] += len(u['ids'])
        names = ', '.join(f"{tx.cats[c]['name'] if c in tx.cats else 'Unsorted / no FX'} {n}" for c, n in cats.most_common())
        print(f'VFXs.{k:02d}: {size / GB:5.2f} GB, {len(p)} folders, {sum(len(u["ids"]) for u in p)} FX ({names})')
    print(f'{len(parts)} parts, {total / GB:.2f} GB')

def part_library(src_lib, ids):
    ids = set(ids)
    items = {i: t for i, t in src_lib.get('items', {}).items() if i in ids}
    used = {t for v in items.values() for t in v}
    tags = [t for t in src_lib.get('tags', []) if t['id'] in used or t.get('key')]
    return {'version': 1, 'tagGroups': src_lib.get('tagGroups', []), 'tags': tags, 'items': items,
            'labels': {i: v for i, v in src_lib.get('labels', {}).items() if i in ids}}

def move_unit(root, dest_root, u):
    src = os.path.join(root, u['rel']); dst = os.path.join(dest_root, u['rel'])
    if u['kind'] == 'tree':
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if os.path.exists(dst): raise RuntimeError(f'already exists: {dst}')
        shutil.move(src, dst)
    else:
        os.makedirs(dst, exist_ok=True)
        for e in os.scandir(src):
            if e.is_file():
                if os.path.exists(os.path.join(dst, e.name)): raise RuntimeError(f'already exists: {os.path.join(dst, e.name)}')
                shutil.move(e.path, os.path.join(dst, e.name))

def split(tx, root, max_gb):
    parts = plan(tx, root, max_gb)
    describe(tx, parts)
    src_lib = vs.load_json(os.path.join(root, '_library', 'library.json'), {'tags': [], 'items': {}})
    parent, name = os.path.dirname(os.path.abspath(root)), os.path.basename(os.path.abspath(root))
    existing = sorted(glob.glob(os.path.join(parent, name + '.[0-9][0-9]')))
    start = len(existing) + 1
    manifest_path = os.path.join(vs.OUT, 'split_manifest.json')
    manifest = vs.load_json(manifest_path, {'root': root, 'parts': {}})
    for k, p in enumerate(parts, start):
        dest = os.path.join(parent, f'{name}.{k:02d}')
        os.makedirs(os.path.join(dest, '_library'), exist_ok=True)
        moved = []
        for u in p:
            move_unit(root, dest, u); moved.append({'kind': u['kind'], 'rel': u['rel']})
            manifest['parts'][dest] = moved; vs.save_json(manifest_path, manifest)  # written as we go: a crash can be resumed/merged
        vs.save_json(os.path.join(dest, '_library', 'library.json'), part_library(src_lib, [i for u in p for i in u['ids']]))
        print(f'moved -> {dest}')
    print(f'manifest: {manifest_path}')

def merge(tx, root):
    manifest_path = os.path.join(vs.OUT, 'split_manifest.json')
    manifest = vs.load_json(manifest_path)
    if not manifest: sys.exit('no split manifest')
    lib_path = os.path.join(root, '_library', 'library.json')
    lib = vs.load_json(lib_path, {'version': 1, 'tags': [], 'items': {}, 'labels': {}})
    shutil.copy2(lib_path, os.path.join(vs.OUT, 'backups', f'library-VFXs-pre-merge-{time.strftime("%Y%m%d-%H%M%S")}.json')) if os.path.exists(lib_path) else None
    for dest, moved in list(manifest['parts'].items()):
        part = vs.load_json(os.path.join(dest, '_library', 'library.json'), {'tags': [], 'items': {}})
        # unite tags by name (a tag renamed in a part keeps the part's name), folders by key or name
        gby = {g.get('key') or g['name']: g for g in lib.setdefault('tagGroups', [])}
        gmap = {}
        for g in part.get('tagGroups', []):
            k = g.get('key') or g['name']
            if k not in gby: lib['tagGroups'].append(g); gby[k] = g
            gmap[g['id']] = gby[k]['id']
        tby = {t['name']: t for t in lib['tags']}
        tmap = {}
        for t in part.get('tags', []):
            if t['name'] not in tby:
                t = {**t, 'group': gmap.get(t.get('group'), t.get('group'))} if t.get('group') else t
                lib['tags'].append(t); tby[t['name']] = t
            tmap[t['id']] = tby[t['name']]['id']
        for i, ts in part.get('items', {}).items():
            cur = lib['items'].setdefault(i, [])
            for t in ts:
                if tmap.get(t, t) not in cur: cur.append(tmap.get(t, t))
        lib.setdefault('labels', {}).update(part.get('labels', {}))
        for u in moved:
            move_unit(dest, root, u)
        print(f'merged {dest}')
        del manifest['parts'][dest]; vs.save_json(manifest_path, manifest)
    vs.save_json(lib_path, lib)

if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('cmd', choices=['plan', 'split', 'merge'])
    ap.add_argument('--root', default=ROOT); ap.add_argument('--max-gb', type=float, default=2.0)
    a = ap.parse_args()
    tx = vs.Taxonomy()
    if a.cmd == 'plan': describe(tx, plan(tx, a.root, a.max_gb))
    elif a.cmd == 'split': split(tx, a.root, a.max_gb)
    else: merge(tx, a.root)
