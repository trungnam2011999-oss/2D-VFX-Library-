"""Move the VFX that have a tag out of a sorted folder into one flat pack folder with its own meta.

  python tools/pack_tagged.py <source folder> <pack folder> [--go]

Every skeleton folder (one with _thumbs/meta.json) under the source folder that has at least one tagged
animation in the shared library moves, whole, into <pack folder>/<folder name> (a number is added when the
name is taken). Untagged folders stay. The pack gets _library/vfx-meta.json with the tags of its items by name,
so opening or importing the pack in the app brings the tags back. Spine item ids live in _thumbs/meta.json and
move with the folder, so the shared library keeps every tag as it is.

Without --go nothing is moved: the plan is printed. Close SpineStage Studio before --go.
A log of every move is written to fx_sort/backups/pack-moves-<time>.json (to move them back if needed).
"""
import json, os, sys, time, uuid

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import shared_library as sl  # noqa: E402


def skeleton_folders(src):
    for dp, dns, fns in os.walk(src):
        dns[:] = sorted(d for d in dns if d not in ('_thumbs', '_library', '__MACOSX'))
        m = os.path.join(dp, '_thumbs', 'meta.json')
        if os.path.isfile(m):
            dns[:] = []   # a skeleton folder moves whole, with everything inside it
            yield dp, sl.load_json(m, {}) or {}


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    go = '--go' in sys.argv
    if len(args) != 2:
        print(__doc__); return 2
    src, pack = (os.path.abspath(a) for a in args)
    if sl.norm(pack).startswith(sl.norm(src) + os.sep):
        print('The pack folder cannot be inside the source folder.'); return 2
    lib = sl.load_central('vfx')
    plan, untagged, partly = [], 0, 0
    for folder, meta in skeleton_folders(src):
        ids = [f"{a['assetId']}::{t['skin']}::{t['animation']}" for a in meta.get('assets', []) for t in a.get('thumbs', [])]
        tagged = [i for i in ids if lib['items'].get(i)]
        if not tagged:
            untagged += 1; continue
        partly += len(tagged) < len(ids)
        plan.append((folder, len(tagged), len(ids)))
    taken = set(os.listdir(pack)) if os.path.isdir(pack) else set()
    moves = []
    for folder, _, _ in plan:
        name = base = os.path.basename(folder)
        n = 2
        while name in taken:
            name = f'{base}_{n}'; n += 1
        taken.add(name)
        moves.append((folder, os.path.join(pack, name)))
    print(f'{len(plan)} folders with tags to move ({partly} also have untagged animations), {untagged} untagged stay.')
    print(f'Pack: {pack}')
    for a, b in moves[:5]: print(f'  {os.path.relpath(a, src)} -> {os.path.relpath(b, pack)}')
    if not go:
        print('Dry run: nothing moved. Add --go to move.'); return 0

    os.makedirs(os.path.join(pack, '_library'), exist_ok=True)
    mp = os.path.join(pack, '_library', sl.META)
    if not os.path.isfile(mp):
        sl.save_json(mp, {'version': 1, 'packId': str(uuid.uuid4()), 'name': os.path.basename(pack), 'items': {}, 'labels': {}})
    log, fails = [], []
    for a, b in moves:
        try:
            os.rename(a, b)          # same drive: a rename, nothing is copied
            log.append({'from': a, 'to': b})
        except OSError as e:
            fails.append(f'{a}: {e}')
    os.makedirs(os.path.join(sl.REPO, 'fx_sort', 'backups'), exist_ok=True)
    lp = os.path.join(sl.REPO, 'fx_sort', 'backups', f'pack-moves-{time.strftime("%Y%m%d-%H%M%S")}.json')
    sl.save_json(lp, {'source': src, 'pack': pack, 'moves': log, 'fails': fails})
    # pack metas: Pack_01 gets the tags of what moved in, the old pack loses them
    packs = sl.Packs(create=False)
    packs._add(pack, False)
    packs.by_id = {m['packId']: (p, m) for p, m in packs.by_path.values()}
    counts = sl.write_metas(lib, packs)
    print(f'Moved {len(log)}/{len(moves)}; log -> {lp}')
    for f in fails[:10]: print('  FAILED', f)
    print(f'{counts.get(pack, 0)} tagged items in {mp}')
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
