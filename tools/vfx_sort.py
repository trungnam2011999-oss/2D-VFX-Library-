"""Visual VFX sorting into the 8 gameplay categories of fx_sort/vfx_taxonomy.json (replaces the old 25 tags).

Sorting is done by looking at the rendered thumbnails, not by file names (most names here are pinyin or numbers).
Everything the classifier knows comes from data files, so changing them changes the behaviour:
  fx_sort/vfx_taxonomy.json    categories, subcategories, elements, lifecycle rules, size rules (the user's file)
  fx_sort/vfx_sort_config.json library roots, how the old 25 tags map to categories, names/colours of the app tags

Files are never moved or renamed (virtual library): results live in fx_sort/decisions_v2.json, the SQLite index
fx_sort/vfx_index.db and, after `apply`, as tags in each library's _library/library.json.

  python tools/vfx_sort.py migrate                 old visual decisions (25 tags) -> categories; unmapped items go back to review
  python tools/vfx_sort.py next [seq|vfxs|vfx260]   contact sheet of the next unsorted FX (fx_sort/sheets_v2/sheet_NNNN.png)
  python tools/vfx_sort.py decide N "1:3.Explosion+fire" "2:8" "3:-"
                                                   category id, optional .Subcategory, optional +element(s); "-" = unclear (_Unsorted)
  python tools/vfx_sort.py apply                   write categories + subcategory/element/lifecycle/size tags into library.json
                                                   (old 25 tags are removed there; a backup is kept in fx_sort/backups/)
  python tools/vfx_sort.py progress                rewrite FX_SORT_PROGRESS.md
  python tools/vfx_sort.py explain <id or text>    why an FX got its category and tags
  python tools/vfx_sort.py search [--cat 3] [--sub Explosion] [--tag fire] [--anim loop] [--text daoguang]
  python tools/vfx_sort.py sizes                   recompute the size percentiles (stored in fx_sort/size_thresholds.json)
  python tools/vfx_sort.py ground-truth            write fx_sort/ground_truth.csv from the visual decisions
"""
import csv, glob, json, os, re, shutil, sqlite3, struct, sys, time, uuid
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
OUT = os.path.join(REPO, 'fx_sort')
TILES = os.path.join(OUT, 'tiles')
SHEETS = os.path.join(OUT, 'sheets_v2')
DECISIONS = os.path.join(OUT, 'decisions_v2.json')
OLD_DECISIONS = os.path.join(OUT, 'decisions.json')
SIZES = os.path.join(OUT, 'skeleton_sizes.json')
THRESHOLDS = os.path.join(OUT, 'size_thresholds.json')
INDEX = os.path.join(OUT, 'vfx_index.db')
COLS, ROWS = 3, 8


# ---------- data files ----------

def load_json(path, default=None):
    if not os.path.exists(path): return default
    with open(path, encoding='utf-8') as f: return json.load(f)

def save_json(path, data):
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f: json.dump(data, f, indent=1, ensure_ascii=False)
    os.replace(tmp, path)

