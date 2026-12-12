"""Preview of the new category tags in the app, without touching the real libraries.

Copies a few rendered folders per category (with their _thumbs) into the browser's private file system, builds a
library.json with the tags tools/vfx_sort.py would write, opens the Library tab and saves screenshots to
design/shots/tags_*.png. Needs `npx vite preview --port 4173`.

  python tools/vfx_tag_preview.py [--per-cat 6]
"""
import argparse, asyncio, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import vfx_sort as vs
import real_test as rt
from fx_batch_render import files_of
from playwright.async_api import async_playwright

SHOTS = os.path.join(vs.REPO, 'design', 'shots')

def pick(tx, res, per_cat):
    """A few folders per category, preferring folders whose FX all share that category."""
    by_folder = {}
    for r in res:
        it = r['item']
        if it['root'] and it['name'] == '': by_folder.setdefault(it['rel'], []).append(r)
    chosen = {}
    for c in tx.cats:
        n = 0
        for rel, rs in by_folder.items():
            cats = {r['dec'].get('cat') for r in rs if r['dec']}
            if c in cats and rel not in chosen and n < per_cat:
                chosen[rel] = rs; n += 1
    return chosen

async def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--per-cat', type=int, default=6); a = ap.parse_args()
    tx = vs.Taxonomy()
    res, _ = vs.results(tx)
    chosen = pick(tx, res, a.per_cat)
    root = tx.cfg['library_roots']['']
    wanted = {r['item']['id']: tx.tag_of(r['dec']) for rs in chosen.values() for r in rs if tx.tag_of(r['dec'])}
    lib = {'version': 1, 'tags': [], 'items': {}, 'labels': {}}
    vs.convert_library(tx, lib, wanted)
    files = [f for rel in chosen for f in files_of(root, rel)]
    import base64
    files.append(['_library/library.json', base64.b64encode(json.dumps(lib).encode()).decode()])
    print(f'{len(chosen)} folders, {len(wanted)} FX, {len(lib["tags"])} tags')
    os.makedirs(SHOTS, exist_ok=True)
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={'width': 1440, 'height': 900})
        await pg.goto(rt.URL)
        await pg.evaluate(rt.SEED_JS, [files, 'VFX'])
        await pg.goto(rt.URL + '?tab=library'); await pg.wait_for_timeout(5000)
        await pg.screenshot(path=os.path.join(SHOTS, 'tags_1_library.png'))
        pane = pg.locator('aside.lib-pane')
        await pane.get_by_text('Tag', exact=True).first.click(); await pg.wait_for_timeout(800)
        await pg.screenshot(path=os.path.join(SHOTS, 'tags_4_tagcolumn.png'))
        # open two folders with the arrow, then click a folder name to filter by all its tags
        await pg.get_by_role('button', name='Open folder Impacts & Explosions').click()
        await pg.get_by_role('button', name='Open folder Projectiles & Beams').click(); await pg.wait_for_timeout(400)
        await pg.screenshot(path=os.path.join(SHOTS, 'tags_5_open.png'))
        await pg.locator('[data-tag-group]').filter(has_text='Impacts & Explosions').click(); await pg.wait_for_timeout(1500)
        await pg.screenshot(path=os.path.join(SHOTS, 'tags_6_filter.png'))
        await pg.locator('[data-tag-group]').filter(has_text='Impacts & Explosions').click(button='right'); await pg.wait_for_timeout(300)
        await pg.screenshot(path=os.path.join(SHOTS, 'tags_7_foldermenu.png'))
        await pg.mouse.click(1200, 700)
        await pg.locator('[data-tag-group]').filter(has_text='Impacts & Explosions').click()  # clear filter again
        row = pg.locator('[data-tag-row]').filter(has_text='Explosion').first
        await row.click(button='right'); await pg.wait_for_timeout(300)
        await pg.screenshot(path=os.path.join(SHOTS, 'tags_8_tagmenu.png'))
        await pg.mouse.click(1200, 700)
        # drag a tag into another folder
        await row.drag_to(pg.locator('[data-tag-group]').filter(has_text='Magic & AOE')); await pg.wait_for_timeout(500)
        await pg.screenshot(path=os.path.join(SHOTS, 'tags_9_dragged.png'))
        cards = pg.get_by_role('checkbox')
        if await cards.count():
            await cards.first.hover(); await cards.first.click(); await pg.wait_for_timeout(300)
            btn = pg.get_by_role('button', name='Assign tag')
            if await btn.count(): await btn.first.click(); await pg.wait_for_timeout(500)
            await pg.screenshot(path=os.path.join(SHOTS, 'tags_3_assign.png'))
        await b.close()
    print('screenshots -> design/shots/tags_*.png')

asyncio.run(main())
