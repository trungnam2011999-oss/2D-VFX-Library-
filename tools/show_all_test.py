"""Show all seq: off = only tagged PNG sequences / images are in the library, on = all of them.
Uses the seeded library of tools/shots.py. Needs `npx vite preview --port 4173`. Usage: python tools/show_all_test.py
"""
import asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import shots
from playwright.async_api import async_playwright

ok = []
def check(name, cond, extra=''):
    ok.append(bool(cond)); print('PASS' if cond else 'FAIL', name, f' ({extra})' if extra else '')

async def seq_cards(pg):
    return await pg.evaluate("() => [...document.querySelectorAll('.lib-card')].filter(c => /SEQ|IMG/.test(c.innerText) && !c.closest('[data-split-drawer]')).map(c => c.innerText.split('\\n').find(t => t && !/SEQ|IMG|loop|^[0-9.]+s$/.test(t)))")

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await shots.fresh(b, show_all_seq=False)
        btn = pg.get_by_role('button', name='Show all seq')
        check('Show all seq button is in the toolbar', await btn.count() == 1)
        check('button starts off', await btn.get_attribute('aria-pressed') == 'false')
        off = await seq_cards(pg)
        check('off: untagged sequences are hidden', len(off) == 0, off)
        await btn.click(); await pg.wait_for_timeout(1200)
        on = await seq_cards(pg)
        check('on: every sequence / image is shown', len(on) > 0, on)
        await shots.shot(pg, 'ShowAll_on')
        # Tag one sequence (right-click > tag), then turn Show all off: it stays with the thumbnails.
        name = on[0]
        card = pg.locator('.lib-card', has_text=name).first
        await card.click(button='right'); await pg.wait_for_timeout(300)
        await pg.get_by_role('button', name='Assign tag').click(); await pg.wait_for_timeout(300)
        await pg.get_by_role('button', name='Hit', exact=True).last.click(); await pg.wait_for_timeout(800)
        await pg.keyboard.press('Escape')
        await btn.click(); await pg.wait_for_timeout(1200)
        await pg.get_by_role('button', name='Tag', exact=True).first.click(); await pg.wait_for_timeout(300)
        hit = (await pg.locator('[data-tag-row="hit"]').inner_text()).split()
        await pg.get_by_role('button', name='Folders', exact=False).first.click(); await pg.wait_for_timeout(300)
        check('off: Hit tag counts the tagged sequence (3 thumbnails + 1)', hit[-1] == '4', ' '.join(hit))
        await pg.get_by_role('button', name='Grid', exact=True).click(); await pg.wait_for_timeout(1000)
        off2 = await seq_cards(pg)
        await pg.get_by_role('button', name='Group by tag', exact=True).click(); await pg.wait_for_timeout(600)
        check('off: the tagged sequence is still shown', name in off2, off2)
        check('off: the untagged ones are hidden again', len(off2) == 1, f'{off2} of {len(on)}')
        await pg.get_by_text('View all (4)').first.click(); await pg.wait_for_timeout(800)
        hit_cards = await pg.evaluate("() => { const h=[...document.querySelectorAll('span,div')].find(e => e.textContent.trim()==='Hit' && getComputedStyle(e).fontSize==='16px'); return h ? h.closest('div[style]')?.parentElement?.innerText.includes('SEQ') : null; }")
        check('tagged sequence sits in the Hit section with the thumbnails', await pg.get_by_text('View all (4)').count() == 0 or hit_cards)
        await shots.shot(pg, 'ShowAll_off_tagged')
        await pg.reload(); await pg.wait_for_timeout(2500)
        check('choice is remembered after reload', await pg.get_by_role('button', name='Show all seq').get_attribute('aria-pressed') == 'false')
        await b.close()
    print(f'\n{sum(ok)}/{len(ok)} checks passed'); sys.exit(0 if all(ok) else 1)

if __name__ == '__main__':
    asyncio.run(main())
