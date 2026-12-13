# HANDOVER: FXStack redesign (read this first in a new chat)

Updated after every step. If you are a new Claude session: read this file, `CLAUDE.md`, and
`design/spec/FXStack_spec.md`, then continue at "Next step". Reply to the user in Vietnamese.

## The task (user, 2026-12-13)
"Điều chỉnh code lại cho phù hợp với design của tôi. Những phần code tính năng hiện tại của app
cũng đang rất tốt thế nên bạn đừng làm lỗi nó."
- Spec: `design/spec/FXStack_spec.md` (copy of the user's `C:\Users\imglo\Downloads\FXStack_spec.md`).
- Design source of truth: `design/spec/prototype-v2.html` (the user's latest prototype, artifact
  https://claude.ai/artifact/28TanfLXKUXsVNdZEJ4xRo, slug 0923ba24-a55a-42b3-9481-045a8095f502,
  version 1797163418-4708). Open it in a browser; `#library`, `#json`, `#seq`, `#split` (= VFX edit),
  `#empty`, `#boot` switch screens. Media in `design/spec/media/`.
- Keep ALL existing logic (scan, tags, library save, render queue, Import to Spine, packs).
  Only change the UI layer and add the new features. Never remove a feature without a new home for it.

## Rules (from the user, still in force)
- Reply in Vietnamese; app UI text in English.
- No installers. After each change give the changed file paths; user runs `Run-SpineStage-from-source.cmd`
  (or `Run-FXStack-in-browser.cmd`).
- Commit each finished step: `git -c user.name=Claude -c user.email=noreply@anthropic.com commit`,
  message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and
  `Claude-Session: https://claude.ai/code/session_01P9U6VUgRFqxGh4AjqTsdTK`. Do not push. Do not change git config.
- Never commit: package-lock.json, release/, fx_sort/*, pycache, render logs, design/prototype, design/redesign.
- Do not edit design/boards/Artboard-igoc.dc.html. Do not delete files outside the repo.
- Only stop processes you started. A vite preview on port 4173 (PID 24268) and a dev server on 3001
  belong to someone else: leave them. Use `npx vite preview --port 4180 --strictPort --bypass-lock`.
- Progress page: https://claude.ai/artifact/51tcbCoR1Ce5YnXsjCwHaQ (slug 20845cd7-572c-4311-a8f0-878c3ab168b1,
  source `progress-board/index.html`, last version 1797164962-512c). Add a row per finished phase.
- Never repeat the Spine licence name/email that appears in Spine CLI output.

## How to check a screen
1. `npx tsc --noEmit` and `npx vite build` clean.
2. Serve: `npx vite preview --port 4180 --strictPort --bypass-lock` (background).
3. Screenshot the app with a seeded library: scratchpad harness `apphar.py` (`open_seeded(p, theme, tab)`)
   seeds the browser private file system with 8 real FX from `D:\SPINE\Library\Pack_01` + the tag file +
   2 generated PNG sequences. If the scratchpad is gone, the same code is in `tools/shot*.py` style:
   write files to OPFS with `navigator.storage.getDirectory()` and store the root handle in IndexedDB
   `spinestage_library_roots_v1` / store `roots` / `{kind:'vfx', handle}`. URL `?tab=library` or `?tab=spine`.
4. Screenshot the prototype (`file:///D:/SPINE/2D-VFX-Library-/design/spec/prototype-v2.html#library`,
   element `#pscale`, viewport 1712x900) and compare side by side.

## Plan (4 phases, commit each)
1. **Header + Library** (spec §1, §5, §11, §14 labels, §15 Settings Performance)
   - Header: centred tabs "JSON Preview" | "Library"; right: Packs (n), Rescan, theme, Settings.
     Header is in `src/App.tsx` (~line 1378). Library-specific buttons today are portalled into
     `statusSlot` by `src/library/LibraryView.tsx` (~line 2077) inside `AnimationLibraryApp.tsx`'s 48px
     sub-bar (VFX | Animation sub-tabs, Connected, Library root, Rescan, Packs, Link Explorer, X).
     Plan: move Packs + Rescan into the App header (portal slot in header), drop the sub-bar;
     keep VFX/Animation switch + Link Explorer + forget-library reachable (e.g. breadcrumb "Library ▾" menu).
     "New Window" / "Export All" / "…" in the JSON header must keep a home (Settings menu / JSON toolbar "Render…").
   - Sidebar: Folders | Tags seg; Folders = tree + "PNG sequences" filter row; Tags list only in Tags tab;
     footer "Thumbnails 92%" + "N FX chưa có thumbnail · Render".
   - Path bar: breadcrumb, Group by tag | Grid, preview mode Live/On hover/Off, Date added sort, grid size.
   - Search box moved into the grid area (40px, Ctrl+F). Hide groups with no match; "No FX match “…”".
   - Grid 6 cols, JSON + PNG seq cards together (SEQ badge).
   - Preview pane 360px: name + mono path, stage with chips, Pause/Restart/Loop/speed, BG bar with Image
     upload, Animation/Skin dropdowns, info grid, tags, "Edit VFX" + "Import to Spine", caption.
     Remove Open JSON Preview / Open in Split / Show in Explorer buttons from the pane (keep in context menu).
   - Import to Spine dialog seg labels: "Current Project" | "Choose Another Project".
2. **JSON Preview** (§6, §7): folder column toolbar (Show types, List/Tree, Import folder, Collapse/Expand,
   Hide), tree lists all files with JSON/IMG/SEQ badges, bottom "Render" panel with 2 queues,
   "Render settings" dialog (Thumbnail render / Seq render). Existing code: `src/components/FolderExplorerSidebar.tsx`,
   `src/library/RenderQueuePanel.tsx`, `src/components/BatchExportModal.tsx`, `src/vfxStudio/components/PreviewPanel.tsx`.
3. **VFX edit + PNG seq edit** (§8–§13): replace Split (`src/library/SplitScreen.tsx`) with VFX edit,
   effect on/off switches, Compare slider, Saved presets / Save preset / Apply to folder, VFX export dialog.
   Seq edit: `SeqPreviewPane.tsx`, `SeqEditor.tsx`.
4. **Boot + workspace + Importing bar** (§2–§4), Settings → Performance → Thumbnail previews.

## Status
- [x] Phase 1 (commit 2b6cbe1, 2026-12-13): header, Settings popover (`SettingsButton` in
  `src/components/Brand.tsx`, prefs in `src/settings.ts`: thumbnail preview mode Live/On hover/Off),
  Library sidebar/path bar/search/cards/preview pane, shared `src/components/BgBar.tsx` (BG bar with
  image upload), new styles in `src/fxui.css` (class prefix `fx2-`, tokens `--d-*` light/dark).
  Library sub-bar removed (`AnimationLibraryApp.tsx`); Packs/Rescan portalled into the header via `headerSlot`.
  Checked: tsc + build clean; screenshots light + dark of library, PNG sequences filter, search
  no-match, Settings, Tags tab, preview mode Off. NOT checked: Electron.
  Left for polish: Tags tab still old styling (works); PNG seq preview pane (SeqPreviewPane) not restyled
  (phase 3); "Edit VFX" opens the old Split screen until phase 3; "Thumbnails" meter counts stale
  thumbnails (the app has no count of skeletons without thumbnails).
- [x] Phase 2 — started. Done: JSON toolbar has "Render…" (opens the existing batch export modal);
  floating breadcrumb / BG bar / playback bar use `var(--d-surface)` so they are white in light mode.
  To do (in this order):
  1. DONE (3d1d051) folder column toolbar + Show popover + List/Tree + 48px rail when hidden.
  2. DONE (3d1d051) tree lists JSON/IMG/SEQ rows with badges (`folderRows`/`filterByTypes` in
     FolderExplorerSidebar.tsx); atlas/other files are no longer listed.
  3. DONE toolbar restyle + "Default: <pack>" pill + Skeleton picker (App.tsx).
  4. DONE (17a68d1) bottom Render panel: Thumbnail render | Seq render tabs, Start/Stop, Clear done,
     Render settings (opens the old BatchExportModal for now). Shown whenever a skeleton is open.
  5. DONE Render settings dialog (`src/components/RenderSettingsDialog.tsx`) + Seq jobs run in App.tsx
     (`seqJobs`, one at a time, `runBatchAnimationExport`, ZIP downloaded). Not done: thumbnail formats
     WebP / PNG still, "One ZIP for all", choosing an output folder, the "Render" link in the Library
     sidebar footer and "Render all" in Packs still use their old flows.
  Note: in the headless test the lrsc45 skeleton canvas stayed blank in JSON Preview (also before the
  redesign); check in the real app.
- [ ] Phase 3
- [ ] Phase 4

## Next step
Phases 1-4 DONE (phase 4: `src/components/BootScreen.tsx`, `src/components/ImportBar.tsx`, empty states).
Remaining gaps (polish, in order):
1. Importing: progress + Cancel + preview tree (folders/images before skeletons) DONE; JSON rows still appear at the end,
   no Add-pack progress group in the Library grid.
2. VFX "Save as new": card + NEW badge DONE (kept in localStorage until the card is clicked).
3. Thumbnail formats, "One ZIP for all", output folder: DONE (folder picker untested headless).
4. Packs dialog + card menu + Import to Spine DONE. Old-style leftovers: Tags tab, folder column "Open Root Folder" button, PreviewPanel inner controls (colours already themed by theme.css; duplicated Gradient heading fixed),
   Packs dialog, context menus.
5. Electron runtime check of everything above.

## Earlier commits on this branch (already done, keep working)
- 1275ea2 light/dark theme + FXStack branding (colour vars in `src/theme.css`, `src/brand.css`, `src/theme.ts`).
- 7b48c60 Import to Spine: note after B (delete old skeleton, rename copy).
- c701d99 Import to Spine: Import with unsaved Spine changes shakes the dialog, save line turns red.

## Prototype comparison (done 2026-12-13)
Compared with `design/spec/prototype-v2.html` (#library, #json, #split, #empty, #boot):
Library preview 360px default, thumbnail queue rows, VFX edit Color tab layout and the
Library setup card now follow the prototype. Kept on purpose: the boot screen follows the
spec text (3 steps + workspace cards), not the prototype's single bar; untagged PNG
sequences stay hidden in the grouped grid (old behaviour, there is a toggle).
Also matched afterwards: underlined Color / Optimize / Size / Export tabs and the yellow
"Edited" chip in both edit panels, icons on Overwrite / Save as New, Spine version
("3.8") on library card sublines.

## Dialogs vs prototype (2026-12-13)
- Add pack (spec 15): drop zone + Choose…, source summary, Pack name, Move / Copy (default) /
  Use it where it is, "Render missing thumbnails after adding" (packOps.countSkeletons returns
  missingDirs; App.renderMissingThumbs opens the pack in JSON Preview, queues those skeletons
  and auto-starts the thumbnail queue). New IPC: library:inspect-source, preload pathForFile.
  Verified in the browser with a mocked bridge; the real copy/move and drop path need Electron.
- Delete folder, Settings (theme cards), rename error: restyled. Logic unchanged.
- Library "No FX match" card; PNG seq Size tab (Canvas width/height, Scale slider, 25-200%
  buttons); Optimize "Result vs original" bars. Resample stays Smooth / Nearest (no Bilinear
  in the renderer). Optimize keeps its own controls (Auto-Trim, Clean frames scan) rather than
  the prototype's per-switch rows.
