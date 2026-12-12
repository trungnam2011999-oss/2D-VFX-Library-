"""Standalone PNG sequences -> sorting queue of tools/vfx_sort.py.

1. Lists the image sequences under the VFXs root with the app's own splitting code (tools/seqscan/scan_seqs.ts, built
   with esbuild), so the ids are the ones the Library tags. Only sequences whose folder and parent folders hold no
   .json / .skel / .atlas file (spine `images` folders are left out), with at least 3 frames.
2. Makes a 3-frame tile per sequence (same 454x105 strip as the spine tiles) in fx_sort/tiles/.
3. Writes fx_sort/render_state_seq_w0.json, which `vfx_sort.py next/decide/apply` read like the spine render states.

Nothing is written next to the images and no file is moved.
  python tools/vfx_seq.py [--min-frames 3]
  python tools/vfx_seq.py --copy-unsorted <dest>   copies the sequences that are still unsorted into <dest> (for hand sorting)
"""
import argparse, hashlib, json, os, shutil, subprocess, sys
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
OUT = os.path.join(REPO, 'fx_sort')
TILES = os.path.join(OUT, 'tiles')
ROOT = 'C:/Users/imglo/Downloads/VFXs'
SKIP = '_TRUNG_LAP_co_the_xoa'
TILE_W, TILE_H, CELLS = 454, 105, 3
BG = (11, 13, 17)

def scan():
    cjs = os.path.join(OUT, 'seqscan.cjs')
    subprocess.run(['npx', 'esbuild', 'tools/seqscan/scan_seqs.ts', '--bundle', '--platform=node', '--format=cjs',
                    f'--outfile={cjs}', '--log-level=warning'], cwd=REPO, check=True, shell=os.name == 'nt')
    out = os.path.join(OUT, 'seqs.json')
    subprocess.run(['node', cjs, ROOT, out, '--skip', SKIP], check=True)
    return json.load(open(out, encoding='utf-8'))

def tile(seq, path):
    """Three frames (20 %, 50 %, 80 % of the sequence) side by side, each fitted into a 151x105 cell."""
    cw = TILE_W // CELLS
    img = Image.new('RGB', (TILE_W, TILE_H), BG)
    n = len(seq['frames'])
    for k, q in enumerate((0.2, 0.5, 0.8)):
        f = os.path.join(ROOT, seq['folder'], seq['frames'][min(n - 1, int(q * n))])
        im = Image.open(f).convert('RGBA')
        im.thumbnail((cw - 4, TILE_H - 4))
        cell = Image.new('RGBA', (cw, TILE_H), BG + (255,))
        cell.alpha_composite(im, ((cw - im.width) // 2, (TILE_H - im.height) // 2))
        img.paste(cell.convert('RGB'), (k * cw, 0))
    img.save(path)

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--min-frames', type=int, default=3); ap.add_argument('--copy-unsorted')
    a = ap.parse_args()
    if a.copy_unsorted: return copy_unsorted(a.copy_unsorted)
    seqs = [s for s in scan() if len(s['frames']) >= a.min_frames]
    os.makedirs(TILES, exist_ok=True)
    done, errors = {}, {}
    for k, s in enumerate(seqs):
        key = 'seq_' + hashlib.sha1(s['id'].encode('utf-8')).hexdigest()[:16] + '.png'
        p = os.path.join(TILES, key)
        try:
            if not os.path.exists(p): tile(s, p)
        except Exception as e:
            errors[s['id']] = str(e); continue
        done.setdefault(s['folder'], {'items': [], 'hints': []})['items'].append(
            {'id': s['id'], 'anim': s['name'], 'skin': '', 'tile': key, 'dur': len(s['frames']) / 12, 'frames': len(s['frames'])})
        if k % 100 == 0: print(f'{k}/{len(seqs)}', flush=True)
    json.dump({'done': done, 'errors': errors}, open(os.path.join(OUT, 'render_state_seq_w0.json'), 'w', encoding='utf-8'), indent=1)
    print(f'{sum(len(d["items"]) for d in done.values())} sequences ready to sort, {len(errors)} could not be read')
    for i, e in list(errors.items())[:5]: print('  ', i, e)

def copy_unsorted(dest):
    """Copies (never moves) every standalone sequence without a category into dest, keeping the pack folders."""
    dec = json.load(open(os.path.join(OUT, 'decisions_v2.json'), encoding='utf-8'))
    st = json.load(open(os.path.join(OUT, 'render_state_seq_w0.json'), encoding='utf-8'))
    seqs = {s['id']: s for s in json.load(open(os.path.join(OUT, 'seqs.json'), encoding='utf-8'))}
    n = 0
    for folder, d in st['done'].items():
        for it in d['items']:
            if dec.get(it['id'], {}).get('cat'): continue
            s = seqs[it['id']]
            target = os.path.join(dest, folder, s['name'])
            os.makedirs(target, exist_ok=True)
            for f in s['frames']: shutil.copy2(os.path.join(ROOT, folder, f), os.path.join(target, f))
            n += 1
    print(f'{n} unsorted sequences copied to {dest}')

if __name__ == '__main__':
    main()
