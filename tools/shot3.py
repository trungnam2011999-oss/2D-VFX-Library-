import os
SHOTS=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),'design','shots'); os.makedirs(SHOTS,exist_ok=True)
import asyncio,re
from playwright.async_api import async_playwright
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'shot.py')).read().split("async def main")[0])
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={'width':1440,'height':900})
        await pg.goto('http://localhost:4173/?tab=library')
        await pg.evaluate(SEED); await pg.reload(); await pg.wait_for_timeout(2000)
        await pg.get_by_text('View all (6)').click()
        await pg.get_by_text('burst').first.click(button='right')
        await pg.wait_for_timeout(300)
        await pg.screenshot(path=os.path.join(SHOTS,'lib2.png'))
        await pg.keyboard.press('Escape'); await pg.mouse.click(700,800)
        await pg.get_by_text('burst').first.click()
        await pg.wait_for_timeout(2500)
        await pg.screenshot(path=os.path.join(SHOTS,'lib3.png'))
        await pg.get_by_role('button',name='Edit',exact=True).click(); await pg.wait_for_timeout(1500); await pg.screenshot(path=os.path.join(SHOTS,'lib4.png'))
        await pg.get_by_text('burst').nth(1).dblclick(); await pg.wait_for_timeout(300); await pg.screenshot(path=os.path.join(SHOTS,'lib5.png'))
        await b.close()
asyncio.run(main())
