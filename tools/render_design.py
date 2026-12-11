import asyncio,sys,re,os
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT=os.path.join(ROOT,'design','render'); os.makedirs(OUT,exist_ok=True)
from playwright.async_api import async_playwright
import base64
# Fonts come from the same @fontsource files the app bundles (the board's Google Fonts link is not loaded).
FONTS=[('Outfit','outfit',[500,600,700]),('JetBrains Mono','jetbrains-mono',[400,500,600]),('Plus Jakarta Sans','plus-jakarta-sans',[400,500,600,700])]
def font_css():
    out=[]
    for fam,pkg,ws in FONTS:
        for w in ws:
            f=os.path.join(ROOT,'node_modules','@fontsource',pkg,'files',f'{pkg}-latin-{w}-normal.woff2')
            if not os.path.exists(f): continue
            b=base64.b64encode(open(f,'rb').read()).decode()
            out.append("@font-face{font-family:'%s';font-weight:%d;font-style:normal;src:url(data:font/woff2;base64,%s) format('woff2')}"%(fam,w,b))
    return '\n'.join(out)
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
  const helmet = document.querySelector('helmet');
  if (helmet) { for (const st of Array.from(helmet.querySelectorAll('style'))) document.head.appendChild(st); helmet.remove(); }
  document.body.innerHTML = root.innerHTML;
  document.body.style.margin = '0';
}
"""
CSS=font_css()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for name in sys.argv[1:]:
            pg = await b.new_page(viewport={'width':1440,'height':900})
            html = open(os.path.join(ROOT,'design','boards',f'{name}.dc.html'),encoding='utf8').read()
            html = html.replace('<script src="./support.js"></script>','')
            await pg.set_content(html)
            await pg.evaluate(JS)
            await pg.add_style_tag(content=CSS)
            await pg.evaluate('document.fonts.ready')
            await pg.wait_for_timeout(150)
            await pg.screenshot(path=os.path.join(OUT,f'{name}.png'))
            await pg.close()
        await b.close()
asyncio.run(main())
