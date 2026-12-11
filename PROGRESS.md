# PROGRESS — matching the app UI to `design/boards/`

Work log of the overnight run (2026-12-11). Newest screen at the bottom.
How to reproduce the comparison images:

```
npx vite build && npx vite preview --port 4173      # in another shell
python tools/render_design.py <Board>                # -> design/render/<Board>.png
python tools/shots.py <Screen>                       # -> design/shots/<Screen>.png
python tools/compare.py <Board> design/shots/<Screen>.png [x0,y0,x1,y1]
                                                     # -> design/compare/<Board>.png (board | app | diff)
                                                     #    and <Board>_crop.png (zoomed side by side)
```
`design/render`, `design/shots`, `design/compare` are generated and git-ignored: run the commands above to see them.

## Tool fixes (decided without asking)
- `tools/render_design.py` removed the board's `<helmet>` (with `body{margin:0}` and the Google Fonts link), so
  every board render had an 8px white margin and fallback fonts. It now keeps the helmet styles, sets
  `margin:0` and embeds the same @fontsource woff2 files the app bundles. Earlier comparisons were off by 8px.
- New `tools/shots.py` (named app states, one fresh seeded page per screen) and `tools/compare.py`
  (side by side + diff heat map + zoomed crop).

## Global decisions
- Boards use `line-height: normal`; Tailwind preflight sets 1.5. The library root and the app header now use
  `line-height: normal`, otherwise every row was 2–4px taller than the board.
- Board header is 56px + 1px border (content-box) = 57px, sub-tab bar 48 + 1 = 49px. App matched.
- Splitter restyled to the board: 8px wide, 2px line, 6×32 grip in the middle, 22px round collapse button at
  top 14px (it used to be a 20×40 pill in the middle).

## 1. SeqEdit — DONE
- Edit panel = header (`Edit` · name · `Edited` chip · close) + tabs **Color / Optimize / Size / Export** +
  footer Overwrite / Save as New, exactly as the board.
- Implementation decision: the image-processing logic stays in `PreviewPanel.tsx` (no logic rewritten). It got a
  `toolsOnly` mode with `toolTab`; the old header, stage, transport and VFX-Studio-only "Tags/Notes" block are
  hidden in that mode. The processed live canvas is **portaled into the preview pane on the left**, so the left
  preview shows the edited result (tint, remap, flips…) while the board's own transport (Pause / Loop / 1x ▾ /
  progress bar / BG swatches) drives it (play, fps×speed, loop, seek, background colour).
- `Edited` chip = PreviewPanel's existing `hasEdits` (colour, size, trim, flips, frame ops…).
- New board-style slider variant (`StudioSlider variant="board"`), restyled Gradient Remap (ON chip, Pick/Invert,
  Lum/Alpha/R/G/B, preset chips, 18px ramp with 10×22 handles; the stop editor row appears only after clicking
  a stop, because the board shows the ramp alone). Tint swatches are the board's 7 colours.
- Optimize / Size / Export have no board of their own: they use the same vocabulary (13px bold titles,
  segmented controls, 32px buttons, #171B24 cards). All old functions kept (auto-trim, pivot, flips, reverse,
  ÷2 frames, alpha cleanup, scale %, W/H + lock, resample, ÷4, PoT, separate canvas, Atlas Pack, Black Video, PNG Zip).
- A splitter between Preview and Edit (board has one); Edit width is draggable 360–600, its button closes Edit.
- "Card size" is hidden while Edit is open (board SeqEdit has none); it uses the board slider look otherwise.
- Comparison: `design/compare/SeqEdit.png`, `SeqEdit_crop.png`, `SeqEdit_tabs.png`.
  Header, tab bar, presets row, Change Color row, swatches, sliders, footer line up to the pixel.
- Still different (and why):
  - Content/data: board shows fire_loop_#### with tags Hit/Skill; the seeded test library has `burst`/`glow`
    circles with empty tags. The gradient presets list has 8 entries in the app (Void, Crimson exist in the code).
  - The library|preview splitter shows `>` in the app; the board shows `<` in the edit state. Kept the
    app's consistent rule (the chevron points the way the pane would move).

