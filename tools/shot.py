import os
SHOTS=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),'design','shots'); os.makedirs(SHOTS,exist_ok=True)
import asyncio
from playwright.async_api import async_playwright
SEED = """
async () => {
  const root = await navigator.storage.getDirectory();
  const mk = async (dir, name) => dir.getDirectoryHandle(name, {create:true});
  const folders = ['Fire/Hit','Fire/Loop','Magic/Heal'];
  for (const f of folders) {
    let d = root;
    for (const s of f.split('/')) d = await mk(d, s);
    for (const seq of ['burst','glow']) {
      for (let i=1;i<=8;i++) {
        const c = new OffscreenCanvas(128,128); const g = c.getContext('2d');
        g.clearRect(0,0,128,128); g.fillStyle = `hsl(${i*30+(seq==='glow'?120:0)},90%,60%)`;
        g.beginPath(); g.arc(64,64,10+i*6,0,7); g.fill();
        const b = await c.convertToBlob({type:'image/png'});
        const fh = await d.getFileHandle(`${seq}_${String(i).padStart(4,'0')}.png`,{create:true});
        const w = await fh.createWritable(); await w.write(b); await w.close();
      }
    }
  }
  const lib = await mk(root,'_library');
  const fh = await lib.getFileHandle('library.json',{create:true});
  const w = await fh.createWritable();
  await w.write(JSON.stringify({version:1,tags:[{id:'a',name:'Fire',color:'#f97316'},{id:'b',name:'Magic',color:'#8b5cf6'},{id:'c',name:'Hit',color:'#ef4444'}],items:{}}));
  await w.close();
  await new Promise((res,rej)=>{const r=indexedDB.open('spinestage_library_roots_v1',1);
   r.onupgradeneeded=()=>r.result.createObjectStore('roots',{keyPath:'kind'});
   r.onsuccess=()=>{const tx=r.result.transaction('roots','readwrite');tx.objectStore('roots').put({kind:'vfx',handle:root});tx.oncomplete=res;tx.onerror=()=>rej(tx.error)};});
}
"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={'width':1440,'height':900})
        pg.on('console', lambda m: print('console', m.type, m.text[:200]) if m.type in ('error',) else None)
        await pg.goto('http://localhost:4173/?tab=library')
        await pg.evaluate(SEED)
        await pg.reload()
        await pg.wait_for_timeout(2500)
        await pg.screenshot(path=os.path.join(SHOTS,'lib1.png'))
        print(await pg.inner_text('body')[:0] if False else '')
        await b.close()
asyncio.run(main())
