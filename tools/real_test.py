"""End-to-end test with a real Spine export copied to design/samples/<name>/ (git-ignored).
The sample is copied into the origin private file system (OPFS) as VFX/Arrow_FX/<name>/ and opened with the
test hook `?testRoot=VFX`, so no folder picker is needed. Original files on disk are never touched.
Usage: python tools/real_test.py [--electron] [step ...]   (browser mode needs `npx vite preview --port 4173`)"""
import os, sys, asyncio, base64, json
from playwright.async_api import async_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
SAMPLE_NAME = 'lrsc6'
SAMPLE = os.path.join(ROOT, 'design', 'samples', SAMPLE_NAME)
SHOTS = os.path.join(ROOT, 'design', 'shots'); os.makedirs(SHOTS, exist_ok=True)
URL = 'http://localhost:4173/'
ELECTRON = '--electron' in sys.argv
EXE = os.path.join(ROOT, os.environ.get('SPINESTAGE_BUILD', 'out-test'), 'win-unpacked', 'SpineStage Studio.exe')
# Separate profile so the test never touches the user's own app data (OPFS, saved library root).
TEST_PROFILE = os.path.join(ROOT, 'out-test', 'profile')

def sample_files():
    out = []
    for dp, _, fs in os.walk(SAMPLE):
        for f in fs:
            full = os.path.join(dp, f)
            rel = os.path.relpath(full, SAMPLE).replace(os.sep, '/')
            out.append([rel, base64.b64encode(open(full, 'rb').read()).decode()])
    return out

SEED_JS = '''
async ([files, base]) => {
  const root = await navigator.storage.getDirectory();
  for await (const [n] of root.entries()) await root.removeEntry(n, {recursive: true});
  const dirOf = async (parts) => { let d = root; for (const p of parts) d = await d.getDirectoryHandle(p, {create: true}); return d; };
  for (const [rel, b64] of files) {
    const parts = (base + '/' + rel).split('/'); const name = parts.pop();
    const d = await dirOf(parts);
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const w = await (await d.getFileHandle(name, {create: true})).createWritable(); await w.write(bin); await w.close();
  }
  const vfx = await root.getDirectoryHandle('VFX');
  await new Promise((res, rej) => { const r = indexedDB.open('spinestage_library_roots_v1', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('roots', {keyPath: 'kind'});
    r.onsuccess = () => { const tx = r.result.transaction('roots', 'readwrite'); tx.objectStore('roots').put({kind: 'vfx', handle: vfx}); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }; });
  return files.length;
}'''

READ_META = '''
async (path) => { let d = await navigator.storage.getDirectory();
  try { for (const p of path.split('/')) d = await d.getDirectoryHandle(p);
        return await (await (await d.getDirectoryHandle('_thumbs')).getFileHandle('meta.json')).getFile().then(f => f.text()); }
  catch (e) { return null; } }'''

TOUCH = '''
async (path) => { let d = await navigator.storage.getDirectory(); const parts = path.split('/'); const name = parts.pop();
  for (const p of parts) d = await d.getDirectoryHandle(p);
  const fh = await d.getFileHandle(name); const txt = await (await fh.getFile()).text();
  const w = await fh.createWritable(); await w.write(txt); await w.close(); return true; }'''

PROBE = '''
async ([path, file]) => { let d = await navigator.storage.getDirectory();
  for (const p of path.split('/')) d = await d.getDirectoryHandle(p);
  const f = await (await (await d.getDirectoryHandle('_thumbs')).getFileHandle(file)).getFile();
  const v = document.createElement('video'); v.muted = true; v.loop = false; v.src = URL.createObjectURL(f);
  document.body.appendChild(v);
  await Promise.race([new Promise(r => v.onloadeddata = r), new Promise(r => setTimeout(r, 5000))]);
  const c = document.createElement('canvas'); c.width = v.videoWidth || 1; c.height = v.videoHeight || 1; const g = c.getContext('2d');
  const out = []; await v.play().catch(() => {});
  const t0 = performance.now();
  while (performance.now() - t0 < 4000 && !v.ended) {
    await new Promise(r => setTimeout(r, 150));
    g.clearRect(0, 0, c.width, c.height); g.drawImage(v, 0, 0); const px = g.getImageData(0, 0, c.width, c.height).data;
    let lit = 0; for (let k = 0; k < px.length; k += 4) if (px[k] + px[k+1] + px[k+2] > 120) lit++;
    out.push(Math.round(1000 * lit / (c.width * c.height)) / 10);
  }
  v.remove(); return {w: c.width, h: c.height, bytes: f.size, litPercent: out}; }'''

