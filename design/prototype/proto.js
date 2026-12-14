// ---------- FXStack prototype: one screen at a time, wired buttons ----------
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const pscale = $('#pscale'), pv = $('#pv'), ov = $('#ov'), tz = $('#tz');
$('#empty-hd').innerHTML = hd('lib');

// scale the 1440x900 frame to the free space
const fitP = () => {
  const pad = pv.clientWidth < 600 ? 8 : 32;
  const k = Math.min((pv.clientWidth - pad) / 1440, (pv.clientHeight - pad) / 900, 1.25);
  pscale.style.transform = `translate(-50%, -50%) scale(${Math.max(k, .2)})`;
};
new ResizeObserver(fitP).observe(pv);

// ---------- screens ----------
const SCREENS = [
  ['boot', 'Màn khởi động', 'sparkle'], ['library', 'Thư viện', 'grid'], ['json', 'JSON Preview', 'spine'],
  ['seq', 'PNG sequence + Edit', 'sequence'], ['split', 'Split', 'split'], ['empty', 'Chưa có thư viện', 'folder'],
];
const DIALOGS = [
  ['import', 'Import to Spine', 'import'], ['addpack', 'Add pack', 'plus'], ['packs', 'Packs', 'pack'],
  ['rename', 'Đổi tên', 'edit'], ['delete', 'Xóa thư mục', 'trash'], ['queue', 'Hàng đợi render', 'refresh'], ['appear', 'Cài đặt giao diện', 'settings'],
];
const GALLERY = [['icons', 'Bộ icon, icon động', 'star'], ['states', 'Trạng thái thẻ, lỗi', 'warn'], ['tabs', 'Edit: 3 tab còn lại', 'wand']];
const navIco = { sparkle: 'spark', grid: 'grid', spine: 'spine', sequence: 'sequence', split: 'split', folder: 'folder', import: 'import', plus: 'plus', pack: 'pack', edit: 'edit', trash: 'trash', refresh: 'refresh', settings: 'settings', star: 'star', warn: 'warn', wand: 'wand' };
const item = (kind) => ([k, t, i]) => `<button type="button" class="it" data-${kind}="${k}">${ico(navIco[i])}<span>${esc(t)}</span></button>`;
$('#navlist').innerHTML = `<h4>Màn hình</h4>${SCREENS.map(item('go')).join('')}<h4>Hộp thoại</h4>${DIALOGS.map(item('open')).join('')}<h4>Bộ sưu tập</h4>${GALLERY.map(item('go')).join('')}`;

