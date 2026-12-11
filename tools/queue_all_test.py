"""Checks "Queue all animations" on a folder in JSON Preview with real Spine files.

Sample: design/samples/multi/Arrow_FX/<skeleton folders> (not committed; copy a few skeleton folders there).
Needs `npx vite preview --port 4173`. Usage: python tools/queue_all_test.py
"""
import asyncio, json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import real_test as rt
from playwright.async_api import async_playwright

SAMPLE = os.path.join(rt.ROOT, 'design', 'samples', 'multi')

def files():
    out = []
    import base64
    for dp, _, fs in os.walk(SAMPLE):
        for f in fs:
            full = os.path.join(dp, f)
            out.append([os.path.relpath(full, SAMPLE).replace(os.sep, '/'), base64.b64encode(open(full, 'rb').read()).decode()])
    return out

def expected():
    total = 0
    for dp, _, fs in os.walk(SAMPLE):
        for f in fs:
            if f.endswith('.json'):
                total += len(json.load(open(os.path.join(dp, f), encoding='utf-8')).get('animations', {}))
    return total

async def main():
    want = expected()
    ok = True
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1440, 'height': 900})
        await pg.goto(rt.URL)
        # SEED_JS writes the files under VFX/<base>; base '' puts Arrow_FX directly under VFX.
        await pg.evaluate(rt.SEED_JS, [files(), 'VFX'])
        await pg.goto(rt.URL + '?tab=spine&testRoot=VFX'); await pg.wait_for_timeout(5000)
        await pg.locator('aside').get_by_text('Arrow_FX', exact=True).first.click(button='right'); await pg.wait_for_timeout(300)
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
        await pg.locator('aside').get_by_text('Arrow_FX', exact=True).first.click(button='right'); await pg.wait_for_timeout(300)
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
