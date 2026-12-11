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
