# SpineStage Studio — working notes for Claude

Electron 35 + React 19 + Vite + Tailwind 4 + TypeScript. Branch: `feature/animation-library`.
Install with `npm install --legacy-peer-deps`. Do not commit the tracked `release/` folder.
UI text in the app is English. The user speaks Vietnamese: reply in Vietnamese.

## Goal
The app UI must match the design boards in `design/boards/*.dc.html` exactly (colours, fonts,
spacing, layout, states). The boards are the source of truth. Do NOT retype the layout from memory.

Boards: Main (library), MainFolders, MainSeq, SeqPreview (preview only + Edit button),
SeqEdit (preview left 400px, Edit panel right 420px, left sidebar collapsed to a 56px rail),
Rename (double-click rename, error state), Split, SplitCollapsed, DeleteFolder, Empty, JsonQueue.
`Artboard-igoc.dc.html` was edited by hand by the user: do not overwrite it.

## Definition of done for a screen (do all of it)
1. Build: `npm run build` (or `npx vite build`) and `npx tsc --noEmit` are clean.
2. Render the board: `python tools/render_design.py SeqEdit` -> `design/render/SeqEdit.png`.
   (Boards use `sc-for`/`sc-if` templating; the renderer expands them.)
3. Run the app: `npx vite preview --port 4173`, then `python tools/shot3.py` (seeds a library in the
   browser's private file system and saves `design/shots/lib*.png`).
4. View both PNGs side by side. Fix every visible difference (colour, font, size, spacing, order,
   hover/selected states). Repeat until they match. Content that is data (thumbnails) may differ.
5. Only then commit, build the Windows zip and tell the user. Report honestly what is verified and
   what is not (Electron on Windows is NOT verified by the headless browser).

Fonts (Outfit, JetBrains Mono, Plus Jakarta Sans) are bundled via @fontsource in `src/main.tsx`.

## Status (what exists)
Library: folder/tag column with rail mode, tag colours, quick tag bar, folder ops, Explorer bridge
(Electron preload `electron/preload.cjs`), PNG sequences with tags, rename in place (items are
label-only, stored in `_library/library.json` as `labels`), resizable/collapsible panes,
Preview -> Edit flow (`SeqPreviewPane`, `SeqEditor`), Split as bottom drawer, hover effects
(`src/library/library.css`), shared 12 fps ticker for PNG seq cards.

## Known gaps vs the boards (next work, in this order)
1. Edit panel body is still the old `src/vfxStudio/components/PreviewPanel.tsx`: needs the 4 tabs
   Color / Optimize / Size / Export and the "Edited" chip (see SeqEdit board).
2. Split is a bottom drawer; the board shows a full Split screen (and SplitCollapsed).
3. "Open in Split" button in the seq preview header; "Needs re-render" badge and "Re-render thumbnail".
4. Convert boards to components with a script instead of retyping, then pixel-diff each screen.
5. Windows/Electron runtime is untested: run the built app and check fonts, preload IPC, drag/drop.

## Build the Windows zip
`npx electron-builder --win zip --x64 -c.directories.output=<outdir>`
Commit messages end with the Co-Authored-By / Claude-Session lines requested by the session.
