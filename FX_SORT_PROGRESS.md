# FX sorting progress (4000+ FX)

Goal: render every thumbnail in `C:\Users\imglo\Downloads\VFXs\4000+ FX\4000+ FX` (and the other VFXs packs), look at each FX and assign the
user's tags. FX that cannot be identified are skipped (no tag). Tags are written to
`4000+ FX\4000+ FX\_library\library.json` (open the library at that folder). Files are not moved.

## Status

- Rendered: **10261** animations from 6924 skeleton folders (render errors: 221 folders).
- Sorted: **7142 / 10261** (5044 tagged, 2098 skipped as unclear).
- Written to library.json: 5044 items (last: 2026-12-12 13:39).
- Sheets built: 341 (last: `sheet_0341.json`).

| Pack | Animations | Sorted |
|---|---|---|
| 1 | 853 | 853 |
| 1000+ FX Buff,UI...-20261212T020339Z-1-001 | 862 | 862 |
| 1000+ UI FX-20261212T020336Z-1-001 | 1413 | 1413 |
| 2 | 767 | 767 |
| 3 | 617 | 617 |
| 3.8.75 | 894 | 894 |
| 35+ FX-20261212T020612Z-1-001 | 46 | 46 |
| 4 | 708 | 708 |
| 490+ FX-20261212T020359Z-1-001 | 25 | 25 |
| 5 | 385 | 385 |
| 50+ Shadow Character VFX-20261212T020607Z-1-001 | 352 | 157 |
| 500+ VFX Action 2-20261212T020354Z-1-001 | 1410 | 0 |
| 6 | 414 | 414 |
| 70+ FX Buff, Aura,...-001 | 756 | 0 |
| 700+ VFX-20261212T020346Z-1-001 | 756 | 0 |
| FX-20261212T020227Z-1-001 | 2 | 0 |
| Library | 1 | 1 |

| Tag | Items |
|---|---|
| Arrow | 115 |
| Assassin | 144 |
| Buff | 423 |
| Build Up | 18 |
| Electric | 210 |
| Explosion | 1531 |
| Falling Ice | 175 |
| Fire Wing Divine | 9 |
| Flame | 613 |
| Forces | 214 |
| Frame | 234 |
| Grave | 50 |
| Horizontal | 493 |
| Rare | 317 |
| Spin | 163 |
| Summon | 469 |
| Sword | 410 |
| Thorn | 142 |
| Thunder | 39 |
| Thrusting | 198 |
| Upgrade | 73 |
| Vertical | 425 |
| Vortex | 212 |
| Wave | 171 |
| Wind | 115 |

## How to continue