class Taxonomy:
    """vfx_taxonomy.json + vfx_sort_config.json, validated on load (clear errors instead of silent misbehaviour)."""
    def __init__(self):
        self.cfg = load_json(os.path.join(OUT, 'vfx_sort_config.json'))
        if not self.cfg: sys.exit('fx_sort/vfx_sort_config.json is missing')
        self.tx = load_json(os.path.join(OUT, self.cfg['taxonomy']))
        if not self.tx: sys.exit(f"fx_sort/{self.cfg['taxonomy']} is missing")
        errs = []
        self.cats = {}
        for c in self.tx.get('categories', []):
            for k in ('id', 'name', 'short', 'subcategories'):
                if k not in c: errs.append(f'category {c.get("id")} has no "{k}"')
            if c.get('id') in self.cats: errs.append(f'duplicate category id {c["id"]}')
            self.cats[c.get('id')] = c
        if not self.cats: errs.append('no categories')
        self.elements = list(self.tx.get('tag_dimensions', {}).get('element', []))
        if not self.elements: errs.append('tag_dimensions.element is empty')
        for r in self.cfg.get('legacy_rules', []):
            c = self.cats.get(r.get('category'))
            if not c: errs.append(f'legacy rule {r} names an unknown category')
            elif r.get('sub') and r['sub'] not in c['subcategories']: errs.append(f'legacy rule {r}: "{r["sub"]}" is not a subcategory of {c["id"]}')
            for t in r.get('all', []):
                if t not in self.cfg['legacy_tags']: errs.append(f'legacy rule {r}: unknown old tag "{t}"')
        for t, e in self.cfg.get('legacy_elements', {}).items():
            if e not in self.elements: errs.append(f'legacy_elements: "{e}" is not an element in the taxonomy')
        self.merge = {}  # (category id, taxonomy subcategory) -> tag name
        for cid, tags in self.cfg.get('tag_groups', {}).items():
            c = self.cats.get(int(cid))
            if not c: errs.append(f'tag_groups: unknown category {cid}'); continue
            for tag, subs in tags.items():
                for sub in subs:
                    if sub not in c['subcategories']: errs.append(f'tag_groups {cid}/{tag}: "{sub}" is not a subcategory of {cid}')
                    self.merge[(c['id'], sub)] = tag
            for sub in c['subcategories']:
                if (c['id'], sub) not in self.merge: errs.append(f'tag_groups {cid}: subcategory "{sub}" is in no tag')
        lr = self.tx.get('lifecycle_rules', {})
        for k in ('loop_names', 'start_names', 'end_names', 'instant_names', 'short_duration_seconds'):
            if k not in lr: errs.append(f'lifecycle_rules.{k} is missing')
        if errs: sys.exit('Taxonomy problems:\n  ' + '\n  '.join(errs))
        self.lr = lr
        self.unsorted = self.tx.get('unsorted_folder', '_Unsorted')

    def sub_of(self, cat_id, name):
        """Case-insensitive subcategory lookup; None when it is not one of the category's subcategories."""
        for s in self.cats[cat_id]['subcategories']:
            if s.lower() == name.lower(): return s
        return None

    def tag_of(self, dec):
        """(category id, tag name) of one decision; the tag is the merged subcategory, or the category name when the
        subcategory is unknown. None when there is no category."""
        if not dec or not dec.get('cat'): return None
        c = self.cats[dec['cat']]
        return c['id'], (self.merge.get((c['id'], dec['sub'])) if dec.get('sub') else None) or c['name']


# ---------- rendered items ----------

def items(cfg):
    """Every rendered FX: {id, asset, anim, skin, tile, dur, rel, name, root}. name = render batch ('' / vfx260 / vfxs)."""
    out = []
    for f in sorted(glob.glob(os.path.join(OUT, 'render_state_*w*.json'))):
        m = re.match(r'render_state_(?:(.+)_)?w\d+\.json$', os.path.basename(f))
        name = (m.group(1) or '') if m else ''
        root = cfg['library_roots'].get(name)
        st = load_json(f)
        for rel, d in st['done'].items():
            for it in d['items']:
                out.append({**it, 'asset': it['id'].split('::')[0], 'rel': rel, 'name': name, 'root': root,
                            'hints': d.get('hints', [])})
    def order(it):
        pack, _, rest = it['rel'].partition('/')
        digits = ''.join(c for c in rest if c.isdigit())
        return (it['name'], pack, int(digits[:12]) if digits else 0, rest, it['anim'])
    return sorted(out, key=order)

def label(it):
    return (it['name'] + '/' if it['name'] else '') + it['rel']


# ---------- tokenizer / lifecycle ----------

def tokens(text):
    """Tokens of a name: split on _ - . space and camelCase, digits removed, lowercase; whole-token matching only."""
    text = re.sub(r'([a-z])([A-Z])', r'\1 \2', text)
    parts = [p for p in re.split(r'[^A-Za-z]+', text) if p]
    return [p.lower() for p in parts]

def lifecycle(tx, it, bundle_anims):
    """Lifecycle tag from the animation names of the skeleton (taxonomy lifecycle_rules); None when unclear."""
    lr = tx.lr
    has = lambda names, key: any(set(tokens(a)) & set(lr[key]) for a in names)
    if has(bundle_anims, 'start_names') and has(bundle_anims, 'loop_names') and has(bundle_anims, 'end_names'):
        return 'StartLoopEnd', 'skeleton has start + loop + end animations'
    tk = set(tokens(it['anim']))
    if tk & set(lr['loop_names']): return 'Loop', f'animation name has {sorted(tk & set(lr["loop_names"]))}'
    if tk & set(lr['instant_names']): return 'Instant', f'animation name has {sorted(tk & set(lr["instant_names"]))}'
    if it.get('dur') and it['dur'] <= lr['short_duration_seconds']:
        return 'Instant', f'{it["dur"]:.2f}s <= {lr["short_duration_seconds"]}s'
    return None, 'no lifecycle signal'


