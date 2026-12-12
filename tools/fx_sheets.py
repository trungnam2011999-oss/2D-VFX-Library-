"""Contact sheets for sorting rendered FX into tags, plus the progress file.

  python tools/fx_sheets.py next            -> builds the next sheet of unsorted FX (fx_sort/sheets/sheet_NNNN.png/.json)
  python tools/fx_sheets.py decide NNNN "1:Sword,Horizontal" "2:-" ...   -> records decisions for cells of a sheet
                                               (tags by name, several with commas; "-" = cannot tell, skipped)
  python tools/fx_sheets.py progress        -> rewrites FX_SORT_PROGRESS.md

Data: fx_sort/render_state_w*.json (from fx_batch_render.py), fx_sort/decisions.json (id -> [tag names], [] = skipped).
"""
import glob, json, os, sys
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
OUT = os.path.join(REPO, 'fx_sort')
TILES = os.path.join(OUT, 'tiles')
SHEETS = os.path.join(OUT, 'sheets'); os.makedirs(SHEETS, exist_ok=True)
DECISIONS = os.path.join(OUT, 'decisions.json')
TAGS = ['Arrow', 'Assassin', 'Buff', 'Build Up', 'Electric', 'Explosion', 'Falling Ice', 'Fire Wing Divine', 'Flame',
        'Forces', 'Frame', 'Grave', 'Horizontal', 'Rare', 'Spin', 'Summon', 'Sword', 'Thorn', 'Thunder', 'Thrusting',
        'Upgrade', 'Vertical', 'Vortex', 'Wave', 'Wind']
COLS, ROWS = 3, 8

def items():
    """Every rendered FX in a stable order: [{id, rel, anim, skin, tile, hints}]."""
    out = []
    for f in sorted(glob.glob(os.path.join(OUT, 'render_state_*w*.json'))):
        st = json.load(open(f))
        for rel, d in st['done'].items():
            for it in d['items']:
                out.append({**it, 'rel': rel, 'hints': d.get('hints', [])})
    def order(it):
        pack, _, name = it['rel'].partition('/')
        digits = ''.join(c for c in name if c.isdigit())
        return (pack, int(digits) if digits else 0, name, it['anim'])
    return sorted(out, key=order)

def decisions():
    return json.load(open(DECISIONS)) if os.path.exists(DECISIONS) else {}

def font(size):
    for f in ('C:/Windows/Fonts/consola.ttf', 'C:/Windows/Fonts/arial.ttf'):
        if os.path.exists(f): return ImageFont.truetype(f, size)
    return ImageFont.load_default()