RENAME_THUMB = '''
async (path) => { let d = await navigator.storage.getDirectory(); for (const p of path.split('/')) d = await d.getDirectoryHandle(p);
  const th = await d.getDirectoryHandle('_thumbs'); const mh = await th.getFileHandle('meta.json');
  const meta = JSON.parse(await (await mh.getFile()).text()); const t = meta.assets[0].thumbs[0];
  const data = await (await (await th.getFileHandle(t.file)).getFile()).arrayBuffer();
  const w = await (await th.getFileHandle('old_name.webm', {create: true})).createWritable(); await w.write(data); await w.close();
  await th.removeEntry(t.file); t.file = 'old_name.webm';
  const sw = await (await th.getFileHandle('leftover_unused.webm', {create: true})).createWritable(); await sw.write(data); await sw.close();
  const mw = await mh.createWritable(); await mw.write(JSON.stringify(meta)); await mw.close(); return t; }'''

THUMB_STATE = '''
async (path) => { let d = await navigator.storage.getDirectory(); for (const p of path.split('/')) d = await d.getDirectoryHandle(p);
  const th = await d.getDirectoryHandle('_thumbs'); const files = []; for await (const [n] of th.entries()) files.push(n);
  const t = JSON.parse(await (await (await th.getFileHandle('meta.json')).getFile()).text()).assets[0].thumbs[0];
  return {files: files.sort(), file: t.file, renderedAt: t.renderedAt}; }'''

ASSET = f'VFX/Arrow_FX/{SAMPLE_NAME}'
results = []
def check(name, ok, info=''):
    results.append((name, ok, info)); print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''))

async def snap(pg, name):
    await pg.mouse.move(2, 890); await pg.wait_for_timeout(200)
    await pg.screenshot(path=os.path.join(SHOTS, f'Real_{name}.png')); print('  saved', f'Real_{name}.png')

async def goto(pg, query):
    if ELECTRON:
        await pg.evaluate(f"location.search = '?{query}'")
        await pg.wait_for_load_state(); 
    else:
        await pg.goto(URL + '?' + query)

async def flow(pg):
    n = await pg.evaluate(SEED_JS, [sample_files(), ASSET]); check('copy sample into OPFS', n > 0, f'{n} files')
    # 1. JSON Preview opens the folder
    await goto(pg, 'tab=spine&testRoot=VFX'); await pg.wait_for_timeout(5000)
    await snap(pg, 'json_folder')
    from PIL import Image
    import io
    best = None
    for i in range(6):   # several frames over one loop: the effect fades out near the end
        im = Image.open(io.BytesIO(await pg.screenshot())).convert('RGB').crop((500, 106, 1440, 800))
        W, H = im.size; px = im.load(); xs = []; ys = []
        for y in range(0, H, 3):
            for x in range(0, W, 3):
                r, g, bl = px[x, y]
                if r > 150 and r > bl + 60: xs.append(x); ys.append(y)
        if xs and (best is None or len(xs) > best[0]): best = (len(xs), sum(xs) / len(xs) / W, sum(ys) / len(ys) / H)
        await pg.wait_for_timeout(170)
    if best:
        check('effect is fitted in the viewer after load', 0.15 < best[1] < 0.85 and 0.1 < best[2] < 0.9, f'centre {best[1]:.2f},{best[2]:.2f}')
    else:
        check('effect is fitted in the viewer after load', False, 'no effect pixels')
    has_anim = await pg.get_by_text('action', exact=True).count() > 0
    check('JSON Preview loads the skeleton from the folder', has_anim)
    # 2. Render queue
    await pg.get_by_role('checkbox').first.click(); await pg.wait_for_timeout(1500)
    check('ticking an animation opens the Render Queue panel', await pg.get_by_text('Render Queue', exact=True).count() > 0)
    await snap(pg, 'queue')
    btn = pg.get_by_role('button', name='Render all (1)')
    check('queue offers Render all (1)', await btn.count() > 0)
    if await btn.count():
        await btn.first.click()
        for _ in range(90):
            await pg.wait_for_timeout(1000)
            if await pg.get_by_text('Done', exact=True).count() or await pg.get_by_text('Error', exact=True).count(): break
        await pg.wait_for_timeout(1500)
        if await pg.get_by_text('Error', exact=True).count():
            print('  render error:', await pg.locator('.rq-row').first.get_attribute('title'))
        await snap(pg, 'queue_done')
        check('animation shows the Rendered (green) dot', await pg.locator('span[title="Thumbnail rendered"]').count() > 0)
    meta = await pg.evaluate(READ_META, ASSET)
    check('thumbnail written to _thumbs/meta.json', bool(meta), (json.loads(meta)['assets'][0]['thumbs'][0]['file'] if meta else 'no meta'))
    if meta:
        pr = await pg.evaluate(PROBE, [ASSET, json.loads(meta)['assets'][0]['thumbs'][0]['file']])
        check('thumbnail video has visible content', max(pr['litPercent']) > 0.1, json.dumps(pr))
    # 3. Library shows it
    await goto(pg, 'tab=library'); await pg.wait_for_timeout(4000)
    await snap(pg, 'library')
    card = pg.get_by_text('action · default')
    check('library shows the rendered thumbnail', await card.count() > 0)
    if not await card.count(): return
    await card.first.click(); await pg.wait_for_timeout(4000)
    await snap(pg, 'library_preview')
    check('preview plays the original spine (no error)', await pg.get_by_text('Original spine file not found').count() == 0)
    # 4. Split for a spine asset
    await card.first.click(button='right'); await pg.wait_for_timeout(300)
    await pg.get_by_role('button', name='Split images').click(); await pg.wait_for_timeout(2500)
    drawer = pg.locator('[data-split-drawer]')
    check('Split images opens the drawer under the library (no separate screen)',
          await drawer.count() == 1 and await pg.get_by_text('Back to library').count() == 0)
    n = await drawer.locator('.lib-card').count()
    check('drawer lists the images of the thumbnail folder', n > 0, f'{n} cards')
    if n:
        await drawer.locator('.lib-card').first.click(); await pg.wait_for_timeout(1500)
        check('clicking an image opens it in the preview pane', await pg.get_by_role('button', name='Edit tools').count() > 0)
    await snap(pg, 'split_drawer')
    await pg.get_by_role('button', name='Close images folder').click(); await pg.wait_for_timeout(500)
    # 5. Stale + re-render
    await pg.evaluate(TOUCH, f'{ASSET}/{SAMPLE_NAME}.json')
    await pg.get_by_role('button', name='Rescan').first.click(); await pg.wait_for_timeout(3000)
    check('Needs re-render badge after the skeleton changes', await pg.get_by_text('Needs re-render', exact=True).count() > 0)
    await snap(pg, 'stale')
    # The thumbnail file gets an old-style name first: re-render must overwrite that file, not add a second one.
    renamed = await pg.evaluate(RENAME_THUMB, ASSET)
    await pg.get_by_role('button', name='Rescan').first.click(); await pg.wait_for_timeout(3000)
    await pg.get_by_text('action · default').first.click(button='right'); await pg.wait_for_timeout(300)
    await pg.get_by_role('button', name='Re-render thumbnail').click()
    for _ in range(90):
        await pg.wait_for_timeout(1000)
        if await pg.get_by_text('Thumbnail re-rendered', exact=False).count() or await pg.get_by_text('Re-render failed', exact=False).count(): break
    await pg.wait_for_timeout(2500)
    await snap(pg, 'rerendered')
    after = await pg.evaluate(THUMB_STATE, ASSET)
    check('Re-render overwrites the original thumbnail file and deletes unused .webm files',
          after['files'] == sorted(['meta.json', 'old_name.webm']) and after['file'] == 'old_name.webm' and after['renderedAt'] > renamed['renderedAt'],
          json.dumps(after['files']))
    check('Re-render thumbnail clears the badge', await pg.get_by_text('Needs re-render', exact=True).count() == 0,
          'error shown' if await pg.get_by_text('Re-render failed', exact=False).count() else '')