# ---------- skeleton size (JSON and binary .skel) ----------

def read_skel_size(path):
    """width/height from a binary .skel header (Spine 3.x: hash, version, [x, y,] w, h; 4.x: 8-byte hash, version, x, y, w, h)."""
    b = open(path, 'rb').read(256)
    def varint(p):
        r = s = 0
        while True:
            c = b[p]; p += 1; r |= (c & 0x7F) << s; s += 7
            if not c & 0x80: return r, p
    def string(p):
        n, p = varint(p)
        return (None, p) if n == 0 else (b[p:p + n - 1].decode('utf-8', 'replace'), p + n - 1)
    for start in (0, 8):  # 3.x starts with the hash string, 4.x with an 8-byte hash
        try:
            p = start
            if start == 0: _, p = string(p)
            ver, p = string(p)
            if not ver or not re.match(r'\d\.\d', ver): continue
            if ver >= '3.8': p += 8  # x, y
            w, h = struct.unpack('>ff', b[p:p + 8])
            if 0 < w < 100000 and 0 < h < 100000: return w, h, ver
        except Exception:
            continue
    return None

def read_json_size(path):
    with open(path, encoding='utf-8-sig', errors='ignore') as f: head = f.read(4096)
    m = re.search(r'"skeleton"\s*:\s*(\{[^{}]*\})', head)
    if not m: return None
    sk = json.loads(m.group(1))
    if 'width' not in sk or 'height' not in sk: return None
    return float(sk['width']), float(sk['height']), sk.get('spine', '?')

def skeleton_sizes(its):
    """{asset id: [w, h, version]} from each folder's _thumbs/meta.json + the skeleton file. Cached by file mtime."""
    cache = load_json(SIZES, {})
    changed = False
    seen = set()
    for it in its:
        key = f"{it['name']}|{it['rel']}"
        if key in seen or not it['root']: continue
        seen.add(key)
        folder = os.path.join(it['root'], it['rel'])
        meta = load_json(os.path.join(folder, '_thumbs', 'meta.json'), {})
        for a in meta.get('assets', []):
            p = os.path.join(folder, a['skeletonFile'])
            if not os.path.exists(p): continue
            mt = os.path.getmtime(p)
            c = cache.get(a['assetId'])
            if c and c.get('mtime') == mt: continue
            try:
                r = read_skel_size(p) if p.lower().endswith('.skel') else read_json_size(p)
            except Exception:
                r = None
            cache[a['assetId']] = {'mtime': mt, 'size': list(r) if r else None, 'file': a['skeletonFile']}
            changed = True
    if changed: save_json(SIZES, cache)
    return {k: v['size'] for k, v in cache.items() if v.get('size')}

def size_thresholds(sizes, recompute=False):
    """Percentiles of max(width, height) over the whole library (taxonomy size_rules: S <= P33 < M <= P75 < L <= P95 < Boss)."""
    th = load_json(THRESHOLDS)
    if th and not recompute: return th
    vals = sorted(max(w, h) for w, h, _ in sizes.values())
    if not vals: return None
    pc = lambda q: vals[min(len(vals) - 1, int(q * len(vals)))]
    th = {'P33': pc(0.33), 'P75': pc(0.75), 'P95': pc(0.95), 'count': len(vals), 'at': time.strftime('%Y-%m-%d %H:%M')}
    save_json(THRESHOLDS, th)
    return th

def size_of(asset, sizes, th):
    s = sizes.get(asset)
    if not s or not th: return None
    d = max(s[0], s[1])
    return 'S' if d <= th['P33'] else 'M' if d <= th['P75'] else 'L' if d <= th['P95'] else 'Boss'


# ---------- decisions ----------

def decisions(): return load_json(DECISIONS, {})

def migrate(tx):
    """Old visual decisions (25 tags) -> category/subcategory/elements, by the ordered rules in vfx_sort_config.json."""
    old = load_json(OLD_DECISIONS, {})
    dec = decisions()
    rules, els = tx.cfg['legacy_rules'], tx.cfg.get('legacy_elements', {})
    n_cat = n_review = kept = 0
    for iid, tags in old.items():
        if iid in dec and dec[iid].get('src') == 'visual':
            kept += 1; continue  # a new visual decision always wins
        hit = next((r for r in rules if all(t in tags for t in r['all'])), None)
        elements = sorted({els[t] for t in tags if t in els})
        if hit:
            dec[iid] = {'cat': hit['category'], 'sub': hit.get('sub'), 'el': elements, 'src': 'legacy',
                        'why': f"old tags {tags} -> rule {hit['all']}"}
            n_cat += 1
        else:
            dec.pop(iid, None)  # back to the visual review queue (skipped before, or only element tags)
            n_review += 1
    save_json(DECISIONS, dec)
    print(f'migrated {n_cat} old decisions to a category; {n_review} go back to visual review; {kept} newer visual decisions kept')

