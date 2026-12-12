"""Writes fx_sort/decisions.json into the library's _library/library.json (adds tags, never removes any).
A copy of library.json is kept in fx_sort/backups/ first.
Usage: python tools/fx_apply_tags.py [--root "C:/Users/imglo/Downloads/4000+ FX/4000+ FX"]
"""
import argparse, json, os, re, shutil, time

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), 'fx_sort')

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--root', action='append', help='library root (repeatable)')
    a = ap.parse_args()
    D = 'C:/Users/imglo/Downloads'
    # Old locations first; after the move everything lives under Downloads/VFXs. Missing roots are skipped.
    roots = a.root or [D + '/4000+ FX/4000+ FX', D + '/260+ VFX/260+ VFX',
                       D + '/VFXs', D + '/VFXs/4000+ FX/4000+ FX', D + '/VFXs/260+ VFX/260+ VFX']
    roots = [r for r in roots if os.path.isdir(r)]
    dec = json.load(open(os.path.join(OUT, 'decisions.json')))
    # Every library the user may open: the root and any pack folder that has its own _library (spine ids are UUIDs,
    # so the same assignments work in each; ids a library does not contain are simply unused there).
    paths = []
    for root in roots:
        p = os.path.join(root, '_library', 'library.json')
        if os.path.isfile(p): paths.append(p)
        for d in sorted(os.listdir(root)):
            p = os.path.join(root, d, '_library', 'library.json')
            if os.path.isfile(p): paths.append(p)
    os.makedirs(os.path.join(OUT, 'backups'), exist_ok=True)
    stamp = time.strftime('%Y%m%d-%H%M%S')
    for lib_path in paths:
        lib = json.load(open(lib_path, encoding='utf-8'))
        by_name = {t['name'].lower(): t['id'] for t in lib['tags']}
        tag = re.sub(r'[^A-Za-z0-9]+', '_', os.path.relpath(os.path.dirname(os.path.dirname(lib_path)), 'C:/Users/imglo/Downloads'))
        shutil.copy2(lib_path, os.path.join(OUT, 'backups', f'library-{tag}-{stamp}.json'))
        items = lib.setdefault('items', {}); added = 0; missing = set()
        for item_id, names in dec.items():
            for n in names:
                tid = by_name.get(n.lower())
                if not tid: missing.add(n); continue
                cur = items.setdefault(item_id, [])
                if tid not in cur: cur.append(tid); added += 1
        tmp = lib_path + '.tmp'
        json.dump(lib, open(tmp, 'w', encoding='utf-8'), indent=2, ensure_ascii=False); os.replace(tmp, lib_path)
        print(f'{added} tag assignments added -> {lib_path}' + (f'; unknown tag names: {sorted(missing)}' if missing else ''))
    tagged = sum(1 for v in dec.values() if v)
    json.dump({'count': tagged, 'at': time.strftime('%Y-%m-%d %H:%M')}, open(os.path.join(OUT, 'applied.json'), 'w'))
    print(f'{tagged} tagged items in total')

if __name__ == '__main__':
    main()
