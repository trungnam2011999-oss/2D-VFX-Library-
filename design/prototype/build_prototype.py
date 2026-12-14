"""Builds design/prototype/index.html (a clickable FXStack prototype) from design/redesign/index.html.

The prototype reuses the design page's styles, icons and screen mock-ups, shows one screen at a time
at 1440x900 scaled to the window, and wires the buttons to move between screens and open dialogs.
It does not touch the app's source code. Run: python design/prototype/build_prototype.py
"""
import os, re

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', 'redesign', 'index.html')
OUT = os.path.join(HERE, 'index.html')
s = open(SRC, encoding='utf-8').read()

head = s[:s.index('<body>')]
head = re.sub(r'<title>.*?</title>', '<title>FXStack – prototype</title>', head)
head = re.sub(r'<meta name="claude:search" content="[^"]*">',
              '<meta name="claude:search" content="Bản mô phỏng bấm được của ứng dụng FXStack: thư viện VFX, JSON Preview, xem và sửa PNG sequence, Split, '
              'các hộp thoại Import to Spine, Add pack, Packs, đổi tên, xóa, cùng bộ icon và chế độ sáng tối. Giống một prototype giao diện ứng dụng desktop.">', head)
defs_start = s.index('<svg width="0" height="0"')
defs = s[defs_start:s.index('</svg>', defs_start) + 6]
script = s[s.index('<script>', s.index('</main>')) + 8:s.rindex('</script>')]
script = script.rstrip()
assert script.endswith('}'), 'design script must be one { } block'
script = script[:-1]  # reopen the block: the prototype code below shares its helpers

PROTO_CSS = open(os.path.join(HERE, 'proto.css'), encoding='utf-8').read()
PROTO_BODY = open(os.path.join(HERE, 'proto_body.html'), encoding='utf-8').read()
PROTO_JS = open(os.path.join(HERE, 'proto.js'), encoding='utf-8').read()

head = head.replace('</style>', PROTO_CSS + '\n</style>', 1)
html = (head + '<body class="proto-body">\n' + defs + '\n' + PROTO_BODY + '\n<script>\n' + script + '\n' + PROTO_JS + '\n}\n</script>\n</body>\n</html>\n')
open(OUT, 'w', encoding='utf-8', newline='\n').write(html)
print('wrote', OUT, len(html) // 1024, 'KB')
