"""Library: synced tag bar, tag right-click menu, multi-select tick boxes and Move to Library.
Runs on the seeded library of tools/shots.py (browser private file system, nothing on disk is touched).
Needs `npx vite preview --port 4173`. Usage: python tools/select_move_test.py
"""
import asyncio, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import shots
from playwright.async_api import async_playwright

ok = []
def check(name, cond, extra=''):
    ok.append(bool(cond)); print('PASS' if cond else 'FAIL', name, f' ({extra})' if extra != '' else '')

LIST = '''async () => { const out = []; const walk = async (d, p) => { for await (const [n, h] of d.entries()) {
  const q = p ? p + '/' + n : n; if (h.kind === 'directory') { out.push(q + '/'); await walk(h, q); } else out.push(q); } };
  await walk(await navigator.storage.getDirectory(), ''); return out; }'''
LIBJSON = '''async () => { const r = await navigator.storage.getDirectory();
  return JSON.parse(await (await (await (await r.getDirectoryHandle('_library')).getFileHandle('library.json')).getFile()).text()); }'''

async def tag_bar(pg):
    return await pg.locator('[data-tag-bar]').inner_text()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await shots.fresh(b, show_all_seq=True)
        errors = []; pg.on('pageerror', lambda e: errors.append(str(e)))

        # 1. Tag bar shows only the tags ticked on the left.
        bar = await tag_bar(pg)
        check('tag bar is compact when no tag is picked', 'Pick tags on the left' in bar and 'Debuff' not in bar, bar.replace('\n', ' '))
        await pg.get_by_role('button', name='Tag', exact=True).first.click(); await pg.wait_for_timeout(300)
        await pg.locator('[data-tag-row="hit"]').click(); await pg.wait_for_timeout(300)
        bar = await tag_bar(pg)
        check('ticking Hit on the left shows only Hit in the tag bar', 'Hit' in bar and 'Skill' not in bar, bar.replace('\n', ' '))
        await pg.get_by_role('button', name='Hide Hit').click(); await pg.wait_for_timeout(300)
        check('x on the chip unticks it on the left too', 'Pick tags on the left' in await tag_bar(pg)
              and await pg.locator('[data-tag-row="hit"] svg').count() == 0)

        await pg.locator('aside').get_by_role('button', name='Select all', exact=True).click(); await pg.wait_for_timeout(300)
        bar = await tag_bar(pg)
        check('Tag tab Select all ticks every tag (shown in the tag bar)', all(k in bar for k in ('Hit', 'Skill', 'Buff', 'Debuff', 'Ambient', 'Untagged')), bar.replace('\n', ' '))
        await pg.locator('aside').get_by_role('button', name='Clear all', exact=True).click(); await pg.wait_for_timeout(300)
        check('Clear all unticks them', 'Pick tags on the left' in await tag_bar(pg))

        # 2. Right-click a tag on the left.
        await pg.locator('[data-tag-row="amb"]').click(button='right'); await pg.wait_for_timeout(300)
        menu = pg.get_by_role('menu')
        items = await menu.inner_text()
        check('tag right-click menu has Rename / Change color / Delete', all(k in items for k in ('Rename', 'Change color', 'Show only this tag', 'Select its items', 'Move its items to Library', 'Delete tag')), items.replace('\n', ' | '))
        await menu.get_by_role('button', name='Rename').click(); await pg.wait_for_timeout(300)
        await pg.keyboard.press('Control+A'); await pg.keyboard.type('Aura'); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(600)
        check('Rename from the menu renames the tag', await pg.locator('[data-tag-row="amb"]').inner_text() != '' and 'Aura' in await pg.locator('[data-tag-row="amb"]').inner_text())
        await pg.locator('[data-tag-row="debuff"]').click(button='right'); await pg.wait_for_timeout(300)
        await pg.get_by_role('menu').get_by_role('button', name='Delete tag').click(); await pg.wait_for_timeout(300)
        check('Delete asks first', await pg.get_by_role('dialog', name='Delete tag').count() == 1)
        await pg.get_by_role('dialog').get_by_role('button', name='Delete tag').click(); await pg.wait_for_timeout(600)
        check('Delete removes the tag', await pg.locator('[data-tag-row="debuff"]').count() == 0)
        await pg.get_by_role('button', name='Folders', exact=False).first.click(); await pg.wait_for_timeout(300)

        # 3. Multi-select.
        await pg.get_by_role('button', name='Grid', exact=True).click(); await pg.wait_for_timeout(800)
        cards = pg.locator('.lib-card')
        n_cards = await cards.count()
        await cards.nth(0).hover(); await cards.nth(0).get_by_role('checkbox').click(); await pg.wait_for_timeout(200)
        check('tick box selects a card', 'Select all' in await pg.locator('[data-selection-bar]').inner_text() and await cards.nth(0).get_attribute('data-checked') == 'true')
        await cards.nth(2).click(modifiers=['Control']); await pg.wait_for_timeout(200)
        await cards.nth(5).click(modifiers=['Shift']); await pg.wait_for_timeout(200)
        sel = await pg.locator('[data-selection-bar]').inner_text()
        check('Ctrl-click + Shift-click range', sel.startswith('5 selected'), sel.split('\n')[0])
        await shots.shot(pg, 'Select_multi')
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
        check('Esc clears the ticks', await pg.locator('[data-selection-bar]').count() == 0)
        await pg.get_by_role('button', name='Select all').first.click(); await pg.wait_for_timeout(200)
        sel = await pg.locator('[data-selection-bar]').inner_text()
        check('Select all ticks every card shown', sel.startswith(f'{n_cards} selected'), f'{sel.splitlines()[0]} of {n_cards}')
        await pg.keyboard.press('Escape')

        # 3b. Drag thumbnails onto a tag of the left list.
        await pg.get_by_role('button', name='Tag', exact=True).first.click(); await pg.wait_for_timeout(300)
        impact = pg.locator('.lib-card', has_text='impact · default').first
        await impact.drag_to(pg.locator('[data-tag-row="buff"]')); await pg.wait_for_timeout(1500)
        lib = await pg.evaluate(LIBJSON)
        k_imp = next(k for k in lib['items'] if k.endswith('::impact')) if any(k.endswith('::impact') for k in lib['items']) else None
        check('dropping a thumbnail on a left tag adds the tag', k_imp and 'buff' in lib['items'][k_imp])
        glows = pg.locator('.lib-card', has_text='glow')
        for i in range(2):
            await glows.nth(i).hover(); await glows.nth(i).get_by_role('checkbox').click()
        await glows.nth(0).drag_to(pg.locator('[data-tag-row="buff"]')); await pg.wait_for_timeout(1500)
        lib = await pg.evaluate(LIBJSON)
        n_glow = sum(1 for k, v in lib['items'].items() if '::glow::' in k and 'buff' in v)
        check('dragging a ticked card tags every ticked card', n_glow == 2, f'{n_glow} glow items tagged')
        await pg.keyboard.press('Escape')
        await pg.get_by_role('button', name='Folders', exact=False).first.click(); await pg.wait_for_timeout(300)

        # 4. Bulk tag + Move to Library: hit_big (Hit, its folder also holds hit_small) and one "burst" sequence.
        await pg.get_by_text('hit_big · default').first.locator('xpath=ancestor::div[contains(@class,"lib-card")]').get_by_role('checkbox').click()
        seq = pg.locator('.lib-card', has_text='PNG seq').first
        seq_name = (await seq.inner_text()).split('\n')
        await seq.hover(); await seq.get_by_role('checkbox').click(); await pg.wait_for_timeout(200)
        await pg.get_by_role('button', name='Assign tag').click(); await pg.wait_for_timeout(200)
        before = await pg.evaluate(LIBJSON)
        await pg.locator('[data-selection-bar]').get_by_role('button', name='Skill').click(); await pg.wait_for_timeout(1500)
        after = await pg.evaluate(LIBJSON)
        hit_big = next(k for k in after['items'] if k.endswith('::hit_big'))
        check('Assign tag adds the tag to every ticked item', 'skill' in after['items'][hit_big] and sum('skill' in v for v in after['items'].values()) == sum('skill' in v for v in before['items'].values()) + 2)
        await pg.get_by_role('button', name='Assign tag').click()
        await pg.get_by_role('button', name='Move to Library').click(); await pg.wait_for_timeout(400)
        dlg = pg.get_by_role('dialog', name='Move to Library')
        txt = await dlg.inner_text()
        check('Move dialog shows the destinations and the animation that comes along', 'Library/Hit' in txt and 'Library/Skill' in txt and '1 other animation comes along' in txt, txt.replace('\n', ' | '))
        await dlg.get_by_role('button', name='Move 2 to Library').click(); await pg.wait_for_timeout(5000)
        files = await pg.evaluate(LIST)
        lib = await pg.evaluate(LIBJSON)
        check('skeleton folder moved to Library/Hit (with _thumbs)', 'Library/Hit/Fire_Hit/fire_hit.json' in files and any(f.startswith('Library/Hit/Fire_Hit/_thumbs/') for f in files) and 'Fire/Fire_Hit/' not in files)
        seq_files = [f for f in files if f.startswith('Library/Skill/burst/') and f.endswith('.png')]
        check('sequence moved into its own folder Library/Skill/burst/', len(seq_files) == 8, f'{len(seq_files)} frames')
        moved_seq = [k for k in lib['items'] if k.startswith('seq::Library/Skill/burst::')]
        check('tags follow the moved items', 'hit' in lib['items'].get(hit_big, []) and moved_seq and 'skill' in lib['items'][moved_seq[0]], moved_seq)
        await pg.get_by_role('button', name='Grid', exact=True).click(); await pg.wait_for_timeout(800)
        check('library shows the moved items after the rescan', await pg.get_by_text('hit_big · default').count() > 0)
        await shots.shot(pg, 'Move_done')
        check('no page errors', not errors, errors[:2])
        await b.close()
    print(f'\n{sum(ok)}/{len(ok)} checks passed'); sys.exit(0 if all(ok) else 1)

if __name__ == '__main__':
    asyncio.run(main())
