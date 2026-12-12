"""Renders the thumbnails of every skeleton folder under a root, in batches, with the app's own renderer.

The app can only write into a real folder through the folder picker, so each batch of skeleton folders is copied
(json/atlas/png + the existing _thumbs, so asset ids and tags survive) into the browser's private file system,
rendered there with "Queue all animations" + "Render all", and the resulting _thumbs folder is written back next to
the skeleton on disk (unused .webm files are removed). A 3-frame preview strip of every thumbnail is saved for sorting.

Resumable: progress is kept in fx_sort/render_state_w<N>.json (one file per worker).
Usage: python tools/fx_batch_render.py --root "C:/.../4000+ FX/4000+ FX" --workers 3 [--batch 40] [--only 1/lrsc1]
Needs `npx vite preview --port 4173`.
"""
import hashlib, argparse, asyncio, base64, json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import real_test as rt
from playwright.async_api import async_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), 'fx_sort')
TILES = os.path.join(OUT, 'tiles')
os.makedirs(TILES, exist_ok=True)
SKIP = {'_thumbs', '_library', 'images', '__MACOSX'}

def skeleton_dirs(root):
    """Folders (relative to root) that hold a spine .json/.skel next to an .atlas."""
    out = []
    for dp, ds, fs in os.walk(root):
        ds[:] = sorted(d for d in ds if d not in SKIP and not d.startswith('.'))
        if any(f.lower().endswith('.atlas') for f in fs) and any(f.lower().endswith(('.json', '.skel')) for f in fs):
            out.append(os.path.relpath(dp, root).replace(os.sep, '/'))
    return out

def tile_key(rel, anim, skin, asset=''):
    raw = f'{rel}__{anim}__{skin}'
    key = re.sub(r'[^A-Za-z0-9_.-]+', '_', raw)
    # Non-ASCII names (Chinese folders) collapse to the same key: add a short hash of the real path so tiles never collide.
    if not raw.isascii(): key += '_' + hashlib.sha1(raw.encode('utf-8')).hexdigest()[:10]
    # Two skeletons in one folder can share animation names: the asset id keeps their tiles apart.
    return key + ('_' + asset[:8] if asset else '')

def files_of(root, rel):
    base = os.path.join(root, rel); out = []
    for f in os.listdir(base):
        full = os.path.join(base, f)
        if os.path.isfile(full) and f.rsplit('.', 1)[-1].lower() in ('json', 'atlas', 'png', 'skel'):
            out.append([f'B/{rel}/{f}', base64.b64encode(open(full, 'rb').read()).decode()])
    th = os.path.join(base, '_thumbs')
    if os.path.isdir(th):
        for f in os.listdir(th):
            out.append([f'B/{rel}/_thumbs/{f}', base64.b64encode(open(os.path.join(th, f), 'rb').read()).decode()])
    return out

# Reads back every _thumbs folder of the batch, with a 3-frame preview strip per thumbnail.
EXPORT = '''
async (rels) => {
  let root = await navigator.storage.getDirectory(); root = await (await root.getDirectoryHandle('VFX')).getDirectoryHandle('B');
  const b64 = async (blob) => { const buf = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000)); return btoa(s); };
  const out = {};
  for (const rel of rels) {
    let d = root; try { for (const p of rel.split('/')) d = await d.getDirectoryHandle(p); } catch { continue; }
    let th; try { th = await d.getDirectoryHandle('_thumbs'); } catch { continue; }
    const files = {}; for await (const [n, h] of th.entries()) if (h.kind === 'file') files[n] = await b64(await h.getFile());
    let meta; try { meta = JSON.parse(atob(files['meta.json'])); } catch { continue; }
    const tiles = {};
    for (const a of meta.assets) for (const t of a.thumbs) {
      try {
        const f = await (await th.getFileHandle(t.file)).getFile();
        const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(f); document.body.appendChild(v);
        await Promise.race([new Promise(r => v.onloadeddata = r), new Promise(r => setTimeout(r, 4000))]);
        const W = 150, H = 105, c = document.createElement('canvas'); c.width = W * 3 + 4; c.height = H; const g = c.getContext('2d');
        g.fillStyle = '#0B0D11'; g.fillRect(0, 0, c.width, H);
        const dur = t.durationSec || 1;
        for (let k = 0; k < 3; k++) {
          v.currentTime = Math.min(dur - 0.02, dur * (k + 0.6) / 3.4);
          await Promise.race([new Promise(r => v.onseeked = r), new Promise(r => setTimeout(r, 800))]);
          const s = Math.min(W / (v.videoWidth || W), H / (v.videoHeight || H));
          const w = (v.videoWidth || W) * s, h = (v.videoHeight || H) * s;
          g.drawImage(v, k * (W + 2) + (W - w) / 2, (H - h) / 2, w, h);
        }
        v.remove(); URL.revokeObjectURL(v.src);
        tiles[t.file] = c.toDataURL('image/png').split(',')[1];
      } catch (e) { }
    }
    out[rel] = { files, tiles };
  }
  return out;
}'''

