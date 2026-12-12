"""Repairs sort tiles whose file names collided (non-ASCII folder names all mapped to the same tile key).

For every rendered item whose tile file is shared with another item, the 3-frame strip is rebuilt from that
folder's own _thumbs/*.webm, saved under the new unique tile key (fx_batch_render.tile_key), and the render
state is updated. Decisions made on the wrong picture are dropped (and their tags removed from every library),
so those FX come back in `fx_sheets.py next`.
Usage: python tools/fx_retile.py [--dry]
"""
import argparse, asyncio, base64, collections, glob, json, os, re, shutil, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fx_batch_render import tile_key, TILES, OUT
from playwright.async_api import async_playwright

D = 'C:/Users/imglo/Downloads/VFXs'
ROOTS = {'': D + '/4000+ FX/4000+ FX', 'vfx260': D + '/260+ VFX/260+ VFX', 'vfxs': D}

STRIP = '''
async (src) => {
  const v = document.createElement('video'); v.muted = true; v.src = src; document.body.appendChild(v);
  await Promise.race([new Promise(r => v.onloadeddata = r), new Promise(r => setTimeout(r, 4000))]);
  const W = 150, H = 105, c = document.createElement('canvas'); c.width = W * 3 + 4; c.height = H; const g = c.getContext('2d');
  g.fillStyle = '#0B0D11'; g.fillRect(0, 0, c.width, H);
  const dur = isFinite(v.duration) && v.duration > 0 ? v.duration : 1;
  for (let k = 0; k < 3; k++) {
    v.currentTime = Math.min(dur - 0.02, dur * (k + 0.6) / 3.4);
    await Promise.race([new Promise(r => v.onseeked = r), new Promise(r => setTimeout(r, 800))]);
    const s = Math.min(W / (v.videoWidth || W), H / (v.videoHeight || H));
    const w = (v.videoWidth || W) * s, h = (v.videoHeight || H) * s;
    g.drawImage(v, k * (W + 2) + (W - w) / 2, (H - h) / 2, w, h);
  }
  v.remove();
  return c.toDataURL('image/png').split(',')[1];
}'''

def state_files():
    for f in sorted(glob.glob(os.path.join(OUT, 'render_state_*.json'))):
        m = re.match(r'render_state_(?:(.+)_)?w\d+\.json$', os.path.basename(f))
        yield f, (m.group(1) or '')

async def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--dry', action='store_true'); a = ap.parse_args()
    states = {f: (name, json.load(open(f))) for f, name in state_files()}
    users = collections.defaultdict(set)
    for f, (name, s) in states.items():
        for rel, d in s['done'].items():
            for e in d['items']: users[e['tile']].add(e['id'])
    bad = {t for t, ids in users.items() if len(ids) > 1}
    jobs = []  # (state file, entry, root, rel, prefix)
    for f, (name, s) in states.items():
        for rel, d in s['done'].items():
            for e in d['items']:
                if e['tile'] in bad: jobs.append((f, e, ROOTS[name], rel, (name + '/' + rel) if name else rel))
    print(f'{len(bad)} colliding tile names, {len(jobs)} items to rebuild')
    if a.dry: return
    files = {}
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page()
        async def serve(route):
            url = route.request.url
            if url.endswith('/'): return await route.fulfill(body='<html><body></body></html>', content_type='text/html')
            path = files.get(url.rsplit('/', 1)[1])
            if not path or not os.path.exists(path): return await route.fulfill(status=404, body='')
            await route.fulfill(body=open(path, 'rb').read(), content_type='video/webm')
        await pg.route('http://fx.local/**', serve)
        await pg.goto('http://fx.local/')
        done = failed = 0
        for k, (f, e, root, rel, prefix) in enumerate(jobs):
            th = os.path.join(root, rel, '_thumbs')
            try: meta = json.load(open(os.path.join(th, 'meta.json'), encoding='utf-8'))
            except Exception: failed += 1; continue
            webm = next((t['file'] for x in meta['assets'] for t in x['thumbs']
                         if f"{x['assetId']}::{t['skin']}::{t['animation']}" == e['id']), None)
            if not webm: failed += 1; continue
            files[str(k)] = os.path.join(th, webm)
            try: data = await pg.evaluate(STRIP, f'http://fx.local/{k}')
            except Exception as ex: print('fail', rel, ex); failed += 1; continue
            key = tile_key(prefix, e['anim'], e['skin'], e['id'].split('::')[0]) + '.png'
            open(os.path.join(TILES, key), 'wb').write(base64.b64decode(data))
            e['tile'] = key; done += 1
            if done % 100 == 0: print(f'{done}/{len(jobs)}', flush=True)
        await b.close()
    for f, (name, s) in states.items():
        json.dump(s, open(f + '.tmp', 'w'), indent=1); os.replace(f + '.tmp', f)
    print(f'rebuilt {done}, failed {failed}')
    # Drop decisions taken on a wrong picture, and the tags they put in the libraries.
    dec_path = os.path.join(OUT, 'decisions.json'); dec = json.load(open(dec_path))
    ids = {e['id'] for (_, e, _, _, _) in jobs}
    dropped = {i: dec.pop(i) for i in list(dec) if i in ids}
    json.dump(dec, open(dec_path + '.tmp', 'w'), indent=1); os.replace(dec_path + '.tmp', dec_path)
    stamp = time.strftime('%Y%m%d-%H%M%S'); removed = 0
    for root in sorted(set(ROOTS.values())):
        libs = [os.path.join(root, '_library', 'library.json')] + [os.path.join(root, d, '_library', 'library.json') for d in os.listdir(root)]
        for lp in libs:
            if not os.path.isfile(lp): continue
            lib = json.load(open(lp, encoding='utf-8')); by_name = {t['name'].lower(): t['id'] for t in lib['tags']}
            n0 = removed
            for i, names in dropped.items():
                cur = lib.get('items', {}).get(i)
                if not cur: continue
                for nm in names:
                    tid = by_name.get(nm.lower())
                    if tid in cur: cur.remove(tid); removed += 1
            if removed != n0:
                tag = re.sub(r'[^A-Za-z0-9]+', '_', os.path.relpath(os.path.dirname(os.path.dirname(lp)), 'C:/Users/imglo/Downloads'))
                shutil.copy2(lp, os.path.join(OUT, 'backups', f'library-{tag}-preretile-{stamp}.json'))
                json.dump(lib, open(lp + '.tmp', 'w', encoding='utf-8'), indent=2, ensure_ascii=False); os.replace(lp + '.tmp', lp)
    print(f'dropped {len(dropped)} decisions, removed {removed} tag assignments from libraries')

if __name__ == '__main__':
    asyncio.run(main())