def build_next():
    dec = decisions()
    todo = [it for it in items() if it['id'] not in dec and os.path.exists(os.path.join(TILES, it['tile']))]
    if not todo:
        print('nothing left to sort'); return
    pick = todo[:COLS * ROWS]
    n = len(glob.glob(os.path.join(SHEETS, 'sheet_*.json'))) + 1
    cw, ch = 470, 140
    img = Image.new('RGB', (COLS * cw, ROWS * ch), '#151821'); dr = ImageDraw.Draw(img); f1, f2 = font(15), font(12)
    cells = {}
    for k, it in enumerate(pick):
        x, y = (k % COLS) * cw, (k // COLS) * ch
        tile = Image.open(os.path.join(TILES, it['tile'])).convert('RGB')
        img.paste(tile, (x + 8, y + 28))
        dr.text((x + 8, y + 4), f"{k + 1}. {it['rel']} · {it['anim']}", fill='#F8FAFC', font=f1)
        dr.text((x + 8, y + 134 - 2), ' '.join(it['hints'])[:70], fill='#94A3B8', font=f2, anchor='ls')
        cells[str(k + 1)] = it['id']
    path = os.path.join(SHEETS, f'sheet_{n:04d}')
    img.save(path + '.png'); json.dump({'cells': cells, 'items': {str(k + 1): it for k, it in enumerate(pick)}}, open(path + '.json', 'w'), indent=1)
    print(path + '.png', f'({len(pick)} FX, {len(todo) - len(pick)} more unsorted after this sheet)')
    for k, it in enumerate(pick):
        print(f"  {k + 1}. {it['rel']} · {it['anim']} · {it['dur']:.2f}s · {' '.join(it['hints'])}")

def decide(sheet, specs):
    meta = json.load(open(os.path.join(SHEETS, f'sheet_{int(sheet):04d}.json')))
    dec = decisions(); lower = {t.lower(): t for t in TAGS}
    for spec in specs:
        cell, _, tags = spec.partition(':')
        names = [] if tags.strip() in ('-', '') else [lower[t.strip().lower()] for t in tags.split(',')]
        dec[meta['cells'][cell.strip()]] = names
    missing = [c for c in meta['cells'] if meta['cells'][c] not in dec]
    json.dump(dec, open(DECISIONS + '.tmp', 'w'), indent=1); os.replace(DECISIONS + '.tmp', DECISIONS)
    print(f'recorded {len(specs)} decisions' + (f'; cells without a decision: {missing}' if missing else ''))

def progress():
    all_items = items(); dec = decisions()
    st_err = {}
    for f in glob.glob(os.path.join(OUT, 'render_state_*w*.json')):
        st_err.update({k: v for k, v in json.load(open(f))['errors'].items() if k != '_rows'})
    tagged = {k: v for k, v in dec.items() if v}; skipped = [k for k, v in dec.items() if not v]
    per_tag = {t: sum(t in v for v in tagged.values()) for t in TAGS}
    per_pack = {}
    for it in all_items:
        p = it['rel'].split('/')[0]; a = per_pack.setdefault(p, [0, 0]); a[0] += 1; a[1] += it['id'] in dec
    sheets = sorted(glob.glob(os.path.join(SHEETS, 'sheet_*.json')))
    applied = json.load(open(os.path.join(OUT, 'applied.json'))) if os.path.exists(os.path.join(OUT, 'applied.json')) else {}
    lines = [
        '# FX sorting progress (4000+ FX)', '',
        'Goal: render every thumbnail in `C:\\Users\\imglo\\Downloads\\VFXs\\4000+ FX\\4000+ FX` (and the other VFXs packs), look at each FX and assign the',
        "user's tags. FX that cannot be identified are skipped (no tag). Tags are written to",
        '`4000+ FX\\4000+ FX\\_library\\library.json` (open the library at that folder). Files are not moved.', '',
        '## Status', '',
        f'- Rendered: **{len(all_items)}** animations from {sum(1 for _ in set(i["rel"] for i in all_items))} skeleton folders'
        f' (render errors: {len(st_err)} folders).',
        f'- Sorted: **{len(dec)} / {len(all_items)}** ({len(tagged)} tagged, {len(skipped)} skipped as unclear).',
        f'- Written to library.json: {applied.get("count", 0)} items (last: {applied.get("at", "never")}).',
        f'- Sheets built: {len(sheets)} (last: `{os.path.basename(sheets[-1]) if sheets else "-"}`).', '',
        '| Pack | Animations | Sorted |', '|---|---|---|',
        *[f'| {p} | {a[0]} | {a[1]} |' for p, a in sorted(per_pack.items())], '',
        '| Tag | Items |', '|---|---|', *[f'| {t} | {n} |' for t, n in per_tag.items()], '',
        '## How to continue', '',
        '1. `npx vite preview --port 4173` (needed only for rendering).',
        '2. Render what is missing (resumable, skips done folders):',
        '   All packs now live in `C:/Users/imglo/Downloads/VFXs` (the folder to open in the app).',
        '   `python tools/fx_batch_render.py --root "C:/Users/imglo/Downloads/VFXs/4000+ FX/4000+ FX" --workers 3`',
        '   `python tools/fx_batch_render.py --root "C:/Users/imglo/Downloads/VFXs/260+ VFX/260+ VFX" --name vfx260 --workers 2 --batch 8`',
        '   `python tools/fx_batch_render.py --root "C:/Users/imglo/Downloads/VFXs" --name vfxs --workers 3 --batch 10 --exclude "4000+ FX" "260+ VFX"`',
        "   (4000+ FX was moved into VFXs on 2026-12-12; render of 4000+ is complete).",
        '   Exact duplicates were moved to `C:/Users/imglo/Downloads/_TRUNG_LAP_co_the_xoa` (not deleted).',
        '3. Loop: `python tools/fx_sheets.py next` -> look at the sheet PNG (3 frames per FX + atlas name hints) ->',
        '   `python tools/fx_sheets.py decide <sheet> "1:Sword,Horizontal" "2:-" ...` (`-` = unclear, skipped).',
        '4. `python tools/fx_apply_tags.py` writes the decisions into library.json (backup in fx_sort/backups/).',
        '   The app must not be editing tags at that moment; press Rescan in the app afterwards.',
        '5. `python tools/fx_sheets.py progress` refreshes this file.', '',
        '## Tag meaning used while sorting', '',
        '- Arrow: arrow / projectile shot. Assassin: dark, shadow or stealth strike. Buff: aura or effect around a',
        '  character. Build Up: charging, energy gathering. Electric: electric sparks / arcs. Explosion: burst, blast.',
        '- Falling Ice: ice shards / ice falling. Fire Wing Divine: holy / divine wings, angelic fire. Flame: fire.',
        '  Forces: force field, energy shield, power wave of a skill. Frame: frame / border / UI-like ring.',
        '- Grave: skull, tomb, death, curse. Horizontal: effect moving or slashing sideways. Rare: rarity glow,',
        '  sparkle, treasure. Spin: spinning / rotating. Summon: magic circle, summoning. Sword: blade, sword slash.',
        '- Thorn: spikes, thorns from the ground. Thunder: lightning bolt. Thrusting: stab / thrust / pierce.',
        '  Upgrade: level up, rising glow. Vertical: pillar / column / vertical strike. Vortex: swirl, black hole.',
        '  Wave: shockwave, ripple. Wind: wind, tornado, air slash.',
        '- An FX can get several tags (e.g. Sword + Horizontal). Unclear ones: `-` (skipped).',
    ]
    if st_err:
        lines += ['', '## Render errors', '', *[f'- `{k}`: {v}' for k, v in sorted(st_err.items())[:50]]]
    open(os.path.join(REPO, 'FX_SORT_PROGRESS.md'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    print(f'FX_SORT_PROGRESS.md: {len(dec)}/{len(all_items)} sorted')

if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'next'
    if cmd == 'next': build_next()
    elif cmd == 'decide': decide(sys.argv[2], sys.argv[3:])
    elif cmd == 'progress': progress()