def write_back(root, rel, files):
    """Writes the rendered _thumbs next to the skeleton; .webm files the new meta.json does not use are removed."""
    th = os.path.join(root, rel, '_thumbs'); os.makedirs(th, exist_ok=True)
    meta = json.loads(base64.b64decode(files['meta.json']))
    used = {t['file'] for a in meta['assets'] for t in a['thumbs']}
    for name, data in files.items():
        if name == 'meta.json': continue
        if name.lower().endswith('.webm') and name not in used: continue
        tmp = os.path.join(th, name + '.tmp'); open(tmp, 'wb').write(base64.b64decode(data)); os.replace(tmp, os.path.join(th, name))
    tmp = os.path.join(th, 'meta.json.tmp'); open(tmp, 'wb').write(base64.b64decode(files['meta.json'])); os.replace(tmp, os.path.join(th, 'meta.json'))
    for f in os.listdir(th):
        if f.lower().endswith('.webm') and f not in used: os.remove(os.path.join(th, f))
    return meta

async def render_batch(b, root, rels, log):
    ctx = await b.new_context(viewport={'width': 1440, 'height': 900}); pg = await ctx.new_page()
    try:
        await pg.goto(rt.URL)
        files = [f for rel in rels for f in files_of(root, rel)]
        await pg.evaluate(rt.SEED_JS, [files, 'VFX'])
        await pg.goto(rt.URL + '?tab=spine&testRoot=VFX'); await pg.wait_for_timeout(4000)
        await pg.locator('aside').get_by_text('B', exact=True).first.click(button='right'); await pg.wait_for_timeout(300)
        await pg.get_by_role('button', name='Queue all animations').click()
        n = 0
        for _ in range(60):
            await pg.wait_for_timeout(500)
            n2 = await pg.locator('.rq-row').count()
            if n2 and n2 == n: break
            n = n2
        if n == 0: raise RuntimeError('nothing queued')
        await pg.get_by_role('button', name=f'Render all ({n})').click()
        t0 = time.time()
        while time.time() - t0 < 60 + n * 25:
            await pg.wait_for_timeout(2000)
            done = await pg.get_by_text('Done', exact=True).count(); err = await pg.get_by_text('Error', exact=True).count()
            if done + err >= n: break
        errors = await pg.evaluate("() => [...document.querySelectorAll('.rq-row')].filter(r => /Error/.test(r.innerText)).map(r => r.innerText.replace(/\\n+/g, ' | ').slice(0, 300))")
        data = await pg.evaluate(EXPORT, rels)
        return n, data, errors
    finally:
        await ctx.close()

