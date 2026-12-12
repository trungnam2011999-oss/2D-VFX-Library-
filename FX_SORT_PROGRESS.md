# FX sorting progress (4000+ FX)

Goal: render every thumbnail in `C:\Users\imglo\Downloads\4000+ FX\4000+ FX`, look at each FX and assign the
user's tags. FX that cannot be identified are skipped (no tag). Tags are written to
`4000+ FX\4000+ FX\_library\library.json` (open the library at that folder). Files are not moved.

## Status

- Rendered: **4245** animations from 2589 skeleton folders (render errors: 1 folders).
- Sorted: **3769 / 4245** (2856 tagged, 913 skipped as unclear).
- Written to library.json: 2856 items (last: 2026-12-12 09:32).
- Sheets built: 170 (last: `sheet_0170.json`).

| Pack | Animations | Sorted |
|---|---|---|
| 1 | 853 | 853 |
| 1000+ FX Buff,UI...-20261212T020339Z-1-001 | 9 | 0 |
| 2 | 767 | 767 |
| 3 | 617 | 617 |
| 3.8.75 | 894 | 832 |
| 4 | 708 | 618 |
| 5 | 324 | 81 |
| 6 | 73 | 1 |

| Tag | Items |
|---|---|
| Arrow | 82 |
| Assassin | 78 |
| Buff | 175 |
| Build Up | 4 |
| Electric | 116 |
| Explosion | 998 |
| Falling Ice | 97 |
| Fire Wing Divine | 6 |
| Flame | 374 |
| Forces | 86 |
| Frame | 74 |
| Grave | 29 |
| Horizontal | 278 |
| Rare | 124 |
| Spin | 79 |
| Summon | 279 |
| Sword | 194 |
| Thorn | 61 |
| Thunder | 27 |
| Thrusting | 103 |
| Upgrade | 35 |
| Vertical | 238 |
| Vortex | 106 |
| Wave | 102 |
| Wind | 62 |

## How to continue

1. `npx vite preview --port 4173` (needed only for rendering).
2. Render what is missing (resumable, skips done folders):
   All packs now live in `C:/Users/imglo/Downloads/VFXs` (the folder to open in the app).
   `python tools/fx_batch_render.py --root "C:/Users/imglo/Downloads/VFXs/4000+ FX/4000+ FX" --workers 3`
   `python tools/fx_batch_render.py --root "C:/Users/imglo/Downloads/VFXs/260+ VFX/260+ VFX" --name vfx260 --workers 2 --batch 8`
   `python tools/fx_batch_render.py --root "C:/Users/imglo/Downloads/VFXs" --name vfxs --workers 3 --batch 10 --exclude "4000+ FX" "260+ VFX"`
   (until 4000+ FX is moved into VFXs, its old root is `C:/Users/imglo/Downloads/4000+ FX/4000+ FX`).
   Exact duplicates were moved to `C:/Users/imglo/Downloads/_TRUNG_LAP_co_the_xoa` (not deleted).
3. Loop: `python tools/fx_sheets.py next` -> look at the sheet PNG (3 frames per FX + atlas name hints) ->
   `python tools/fx_sheets.py decide <sheet> "1:Sword,Horizontal" "2:-" ...` (`-` = unclear, skipped).
4. `python tools/fx_apply_tags.py` writes the decisions into library.json (backup in fx_sort/backups/).
   The app must not be editing tags at that moment; press Rescan in the app afterwards.
5. `python tools/fx_sheets.py progress` refreshes this file.

## Tag meaning used while sorting

- Arrow: arrow / projectile shot. Assassin: dark, shadow or stealth strike. Buff: aura or effect around a
  character. Build Up: charging, energy gathering. Electric: electric sparks / arcs. Explosion: burst, blast.
- Falling Ice: ice shards / ice falling. Fire Wing Divine: holy / divine wings, angelic fire. Flame: fire.
  Forces: force field, energy shield, power wave of a skill. Frame: frame / border / UI-like ring.
- Grave: skull, tomb, death, curse. Horizontal: effect moving or slashing sideways. Rare: rarity glow,
  sparkle, treasure. Spin: spinning / rotating. Summon: magic circle, summoning. Sword: blade, sword slash.
- Thorn: spikes, thorns from the ground. Thunder: lightning bolt. Thrusting: stab / thrust / pierce.
  Upgrade: level up, rising glow. Vertical: pillar / column / vertical strike. Vortex: swirl, black hole.
  Wave: shockwave, ripple. Wind: wind, tornado, air slash.
- An FX can get several tags (e.g. Sword + Horizontal). Unclear ones: `-` (skipped).

## Render errors

- `1000+ FX Buff,UI...-20261212T020339Z-1-001/1000+ FX Buff,UI___/1000+ FX Buff,UI/1000+ FX Buff,UI.._/SPINE/BUFF/buff_my_tiejia`: no thumbnails
