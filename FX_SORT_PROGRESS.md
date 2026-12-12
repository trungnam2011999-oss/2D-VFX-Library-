# FX sorting progress (4000+ FX)

Goal: render every thumbnail in `C:\Users\imglo\Downloads\VFXs\4000+ FX\4000+ FX` (and the other VFXs packs), look at each FX and assign the
user's tags. FX that cannot be identified are skipped (no tag). Tags are written to
`4000+ FX\4000+ FX\_library\library.json` (open the library at that folder). Files are not moved.

## Status

- Rendered: **6242** animations from 4375 skeleton folders (render errors: 15 folders).
- Sorted: **6222 / 6242** (4585 tagged, 1637 skipped as unclear).
- Written to library.json: 4585 items (last: 2026-12-12 10:07).
- Sheets built: 300 (last: `sheet_0300.json`).

| Pack | Animations | Sorted |
|---|---|---|
| 1 | 853 | 853 |
| 1000+ FX Buff,UI...-20261212T020339Z-1-001 | 862 | 862 |
| 1000+ UI FX-20261212T020336Z-1-001 | 741 | 721 |
| 2 | 767 | 767 |
| 3 | 617 | 617 |
| 3.8.75 | 894 | 894 |
| 4 | 708 | 708 |
| 5 | 385 | 385 |
| 6 | 414 | 414 |
| Library | 1 | 1 |

| Tag | Items |
|---|---|
| Arrow | 111 |
| Assassin | 138 |
| Buff | 356 |
| Build Up | 15 |
| Electric | 190 |
| Explosion | 1424 |
| Falling Ice | 160 |
| Fire Wing Divine | 8 |
| Flame | 576 |
| Forces | 177 |
| Frame | 203 |
| Grave | 41 |
| Horizontal | 468 |
| Rare | 266 |
| Spin | 147 |
| Summon | 421 |
| Sword | 382 |
| Thorn | 125 |
| Thunder | 35 |
| Thrusting | 186 |
| Upgrade | 50 |
| Vertical | 376 |
| Vortex | 182 |
| Wave | 164 |
| Wind | 104 |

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
- `6/FX_liyuanfang_Critical`: no thumbnails
- `6/FX_mengpo_Active_A_Damaged`: no thumbnails
- `6/FX_wangzhaojun_Attack_A`: no thumbnails
- `6/FX_yangjian_Active_A`: no thumbnails
