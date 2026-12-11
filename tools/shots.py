"""Screenshots of the app in the states the design boards show.
Usage: python tools/shots.py [Screen ...]   (default: all)  -> design/shots/<Screen>.png
Needs `npx vite preview --port 4173`. Uses the same seeded private-file-system library as shot.py."""
import os, sys, asyncio
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
SHOTS = os.path.join(os.path.dirname(HERE), 'design', 'shots'); os.makedirs(SHOTS, exist_ok=True)
exec(open(os.path.join(HERE, 'shot.py'), encoding='utf8').read().split('async def main')[0])  # defines SEED
URL = 'http://localhost:4173/?tab=library'

# Extra seed closer to the boards: fake spine assets with _thumbs/meta.json + recorded WebM thumbnails,
# one stale thumbnail (skeleton newer than the render) and tags like the boards.
SEED2 = '''
async () => {
  const root = await navigator.storage.getDirectory();
  const mk = async (dir, name) => dir.getDirectoryHandle(name, {create:true});
  const put = async (dir, name, data) => { const fh = await dir.getFileHandle(name,{create:true}); const w = await fh.createWritable(); await w.write(data); await w.close(); };
  const webm = async (hue) => {
    const c = document.createElement('canvas'); c.width = 160; c.height = 100; const g = c.getContext('2d');
    const rec = new MediaRecorder(c.captureStream(20), {mimeType:'video/webm'}); const parts = [];
    rec.ondataavailable = (e) => parts.push(e.data); rec.start();
    for (let i = 0; i < 12; i++) { g.clearRect(0,0,160,100); const r = g.createRadialGradient(80,50,2,80,50,20+i*2);
      r.addColorStop(0,'#fff'); r.addColorStop(.3,`hsl(${hue},95%,60%)`); r.addColorStop(1,'transparent'); g.fillStyle=r; g.fillRect(0,0,160,100);
      await new Promise(r=>setTimeout(r,50)); }
    rec.stop(); await new Promise(r=>rec.onstop=r); return new Blob(parts,{type:'video/webm'});
  };
  const assets = [
    ['Fire','Fire_Hit','fire_hit.json','a-fire',[['hit_big',25,1.2,0],['hit_small',35,0.8,1]]],
    ['Ice','Ice_Hit','ice_hit.json','a-ice',[['impact',200,0.9,0]]],
    ['Skill','Meteor_Fall','meteor.json','a-met',[['fall',15,2.4,0],['loop',45,1.6,0]]],
  ];
  const ids = {};
  for (const [a,b,file,id,anims] of assets) {
    const d = await mk(await mk(root,a),b);
    await put(d, file, '{}');
    const th = await mk(d,'_thumbs'); const thumbs = [];
    for (const [anim,hue,dur,stale] of anims) {
      const f = `${file.replace('.json','')}__${anim}__default.webm`;
      await put(th, f, await webm(hue));
      thumbs.push({animation:anim, skin:'default', file:f, width:160, height:100, fps:20, durationSec:dur, bytes:20000, renderedAt:Date.now(), sourceModified: stale ? 1 : Date.now()+1e10});
      ids[anim] = `${id}::default::${anim}`;
    }
    await put(th, 'meta.json', JSON.stringify({version:1, assets:[{assetId:id, skeletonFile:file, thumbs}]}));
  }
  const lib = await mk(root,'_library');
  await put(lib, 'library.json', JSON.stringify({version:1,
    tags:[{id:'hit',name:'Hit',color:'#F97316'},{id:'skill',name:'Skill',color:'#38BDF8'},{id:'buff',name:'Buff',color:'#4ADE80'},{id:'debuff',name:'Debuff',color:'#EF4444'},{id:'amb',name:'Ambient',color:'#C084FC'}],
    items:{[ids.hit_big]:['hit'],[ids.hit_small]:['hit'],[ids.impact]:['hit'],[ids.fall]:['skill'],[ids.loop]:['skill','buff']}}));
}
'''

NO_SEED = {'Empty'}
async def fresh(b, seed=True, show_all_seq=True):
    pg = await b.new_page(viewport={'width': 1440, 'height': 900})
    pg.on('pageerror', lambda e: print('pageerror', str(e)[:200]))
    await pg.goto(URL)
    if not seed:
        await pg.wait_for_timeout(1500); return pg
    # The boards draw the PNG sequences in the library: "Show all seq" on (the app's default is off).
    await pg.evaluate(f"localStorage.setItem('spinestage_lib_showAllSeq', '{'1' if show_all_seq else '0'}')")
    await pg.evaluate(SEED); await pg.evaluate(SEED2); await pg.reload(); await pg.wait_for_timeout(2500)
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
async def Main(pg):
    await pg.get_by_role('button', name='Tag').first.click(); await pg.wait_for_timeout(200)
    for t in ['Hit', 'Skill']:
        await pg.locator('aside').get_by_text(t, exact=True).first.click(); await pg.wait_for_timeout(150)
    await pg.get_by_title('Show selected tags only').click(); await pg.wait_for_timeout(200)
    await pg.get_by_text('hit_big · default').first.click(); await pg.wait_for_timeout(1200)
    await shot(pg, 'Main_nomenu')
    await pg.get_by_text('hit_big · default').first.click(button='right'); await pg.wait_for_timeout(300)
    await shot(pg, 'Main')

@screen
async def MainFolders(pg):
    await pg.get_by_role('button', name='Folders').first.click(); await pg.wait_for_timeout(300)
    await pg.locator('aside').get_by_text('Fire_Hit', exact=True).first.click(); await pg.wait_for_timeout(300)
    await pg.get_by_text('hit_big · default').first.click(); await pg.wait_for_timeout(800)
    await shot(pg, 'MainFolders_nomenu')
    await pg.locator('aside').get_by_text('Ice', exact=True).first.click(button='right'); await pg.wait_for_timeout(300)
    await shot(pg, 'MainFolders')

