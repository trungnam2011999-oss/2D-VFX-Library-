# FX sorting progress (4000+ FX)

Goal: render every thumbnail in `C:\Users\imglo\Downloads\4000+ FX\4000+ FX`, look at each FX and assign the
user's tags. FX that cannot be identified are skipped (no tag). Tags are written to
`4000+ FX\4000+ FX\_library\library.json` (open the library at that folder). Files are not moved.

## Status

- Rendered: **2174** animations from 1443 skeleton folders (render errors: 0 folders).
- Sorted: **2174 / 2174** (1675 tagged, 499 skipped as unclear).
- Written to library.json: 1675 items (last: 2026-12-12 09:04).
- Sheets built: 99 (last: `sheet_0099.json`).

| Pack | Animations | Sorted |
|---|---|---|
| 1 | 853 | 853 |
| 2 | 767 | 767 |
| 3 | 531 | 531 |
| 4 | 22 | 22 |
| 6 | 1 | 1 |

| Tag | Items |
|---|---|
| Arrow | 63 |
| Assassin | 43 |
| Buff | 104 |
| Build Up | 2 |
| Electric | 58 |
| Explosion | 419 |
| Falling Ice | 40 |
| Fire Wing Divine | 6 |
| Flame | 205 |
| Forces | 52 |
| Frame | 61 |
| Grave | 25 |
| Horizontal | 149 |
| Rare | 123 |
| Spin | 45 |
| Summon | 172 |
| Sword | 109 |
| Thorn | 35 |
| Thunder | 18 |
| Thrusting | 37 |
| Upgrade | 33 |
| Vertical | 149 |
| Vortex | 87 |
| Wave | 64 |
| Wind | 47 |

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