async def main():
    async with async_playwright() as p:
        logs = []
        proc = None
        if ELECTRON:
            import shutil, subprocess, urllib.request, time
            shutil.rmtree(TEST_PROFILE, ignore_errors=True); os.makedirs(TEST_PROFILE, exist_ok=True)
            proc = subprocess.Popen([EXE, f'--user-data-dir={TEST_PROFILE}', '--remote-debugging-port=9333'])
            for _ in range(60):
                try: urllib.request.urlopen('http://127.0.0.1:9333/json/version', timeout=1); break
                except Exception: time.sleep(0.5)
            b = await p.chromium.connect_over_cdp('http://127.0.0.1:9333')
            pg = None
            for _ in range(40):
                pages = [x for c in b.contexts for x in c.pages if not x.url.startswith('devtools')]
                if pages: pg = pages[0]; break
                await asyncio.sleep(0.5)
            await pg.wait_for_load_state(); await pg.wait_for_timeout(2000)
            if not os.listdir(TEST_PROFILE):
                print('ABORT: Electron did not use the separate test profile'); subprocess.run(['taskkill', '/T', '/F', '/PID', str(proc.pid)], capture_output=True); return
            print('Electron test profile in use:', sorted(os.listdir(TEST_PROFILE))[:6], 'url:', pg.url[:80])
            await pg.set_viewport_size({'width': 1440, 'height': 900})
        else:
            b = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
            pg = await b.new_page(viewport={'width': 1440, 'height': 900}); await pg.goto(URL)
        pg.on('console', lambda m: logs.append(f'{m.type}: {m.text}') if m.type == 'error' else None)
        pg.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
        try: await flow(pg)
        except Exception as e: check('flow finished', False, str(e)[:300])
        for l in logs[:12]: print('  console', l[:240])
        print(f"\n{sum(ok for _, ok, _ in results)}/{len(results)} checks passed" + (' (Electron)' if ELECTRON else ' (browser)'))
        if ELECTRON:
            import subprocess; subprocess.run(['taskkill', '/T', '/F', '/PID', str(proc.pid)], capture_output=True)
        else: await b.close()
if __name__ == "__main__":
    asyncio.run(main())