let current = '';
const go = (name) => {
  if (!$(`.screen[data-s="${name}"]`)) name = 'library';
  closeDlg();
  $$('.screen').forEach((el) => el.classList.toggle('on', el.dataset.s === name));
  $$('#navlist [data-go]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.go === name)));
  current = name;
  if (location.hash.slice(1) !== name) history.replaceState(null, '', '#' + name);
  if (name === 'boot') { const bar = $('.bootfull .bar i'); bar.style.animation = 'none'; void bar.offsetWidth; bar.style.animation = ''; clearTimeout(go.t); go.t = setTimeout(() => current === 'boot' && go('library'), 2600); }
};
const openDlg = (name) => {
  $$('#ov > div').forEach((d) => d.classList.toggle('on', d.dataset.d === name));
  ov.classList.add('on');
  $$('#navlist [data-open]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.open === name)));
};
function closeDlg() {
  ov.classList.remove('on');
  $$('#ov > div').forEach((d) => d.classList.remove('on'));
  $$('#navlist [data-open]').forEach((b) => b.setAttribute('aria-current', 'false'));
}
const say = (icon, color, bg, title, sub) => {
  const el = document.createElement('div');
  el.innerHTML = toast(icon, color, bg, title, sub, '');
  const t = el.firstElementChild; tz.appendChild(t);
  setTimeout(() => t.remove(), 3500);
};
const ok = (title, sub) => say('check', 'var(--green)', 'rgba(45,184,104,.14)', title, sub);
const info = (title, sub) => say('info', 'var(--blue)', 'var(--blue50)', title, sub);

// ---------- theme ----------
const themeSeg = $('.navp .seg');
const syncThemeSeg = () => { const d = document.documentElement.dataset.theme === 'dark'; $$('span', themeSeg).forEach((s) => s.classList.toggle('on', (s.dataset.set === 'dark') === d)); };
themeSeg.addEventListener('click', (e) => { const s = e.target.closest('span[data-set]'); if (s) { setTheme(s.dataset.set); syncThemeSeg(); } });
syncThemeSeg();

// ---------- extra entry points added to the library mock ----------
const lib = $('#lib-app');
const seqRow = document.createElement('div');
seqRow.className = 'row'; seqRow.dataset.to = 'seq';
seqRow.innerHTML = `${folderIcon(17)}<span>PNG sequences</span><span class="n">48</span>`;
$('.side h4', lib).before(seqRow);
const prevBtns = $('.prev > div:last-child', lib);
const splitBtn = document.createElement('button');
splitBtn.className = 'btn'; splitBtn.style.cssText = 'height:38px;justify-content:center'; splitBtn.dataset.to = 'split';
splitBtn.innerHTML = `${ico('split')} Open in Split`;
prevBtns.insertBefore(splitBtn, prevBtns.children[1]);

// tab bodies for the Edit panels: Color is the panel itself, the others come from the gallery panels
const tabPanels = $$('#edit-tabs-grid > .panel');
const TAB_INDEX = { Optimize: 0, Size: 1, Export: 2 };
const editCols = $$('#seq-app .col:last-child, #split-app .col[style*="grid-row"]');
editCols.forEach((c) => { c.dataset.color = c.innerHTML; });
const showTab = (col, name) => {
  col.innerHTML = name === 'Color' ? col.dataset.color : tabPanels[TAB_INDEX[name]].innerHTML;
  $$('video[data-src]', col).forEach((v) => vio.observe(v));
};

// split: collapse / reopen the images strip
const strip = $('#split-app div[style*="grid-column:1/3"]');
const stripOpen = strip.innerHTML;
const stripClosed = `<div data-reopen style="display:flex;align-items:center;gap:12px;height:44px;padding:0 16px;font-size:13px;cursor:pointer"><span style="color:var(--ink2)">${sz(ico('down'), 14).replace('<svg', '<svg style="transform:rotate(180deg)"')}</span><b style="font-weight:500">Images folder</b><span class="sec"><small>14</small></span><span style="color:var(--ink3)">Click to reopen</span></div>`;
const splitGrid = strip.parentElement;

// ---------- clicks inside the app frame ----------
const txt = (el) => (el.textContent || '').trim();
pscale.addEventListener('click', (e) => {
  const t = e.target;
  const btn = t.closest('button, .btn, .fab, .ri, [data-to], [data-reopen]');
  const label = btn ? txt(btn) : '';
  // dialogs
  if (t.closest('.ov') && !t.closest('#ov > div')) return closeDlg();
  if (t.closest('.dh > span:last-child') || label === 'Cancel' || label === 'Đóng') return closeDlg();
  if (t.closest('#dlg') && label === 'Import') { closeDlg(); return ok('Imported lrsc45 into char_nojunui_01.spine', 'Reopened in Spine · backup saved'); }
  if (t.closest('#addpack') && label.endsWith('Add pack')) { closeDlg(); return ok('Pack “Hero_Skills” added', '214 FX · rendering 12 thumbnails'); }
  if (t.closest('#packs') && label.endsWith('Add pack')) return openDlg('addpack');
  if (t.closest('#packs') && label === 'Render all') { closeDlg(); return openDlg('queue'); }
  if (t.closest('#delete') && label.endsWith('Recycle Bin')) { closeDlg(); return ok('Moved to the Recycle Bin', '412 FX · tags kept'); }
  const choice = t.closest('.choice, .mode label');
  if (choice) { $$(choice.classList.contains('choice') ? '.choice' : '.mode label', choice.parentElement).forEach((c) => { c.classList.toggle('on', c === choice); const r = $('.radio', c); if (r) r.style.border = c === choice ? '5px solid var(--blue)' : ''; }); return; }
  // top bar
  const seg = t.closest('.seg span');
  if (seg && t.closest('.hd')) { const k = txt(seg); return go(k === 'JSON Preview' ? 'json' : 'library'); }
  if (btn && btn.title === 'Dark mode') { setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'); return syncThemeSeg(); }
  if (btn && btn.title === 'Settings') return openDlg('appear');
  if (btn && btn.title === 'Rescan') return info('Rescanning the library', '1,828 FX · nothing changed');
  if (btn && label.startsWith('Packs')) return openDlg('packs');
  if (t.closest('.word') && t.closest('.hd')) return go('library');
  // library
  if (btn && btn.dataset.to) return go(btn.dataset.to);
  if (t.closest('.fab')) return openDlg('addpack');
  if (label.endsWith('Import to Spine')) return openDlg('import');
  if (label.endsWith('Show in Explorer')) return info('Opened in Explorer', 'D:\\SPINE\\Library\\Pack_01\\lrsc45');
  if (t.closest('.side .foot span[style*="blue"]')) return openDlg('queue');
  const card = t.closest('#lib-app .card');
  if (card) {
    $$('#lib-app .card').forEach((c) => c.classList.remove('sel', 'hov'));
    $$('#lib-app .chk').forEach((c) => c.remove());
    card.classList.add('sel');
    $('.tile', card).insertAdjacentHTML('beforeend', `<span class="chk">${ico('check', 2.4).replace('<svg', '<svg width="13" height="13" style="color:#fff"')}</span>`);
    const name = txt($('.nm', card));
    $('#lib-app .prev h3').textContent = name;
    const v = $('#lib-app .prev .big video'), src = $('video', card).dataset.src;
    v.dataset.src = src; v.src = src; v.play().catch(() => {});
    return;
  }
  const row = t.closest('#lib-app .row, #json-app .ftree, #json-app .arow, #split-app .arow');
  if (row) { $$(row.classList.contains('row') ? '.row' : '.' + row.className.split(' ')[0], row.closest('aside, .col')).forEach((r) => r.classList.toggle('on', r === row)); return; }
  // tabs in Edit panels
  const tab = t.closest('.tabs span');
  if (tab) { const col = tab.closest('.col'); if (col && col.dataset.color !== undefined) showTab(col, txt(tab)); return; }
  // sequence + split
  if (btn && btn.title === 'Expand') return go('library');
  if (btn && btn.title === 'Close Edit') return go(current === 'split' ? 'library' : 'library');
  if (label.endsWith('Back to library')) return go('library');
  if (label.endsWith('Overwrite')) return ok('Saved over fire_loop_####', 'Backup in .vfx_backup/');
  if (label.endsWith('Save as New')) return ok('Saved as fire_loop_####_edit', '24 frames');
  if (t.closest('#split-app') && label.endsWith('Hide')) { strip.innerHTML = stripClosed; splitGrid.style.gridTemplateRows = '48px minmax(0,1fr) 44px'; return; }
  if (t.closest('[data-reopen]')) { strip.innerHTML = stripOpen; splitGrid.style.gridTemplateRows = '48px minmax(0,1fr) 210px'; $$('video[data-src]', strip).forEach((v) => vio.observe(v)); return; }
  if (t.closest('#split-app .itile')) { $$('#split-app .itile').forEach((x) => x.classList.toggle('on', x === t.closest('.itile'))); return; }
  // json preview
  if (label.startsWith('Render all')) return info('Rendering 3 animations', 'lrsc307 · lrsc352 · lrsc45');
  if (label.endsWith('Export All')) return info('Exporting 5 animations', 'PNG sequence · 30 fps');
  if (label.endsWith('Clear')) return info('Render queue cleared', '');
  // empty state
  if (label === 'Choose Library folder…') return go('boot');
  if (label === 'Import packs…') return openDlg('packs');
  // any other segmented control: just move the selection
  if (seg) { $$('span', seg.parentElement).forEach((s) => s.classList.toggle('on', s === seg)); return; }
  const tch = t.closest('.tchip');
  if (tch && !tch.closest('.hd')) { tch.classList.toggle('on'); return; }
});
// right-click a folder row: delete dialog; double-click a card: rename
pscale.addEventListener('contextmenu', (e) => { if (e.target.closest('#lib-app .row')) { e.preventDefault(); openDlg('delete'); } });
pscale.addEventListener('dblclick', (e) => { if (e.target.closest('#lib-app .card .nm')) openDlg('rename'); });

// navigator
$('#navlist').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.go) go(b.dataset.go); else if (b.dataset.open) { if (['boot', 'icons', 'states', 'tabs'].includes(current)) go('library'); openDlg(b.dataset.open); }
  if (matchMedia('(max-width:820px)').matches) toggleNav(false);
});
const navp = $('#navp'), navtoggle = $('#navtoggle');
const toggleNav = (open) => { navp.classList.toggle('open', open); navtoggle.setAttribute('aria-expanded', String(open)); navtoggle.textContent = open ? 'Đóng ▾' : 'Màn hình ▴'; };
navtoggle.addEventListener('click', () => toggleNav(!navp.classList.contains('open')));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDlg(); });
window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h && h !== current) go(h); });
go(location.hash.slice(1) || 'boot');
fitP();