@screen
async def SeqPreview(pg):
    # Board state: Tag mode, Hit + Skill selected, a PNG seq tagged Hit selected in the grid.
    # Collapsed tag rows only show the cards that fit, so find the seq card in Grid mode.
    await pg.get_by_role('button', name='Grid', exact=True).click(); await pg.wait_for_timeout(300)
    await pg.get_by_text('burst', exact=True).first.click(button='right'); await pg.wait_for_timeout(200)
    await pg.get_by_role('button', name='Assign tag').click(); await pg.wait_for_timeout(150)
    await pg.locator('button', has_text='Hit').last.click(); await pg.wait_for_timeout(300)
    await pg.keyboard.press('Escape'); await pg.mouse.click(700, 860); await pg.wait_for_timeout(200)
    await pg.get_by_role('button', name='Group by tag').click(); await pg.wait_for_timeout(300)
    await pg.get_by_role('button', name='Tag').first.click(); await pg.wait_for_timeout(200)
    for t in ['Hit', 'Skill']:
        await pg.locator('aside').get_by_text(t, exact=True).first.click(); await pg.wait_for_timeout(150)
    await pg.get_by_title('Show selected tags only').click(); await pg.wait_for_timeout(200)
    hit_all = pg.get_by_role('button', name='View all (').first
    if not await pg.get_by_text('burst', exact=True).count() and await hit_all.count():
        await hit_all.click(); await pg.wait_for_timeout(200)
    await pg.get_by_text('burst', exact=True).first.click(); await pg.wait_for_timeout(1500)
    await shot(pg, 'SeqPreview')

@screen
async def MainSeq(pg):
    await open_seq(pg); await shot(pg, 'MainSeq')

@screen
async def SeqEdit(pg):
    await open_seq(pg)
    await pg.get_by_role('button', name='Edit tools').click(); await pg.wait_for_timeout(1200)
    await pg.get_by_role('button', name='Tint #EAB308').click(); await pg.wait_for_timeout(600)
    await shot(pg, 'SeqEdit')
    for t in ['Optimize', 'Size', 'Export']:
        await pg.get_by_role('tab', name=t).click(); await pg.wait_for_timeout(300)
        await shot(pg, f'SeqEdit_{t}')

async def open_split(pg):
    await open_seq(pg)
    await pg.get_by_role('button', name='Folder images').click(); await pg.wait_for_timeout(2000)

# "Split images" is a drawer under the library now (user request), not the Split / SplitCollapsed boards.
@screen
async def Split(pg):
    await pg.get_by_text('hit_big · default').first.click(button='right'); await pg.wait_for_timeout(300)
    await pg.get_by_role('button', name='Split images').click(); await pg.wait_for_timeout(2000)
    await shot(pg, 'Split_drawer')
    await open_split(pg)
    await shot(pg, 'Split_drawer_seq')
    await pg.get_by_role('button', name='Hide', exact=True).click(); await pg.wait_for_timeout(300)
    await shot(pg, 'Split_drawer_hidden')

@screen
async def Rename(pg):
    await pg.get_by_role('button', name='Tag').first.click(); await pg.wait_for_timeout(200)
    for t in ['Hit', 'Skill']:
        await pg.locator('aside').get_by_text(t, exact=True).first.click(); await pg.wait_for_timeout(150)
    await pg.get_by_title('Show selected tags only').click(); await pg.wait_for_timeout(200)
    await pg.get_by_text('hit_big · default').first.click(); await pg.wait_for_timeout(800)
    # tag list row
    await pg.locator('aside').get_by_text('Skill', exact=True).first.dblclick(); await pg.wait_for_timeout(250)
    await shot(pg, 'Rename_tag'); await pg.keyboard.press('Escape'); await pg.wait_for_timeout(150)
    # section header
    await pg.locator('h3', has_text='Hit').first.dblclick(); await pg.wait_for_timeout(250)
    await shot(pg, 'Rename_section'); await pg.keyboard.press('Escape'); await pg.wait_for_timeout(150)
    # card title with a duplicate name
    await pg.get_by_text('Fire_Hit', exact=True).first.dblclick(); await pg.wait_for_timeout(250)
    await pg.keyboard.press('Control+A'); await pg.keyboard.type('Fire_Hit'); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(300)
    await shot(pg, 'Rename')

@screen
async def DeleteFolder(pg):
    await pg.get_by_role('button', name='Folders').first.click(); await pg.wait_for_timeout(300)
    await pg.locator('aside').get_by_text('Ice', exact=True).first.click(button='right'); await pg.wait_for_timeout(200)
    await pg.get_by_role('button', name='Delete…').click(); await pg.wait_for_timeout(300)
    await shot(pg, 'DeleteFolder_full')
    from PIL import Image
    im = Image.open(os.path.join(SHOTS, 'DeleteFolder_full.png')); W, H = im.size
    im.crop((W//2-360, H//2-220, W//2+360, H//2+220)).save(os.path.join(SHOTS, 'DeleteFolder.png'))

@screen
async def Empty(pg):
    await shot(pg, 'Empty')

@screen
async def JsonQueue(pg):
    await pg.get_by_text('JSON Preview', exact=True).first.click(); await pg.wait_for_timeout(1200)
    await shot(pg, 'JsonQueue')

async def main():
    names = sys.argv[1:] or list(SCREENS)
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for n in names:
            pg = await fresh(b, n not in NO_SEED)
            try:
                await SCREENS[n](pg)
            except Exception as e:
                print('FAILED', n, str(e)[:300])
            await pg.close()
        await b.close()
if __name__ == "__main__":
    asyncio.run(main())