## 2. Split + SplitCollapsed — DONE
- New full screen `src/library/SplitScreen.tsx` replaces the old bottom drawer: breadcrumb bar (Back to library ·
  VFX / folder / file · Split chip · `…/folder · N items`), left column 220px, centre preview with BG bar,
  floating transport, the board's "Custom background color" popover (`ColorPopover.tsx`: SV square, hue,
  HEX, opacity, recent colours, Apply/Reset), "Images folder" strip 218px (Hide, All/Sequence/Singles chips,
  132px cards with SEQ badge and ▸ loop) and the collapsed 44px bar (counts + mini thumbs, click or drag up to reopen).
- Left column: a spine asset shows **Animations (n)** with durations + **SKINS** chips (clicking plays it in the
  centre through `LibraryPreview` in a new stage-only mode); a PNG sequence opened with "Open in Split" shows
  **Images (n)** of its folder (decision: the board only shows the spine case).
- Edit panel `variant="split"`: 48px header `Edit · Tools · Edited` + undo / redo / history / Reset (wired to
  PreviewPanel's existing history), sequence card, tabs, footer with icons and `Backup: .vfx_backup/ · Auto ON`.
- Optimize tab rebuilt to the SplitCollapsed board (used in both Edit panels): trim button, custom checkbox
  Center Pivot, Flip H / Flip V / Reverse / ÷2 Frames, Alpha Edge dropdown, **Clean frames** (new: scans
  duplicate-of-previous and fully transparent frames at 128px; clicking a chip removes those frames from the
  timeline, undoable, nothing is written until Overwrite) and **Result vs original** (dimensions, frames, file size
  estimate, VRAM). File sizes are read from disk when the scan has no `sizeBytes`.
- "Open in Split" button in the sequence preview now works (opens the sequence's folder).
- Comparison: `design/compare/Split.png`, `Split_crop.png`, `SplitCollapsed.png`, `SplitCollapsed_crop.png`
  (SplitCollapsed: 6.1% pixels differ, nearly all data: circle art, names, counts).
- Still different (and why):
  - App header keeps its "New Window" button; the Split board shows an empty slot there. Kept: removing a working
    button only on one screen looked wrong; easy to hide if wanted.
  - The spine-asset Split (animations list playing a real spine file) is NOT verified: the seeded browser test
    library has no spine files, only PNG sequences.
  - Sequence art is drawn by PreviewPanel's fit-to-stage zoom (bigger than the board's 210px art).

## Git push
`git push` hangs waiting for Git Credential Manager (a GitHub login window). Per the rules no password/token was
entered, so commits are **local only**; run `git push origin feature/animation-library` after logging in.

## 3. "Open in Split", "Needs re-render", "Re-render thumbnail" — DONE
- "Open in Split" (sequence preview header) opens the Split screen on the sequence's folder (done in step 2).
- Stale detection after every scan: a spine thumbnail is stale when the skeleton file's `lastModified` is newer
  than the `sourceModified` saved in `_thumbs/meta.json` (same rule the Render Queue already used).
  Cards show the board's amber "Needs re-render" badge (top-left); the status bar shows
  `N thumbnails · N folders · <amber>K need re-render</amber>` like the board (it used to say "x sequences").
- Context menu "Re-render thumbnail" (spine cards, after "Assign tag" as in the board): asks for write permission,
  renders with the existing `renderThumbnailWebM` + `saveThumbnail`, then rescans. A yellow dot marks stale items.
- `tools/shots.py` seeds fake spine assets (recorded WebM thumbnails, one stale) and board-like tags.
- Verified in the headless browser: badge + amber count. NOT verified: an actual re-render (needs a real spine
  file + atlas; the seed only has a dummy `{}` skeleton).

## 4a. Main — DONE
- Shot reproduces the board state: Tag mode, Hit + Skill ticked, "Selected" filter, Fire_Hit selected, context menu
  opened inside the Hit group (`design/shots/Main.png`, `Main_nomenu.png`; compare `design/compare/Main.png`, 9.3%).
- Fixed: pane edges are plain 1px lines like the board (splitter grip/button appear on hover; the full grip
  splitter stays on the sequence preview/edit boards); toolbar 56+1 / tag bar 52+1 heights; tag chips no longer
  push the All/Selected switch off-screen; spine preview pane: pause icon, `1x ▾` chip, BG hex chip after the
  swatches, Animation/Skin shown as `hit_big ▾`, zoom hint moved to a tooltip.
- Bug fixed: "Remove from this tag" never appeared (no element carried `data-tag-id`); now shown when the menu is
  opened from a tag group, as in the board.
- Still different: the board's "Tag color · Skill" popover is an illustrated state (opened by clicking a tag square,
  not shot); spine preview shows "Original spine file not found" because the seed skeleton is a dummy; the import
  hint text is the browser fallback text (Electron shows its own).