def font(size):
    for f in ('C:/Windows/Fonts/consola.ttf', 'C:/Windows/Fonts/arial.ttf'):
        if os.path.exists(f): return ImageFont.truetype(f, size)
    return ImageFont.load_default()

def build_next(tx, only=None):
    os.makedirs(SHEETS, exist_ok=True)
    dec = decisions()
    keep = None
    if only == 'legacy':  # FX that carry one of the old 25 tags but have no category yet (they would lose their tag on apply)
        keep = {i for i, t in load_json(OLD_DECISIONS, {}).items() if t}
    todo = [it for it in items(tx.cfg) if it['id'] not in dec and (only is None or (it['id'] in keep if keep is not None else it['name'] == only)) and os.path.exists(os.path.join(TILES, it['tile']))]
    if not todo:
        print('nothing left to sort'); return
    pick = todo[:COLS * ROWS]
    n = len(glob.glob(os.path.join(SHEETS, 'sheet_*.json'))) + 1
    cw, ch = 470, 140
    img = Image.new('RGB', (COLS * cw, ROWS * ch), '#151821'); dr = ImageDraw.Draw(img); f1, f2 = font(15), font(12)
    cells = {}
    for k, it in enumerate(pick):
        x, y = (k % COLS) * cw, (k // COLS) * ch
        img.paste(Image.open(os.path.join(TILES, it['tile'])).convert('RGB'), (x + 8, y + 28))
        dr.text((x + 8, y + 4), f"{k + 1}. {label(it)} · {it['anim']}"[:60], fill='#F8FAFC', font=f1)
        cells[str(k + 1)] = it['id']
    path = os.path.join(SHEETS, f'sheet_{n:04d}')
    img.save(path + '.png'); save_json(path + '.json', {'cells': cells})
    print(path + '.png', f'({len(pick)} FX, {len(todo) - len(pick)} more unsorted after this sheet)')
    print('  categories: ' + ' | '.join(f"{c['id']} {c['short']}" for c in tx.cats.values()))

def parse_spec(tx, spec):
    """'3.Explosion+fire+ice' -> (3, 'Explosion', ['fire', 'ice']); '-' -> (None, None, [])."""
    spec = spec.strip()
    if spec in ('-', ''): return None, None, []
    head, *els = spec.split('+')
    cat_s, _, sub_s = head.partition('.')
    cat = int(cat_s)
    if cat not in tx.cats: raise ValueError(f'unknown category {cat}')
    sub = None
    if sub_s:
        sub = tx.sub_of(cat, sub_s)
        if not sub: raise ValueError(f'"{sub_s}" is not a subcategory of {cat}: {tx.cats[cat]["subcategories"]}')
    elements = []
    for e in els:
        e = e.strip().lower()
        if e not in tx.elements: raise ValueError(f'unknown element "{e}" (known: {tx.elements})')
        elements.append(e)
    return cat, sub, elements

def decide(tx, sheet, specs):
    meta = load_json(os.path.join(SHEETS, f'sheet_{int(sheet):04d}.json'))
    dec = decisions()
    for s in specs:
        cell, _, body = s.partition(':')
        cat, sub, els = parse_spec(tx, body)
        dec[meta['cells'][cell.strip()]] = {'cat': cat, 'sub': sub, 'el': els, 'src': 'visual', 'why': f'visual, sheet {int(sheet)}'}
    save_json(DECISIONS, dec)
    missing = [c for c, i in meta['cells'].items() if i not in dec]
    print(f'recorded {len(specs)} decisions' + (f'; cells without a decision: {missing}' if missing else ''))


# ---------- per-item result (category + tags) ----------

def results(tx, recompute_sizes=False):
    its = items(tx.cfg)
    dec = decisions()
    sizes = skeleton_sizes(its)
    th = size_thresholds(sizes, recompute_sizes)
    anims = {}
    for it in its: anims.setdefault(it['asset'], []).append(it['anim'])
    res = []
    for it in its:
        d = dec.get(it['id'])
        lc, lc_why = lifecycle(tx, it, anims[it['asset']])
        res.append({'item': it, 'dec': d, 'lifecycle': lc, 'lifecycle_why': lc_why,
                    'size': size_of(it['asset'], sizes, th), 'dims': sizes.get(it['asset'])})
    return res, th

def tag_names_for(tx, r):
    t = tx.tag_of(r['dec'])
    return [t[1]] if t else []

def write_index(tx, res):
    db = sqlite3.connect(INDEX)
    db.execute('drop table if exists assets')
    db.execute('''create table assets (id text primary key, pack text, rel text, anim text, skin text, category integer,
                  category_name text, subcategory text, elements text, lifecycle text, size text, width real, height real,
                  status text, reason text, updated text)''')
    now = time.strftime('%Y-%m-%d %H:%M')
    rows = []
    for r in res:
        it, d = r['item'], r['dec'] or {}
        status = 'review' if not d else ('unsorted' if not d.get('cat') else ('migrated' if d.get('src') == 'legacy' else 'user-confirmed'))
        w, h = (r['dims'][:2] if r['dims'] else (None, None))
        rows.append((it['id'], it['name'], it['rel'], it['anim'], it['skin'], d.get('cat'),
                     tx.cats[d['cat']]['name'] if d.get('cat') else None, d.get('sub'), ','.join(d.get('el', [])),
                     r['lifecycle'], r['size'], w, h, status, d.get('why'), now))
    db.executemany('insert or replace into assets values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', rows)
    db.commit(); db.close()


# ---------- apply to the app's library.json ----------

VFXS_ROOT = 'C:/Users/imglo/Downloads/VFXs'
SKIP_PACKS = {'_library', '_TRUNG_LAP_co_the_xoa', '__MACOSX'}

def library_targets(cfg):
    """(library.json path, library root) for every library to write: the whole VFXs library, one per pack folder
    (created when missing, so each pack opens on its own in the app) and any other existing library under the roots."""
    out = {}
    def add(root, create):
        p = os.path.join(root, '_library', 'library.json')
        if os.path.isfile(p) or create: out[os.path.normcase(os.path.abspath(p))] = (p, root)
    if os.path.isdir(VFXS_ROOT):
        add(VFXS_ROOT, True)
        for d in sorted(os.listdir(VFXS_ROOT)):
            full = os.path.join(VFXS_ROOT, d)
            if os.path.isdir(full) and d not in SKIP_PACKS and not d.startswith('VFXs.'): add(full, True)
    for root in dict.fromkeys(cfg['library_roots'].values()):
        if not os.path.isdir(root): continue
        add(root, False)
        for d in sorted(os.listdir(root)):
            add(os.path.join(root, d), False)
    return list(out.values())

def library_paths(cfg):
    return [p for p, _ in library_targets(cfg)]

def wanted_for(res, tx, lib_root):
    """{item id as seen from lib_root: (category, tag)} for the FX inside lib_root. PNG sequence ids hold the folder
    path from the library root, so they are rebased; spine ids (from _thumbs/meta.json) do not depend on the root."""
    base = os.path.normcase(os.path.abspath(lib_root))
    out = {}
    for r in res:
        t = tx.tag_of(r['dec'])
        it = r['item']
        if not t or not it['root']: continue
        folder = os.path.abspath(os.path.join(it['root'], it['rel']))
        f = os.path.normcase(folder)
        if not (f == base or f.startswith(base + os.sep)): continue
        iid = it['id']
        if iid.startswith('seq::'):
            rest = iid[len('seq::' + it['rel']):]
            rel = os.path.relpath(folder, lib_root).replace('\\', '/')
            iid = 'seq::' + ('' if rel == '.' else rel) + rest
        out[iid] = t
    return out

def convert_library(tx, lib, wanted, force=False):
    """One library dict, in place: removes the old 25 tags, makes one tag folder per category (tagGroups) and tags
    the FX with their (merged) subcategory tag. Folders and tags made here carry a "key" so a later run finds them
    again even after the user renamed or recoloured them. FX that already have one of these tags keep what they have
    (manual sorting in the app wins) unless force is set."""
    legacy = set(tx.cfg['legacy_tags'])
    cols = tx.cfg['folder_colors']
    old_ids = {t['id'] for t in lib['tags'] if t['name'] in legacy and not t.get('key')}
    items = lib.setdefault('items', {})
    # an FX that has an old tag but no category yet keeps its old tags, so nothing sorted by hand is lost
    keep = {t for iid, ts in items.items() if iid not in wanted for t in ts if t in old_ids}
    old_ids -= keep
    for iid in list(items):
        items[iid] = [t for t in items[iid] if t not in old_ids]
        if not items[iid]: del items[iid]
    used = {t for ts in items.values() for t in ts}
    old_ids |= {t['id'] for t in lib['tags'] if t['name'] in legacy and not t.get('key') and t['id'] not in used}
    lib['tags'] = [t for t in lib['tags'] if t['id'] not in old_ids]
    groups = lib.setdefault('tagGroups', [])
    gby = {g.get('key'): g for g in groups if g.get('key')}
    for c in tx.cats.values():
        k = f"cat{c['id']}"
        if k not in gby:
            g = {'id': str(uuid.uuid4()), 'name': c['name'], 'color': cols[(c['id'] - 1) % len(cols)], 'key': k}
            groups.append(g); gby[k] = g
    # folders in category order, user folders after them
    groups.sort(key=lambda g: (0, int(g['key'][3:])) if str(g.get('key', '')).startswith('cat') else (1, 0))
    tby = {t.get('key'): t for t in lib['tags'] if t.get('key')}
    managed = set()
    for c in tx.cats.values():
        names = list(tx.cfg['tag_groups'].get(str(c['id']), {})) + [c['name']]
        for n in names: managed.add(f"cat{c['id']}/{n}")
    managed_ids = {t['id'] for k, t in tby.items() if k in managed}
    added = 0
    for iid, (cid, name) in wanted.items():
        cur = items.get(iid, [])
        if not force and any(t in managed_ids for t in cur): continue
        k = f'cat{cid}/{name}'
        if k not in tby:
            g = gby[f'cat{cid}']
            t = {'id': str(uuid.uuid4()), 'name': name, 'color': g['color'], 'group': g['id'], 'key': k}
            lib['tags'].append(t); tby[k] = t; managed_ids.add(t['id'])
        if force: cur = [t for t in cur if t not in managed_ids]
        if tby[k]['id'] not in cur: cur = cur + [tby[k]['id']]; added += 1
        items[iid] = cur
    # tag order inside each folder: the order of tag_groups, catch-all tag last
    order = {}
    for c in tx.cats.values():
        for n, name in enumerate(list(tx.cfg['tag_groups'].get(str(c['id']), {})) + [c['name']]): order[f"cat{c['id']}/{name}"] = (c['id'], n)
    lib['tags'].sort(key=lambda t: order.get(t.get('key'), (99, 0)))
    return added, len(old_ids)

def apply(tx, force=False):
    res, _ = results(tx)
    write_index(tx, res)
    os.makedirs(os.path.join(OUT, 'backups'), exist_ok=True)
    stamp = time.strftime('%Y%m%d-%H%M%S')
    master = os.path.normcase(os.path.abspath(VFXS_ROOT))
    # ids of FX whose folder is known: a pack library drops the ones that live in another pack
    known = {r['item']['id'] for r in res} | set(wanted_for(res, tx, VFXS_ROOT))
    for lib_path, lib_root in library_targets(tx.cfg):
        wanted = wanted_for(res, tx, lib_root)
        exists = os.path.isfile(lib_path)
        if not wanted and not exists: continue
        lib = load_json(lib_path) if exists else {'version': 1, 'tags': [], 'items': {}, 'labels': {}}
        if os.path.normcase(os.path.abspath(lib_root)) != master:
            for key in ('items', 'labels'):
                lib[key] = {i: v for i, v in lib.get(key, {}).items() if i in wanted or i not in known}
        if exists:
            tag = re.sub(r'[^A-Za-z0-9]+', '_', os.path.relpath(lib_root, 'C:/Users/imglo/Downloads'))
            shutil.copy2(lib_path, os.path.join(OUT, 'backups', f'library-{tag}-pre-v2-{stamp}.json'))
        os.makedirs(os.path.dirname(lib_path), exist_ok=True)
        added, removed_legacy = convert_library(tx, lib, wanted, force)
        save_json(lib_path, lib)
        print(f'{len(wanted):5d} FX, {added:5d} new tag assignments, {removed_legacy:2d} old tags removed -> {lib_path}' + ('' if exists else ' (new)'))
    n = sum(1 for r in res if tx.tag_of(r['dec']))
    save_json(os.path.join(OUT, 'applied_v2.json'), {'count': n, 'at': time.strftime('%Y-%m-%d %H:%M')})
    print(f'{n} FX with a category; index -> {INDEX}')


# ---------- reports ----------

def progress(tx):
    res, th = results(tx)
    n = len(res)
    dec = [r for r in res if r['dec']]
    with_cat = [r for r in dec if r['dec'].get('cat')]
    per_cat = {c: sum(1 for r in with_cat if r['dec']['cat'] == c) for c in tx.cats}
    per_src = {s: sum(1 for r in with_cat if r['dec'].get('src') == s) for s in ('legacy', 'visual')}
    per_tag = {}
    for r in with_cat:
        cid, name = tx.tag_of(r['dec']); per_tag[(cid, name)] = per_tag.get((cid, name), 0) + 1
    per_pack = {}
    for r in res:
        p = label(r['item']).split('/')[0] if r['item']['name'] != 'vfxs' else 'VFXs/' + r['item']['rel'].split('/')[0]
        a = per_pack.setdefault(p, [0, 0]); a[0] += 1; a[1] += bool(r['dec'])
    applied = load_json(os.path.join(OUT, 'applied_v2.json'), {})
    lines = [
        '# VFX sorting progress (8 gameplay categories)', '',
        'Sorting follows `fx_sort/vfx_taxonomy.json`: the 8 categories are tag folders in the app, each FX gets one tag (merged',
        'subcategories, see `tag_groups` in `fx_sort/vfx_sort_config.json`). This replaces',
        'the old 25 tags. FX are sorted **by looking at the rendered thumbnails**, not by file names. Files are never moved',
        '(virtual library): results are in `fx_sort/decisions_v2.json`, `fx_sort/vfx_index.db` and, after `apply`, as tags in',
        "each library's `_library/library.json`. FX that cannot be identified stay in `" + tx.unsorted + "` (no category).", '',
        '## Status', '',
        f'- Rendered FX: **{n}**.',
        f'- Reviewed: **{len(dec)} / {n}**; with a category: **{len(with_cat)}** '
        f'({per_src["legacy"]} converted from the old 25-tag decisions, {per_src["visual"]} sorted visually); '
        f'{len(dec) - len(with_cat)} unclear ({tx.unsorted}).',
        f'- Written to library.json: {applied.get("count", 0)} FX (last: {applied.get("at", "never")}).',
        '',
        '| Category | FX |', '|---|---|', *[f'| {c} {tx.cats[c]["name"]} | {k} |' for c, k in per_cat.items()], '',
        '| Folder / tag | FX |', '|---|---|', *[f'| {tx.cats[c]["name"]} / {n} | {k} |' for (c, n), k in sorted(per_tag.items())], '',
        '| Pack | FX | Reviewed |', '|---|---|---|', *[f'| {p} | {a[0]} | {a[1]} |' for p, a in sorted(per_pack.items())], '',
        '## How to continue', '',
        '1. Render missing thumbnails (needs `npx vite preview --port 4173`), resumable:',
        '   `python tools/fx_batch_render.py --root "C:/Users/imglo/Downloads/VFXs" --name vfxs --workers 3 --batch 10 --exclude "4000+ FX" "260+ VFX"`',
        '   About 1000 folders cannot be rendered: Spine 3.6 binary `.skel` / `.spine` project files only.',
        '2. Loop: `python tools/vfx_sort.py next` -> look at the sheet -> `python tools/vfx_sort.py decide <sheet> "1:3.Explosion+fire" "2:8.ChestLoot" "3:-"`',
        '   (category id, optional `.Subcategory`, optional `+element`; `-` = unclear).',
        '3. `python tools/vfx_sort.py apply` (the app must not be editing tags at that moment; press Rescan in the app afterwards).',
        '4. `python tools/vfx_sort.py progress` refreshes this file. `explain <id>` / `search --cat 3 --tag fire` query the index.', '',
        '## Categories (what to look for in the thumbnail)', '',
        '- 1 Melee & Slash: blade arcs, weapon trails, punches, claws. 2 Projectiles & Beams: things that fly from A to B,',
        '  bolts, orbs, arrows, beams, horizontal streaks, charge-ups. 3 Impacts & Explosions: hits, sparks, explosions,',
        '  shockwaves, cracks. 4 Magic & AOE: magic circles, pillars of light, zones, spikes from the ground, strikes from the sky.',
        '- 5 Buffs, Debuffs & Status: auras, shields, heal, buff icons around a character, curses. 6 Movement & Action: dash,',
        '  jump/land dust, teleport, spawn. 7 Environment & Ambient: fire places, weather, fog, water, portals, decor loops.',
        '  8 UI, Loot & Feedback: level up, chests, coins, gems, cards, sparkles, HUD rings, indicators, banners.',
        '- Characters, buildings and plain UI art are not VFX: `-`.',
    ]
    open(os.path.join(REPO, 'FX_SORT_PROGRESS.md'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    print(f'FX_SORT_PROGRESS.md: {len(dec)}/{n} reviewed, {len(with_cat)} with a category')

def explain(tx, query):
    res, th = results(tx)
    hits = [r for r in res if r['item']['id'] == query] or [r for r in res if query.lower() in (label(r['item']) + ' ' + r['item']['anim']).lower()]
    for r in hits[:10]:
        it, d = r['item'], r['dec']
        print(f"{it['id']}\n  {label(it)} · {it['anim']} ({it.get('dur', 0):.2f}s)")
        if not d: print('  category: not reviewed yet (in the visual review queue)')
        elif not d.get('cat'): print(f"  category: {tx.unsorted} ({d.get('why')})")
        else: print(f"  category: {d['cat']} {tx.cats[d['cat']]['name']}" + (f" / {d['sub']}" if d.get('sub') else '') + f"  <- {d.get('why')}")
        if d and d.get('el'): print(f"  elements: {', '.join(d['el'])}")
        print(f"  lifecycle: {r['lifecycle'] or '-'} ({r['lifecycle_why']})")
        print(f"  size: {r['size'] or '-'}" + (f" (max side {max(r['dims'][:2]):.0f}; P33={th['P33']:.0f} P75={th['P75']:.0f} P95={th['P95']:.0f})" if r['dims'] and th else ' (skeleton size unknown)'))
        print(f"  app tags: {tag_names_for(tx, r)}")
    if not hits: print('no match')
    elif len(hits) > 10: print(f'... {len(hits) - 10} more')

def search(tx, args):
    if not os.path.exists(INDEX): sys.exit('no index yet: run `python tools/vfx_sort.py apply` first')
    q, p = 'select id, pack, rel, anim, category, subcategory, elements, lifecycle, size from assets where 1', []
    a = iter(args)
    for k in a:
        v = next(a, '')
        if k == '--cat': q += ' and category = ?'; p.append(int(v))
        elif k == '--sub': q += ' and lower(subcategory) = lower(?)'; p.append(v)
        elif k == '--tag': q += " and (','||elements||',' like ? or lifecycle = ? or size = ?)"; p += [f'%,{v.lower()},%', v, v]
        elif k == '--anim': q += ' and lower(anim) like ?'; p.append(f'%{v.lower()}%')
        elif k == '--text': q += ' and lower(rel) like ?'; p.append(f'%{v.lower()}%')
        else: sys.exit(f'unknown option {k}')
    db = sqlite3.connect(INDEX); rows = db.execute(q, p).fetchall(); db.close()
    for r in rows[:50]: print(' | '.join('' if x is None else str(x) for x in r))
    print(f'{len(rows)} FX')

def ground_truth(tx):
    res, _ = results(tx)
    cols = tx.tx.get('benchmark', {}).get('columns', ['bundle_path', 'category_id', 'subcategory', 'set_id'])
    path = os.path.join(OUT, tx.tx.get('benchmark', {}).get('ground_truth_file', 'ground_truth.csv'))
    n = 0
    with open(path, 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f); w.writerow(cols + ['animation', 'source'])
        for r in res:
            d = r['dec']
            if not d or not d.get('cat'): continue
            it = r['item']
            w.writerow([os.path.join(it['root'] or '', it['rel']).replace('\\', '/'), d['cat'], d.get('sub') or '',
                        it['rel'].rstrip('/').split('/')[-2] if '/' in it['rel'] else '', it['anim'], d.get('src')])
            n += 1
    print(f'{n} rows -> {path}')

if __name__ == '__main__':
    tx = Taxonomy()
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'next'
    if cmd == 'migrate': migrate(tx)
    elif cmd == 'next': build_next(tx, sys.argv[2] if len(sys.argv) > 2 else None)
    elif cmd == 'decide': decide(tx, sys.argv[2], sys.argv[3:])
    elif cmd == 'apply': apply(tx, '--force' in sys.argv)
    elif cmd == 'progress': progress(tx)
    elif cmd == 'explain': explain(tx, ' '.join(sys.argv[2:]))
    elif cmd == 'search': search(tx, sys.argv[2:])
    elif cmd == 'sizes': results(tx, recompute_sizes=True); print(load_json(THRESHOLDS))
    elif cmd == 'ground-truth': ground_truth(tx)
    else: sys.exit(__doc__)
