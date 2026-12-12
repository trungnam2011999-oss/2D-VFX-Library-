# FX sorting progress (4000+ FX)

Goal: render every thumbnail in `C:\Users\imglo\Downloads\4000+ FX\4000+ FX`, look at each FX and assign the
user's tags. FX that cannot be identified are skipped (no tag). Tags are written to
`4000+ FX\4000+ FX\_library\library.json` (open the library at that folder). Files are not moved.

## Status

- Rendered: **4406** animations from 2745 skeleton folders (render errors: 5 folders).
- Sorted: **4033 / 4406** (3058 tagged, 975 skipped as unclear).
- Written to library.json: 3058 items (last: 2026-12-12 09:33).
- Sheets built: 181 (last: `sheet_0181.json`).

| Pack | Animations | Sorted |
|---|---|---|
| 1 | 853 | 853 |
| 1000+ FX Buff,UI...-20261212T020339Z-1-001 | 88 | 88 |
| 2 | 767 | 767 |
| 3 | 617 | 617 |
| 3.8.75 | 894 | 894 |
| 4 | 708 | 708 |
| 5 | 324 | 105 |
| 6 | 155 | 1 |

| Tag | Items |
|---|---|
| Arrow | 86 |
| Assassin | 80 |
| Buff | 240 |
| Build Up | 6 |
| Electric | 125 |
| Explosion | 1056 |
| Falling Ice | 106 |
| Fire Wing Divine | 6 |
| Flame | 404 |
| Forces | 114 |
| Frame | 77 |
| Grave | 31 |
| Horizontal | 296 |
| Rare | 131 |
| Spin | 83 |
| Summon | 286 |
| Sword | 211 |
| Thorn | 64 |
| Thunder | 27 |
| Thrusting | 106 |
| Upgrade | 35 |
| Vertical | 246 |
| Vortex | 114 |
| Wave | 109 |
| Wind | 65 |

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
- `1000+ FX Buff,UI...-20261212T020339Z-1-001/1000+ FX Buff,UI___/1000+ FX Buff,UI/1000+ FX Buff,UI.._/SPINE/BUFF/daqiao_skill1_2`: no thumbnails
- `1000+ FX Buff,UI...-20261212T020339Z-1-001/1000+ FX Buff,UI___/1000+ FX Buff,UI/1000+ FX Buff,UI.._/SPINE/BUFF/dun_gudingzhi`: no thumbnails
- `1000+ FX Buff,UI...-20261212T020339Z-1-001/1000+ FX Buff,UI___/1000+ FX Buff,UI/1000+ FX Buff,UI.._/SPINE/BUFF/judunbing_skill1_2`: no thumbnails
- `6/FX_mengpo_Active_A_Damaged`: no thumbnails