## 4b. MainFolders — DONE
- Folders column rebuilt to the board: folder count on the active tab, "Search folders…" + dashed **New** button,
  green **Explorer sync** strip, 32px tree rows with chevron + folder icon (orange when selected), menu-target row
  highlight, footer note. Compare: `design/compare/MainFolders.png` / `_crop.png` (sidebar now aligned).
- New folder / rename use the board's inline row (orange border, ✓ / ✕ buttons). Decision: this replaces
  `window.prompt`, which Electron does not support (the old "New subfolder…" did nothing in the desktop app).
- Folder menu: icons, order Reveal / Rename F2 / New subfolder / **Copy path** (new: absolute path when the Explorer
  path is linked, else relative) / Rescan / Delete… Del. F2 and Delete keys work on the selected folder.
- Explorer sync (decision): there is no file watcher, so the library rescans when the app window gets focus again
  (at most every 3 s) and the strip shows "N new" items found by that rescan ("up to date" otherwise); click = rescan.
- Still different: root row shows "All" in the browser test (OPFS root has no name; Electron shows the real folder
  name); tag groups / counts are seed data.

## 4c. SeqPreview (+ MainSeq) — DONE
- Shot reproduces the board: Tag mode, Hit + Skill, a PNG seq tagged Hit (tagged through the real context menu),
  selected. Compare `design/compare/SeqPreview.png` / `_crop.png`: preview pane within 1–2 px of the board.
- Fixed: sequence preview pane is 460 px like the board (own saved width, the spine preview keeps 440);
  tags block / notice spacing (10/7/3 px) and notice colours.
- **Decision on MainSeq**: the MainSeq board is the older layout (Color/Optimize/Size/Export tabs inside the preview
  pane). It conflicts with the newer SeqPreview + SeqEdit boards (CLAUDE.md: "SeqPreview (preview only + Edit
  button)"), so the app follows SeqPreview/SeqEdit and MainSeq is compared through them; its shared parts (header,
  PNG SEQ chip, Open in Split, transport, BG bar, tags) match.
- Still different: when the selected card is far right in a row, the row scrolls it into view (board shows row
  unscrolled); data (circle art vs fire art, names).

## 4d. Rename — DONE
- Board rule "double-click a name to rename" now works in all three places: tag list row (was missing),
  tag section header (only had the pencil button, and ignored errors), card title (already worked).
  All use `CardTitle`: orange field + glow, Enter saves, Esc cancels, empty / duplicate names keep the field open
  with a red outline and "Name already exists". Tag rows / headers show the reason under the field without moving
  the row. Removed the browser focus outline that drew a grey ring over the orange/red border.
- Comparison: `design/compare/Rename_states.png` (row 1 board, then tag row, section header, card error).
  `design/shots/Rename_tag.png`, `Rename_section.png`, `Rename.png`.
- Not built (decision): the board's "Rename in place" help box is a note for the designer, not app UI.
- Duplicate rule (unchanged logic): item names must be unique inside the same folder; tag names globally.

