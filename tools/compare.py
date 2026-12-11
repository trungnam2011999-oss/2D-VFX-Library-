"""Side-by-side + diff of a board render and an app screenshot.
Usage: python tools/compare.py <Board> <app_png>  ->  design/compare/<Board>.png  (board | app | diff)
Prints the share of pixels that differ by more than a small tolerance."""
import os, sys
from PIL import Image, ImageChops
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
name, app = sys.argv[1], sys.argv[2]
board = Image.open(os.path.join(ROOT, 'design', 'render', f'{name}.png')).convert('RGB')
shot = Image.open(app if os.path.isabs(app) else os.path.join(ROOT, app)).convert('RGB').resize(board.size)
diff = ImageChops.difference(board, shot).convert('L')
mask = diff.point(lambda v: 255 if v > 24 else 0)
share = sum(1 for v in mask.get_flattened_data() if v) / (board.size[0] * board.size[1])
heat = Image.composite(Image.new('RGB', board.size, (255, 0, 80)), board.point(lambda v: v // 3), mask)
w, h = board.size
out = Image.new('RGB', (w * 3, h))
out.paste(board, (0, 0)); out.paste(shot, (w, 0)); out.paste(heat, (w * 2, 0))
d = os.path.join(ROOT, 'design', 'compare'); os.makedirs(d, exist_ok=True)
out.save(os.path.join(d, f'{name}.png'))
print(f'{name}: {share*100:.1f}% pixels differ -> design/compare/{name}.png')
# Optional zoomed crop: python tools/compare.py Board app.png x0,y0,x1,y1  -> design/compare/<Board>_crop.png
if len(sys.argv) > 3:
    x0, y0, x1, y1 = map(int, sys.argv[3].split(','))
    a, b = board.crop((x0, y0, x1, y1)), shot.crop((x0, y0, x1, y1))
    z = 2 if (x1 - x0) <= 500 else 1
    a = a.resize((a.width * z, a.height * z)); b = b.resize((b.width * z, b.height * z))
    c = Image.new('RGB', (a.width * 2 + 8, a.height), (255, 0, 80))
    c.paste(a, (0, 0)); c.paste(b, (a.width + 8, 0))
    c.save(os.path.join(d, f'{name}_crop.png'))
