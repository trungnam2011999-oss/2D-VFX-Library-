"""Thumbnail framing on real skeletons: renders them with the current build and measures where the effect sits in
each video (empty border left/top/right/bottom, in video pixels). Existing thumbnails of the source folder (the
`_thumbs` folders, rendered by an older build) are measured too, for a before/after table. The source is only read:
files are copied into the browser's private file system.

Usage: python tools/framing_test.py --src "C:/path/to/folder of skeleton folders" --limit 20
Needs `npx vite preview --port 4173`.
"""
import asyncio, base64, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import real_test as rt
from playwright.async_api import async_playwright

import argparse
ap = argparse.ArgumentParser(); ap.add_argument('--src', required=True); ap.add_argument('--limit', type=int, default=20)
A = ap.parse_args()
SRC = A.src
SUBS = sorted(d for d in os.listdir(SRC) if os.path.isdir(os.path.join(SRC, d)) and not d.startswith('_'))[:A.limit]
PAD = 24

def files():
    out = []
    for d in SUBS:
        base = os.path.join(SRC, d)
        for f in os.listdir(base):
            full = os.path.join(base, f)
            if os.path.isfile(full) and f.rsplit('.', 1)[-1].lower() in ('json', 'atlas', 'png', 'skel'):
                out.append([f'NEW/{d}/{f}', base64.b64encode(open(full, 'rb').read()).decode()])
        th = os.path.join(base, '_thumbs')
        if os.path.isdir(th):
            for f in os.listdir(th):
                out.append([f'OLD/{d}/_thumbs/{f}', base64.b64encode(open(os.path.join(th, f), 'rb').read()).decode()])
    return out

# Union of the lit pixels (differs from the #0B0D11 background) over the frames of every thumbnail of a folder.
MEASURE = '''
async (root) => { let r = await navigator.storage.getDirectory(); for (const p of root.split('/')) r = await r.getDirectoryHandle(p);
  const out = {};
  for await (const [name, d] of r.entries()) {
    if (d.kind !== 'directory') continue;
    let th; try { th = await d.getDirectoryHandle('_thumbs'); } catch { continue; }
    let meta; try { meta = JSON.parse(await (await (await th.getFileHandle('meta.json')).getFile()).text()); } catch { continue; }
    for (const a of meta.assets) for (const t of a.thumbs) {
      let f; try { f = await (await th.getFileHandle(t.file)).getFile(); } catch { continue; }
      const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(f); document.body.appendChild(v);
      await Promise.race([new Promise(res => v.onloadeddata = res), new Promise(res => setTimeout(res, 5000))]);
      const W = v.videoWidth, H = v.videoHeight; if (!W) { v.remove(); continue; }
      const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d', {willReadFrequently: true});
      let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : (t.durationSec || 1);
      const n = Math.max(2, Math.round(dur * (t.fps || 20)));
      for (let i = 0; i < n; i++) {
        v.currentTime = Math.min(dur - 0.01, (i + 0.5) / (t.fps || 20));
        await Promise.race([new Promise(res => v.onseeked = res), new Promise(res => setTimeout(res, 800))]);
        g.drawImage(v, 0, 0); const px = g.getImageData(0, 0, W, H).data;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = (y * W + x) * 4;
          if (Math.abs(px[k] - 11) + Math.abs(px[k+1] - 13) + Math.abs(px[k+2] - 17) > 36) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
      }
      v.remove();
      out[name + ' · ' + t.animation] = x1 < 0 ? {W, H, empty: true} : {W, H, L: x0, T: y0, R: W - 1 - x1, B: H - 1 - y1};
    }
  }
  return out; }'''

def fmt(m):
    if not m: return '-'
    if m.get('empty'): return f"{m['W']}x{m['H']} empty"
    return f"{m['W']}x{m['H']} L{m['L']} T{m['T']} R{m['R']} B{m['B']}"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1440, 'height': 900})
        await pg.goto(rt.URL)
        await pg.evaluate(rt.SEED_JS, [files(), 'VFX'])
        await pg.goto(rt.URL + '?tab=spine&testRoot=VFX'); await pg.wait_for_timeout(5000)
        await pg.locator('aside').get_by_text('NEW', exact=True).first.click(button='right'); await pg.wait_for_timeout(300)
        await pg.get_by_role('button', name='Queue all animations').click(); await pg.wait_for_timeout(2500)
        want = await pg.locator('.rq-row').count()
        await pg.get_by_role('button', name=f'Render all ({want})').click()
        for _ in range(300):
            await pg.wait_for_timeout(1000)
            done = await pg.get_by_text('Done', exact=True).count(); err = await pg.get_by_text('Error', exact=True).count()
            if done + err >= want: break
        print(f'rendered {done}/{want}, {err} errors')
        new = await pg.evaluate(MEASURE, 'VFX/NEW'); old = await pg.evaluate(MEASURE, 'VFX/OLD')
        # Library grid, old (OLD/...) and new (NEW/...) thumbnails of the same skeletons.
        await pg.set_viewport_size({'width': 1800, 'height': 1000})
        await pg.goto(rt.URL + '?tab=library'); await pg.wait_for_timeout(5000)
        await pg.get_by_role('button', name='Grid', exact=True).click()
        for side in ('OLD', 'NEW'):
            await pg.locator('aside').get_by_text(side, exact=True).first.click(); await pg.wait_for_timeout(3500)
            await pg.mouse.move(2, 990); await pg.screenshot(path=os.path.join(rt.SHOTS, f'Framing_{side}.png'))
        await b.close()
    good = 0; rows = []
    for k in sorted(new):
        m = new[k]
        ok = not m.get('empty') and all(4 <= m[s] <= PAD + 16 for s in 'LTRB') and abs(m['L'] - m['R']) <= 14 and abs(m['T'] - m['B']) <= 14
        good += ok
        rows.append(f"{'ok ' if ok else 'BAD'} {k:28} new {fmt(m):34} old {fmt(old.get(k))}")
    print('\n'.join(rows))
    print(f'\n{good}/{len(new)} thumbnails framed with a {PAD}px border (4..{PAD+16}px each side, centred within 14px)')
    # A faint glow right at the visibility threshold can leave a wider border on one side: 80% is the bar.
    passed = bool(new) and good >= 0.8 * len(new) and err == 0
    print('PASS' if passed else 'FAIL')
    sys.exit(0 if passed else 1)

if __name__ == '__main__':
    asyncio.run(main())