## 4e. DeleteFolder — DONE
- Dialog rebuilt to the board: red trash tile, `Delete folder "Ice"?` (Outfit 18), mono path, Recycle Bin text,
  3 stat cards (Thumbnail / Spine files · PNG seq / Subfolders, computed from the scanned library), orange checkbox
  "Remove tags assigned to these N items from the library" (new, on by default: also drops their custom labels),
  Cancel / Move to Recycle Bin (36px). Esc / click outside cancel.
- Comparison: board `design/render/DeleteFolder.png` vs app `design/shots/DeleteFolder.png` (dialog crop) and
  `DeleteFolder_full.png`. Layout, sizes and colours match.
- Differences (environment, not UI): the browser test has no Recycle Bin, so it says "deleted permanently" /
  "Delete permanently" (the desktop app with a linked Explorer path shows the board text); the OPFS root has no
  name so the path reads `/Ice`. "Subfolders" counts sub-folders that contain library items (the scan does not
  keep empty folders).

## 4f. Empty — DONE
- Connect screen rebuilt to the board: 64px orange folder tile, "Choose your VFX root folder" (Outfit 26),
  `_thumbs` / `_library/library.json` text, **Choose folder…** + **Reconnect <saved path>**, the 3 step cards
  (Mark in JSON Preview / Render Queue / Rescan library) and the write-access note. The old separate
  "Reconnect folder" screen is merged into it (decision: Reconnect only shows when a saved folder needs permission
  again, so a first start shows only "Choose folder…").
- Comparison: `design/compare/Empty.png` (board left, app centre crop right; shot `design/shots/Empty.png`,
  taken with no seeded library). Matches; the app crop is 1–3 px lower because the pane is taller than the board.

## 4g. JsonQueue (JSON Preview tab) — PARTLY DONE
- Done and verified (`design/compare/JsonQueue.png`, `_crop.png`): header right side is now
  New Window · Export All (orange, dark text) · "···" (Windows download menu), so the tabs sit where the board puts
  them; toolbar is 48+1 px with **Open Folder**, **Open Files**, amber `Default: <folder> ×` chip, `Skeleton
  <file> ▾` selector (always shown when a skeleton is open), mono stats `Spine x · n anims · n bones · n slots`
  and the Inspector button. All old functions kept (Recent menu stays as a toolbar button: decision, the board
  moves Recent into the sidebar, not done).
- NOT done / not verified: the Folders sidebar (board: skeleton rows with thumbnails + version, RECENT list), the
  Skins / Animations column with render checkboxes and status dots, the floating viewer transport and the
  bottom Render Queue panel. Reason: these need a real Spine skeleton + atlas to render and check, and the repo has
  no sample spine file; the headless test can only show the empty state. Rewriting them blind risked breaking the
  JSON Preview / render queue logic the rules say to keep.

## Windows build
- `npx electron-builder --win zip --x64 -c.directories.output=out` → **`D:\SPINE\2D-VFX-Library-\out\SpineStage Studio-1.0.0-win.zip`**
  (117.5 MB, built 2026-12-11). `out/` added to `.gitignore`.
- Smoke test: `out\win-unpacked\SpineStage Studio.exe` started, stayed running 8 s (4 processes), window title
  "SpineStage Studio — JSON Preview & VFX Sequence", then I closed it. Nothing was clicked: fonts, preload IPC
  (Explorer bridge, Recycle Bin), folder picking and drag/drop inside Electron are still NOT verified.

## Summary of what is verified
- Verified in headless Chromium (vite preview + seeded private file system): every screen listed above, by
  board-vs-app screenshots in `design/compare/`. tsc and vite build clean after every step.
- Not verified: Electron runtime behaviour, real Spine skeleton rendering (spine Split, Re-render thumbnail, JSON
  Preview body), real Explorer/Recycle Bin paths.
- Git: 11 local commits on `feature/animation-library`, **not pushed** (push waits for a GitHub login in Git
  Credential Manager; no credentials were entered). Run `git push origin feature/animation-library`.

