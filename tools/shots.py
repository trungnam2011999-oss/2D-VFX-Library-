"""Screenshots of the app in the states the design boards show.
Usage: python tools/shots.py [Screen ...]   (default: all)  -> design/shots/<Screen>.png
Needs `npx vite preview --port 4173`. Uses the same seeded private-file-system library as shot.py."""
import os, sys, asyncio
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
SHOTS = os.path.join(os.path.dirname(HERE), 'design', 'shots'); os.makedirs(SHOTS, exist_ok=True)
exec(open(os.path.join(HERE, 'shot.py'), encoding='utf8').read().split('async def main')[0])  # defines SEED
URL = 'http://localhost:4173/?tab=library'

async def fresh(b):
    pg = await b.new_page(viewport={'width': 1440, 'height': 900})
    pg.on('pageerror', lambda e: print('pageerror', str(e)[:200]))
    await pg.goto(URL)
    await pg.evaluate(SEED); await pg.reload(); await pg.wait_for_timeout(2200)
    return pg

async def shot(pg, name):
    await pg.mouse.move(2, 890)
    await pg.wait_for_timeout(250)
    await pg.screenshot(path=os.path.join(SHOTS, f'{name}.png'))
    print('saved', name)

async def open_seq(pg):
    await pg.get_by_text('burst', exact=True).first.click()
    await pg.wait_for_timeout(1500)

SCREENS = {}
def screen(fn): SCREENS[fn.__name__] = fn; return fn

@screen
async def Main(pg): await shot(pg, 'Main')

@screen
async def MainFolders(pg):
    await pg.get_by_role('button', name='Folders').first.click(); await pg.wait_for_timeout(300)
    await shot(pg, 'MainFolders')

@screen
async def SeqPreview(pg):
    await open_seq(pg); await shot(pg, 'SeqPreview')

@screen
async def MainSeq(pg):
    await open_seq(pg); await shot(pg, 'MainSeq')

@screen
async def SeqEdit(pg):
    await open_seq(pg)
    await pg.get_by_role('button', name='Edit', exact=True).click(); await pg.wait_for_timeout(1200)
    await pg.get_by_role('button', name='Tint #EAB308').click(); await pg.wait_for_timeout(600)
    await shot(pg, 'SeqEdit')
    for t in ['Optimize', 'Size', 'Export']:
        await pg.get_by_role('tab', name=t).click(); await pg.wait_for_timeout(300)
        await shot(pg, f'SeqEdit_{t}')

async def open_split(pg):
    await open_seq(pg)
    await pg.get_by_role('button', name='Open in Split').click(); await pg.wait_for_timeout(2000)

@screen
async def Split(pg):
    await open_split(pg)
    await pg.get_by_role('button', name='Tint #EAB308').click(); await pg.wait_for_timeout(600)
    await shot(pg, 'Split')
    await pg.get_by_role('button', name='Background Pick custom background color').click(); await pg.wait_for_timeout(300)
    await shot(pg, 'Split_picker')

@screen
async def SplitCollapsed(pg):
    await open_split(pg)
    await pg.get_by_role('button', name='Hide image panel').click()
    await pg.get_by_role('tab', name='Optimize').click()
    await pg.get_by_role('button', name='÷2 Frames').click()
    await pg.get_by_role('button', name='Scan dupes / empty').click(); await pg.wait_for_timeout(1200)
    await shot(pg, 'SplitCollapsed')

@screen
async def Rename(pg):
    await pg.get_by_text('burst', exact=True).first.dblclick(); await pg.wait_for_timeout(300)
    await shot(pg, 'Rename')

async def main():
    names = sys.argv[1:] or list(SCREENS)
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for n in names:
            pg = await fresh(b)
            try:
                await SCREENS[n](pg)
            except Exception as e:
                print('FAILED', n, str(e)[:300])
            await pg.close()
        await b.close()
asyncio.run(main())
