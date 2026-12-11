import asyncio,sys,re,os
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT=os.path.join(ROOT,'design','render'); os.makedirs(OUT,exist_ok=True)
from playwright.async_api import async_playwright
JS = r"""
() => {
  window.DCLogic = class {};
  const code = document.querySelector('script[data-dc-script]').textContent;
  const C = new Function('DCLogic', code + '; return Component;')(window.DCLogic);
  const inst = new C(); inst.props = {}; inst.state = {};
  const vals = inst.renderVals ? inst.renderVals() : {};
  const ev = (expr, s) => { try { return new Function('s','with(s){return ('+expr+')}')(s); } catch(e){ return ''; } };
  const sub = (str, s) => str.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_,e)=>{const v=ev(e,s);return v==null?'':v;});
  const walk = (node, s) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType===3) { child.textContent = sub(child.textContent, s); continue; }
      if (child.nodeType!==1) continue;
      const tag = child.tagName.toLowerCase();
      if (tag==='sc-for') {
        const list = ev(child.getAttribute('list').replace(/^\{\{|\}\}$/g,''), s) || [];
        const as = child.getAttribute('as');
        const frag = document.createDocumentFragment();
        for (const item of list) {
          const tmp = document.createElement('div'); tmp.innerHTML = child.innerHTML;
          walk(tmp, Object.assign({}, s, {[as]: item}));
          while (tmp.firstChild) frag.appendChild(tmp.firstChild);
        }
        child.replaceWith(frag); continue;
      }
      if (tag==='sc-if') {
        const v = ev(child.getAttribute('value').replace(/^\{\{|\}\}$/g,''), s);
        if (v) { const tmp=document.createElement('div'); tmp.innerHTML=child.innerHTML; walk(tmp,s); const f=document.createDocumentFragment(); while(tmp.firstChild) f.appendChild(tmp.firstChild); child.replaceWith(f);} else child.remove();
        continue;
      }
      for (const a of Array.from(child.attributes)) if (a.value.includes('{{')) child.setAttribute(a.name, sub(a.value, s));
      walk(child, s);
    }
  };
  const root = document.querySelector('x-dc');
  walk(root, vals);
  document.querySelector('helmet')?.remove();
  document.body.innerHTML = root.innerHTML;
}
"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for name in sys.argv[1:]:
            pg = await b.new_page(viewport={'width':1440,'height':900})
            html = open(os.path.join(ROOT,'design','boards',f'{name}.dc.html'),encoding='utf8').read()
            html = html.replace('<script src="./support.js"></script>','')
            await pg.set_content(html)
            await pg.evaluate(JS)
            await pg.screenshot(path=os.path.join(OUT,f'{name}.png'))
            await pg.close()
        await b.close()
asyncio.run(main())