## Real Spine file tests (2026-12-11)
- Sample: `D:\SOURCE\SPINE TEMPLATE FX\Arrow_FX\lrsc6` (Spine 3.8.75, 1 animation) copied to `design/samples/lrsc6/`
  (git-ignored; the original is never touched). The template folder only has 3.8 files; no 4.1 sample yet.
- `tools/real_test.py` copies the sample into the private file system and opens it with a test-only hook
  (`?testRoot=VFX`, Electron `--test-root=VFX`), then checks: JSON Preview loads it and the effect is in view,
  Render Queue renders a thumbnail, the WebM really has frames, the library shows it, preview plays the original,
  Split lists the animations, "Needs re-render" appears after the skeleton changes, "Re-render thumbnail" clears it.
- `python tools/real_test.py --electron` runs the same against the built exe (`out-test/win-unpacked`) through the
  DevTools port, with a separate `--user-data-dir` profile so the user's own app data is never touched.
- Result: **11/11 in the browser, 11/11 in Electron.** Fonts render correctly in Electron.
- Bugs found and fixed by these tests:
  1. **Thumbnails were empty videos** (110 bytes, black cards) although marked "Rendered": the recorder's tracks
     were stopped before it flushed, and the VP9 encoder sometimes yields no frames for the first short clip.
     Fix: stop tracks after `onstop`, fall back to VP8 when the result is empty, and treat < 1 KB as an error.
  2. JSON Preview opened VFX off-screen (fitted to the setup pose): the first loop now fits the union of the poses
     played (stops as soon as the user pans / zooms / presses Fit).
  3. The thumbnail context menu stayed open over the Split screen.
