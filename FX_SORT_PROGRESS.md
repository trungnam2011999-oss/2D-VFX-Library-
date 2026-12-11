# FX sorting progress (4000+ FX)

Goal: render every thumbnail in `C:\Users\imglo\Downloads\4000+ FX\4000+ FX`, look at each FX and assign the
user's tags. FX that cannot be identified are skipped (no tag). Tags are written to
`4000+ FX\4000+ FX\_library\library.json` (open the library at that folder). Files are not moved.

## Status

- Rendered: **650** animations from 363 skeleton folders (render errors: 0 folders).
- Sorted: **650 / 650** (495 tagged, 155 skipped as unclear).
- Written to library.json: 495 items (last: 2026-12-12 02:01).
- Sheets built: 28 (last: `sheet_0028.json`).

| Pack | Animations | Sorted |
|---|---|---|
| 1 | 647 | 647 |
| 2 | 2 | 2 |
| 6 | 1 | 1 |

| Tag | Items |
|---|---|
| Arrow | 18 |
| Assassin | 13 |
| Buff | 27 |
| Build Up | 1 |
| Electric | 20 |
| Explosion | 95 |
| Falling Ice | 5 |
| Fire Wing Divine | 2 |
| Flame | 53 |
| Forces | 17 |
| Frame | 9 |
| Grave | 5 |
| Horizontal | 39 |
| Rare | 14 |
| Spin | 10 |
| Summon | 74 |
| Sword | 37 |
| Thorn | 8 |
| Thunder | 5 |
| Thrusting | 15 |
| Upgrade | 11 |
| Vertical | 44 |
| Vortex | 43 |
| Wave | 19 |
| Wind | 19 |

## How to continue

1. `npx vite preview --port 4173` (needed only for rendering).
2. Render what is missing (resumable, skips done folders):
   `python tools/fx_batch_render.py --root "C:/Users/imglo/Downloads/4000+ FX/4000+ FX" --workers 3`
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
