"""Checks "Queue all animations" on a folder in JSON Preview with real Spine files.

Sample: design/samples/multi/Arrow_FX/<skeleton folders> (not committed; copy a few skeleton folders there),
or any folder of skeleton folders: python tools/queue_all_test.py --src "C:/path/to/folder" --limit 20
(only the top-level files of the first N skeleton folders are copied into the browser; the source is only read).
Needs `npx vite preview --port 4173`.
"""
import asyncio, json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import real_test as rt
from playwright.async_api import async_playwright

import argparse, base64
ap = argparse.ArgumentParser()
ap.add_argument('--src'); ap.add_argument('--limit', type=int, default=20)
ARGS = ap.parse_args()

def collect():
    """[relative path, absolute path] of the files to copy."""
    if not ARGS.src:
        base = os.path.join(rt.ROOT, 'design', 'samples', 'multi')
        return [[os.path.relpath(os.path.join(dp, f), base).replace(os.sep, '/'), os.path.join(dp, f)] for dp, _, fs in os.walk(base) for f in fs]
    src = ARGS.src; name = os.path.basename(os.path.normpath(src))
    out = []
    subs = sorted(d for d in os.listdir(src) if os.path.isdir(os.path.join(src, d)) and not d.startswith('_'))[:ARGS.limit]
    for d in subs:
        for f in os.listdir(os.path.join(src, d)):
            full = os.path.join(src, d, f)
            if os.path.isfile(full) and f.rsplit('.', 1)[-1].lower() in ('json', 'atlas', 'png', 'skel'):
                out.append([f'{name}/{d}/{f}', full])
    return out

FILES = collect()
TOP = FILES[0][0].split('/')[0]

def files():
    return [[rel, base64.b64encode(open(full, 'rb').read()).decode()] for rel, full in FILES]

def expected():
    return sum(len(json.load(open(full, encoding='utf-8')).get('animations', {})) for rel, full in FILES if rel.endswith('.json'))

async def main():
    want = expected()
    ok = True
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1440, 'height': 900})
        await pg.goto(rt.URL)
        # SEED_JS writes the files under VFX/<base>; base '' puts Arrow_FX directly under VFX.
        await pg.evaluate(rt.SEED_JS, [files(), 'VFX'])
        await pg.goto(rt.URL + '?tab=spine&testRoot=VFX'); await pg.wait_for_timeout(5000)
        await pg.locator('aside').get_by_text(TOP, exact=True).first.click(button='right'); await pg.wait_for_timeout(300)
        item = pg.get_by_role('button', name='Queue all animations')
        print('menu item shown:', await item.count() > 0, '| skeletons in folder:', await item.locator('span.font-mono').inner_text() if await item.count() else '-')
        await item.click(); await pg.wait_for_timeout(2500)
        status = await pg.get_by_role('status').inner_text() if await pg.get_by_role('status').count() else ''
        n = await pg.locator('.rq-row').count()
        print('status:', status)
        print(f'queued rows: {n}, animations in the folder: {want}')
        ok = n == want
        await pg.mouse.move(2, 890); await pg.screenshot(path=os.path.join(rt.SHOTS, 'Real_queue_folder.png'))
        # Second click must not add duplicates.
        await pg.locator('aside').get_by_text(TOP, exact=True).first.click(button='right'); await pg.wait_for_timeout(300)
        await pg.get_by_role('button', name='Queue all animations').click(); await pg.wait_for_timeout(1500)
        n2 = await pg.locator('.rq-row').count()
        print('after a second click:', n2, '(no duplicates)' if n2 == want else '(DUPLICATES)')
        ok = ok and n2 == want
        # Render the whole queue: thumbnails land in each skeleton's own _thumbs folder.
        await pg.get_by_role('button', name=f'Render all ({want})').click()
        for _ in range(180):
            await pg.wait_for_timeout(1000)
            done = await pg.get_by_text('Done', exact=True).count(); err = await pg.get_by_text('Error', exact=True).count()
            if done + err >= want: break
        print(f'rendered: {done} done, {err} errors')
        ok = ok and done == want
        await pg.mouse.move(2, 890); await pg.screenshot(path=os.path.join(rt.SHOTS, 'Real_queue_folder_done.png'))
        await b.close()
    print('PASS' if ok else 'FAIL')

if __name__ == '__main__':
    asyncio.run(main())