1. `npx vite preview --port 4173` (needed only for rendering).
2. Render what is missing (resumable, skips done folders):
   All packs now live in `C:/Users/imglo/Downloads/VFXs` (the folder to open in the app).
   `python tools/fx_batch_render.py --root "C:/Users/imglo/Downloads/VFXs/4000+ FX/4000+ FX" --workers 3`
   `python tools/fx_batch_render.py --root "C:/Users/imglo/Downloads/VFXs/260+ VFX/260+ VFX" --name vfx260 --workers 2 --batch 8`
   `python tools/fx_batch_render.py --root "C:/Users/imglo/Downloads/VFXs" --name vfxs --workers 3 --batch 10 --exclude "4000+ FX" "260+ VFX"`
   (4000+ FX was moved into VFXs on 2026-12-12; render of 4000+ is complete).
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
- `1000+ FX Buff,UI...-20261212T020339Z-1-001/1000+ FX Buff,UI___/1000+ FX Buff,UI/1000+ FX Buff,UI.._/SPINE/MORE/貂蝉技能002`: no thumbnails
- `1000+ FX Buff,UI...-20261212T020339Z-1-001/1000+ FX Buff,UI___/1000+ FX Buff,UI/1000+ FX Buff,UI.._/SPINE/MORE/锦帆贼_skill1`: no thumbnails
- `1000+ FX Buff,UI...-20261212T020339Z-1-001/1000+ FX Buff,UI___/1000+ FX Buff,UI/1000+ FX Buff,UI.._/SPINE/UI/shandianzi1`: no thumbnails
- `1000+ UI FX-20261212T020336Z-1-001/1000+ UI FX/1000+ UI FX/1000+ UI FX/spine/effect_gongsheng`: no thumbnails
- `1000+ UI FX-20261212T020336Z-1-001/1000+ UI FX/1000+ UI FX/1000+ UI FX/spine/effect_heidong`: no thumbnails
- `1000+ UI FX-20261212T020336Z-1-001/1000+ UI FX/1000+ UI FX/1000+ UI FX/spine/effect_jianglitexiao`: no thumbnails
- `1000+ UI FX-20261212T020336Z-1-001/1000+ UI FX/1000+ UI FX/1000+ UI FX/spine/effect_liehuoquan_1`: no thumbnails
- `1000+ UI FX-20261212T020336Z-1-001/1000+ UI FX/1000+ UI FX/1000+ UI FX/spine/effect_zhuijiguanghuan`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/01三国志/10001`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/01三国志/10002`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/01三国志/10003`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/01三国志/10004`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/01三国志/10005`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/01三国志/10006`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/01三国志/10100`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/01三国志/10100/weapon_1`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/01三国志/10101`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/01三国志/10101/weapon_1`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/01三国志/10200`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/01三国志/10200/weapon_1`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/01三国志/10201`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/01三国志/10201/weapon_1`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/01三国志/10300`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/01三国志/10400`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/02三国志/900800`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/02三国志/bingling/90020`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/02三国志/bingling/90030`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/02三国志/bingling/90040`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/02三国志/bingling/90050`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/02三国志/bingling/90060`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/02三国志/bingling/90070`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/02三国志/bingling/90080`: no thumbnails
- `200+ Character VFX-20261212T020517Z-1-001/200+ Character VFX/200+ Character VFX/200+ Character VFX/02三国志/bingling/90090`: no thumbnails
- `490+ FX-20261212T020359Z-1-001/490+ FX/490+ FX/490+ FX/SPINE/120 MYNVZD E50000`: no thumbnails
- `490+ FX-20261212T020359Z-1-001/490+ FX/490+ FX/490+ FX/SPINE/121 MYNVZD E50001`: no thumbnails
- `490+ FX-20261212T020359Z-1-001/490+ FX/490+ FX/490+ FX/SPINE/122 MYNVZD E50002`: no thumbnails
- `490+ FX-20261212T020359Z-1-001/490+ FX/490+ FX/490+ FX/SPINE/123 MYNVZD E50003`: no thumbnails
- `490+ FX-20261212T020359Z-1-001/490+ FX/490+ FX/490+ FX/SPINE/124 MYNVZD E50004`: no thumbnails
- `490+ FX-20261212T020359Z-1-001/490+ FX/490+ FX/490+ FX/SPINE/125 MYNVZD E50005`: no thumbnails
- `490+ FX-20261212T020359Z-1-001/490+ FX/490+ FX/490+ FX/SPINE/126 MYNVZD E50006`: no thumbnails
- `490+ FX-20261212T020359Z-1-001/490+ FX/490+ FX/490+ FX/SPINE/127 MYNVZD E50007`: no thumbnails
- `490+ FX-20261212T020359Z-1-001/490+ FX/490+ FX/490+ FX/SPINE/128 MYNVZD E50008`: no thumbnails
- `490+ FX-20261212T020359Z-1-001/490+ FX/490+ FX/490+ FX/SPINE/129 MYNVZD E50009`: no thumbnails
- `490+ FX-20261212T020359Z-1-001/490+ FX/490+ FX/490+ FX/SPINE/130 MYNVZD E50010`: no thumbnails
- `490+ FX-20261212T020359Z-1-001/490+ FX/490+ FX/490+ FX/SPINE/131 MYNVZD E50011`: no thumbnails
- `490+ FX-20261212T020359Z-1-001/490+ FX/490+ FX/490+ FX/SPINE/132 MYNVZD E50012`: no thumbnails
