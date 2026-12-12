# VFX sorting progress (8 gameplay categories)

Sorting follows `fx_sort/vfx_taxonomy.json`: the 8 categories are tag folders in the app, each FX gets one tag (merged
subcategories, see `tag_groups` in `fx_sort/vfx_sort_config.json`). This replaces
the old 25 tags. FX are sorted **by looking at the rendered thumbnails**, not by file names. Files are never moved
(virtual library): results are in `fx_sort/decisions_v2.json`, `fx_sort/vfx_index.db` and, after `apply`, as tags in
each library's `_library/library.json`. FX that cannot be identified stay in `_Unsorted` (no category).

## Status

- Rendered FX: **11042**.
- Reviewed: **4901 / 11042**; with a category: **4844** (4709 converted from the old 25-tag decisions, 135 sorted visually); 57 unclear (_Unsorted).
- Written to library.json: 0 FX (last: never).

| Category | FX |
|---|---|
| 1 Melee & Slash | 564 |
| 2 Projectiles & Beams | 524 |
| 3 Impacts & Explosions | 1566 |
| 4 Magic & AOE | 1019 |
| 5 Buffs, Debuffs & Status | 640 |
| 6 Movement & Action | 4 |
| 7 Environment & Ambient | 8 |
| 8 UI, Loot & Feedback | 519 |

| Folder / tag | FX |
|---|---|
| Melee & Slash / Slash | 512 |
| Melee & Slash / Thrust | 52 |
| Projectiles & Beams / Arrow & Bullet | 110 |
| Projectiles & Beams / Beam & Lightning | 128 |
| Projectiles & Beams / Bolt & Orb | 14 |
| Projectiles & Beams / Charge | 12 |
| Projectiles & Beams / Projectiles & Beams | 260 |
| Impacts & Explosions / Explosion | 1389 |
| Impacts & Explosions / Hit & Spark | 39 |
| Impacts & Explosions / Shockwave & Crack | 138 |
| Magic & AOE / Area & Barrage | 8 |
| Magic & AOE / Magic & AOE | 285 |
| Magic & AOE / Magic Circle | 425 |
| Magic & AOE / Pillar | 301 |
| Buffs, Debuffs & Status / Buff & Heal | 414 |
| Buffs, Debuffs & Status / Debuff & Curse | 58 |
| Buffs, Debuffs & Status / Shield | 168 |
| Movement & Action / Spawn & Transform | 4 |
| Environment & Ambient / Magical Ambient | 2 |
| Environment & Ambient / Weather & Nature | 6 |
| UI, Loot & Feedback / Indicator | 154 |
| UI, Loot & Feedback / Level Up | 73 |
| UI, Loot & Feedback / Loot & Reward | 286 |
| UI, Loot & Feedback / Notification | 3 |
| UI, Loot & Feedback / Sparkle | 3 |

| Pack | FX | Reviewed |
|---|---|---|
| 1 | 853 | 791 |
| 2 | 767 | 543 |
| 3 | 617 | 428 |
| 4 | 708 | 419 |
| 5 | 385 | 217 |
| 6 | 414 | 268 |
| Library | 1 | 1 |
| VFXs/1000+ FX Buff,UI...-20261212T020339Z-1-001 | 862 | 660 |
| VFXs/1000+ UI FX-20261212T020336Z-1-001 | 1413 | 772 |
| VFXs/200+ Character VFX-20261212T020517Z-1-001 | 781 | 0 |
| VFXs/35+ FX-20261212T020612Z-1-001 | 46 | 42 |
| VFXs/490+ FX-20261212T020359Z-1-001 | 25 | 16 |
| VFXs/50+ Shadow Character VFX-20261212T020607Z-1-001 | 352 | 26 |
| VFXs/500+ VFX Action 2-20261212T020354Z-1-001 | 1410 | 0 |
| VFXs/70+ FX Buff, Aura,...-001 | 756 | 0 |
| VFXs/700+ VFX-20261212T020346Z-1-001 | 756 | 0 |
| VFXs/FX-20261212T020227Z-1-001 | 2 | 0 |
| vfx260 | 894 | 718 |

## How to continue

1. Render missing thumbnails (needs `npx vite preview --port 4173`), resumable:
   `python tools/fx_batch_render.py --root "C:/Users/imglo/Downloads/VFXs" --name vfxs --workers 3 --batch 10 --exclude "4000+ FX" "260+ VFX"`
   About 1000 folders cannot be rendered: Spine 3.6 binary `.skel` / `.spine` project files only.
2. Loop: `python tools/vfx_sort.py next` -> look at the sheet -> `python tools/vfx_sort.py decide <sheet> "1:3.Explosion+fire" "2:8.ChestLoot" "3:-"`
   (category id, optional `.Subcategory`, optional `+element`; `-` = unclear).
3. `python tools/vfx_sort.py apply` (the app must not be editing tags at that moment; press Rescan in the app afterwards).
4. `python tools/vfx_sort.py progress` refreshes this file. `explain <id>` / `search --cat 3 --tag fire` query the index.

## Categories (what to look for in the thumbnail)

- 1 Melee & Slash: blade arcs, weapon trails, punches, claws. 2 Projectiles & Beams: things that fly from A to B,
  bolts, orbs, arrows, beams, horizontal streaks, charge-ups. 3 Impacts & Explosions: hits, sparks, explosions,
  shockwaves, cracks. 4 Magic & AOE: magic circles, pillars of light, zones, spikes from the ground, strikes from the sky.
- 5 Buffs, Debuffs & Status: auras, shields, heal, buff icons around a character, curses. 6 Movement & Action: dash,
  jump/land dust, teleport, spawn. 7 Environment & Ambient: fire places, weather, fog, water, portals, decor loops.
  8 UI, Loot & Feedback: level up, chests, coins, gems, cards, sparkles, HUD rings, indicators, banners.
- Characters, buildings and plain UI art are not VFX: `-`.