- Build with these fixes: `out-test\SpineStage Studio-1.0.0-win.zip` (`out\` was locked by a running copy of the app).

## JsonQueue body (2026-12-11, after the real-file tests)
Done, checked against `design/render/JsonQueue.png` with the real `lrsc6` sample (`design/shots/Real_queue_done.png`,
diff 7.3%, the rest is data: effect art, animation count, recent folder names).
- Left column: "Folders" header + collapse, "Search skeletons…", 32px folder rows / 34px skeleton rows with 22px thumb
  and version, RECENT list at the bottom (opens the recent folder). Skeletons-only is now the default (remembered).
  Decisions: the board header has only the collapse button; kept as small icons next to it (so no feature is lost):
  show all files, list/thumbnail view, new folder, expand/collapse all. Favorites section only shows once a folder is
  starred. The footer buttons (Set Default Folder, Open Root Folder) were removed: both are in the toolbar.
- Middle column: Skins chips, Animations with board checkbox, duration and status dot (Rendered/Stale/None read from
  `_thumbs/meta.json` for the current skin), "Select all"/"Clear all", legend. Filter box only when > 8 animations.
  Transition Mix moved to the Inspector.
- Stage: breadcrumb (file / skin / animation), BG group (Dark, Slate, Light, Green | Transparent, custom colour, hex),
  floating transport (slider, frame step, play, restart, fps menu, Loop, 0.5x/1x/2x, Fit, zoom %). Default BG is Dark.
  The old stage toolbar (split, BG image, debug overlays, camera frame, flip, setup pose, zoom, snapshot) opens from
  the sliders icon in the BG group. Speeds 0.25x/1.5x are no longer offered (board shows 3).
- Render Queue: bottom panel (Hide/Show, count, target `…/<folder>/_thumbs`, ETA, Clear, Render all / Stop), rows with
  the rendered WebM, progress bar with real %, status, size, remove; per-row Render on hover. Appears when an
  animation is ticked.
- `tools/real_test.py` updated: 13/13 pass in the browser.

## Library: no hidden cards when panes are resized, column control (user request, 2026-12-11)
- Toolbar and tag bar wrap instead of overflowing under the preview pane (search, Group by tag/Grid, columns, Card size
  used to spill over the right pane when the side panes were wide).
- New column control: Auto (as many as fit at the card size), 1, 2, 3, 4, 5 columns, max 5, remembered. Under 860 px
  it is a compact "Cols ▾" menu. A fixed count sizes the cards to fill the width; Auto keeps the card size and only
  shrinks when one card does not fit. Card size slider only in Auto.
- Collapsed tag rows show exactly one full row (no card cut at the right edge any more; the board drew a cut 4th
  card, the user asked for nothing to be covered); "View all" only when there are more cards than columns.
- Side panes can no longer squeeze the library column under 300 px (limits follow the window width).
- Found while testing: on some runs the first thumbnail recording of a page was empty (0/110 bytes) even with the
  VP8 retry. The recorder now waits for its start event, frames are pushed with requestFrame(), and an empty result is
  retried up to 3 times; the error message now says why (size, frames, chunks, track state). real_test 13/13 x3.

## Library preview size + Edit tools button (user request)
- Preview stage (Spine and PNG seq) is 420 px tall by default (was 270 / ~220) and resizable with a grip under it:
  drag, double-click to reset, arrow keys. Height is shared by both previews and remembered; capped to the window.
- The "Edit tools (Color, Optimize, Size, Export)" notice is now a button that opens the Edit panel; the Edit button
  in the seq preview header was removed (the panel closes with its own ✕). Verified by a drag test in Playwright.

## JSON Preview: queue every animation of a folder (user request)
- Right-click a folder in the Folders column → "Queue all animations" (shows how many skeletons): every animation of
  every skeleton in that folder and its subfolders goes into the Render Queue. Also on a skeleton row (all of its
  animations). Skin: the one on stage for the open skeleton, else the first named skin (same rule as the stage).
- Animation names/lengths are read from the JSON without loading each skeleton on the stage (binary .skel: through
  the runtime), cached per skeleton; no duplicates when run twice; a status line reports the result; ETA uses the
  real lengths. Hint added under the animation legend.
- `tools/queue_all_test.py` (4 real skeletons from Arrow_FX copied to design/samples/multi): 12/12 queued, no
  duplicates on a second click, 12/12 rendered.

## Fix: Queue all animations on a big folder (user report, folder of 500 skeletons)
- Reproduced with the user's folder (500 skeletons, 15 530 files): the app stopped at 54/500 with React error #185
  ("Maximum update depth exceeded"): the read loop set the status line for every skeleton without yielding.
  Now it yields to the browser and updates the status at most every 200 ms. Result: 857/857 animations from 500
  skeletons in ~1-2 s (counted against the JSON files), UI re-render 24-33 ms with 857 rows.
- Render Queue reads `_thumbs/meta.json` once per skeleton instead of once per animation; the per-row skeleton-count
  check is computed once.
- Folder loaded without write access (drag & drop / file input): items show "Queued" (was "File not loaded") and
  Render all explains that the folder must be opened with Open Folder.
- `tools/queue_all_test.py --src <folder> --limit N`: 20 skeletons of the user's folder, 33/33 queued and rendered.

## Split images: bottom drawer instead of a separate screen (user request)
- "Split images" (thumbnail context menu) and the seq preview's "Folder images" button no longer open the full Split
  screen. They show the thumbnail folder's images in an "Images folder" drawer under the library: Hide/Show, folder
  label, All / Sequence / Singles filters, close ✕, a scrolling strip of image cards. Clicking a card opens it in the
  preview pane on the right (Edit tools work as usual). The drawer takes its own space in the layout, so it covers no
  card (the old drawer was an overlay). The Split / SplitCollapsed boards are no longer used for this flow;
  `SplitScreen.tsx` is kept in the repo but not mounted.
- real_test: 15/15 (drawer opens, lists 2 image groups of lrsc6, click opens the preview).

## Show all seq (user request)
- Library toolbar: "Show all seq" toggle (remembered, default off). On: every PNG sequence and single image of the
  folders is in the library. Off: only the tagged ones, shown in their tag section together with the spine thumbnails;
  untagged sequences/images are hidden. Tag counts, folder tree, tab count and footer ("N images (M hidden)") follow it.
- The scan now keeps single images too, but leaves out spine texture parts: the `images` folder of a spine export
  (spine folder = has `_thumbs`, a `.atlas` or a `.skel`) and the atlas page files named in `.atlas`.
  User folder `4000+ FX\1`: ~1150 sequences/images from 4225 files instead of ~13 900 PNGs; lrsc2 shows only the
  `baoyan` sequence (its 40 texture parts and lrsc2.png are skipped).
- tools/show_all_test.py: 9/9. tools/shots.py turns Show all on (the boards draw the sequences).

## Thumbnail framing, Explorer, multi-select, Move to Library, tag bar, tag menu, drag to tag (user requests)
- Framing: the renderer measures the pixels that are visibly drawn (on the thumbnail background) over the animation,
  two passes (skeleton bounds, then zoomed on the first result), and frames that box + 24px each side, longest side
  499px, max 2x enlargement. Cards scale the video to fit (contain) instead of showing small videos at their own size.
  tools/framing_test.py on 20 skeletons of the user's folder (33 animations): 28/33 within 4..40px on every side and
  centred (old renders: borders up to ~250px, off-centre); the rest have a faint glow at the visibility threshold.
  Existing thumbnails change only when re-rendered (selection bar › Re-render, or right-click › Re-render thumbnail).
- Open in Explorer (thumbnail menu): a new Explorer window with the thumbnail's folder selected
  (`explorer.exe /select,"<path>"` via the new `native:reveal-new` IPC). Not verified on Windows (it opens a window).
- Multi-select: tick box on every card (hover; always visible while selecting), Ctrl-click, Shift-click range,
  Select all (Ctrl+A), Esc clears. Selection bar: N selected, Select all, Clear, Assign tag (add/remove for all),
  Re-render (spine items), Move to Library.
- Move to Library: <root>/Library/<first tag>/ (Untagged without a tag). Spine thumbnail = whole skeleton folder
  (all animations + _thumbs); a sequence gets its own folder Library/<tag>/<name>/; a single image goes into the tag
  folder (` (2)` on a name clash). Confirm dialog with destinations, animations that come along and skipped items.
  Tags/labels follow (sequence ids are recomputed with the scan's own grouping on the destination folder).
- Tag bar above the grid shows only the tags ticked in the left Tag list (x unticks on both sides); empty: one
  "Pick tags on the left" chip. Left tag right-click menu: Rename, Change color, Show only this tag, Select its items,
  Move its items to Library, Delete tag (asks first; the section delete icon asks too).
- Drag a thumbnail onto a tag of the left list to add the tag (ticked cards go together; dragging over the Tag tab
  opens the list).
- tools/select_move_test.py 20/20; show_all_test 9/9; real_test 15/15; queue_all PASS.
- Tag tab: Select all next to Clear all (ticks every tag, or the ones matching the tag search). Tag bar keeps the TAG
  label and its buttons on one row while the chips wrap. select_move_test 22/22.

## Re-render overwrites the original thumbnail file (user request)
- saveThumbnail writes into the file meta.json already points to for that animation + skin (any older naming), and
  removes the previous file if the name ever differs: no second copy is left in `_thumbs`. Used by Re-render, bulk
  Re-render and the Render Queue.
- real_test 16/16: new check renames the thumbnail to an old-style name first; after Re-render `_thumbs` holds only
  that file + meta.json. The same check fails on the previous code (a second .webm was added).
- Saving a thumbnail also deletes the .webm files of that `_thumbs` folder that meta.json does not use (left over by
  older renders). real_test adds a leftover file before Re-render and checks it is gone (16/16).
- User folder `4000+ FX\4000+ FX` (on request): `1\Library` moved next to the packs as `Library\` (lrsc1 in
  Library\Untagged), empty `1\Library` removed, `_library\library.json` created at that level from pack 1's tags
  (25 tags, no tagged items yet). Open the library at `4000+ FX\4000+ FX` so Move to Library uses that Library folder.
  No unused .webm files were found in the user's folders (235 webm, all referenced).