def hints(root, rel):
    """Attachment / image names of the skeleton (they often say what the effect is: jian, lei, huo, bing...)."""
    names = set(); anims = []
    for f in os.listdir(os.path.join(root, rel)):
        if f.lower().endswith('.json'):
            try: j = json.load(open(os.path.join(root, rel, f), encoding='utf-8'))
            except Exception: continue
            anims += list(j.get('animations', {}).keys())
            skins = j.get('skins', {})
            for sk in (skins.values() if isinstance(skins, dict) else [s.get('attachments', {}) for s in skins]):
                for slot in sk.values():
                    for att in slot.keys(): names.add(re.sub(r'[_\-\s]*\d+$', '', att.split('/')[-1]).lower())
    # Atlas region names are the image file names the artist used (daoguang, baoyan, jian...): the best hint.
    for f in os.listdir(os.path.join(root, rel)):
        if f.lower().endswith('.atlas'):
            lines = open(os.path.join(root, rel, f), encoding='utf-8', errors='ignore').read().splitlines()
            for k, line in enumerate(lines):
                t = line.strip()
                if t and ':' not in t and not re.search(r'\.(png|jpe?g|webp)$', t, re.I):
                    names.add(re.sub(r'[_\-\s]*\d+$', '', t.split('/')[-1]).lower())
    names = {n for n in names if n and not n.isdigit() and len(n) > 1}
    return sorted(names)[:12], anims

async def worker(i, nworkers, root, todo, batch, name=''):
    state_path = os.path.join(OUT, f'render_state_{name + "_" if name else ""}w{i}.json')
    state = json.load(open(state_path)) if os.path.exists(state_path) else {'done': {}, 'errors': {}}
    mine = [r for k, r in enumerate(todo) if k % nworkers == i and r not in state['done']]
    print(f'[w{i}] {len(mine)} skeleton folders to render', flush=True)
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for s in range(0, len(mine), batch):
            rels = mine[s:s + batch]; t = time.time()
            try:
                n, data, errors = await render_batch(b, root, rels, print)
            except Exception as e:
                print(f'[w{i}] batch failed: {e}', flush=True)
                try: await b.close()
                except Exception: pass
                b = await p.chromium.launch(); continue
            for rel in rels:
                d = data.get(rel)
                if not d: state['errors'][rel] = 'no thumbnails'; continue
                meta = write_back(root, rel, d['files'])
                hint, _ = hints(root, rel)
                entries = []
                for a in meta['assets']:
                    for th in a['thumbs']:
                        key = tile_key((name + '/' + rel) if name else rel, th['animation'], th['skin'], a['assetId'])
                        tile = d['tiles'].get(th['file'])
                        if tile: open(os.path.join(TILES, key + '.png'), 'wb').write(base64.b64decode(tile))
                        entries.append({'id': f"{a['assetId']}::{th['skin']}::{th['animation']}", 'anim': th['animation'], 'skin': th['skin'], 'tile': key + '.png', 'dur': th['durationSec']})
                state['done'][rel] = {'items': entries, 'hints': hint}
                state['errors'].pop(rel, None)
            for e in errors: state['errors'].setdefault('_rows', []).append(e)
            json.dump(state, open(state_path + '.tmp', 'w'), indent=1); os.replace(state_path + '.tmp', state_path)
            print(f'[w{i}] {s + len(rels)}/{len(mine)} folders, {n} animations in {time.time() - t:.0f}s, {len(errors)} errors', flush=True)
        await b.close()

async def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--root', required=True); ap.add_argument('--workers', type=int, default=3); ap.add_argument('--name', default='', help='separate state files for another root')
    ap.add_argument('--batch', type=int, default=40); ap.add_argument('--only', nargs='*')
    ap.add_argument('--exclude', nargs='*', default=[], help='relative folders under --root to skip (packs rendered elsewhere, duplicates)')
    a = ap.parse_args()
    todo = a.only or skeleton_dirs(a.root)
    ex = [e.strip('/') for e in a.exclude]
    todo = [r for r in todo if not any(r == e or r.startswith(e + '/') for e in ex)]
    print(f'{len(todo)} skeleton folders under {a.root}', flush=True)
    await asyncio.gather(*(worker(i, a.workers, a.root, todo, a.batch, a.name) for i in range(a.workers)))

if __name__ == '__main__':
    asyncio.run(main())
