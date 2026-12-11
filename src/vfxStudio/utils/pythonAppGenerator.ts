import { ExeBuildConfig } from '../types/vfx';

export function sanitizeExeName(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned.length > 0 ? cleaned : 'VFXSequenceStudio';
}

export function generatePythonSource(config: ExeBuildConfig): string {
  const safeName = sanitizeExeName(config.appName);
  const pyBackdrop = config.defaultBackdrop;
  const pyColumns = config.defaultColumns;
  const pyFps = Math.max(1, Math.min(120, config.defaultFps));
  const onefileFlag = config.bundleMode === 'onefile' ? '"--onefile"' : '"--onedir"';
  const consoleFlag = config.hideConsole ? '"--windowed"' : '"--console"';

  return `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
${safeName} — Windows VFX PNG Sequence Studio (3-Column Workstation, Optimized for 1,000+ files)
- Fusion dark workstation theme with strictly scoped QSS (zero lost styles on Windows .exe)
- Left Sidebar: Library (All Sequences / Favorites) + Folders list (+ New, Drag & Drop targets)
- Center Explorer: Lazy viewport-only thumbnails (QThreadPool + bounded LRU cache) + Hover Preview
- Right Preview & Tools: 5 Backdrops (Checker/White/Black/Gray/Green), Grid, Alpha,
  Tint/Multiply/Screen color adjustments, Resize, and Live Folder Streaming.
Build .exe: double-click BUILD_EXE.bat or click 'Build .exe' inside the app.
Dependencies: PySide6, Pillow
"""

import gc
import json
import math
import os
import re
import shutil
import subprocess
import sys
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

from PIL import Image, ImageChops, ImageEnhance
from PySide6.QtCore import (
    QMimeData,
    QObject,
    QPoint,
    QPointF,
    QRect,
    QRunnable,
    QSize,
    Qt,
    QThreadPool,
    QTimer,
    QUrl,
    QFileSystemWatcher,
    Signal,
)
from PySide6.QtGui import (
    QAction,
    QBrush,
    QColor,
    QDrag,
    QImage,
    QImageReader,
    QKeySequence,
    QLinearGradient,
    QPainter,
    QPen,
    QPixmap,
    QPolygonF,
    QShortcut,
)
from PySide6.QtWidgets import (
    QApplication,
    QCheckBox,
    QColorDialog,
    QComboBox,
    QDialog,
    QDialogButtonBox,
    QFileDialog,
    QFrame,
    QGridLayout,
    QHBoxLayout,
    QInputDialog,
    QLabel,
    QLineEdit,
    QMainWindow,
    QMenu,
    QMessageBox,
    QPushButton,
    QRadioButton,
    QScrollArea,
    QSizePolicy,
    QSlider,
    QSpinBox,
    QSplitter,
    QVBoxLayout,
    QWidget,
)

APP_NAME = "${safeName}"
DEFAULT_FPS = ${pyFps}
DEFAULT_COLUMNS = ${pyColumns}
DEFAULT_BACKDROP = "${pyBackdrop}"
IMAGE_EXTS = {".png", ".webp", ".jpg", ".jpeg"}
INTERNAL_MIME = "application/x-vfx-sequence-payload"

# Strict RAM limits so folders with 1,000+ VFX stay fast and never crash
MAX_THUMB_CACHE = 220
MAX_PREVIEW_FRAMES_IN_RAM = 60

# Keeps multiple independent MainWindow instances alive for 2-Window drag & drop
OPEN_WINDOWS: List["MainWindow"] = []
CONFIG_PATH = Path.home() / f".{APP_NAME.lower()}_config.json"
MAX_RECENT_FOLDERS = 10


def load_app_config() -> dict:
    try:
        if CONFIG_PATH.exists():
            data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                recents = data.get("recent_folders")
                if not isinstance(recents, list):
                    recents = []
                recents = [str(p) for p in recents if isinstance(p, str) and p.strip()]
                default_folder = data.get("default_folder")
                if not isinstance(default_folder, str):
                    default_folder = ""
                return {"default_folder": default_folder, "recent_folders": recents[:MAX_RECENT_FOLDERS]}
    except Exception:
        pass
    return {"default_folder": "", "recent_folders": []}


def save_app_config(cfg: dict) -> None:
    try:
        payload = {
            "default_folder": str(cfg.get("default_folder") or ""),
            "recent_folders": [str(p) for p in (cfg.get("recent_folders") or []) if isinstance(p, str) and p.strip()][:MAX_RECENT_FOLDERS],
        }
        CONFIG_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass


# Strictly scoped Qt Style Sheet (uses #ObjectName selectors so parent containers NEVER override child buttons)
APP_QSS = """
QMainWindow, QDialog {
    background-color: #0D0F13;
    color: #E6EAF2;
    font-family: "Segoe UI", "Inter", sans-serif;
    font-size: 12px;
}

QWidget {
    color: #E6EAF2;
    font-family: "Segoe UI", "Inter", sans-serif;
}

QLabel {
    background: transparent;
    border: none;
}

/* Containers */
#TopBar {
    background-color: #101217;
    border-bottom: 1px solid #1F242E;
}
#BottomBar {
    background-color: #101217;
    border-top: 1px solid #1F242E;
}
#Sidebar {
    background-color: #101217;
    border-right: 1px solid #1F242E;
}
#ExplorerScroll, #ExplorerContainer {
    background-color: #0D0F13;
    border: none;
}
#RightPanel {
    background-color: #101217;
    border-left: 1px solid #1F242E;
}
#PreviewHeader {
    background-color: #101217;
    border-bottom: 1px solid #1F242E;
}
#TransBox {
    background-color: #101217;
    border-top: 1px solid #1F242E;
    border-bottom: 1px solid #1F242E;
}
#ToolsBar {
    background-color: #101217;
    border-bottom: 1px solid #1F242E;
}
#ToolsScroll, #ToolsInner {
    background-color: #101217;
    border: none;
}
#SidebarScroll, #SidebarFoldersWidget {
    background-color: transparent;
    border: none;
}

/* Brand */
#BrandBadge {
    background-color: #3B82F6;
    color: #FFFFFF;
    border-radius: 6px;
    font-weight: 700;
    font-size: 13px;
}
#BrandTitle {
    color: #F3F6FC;
    font-size: 14px;
    font-weight: 700;
}
#MutedMeta {
    color: #7E8799;
    font-size: 11px;
}
#SectionCaption {
    color: #6B7280;
    font-size: 11px;
    font-weight: 600;
}
#Hairline {
    background-color: #1F242E;
    max-height: 1px;
    min-height: 1px;
    border: none;
}

/* Buttons */
QPushButton {
    background-color: #161A22;
    color: #D8DFEC;
    border: 1px solid #252B37;
    border-radius: 6px;
    padding: 5px 10px;
    font-size: 12px;
    font-weight: 500;
}
QPushButton:hover {
    background-color: #1D222D;
    border-color: #343C4D;
    color: #FFFFFF;
}
QPushButton:pressed {
    background-color: #252B37;
}
QPushButton:checked {
    background-color: #1D3557;
    color: #93C5FD;
    border-color: #3B82F6;
}
QPushButton:disabled {
    opacity: 0.45;
    color: #555D6E;
}

QPushButton#PrimaryBtn {
    background-color: #3B82F6;
    color: #FFFFFF;
    border: 1px solid #3B82F6;
    border-radius: 6px;
    padding: 5px 12px;
    font-size: 12px;
    font-weight: 600;
}
QPushButton#PrimaryBtn:hover {
    background-color: #2563EB;
    border-color: #2563EB;
}
QPushButton#PrimaryBtn:pressed {
    background-color: #1D4ED8;
}

QPushButton#DangerBtn {
    background-color: #161A22;
    color: #F87171;
    border: 1px solid #3F2227;
}
QPushButton#DangerBtn:hover {
    background-color: #3B1A1E;
    border-color: #EF4444;
    color: #FCA5A5;
}

QPushButton#GhostBtn {
    background-color: transparent;
    border: none;
    color: #8B95A7;
    padding: 3px 6px;
    font-size: 11px;
    font-weight: 500;
}
QPushButton#GhostBtn:hover {
    color: #FFFFFF;
    background-color: #161A22;
}

/* Segmented Control Containers */
#SegGroup {
    background-color: #14171F;
    border: 1px solid #232834;
    border-radius: 6px;
}
QPushButton#SegBtn {
    background-color: transparent;
    border: none;
    border-radius: 4px;
    color: #7E8799;
    padding: 4px 9px;
    font-size: 11px;
    font-weight: 500;
}
QPushButton#SegBtn:hover {
    color: #E6EAF2;
}
QPushButton#SegBtn[active="true"] {
    background-color: #252B37;
    color: #F3F6FC;
    font-weight: 600;
}

/* Sidebar Navigation Rows */
QFrame#SidebarRow {
    background-color: transparent;
    border: 1px solid transparent;
    border-radius: 6px;
}
QFrame#SidebarRow:hover {
    background-color: #161A22;
}
QFrame#SidebarRow[active="true"] {
    background-color: #1D222D;
    border: 1px solid #2A3242;
}
QFrame#SidebarRow[dragOver="true"] {
    background-color: #1D3557;
    border: 1px solid #3B82F6;
}

/* Thumbnail Cards */
QFrame#ThumbCard {
    background-color: #14171F;
    border: 1px solid #222733;
    border-radius: 8px;
}
QFrame#ThumbCard:hover {
    background-color: #171B24;
    border: 1px solid #343C4E;
}
QFrame#ThumbCard[selected="true"] {
    background-color: #161B26;
    border: 1.5px solid #3B82F6;
}
#ThumbFooter {
    background-color: transparent;
    border-top: 1px solid #1F242E;
}

/* Folder Drop Section */
QFrame#FolderDropSection {
    background-color: transparent;
    border: 1px solid transparent;
    border-radius: 10px;
}
QFrame#FolderDropSection[dragOver="true"] {
    background-color: rgba(29, 53, 87, 0.42);
    border: 1.5px dashed #3B82F6;
}

/* Inputs */
QLineEdit, QSpinBox, QComboBox {
    background-color: #14171F;
    color: #E6EAF2;
    border: 1px solid #252B37;
    border-radius: 6px;
    padding: 5px 9px;
    font-size: 12px;
    selection-background-color: #3B82F6;
    selection-color: #FFFFFF;
}
QLineEdit:focus, QSpinBox:focus, QComboBox:focus {
    border-color: #3B82F6;
}
QSpinBox::up-button, QSpinBox::down-button {
    background-color: #1B202C;
    border-left: 1px solid #252B37;
    width: 16px;
}
QSpinBox::up-button:hover, QSpinBox::down-button:hover {
    background-color: #262E3F;
}
QComboBox::drop-down {
    border: none;
    width: 20px;
}
QComboBox QAbstractItemView {
    background-color: #14171F;
    color: #E6EAF2;
    border: 1px solid #252B37;
    selection-background-color: #1D3557;
    selection-color: #FFFFFF;
    outline: none;
}

/* Checkboxes */
QCheckBox {
    spacing: 6px;
    color: #9BA3B4;
    font-size: 11px;
    background: transparent;
}
QCheckBox::indicator {
    width: 14px;
    height: 14px;
    border-radius: 3px;
    border: 1px solid #343C4D;
    background-color: #14171F;
}
QCheckBox::indicator:checked {
    background-color: #3B82F6;
    border-color: #3B82F6;
}

/* Sliders */
QSlider::groove:horizontal {
    height: 4px;
    background: #232834;
    border-radius: 2px;
}
QSlider::sub-page:horizontal {
    background: #3B82F6;
    border-radius: 2px;
}
QSlider::handle:horizontal {
    background: #F1F5F9;
    border: 1px solid #3B82F6;
    width: 10px;
    height: 14px;
    margin: -5px 0;
    border-radius: 2px;
}
QSlider::handle:horizontal:hover {
    background: #FFFFFF;
}

/* Splitter */
QSplitter::handle {
    background-color: #1F242E;
    width: 2px;
    height: 2px;
}
QSplitter::handle:hover {
    background-color: #3B82F6;
}

/* Modern Dark Scrollbars (clearly visible on dark studio panels) */
QScrollBar:vertical {
    background: #121620;
    width: 9px;
    margin: 2px 1px 2px 1px;
    border-radius: 4px;
}
QScrollBar::handle:vertical {
    background: #3A4458;
    min-height: 32px;
    border-radius: 4px;
}
QScrollBar::handle:vertical:hover {
    background: #526180;
}
QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical,
QScrollBar::add-page:vertical, QScrollBar::sub-page:vertical {
    background: none;
    height: 0px;
}
QScrollBar:horizontal {
    background: #121620;
    height: 9px;
    margin: 1px 2px 1px 2px;
    border-radius: 4px;
}
QScrollBar::handle:horizontal {
    background: #3A4458;
    min-width: 32px;
    border-radius: 4px;
}
QScrollBar::handle:horizontal:hover {
    background: #526180;
}
QScrollBar::add-line:horizontal, QScrollBar::sub-line:horizontal,
QScrollBar::add-page:horizontal, QScrollBar::sub-page:horizontal {
    background: none;
    width: 0px;
}

/* Menus & Radio Buttons */
QMenu {
    background-color: #14171F;
    color: #E6EAF2;
    border: 1px solid #252B37;
    padding: 4px;
}
QMenu::item {
    padding: 6px 14px;
    border-radius: 4px;
}
QMenu::item:selected {
    background-color: #1D3557;
    color: #FFFFFF;
}
QRadioButton {
    color: #D8DFEC;
    spacing: 6px;
}
"""


def repolish(widget: QWidget):
    widget.style().unpolish(widget)
    widget.style().polish(widget)
    widget.update()


def natural_key(text: str):
    return [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\\d+)", text)]


@dataclass
class ParsedFilename:
    stem: str
    separator: str
    frame_number: Optional[int]
    padding: int
    tail_suffix: str
    extension: str
    group_key: str
    base_display_name: str


def parse_sequence_filename(filename: str, fallback_folder: str = "sequence") -> ParsedFilename:
    p = Path(filename)
    raw_base = p.stem
    ext = p.suffix.lower() or ".png"

    m_digits = re.match(r"^(\\d+)$", raw_base)
    if m_digits:
        digits = m_digits.group(1)
        stem = fallback_folder or "sequence"
        return ParsedFilename(stem, "_", int(digits), len(digits), "", ext, f"{stem.lower()}||{ext}", stem)

    m_paren = re.match(r"^(.*?)(\\s*)\\((\\d+)\\)(.*)$", raw_base)
    if m_paren and m_paren.group(1).strip():
        stem = m_paren.group(1).rstrip()
        digits = m_paren.group(3)
        tail = m_paren.group(4) or ""
        disp = f"{stem}{tail}"
        return ParsedFilename(
            stem, "_", int(digits), len(digits), tail, ext, f"{stem.lower()}|{tail.lower()}|{ext}", disp
        )

    m_sep = re.match(r"^(.*)([._\\-\\s]+)(\\d+)$", raw_base)
    if m_sep and m_sep.group(1):
        stem, sep, digits = m_sep.group(1), m_sep.group(2), m_sep.group(3)
        return ParsedFilename(stem, sep, int(digits), len(digits), "", ext, f"{stem.lower()}||{ext}", stem)

    m_att = re.match(r"^(.*[^\\d])(\\d+)$", raw_base)
    if m_att and m_att.group(1):
        stem, digits = m_att.group(1), m_att.group(2)
        return ParsedFilename(stem, "", int(digits), len(digits), "", ext, f"{stem.lower()}||{ext}", stem)

    m_emb = re.match(r"^(.*?)([._\\-\\s]+)(\\d+)([._\\-\\s]+[a-zA-Z][a-zA-Z0-9._\\-\\s]*)$", raw_base)
    if m_emb and m_emb.group(1):
        stem, sep, digits, tail = m_emb.group(1), m_emb.group(2), m_emb.group(3), m_emb.group(4)
        disp = f"{stem}{tail}"
        return ParsedFilename(
            stem, sep, int(digits), len(digits), tail, ext, f"{stem.lower()}|{tail.lower()}|{ext}", disp
        )

    return ParsedFilename(raw_base, "_", None, 4, "", ext, f"{raw_base.lower()}||{ext}", raw_base)


def build_frame_filename(
    seq_name: str,
    idx: int,
    frame_number: Optional[int],
    separator: str,
    padding: int,
    tail_suffix: str,
    extension: str,
    total_frames: int,
) -> str:
    clean = seq_name.strip() or "sequence"
    ext = extension if extension.startswith(".") else f".{extension}"
    if total_frames == 1 and frame_number is None:
        return f"{clean}{ext}"
    num = frame_number if frame_number is not None else (idx + 1)
    pad = max(2, padding or 4)
    sep = separator or "_"
    if tail_suffix and clean.lower().endswith(tail_suffix.lower()):
        stem_part = clean[: len(clean) - len(tail_suffix)]
        eff_tail = tail_suffix
    else:
        stem_part = clean
        eff_tail = tail_suffix
    return f"{stem_part}{sep}{str(num).zfill(pad)}{eff_tail}{ext}"


@dataclass
class VfxSequence:
    seq_id: str
    name: str
    stem: str
    separator: str
    padding: int
    tail_suffix: str
    extension: str
    folder_path: Path
    group_name: str
    frame_paths: List[Path] = field(default_factory=list)
    frame_numbers: List[Optional[int]] = field(default_factory=list)


def split_files_into_sequences(folder_path: Path, group_name: str, file_paths: List[Path]) -> List[VfxSequence]:
    """Splits all image files inside ONE folder into distinct VfxSequence objects by filename & suffix."""
    valid = [p for p in file_paths if p.suffix.lower() in IMAGE_EXTS]
    if not valid:
        return []

    buckets: Dict[str, Tuple[ParsedFilename, List[Tuple[Path, ParsedFilename]]]] = {}
    for fp in valid:
        parsed = parse_sequence_filename(fp.name, folder_path.name)
        if parsed.group_key not in buckets:
            buckets[parsed.group_key] = (parsed, [])
        buckets[parsed.group_key][1].append((fp, parsed))

    name_counts: Dict[str, int] = {}
    for parsed, _ in buckets.values():
        k = parsed.base_display_name.lower()
        name_counts[k] = name_counts.get(k, 0) + 1

    sequences: List[VfxSequence] = []
    for parsed, items in buckets.values():
        items.sort(
            key=lambda pair: (
                0 if pair[1].frame_number is not None else 1,
                pair[1].frame_number if pair[1].frame_number is not None else 0,
                natural_key(pair[0].name),
            )
        )
        dup_ext = name_counts.get(parsed.base_display_name.lower(), 0) > 1
        seq_name = f"{parsed.base_display_name}{parsed.extension}" if dup_ext else parsed.base_display_name
        max_pad = max((it[1].padding for it in items), default=4) or 4
        seq_id = f"{folder_path.resolve()}::{seq_name.lower()}::{parsed.extension}"
        sequences.append(
            VfxSequence(
                seq_id=seq_id,
                name=seq_name,
                stem=parsed.stem,
                separator=parsed.separator,
                padding=max_pad,
                tail_suffix=parsed.tail_suffix,
                extension=parsed.extension,
                folder_path=folder_path,
                group_name=group_name,
                frame_paths=[it[0] for it in items],
                frame_numbers=[it[1].frame_number for it in items],
            )
        )

    sequences.sort(key=lambda s: natural_key(s.name))
    return sequences


def scan_root_folder(root_dir: Path) -> List[Tuple[Path, str, List[VfxSequence]]]:
    """Fast metadata-only scan of root_dir and subfolders. Reads ZERO image pixels during scan."""
    root_dir = root_dir.resolve()
    folders: List[Tuple[Path, str, List[VfxSequence]]] = []

    for current, dirs, files in os.walk(root_dir):
        dirs[:] = [d for d in dirs if d not in (".vfx_backup", ".thumbs", ".git", "node_modules")]
        dirs.sort(key=natural_key)
        curr_path = Path(current)
        rel = curr_path.relative_to(root_dir)
        group_name = root_dir.name if str(rel) == "." else " / ".join(rel.parts)
        img_paths = [curr_path / f for f in files if Path(f).suffix.lower() in IMAGE_EXTS]
        seqs = split_files_into_sequences(curr_path, group_name, img_paths)

        if str(rel) != "." or seqs or not dirs:
            folders.append((curr_path, group_name, seqs))

    return folders


def read_scaled_image(path: Path, max_w: int = 260, max_h: int = 190) -> Optional[QImage]:
    """Decodes PNG directly at thumbnail size via QImageReader so 4K textures never spike RAM."""
    reader = QImageReader(str(path))
    reader.setAutoTransform(True)
    orig_size = reader.size()
    if orig_size.isValid() and orig_size.width() > 0 and orig_size.height() > 0:
        scaled = orig_size.scaled(QSize(max_w, max_h), Qt.KeepAspectRatio)
        reader.setScaledSize(scaled)
    img = reader.read()
    return None if img.isNull() else img


def format_vram_estimate(width: int, height: int, frame_count: int) -> str:
    if width <= 0 or height <= 0 or frame_count <= 0:
        return "0 KB VRAM"
    total_bytes = width * height * 4 * frame_count
    if total_bytes < 1024 * 1024:
        return f"{max(1, round(total_bytes / 1024.0))} KB VRAM"
    return f"{total_bytes / (1024.0 * 1024.0):.2f} MB VRAM"


def compute_unified_trim_box(
    frame_paths: List[Path], keep_pivot_centered: bool = True
) -> Optional[Tuple[int, int, int, int, int, int]]:
    """
    Computes one unified non-transparent bounding box across ALL frames of a sequence
    so Spine attachments stay aligned without frame-to-frame jitter.
    Returns (left, top, right, bottom, orig_w, orig_h) or None.
    """
    if not frame_paths:
        return None
    orig_w = 0
    orig_h = 0
    min_x = 10**9
    min_y = 10**9
    max_x = -1
    max_y = -1

    for fp in frame_paths:
        try:
            with Image.open(fp) as im:
                rgba = im.convert("RGBA")
                if orig_w == 0:
                    orig_w, orig_h = rgba.size
                alpha_bbox = rgba.split()[3].getbbox()
                if alpha_bbox:
                    lx, ty, rx, by = alpha_bbox
                    min_x = min(min_x, lx)
                    min_y = min(min_y, ty)
                    max_x = max(max_x, rx)
                    max_y = max(max_y, by)
        except Exception:
            continue

    if orig_w <= 0 or orig_h <= 0 or max_x <= min_x or max_y <= min_y:
        return None

    # 2px safety bleed for bilinear filtering in Spine/Unity
    pad = 2
    min_x = max(0, min_x - pad)
    min_y = max(0, min_y - pad)
    max_x = min(orig_w, max_x + pad)
    max_y = min(orig_h, max_y + pad)

    if keep_pivot_centered:
        cx = orig_w / 2.0
        cy = orig_h / 2.0
        half_w = math.ceil(max(cx - min_x, max_x - cx))
        half_h = math.ceil(max(cy - min_y, max_y - cy))
        w = min(orig_w, max(2, half_w * 2))
        h = min(orig_h, max(2, half_h * 2))
        if w % 2 == 1 and w + 1 <= orig_w:
            w += 1
        if h % 2 == 1 and h + 1 <= orig_h:
            h += 1
        left = max(0, int(round(cx - w / 2.0)))
        top = max(0, int(round(cy - h / 2.0)))
        right = min(orig_w, left + w)
        bottom = min(orig_h, top + h)
    else:
        w = max_x - min_x
        h = max_y - min_y
        if w % 2 == 1:
            if max_x < orig_w:
                max_x += 1
            elif min_x > 0:
                min_x -= 1
        if h % 2 == 1:
            if max_y < orig_h:
                max_y += 1
            elif min_y > 0:
                min_y -= 1
        left, top, right, bottom = min_x, min_y, max_x, max_y

    return (left, top, right, bottom, orig_w, orig_h)


def build_sprite_sheet_image(frames: List[Image.Image]) -> Optional[Image.Image]:
    if not frames:
        return None
    fw, fh = frames[0].size
    count = len(frames)
    cols = max(1, math.ceil(math.sqrt(count)))
    rows = max(1, math.ceil(count / cols))
    sheet = Image.new("RGBA", (cols * fw, rows * fh), (0, 0, 0, 0))
    for i, fr in enumerate(frames):
        r = i // cols
        c = i % cols
        if fr.size != (fw, fh):
            fr = fr.resize((fw, fh), Image.Resampling.LANCZOS)
        sheet.paste(fr, (c * fw, r * fh))
    return sheet


VFX_GRADIENT_PRESETS: List[Tuple[str, List[Tuple[float, str]]]] = [
    ("Fire", [(0.0, "#1C0300"), (35.0, "#C2270A"), (72.0, "#F97316"), (100.0, "#FEF08A")]),
    ("Ice", [(0.0, "#041226"), (40.0, "#0284C7"), (78.0, "#38BDF8"), (100.0, "#E0F7FF")]),
    ("Poison", [(0.0, "#05190A"), (40.0, "#15803D"), (76.0, "#84CC16"), (100.0, "#ECFCCB")]),
    ("Arcane", [(0.0, "#15052E"), (42.0, "#7E22CE"), (78.0, "#E879F9"), (100.0, "#FDF4FF")]),
    ("Holy", [(0.0, "#2B1800"), (42.0, "#D97706"), (78.0, "#FDE047"), (100.0, "#FFFFFF")]),
    ("Void", [(0.0, "#05020A"), (42.0, "#312E81"), (78.0, "#6366F1"), (100.0, "#C7D2FE")]),
    ("Electric", [(0.0, "#061630"), (38.0, "#1D4ED8"), (75.0, "#22D3EE"), (100.0, "#F0FDFA")]),
]


def _hex_to_rgb_tuple(hex_color: str) -> Tuple[int, int, int]:
    qc = QColor(hex_color)
    if qc.isValid():
        return (qc.red(), qc.green(), qc.blue())
    return (255, 255, 255)


def sample_gradient_hex(stops: List[Tuple[float, str]], pos: float) -> str:
    if not stops:
        return "#FFFFFF"
    ordered = sorted(stops, key=lambda item: item[0])
    p = max(0.0, min(100.0, float(pos)))
    if p <= ordered[0][0]:
        return ordered[0][1]
    if p >= ordered[-1][0]:
        return ordered[-1][1]
    for i in range(len(ordered) - 1):
        p0, c0 = ordered[i]
        p1, c1 = ordered[i + 1]
        if p0 <= p <= p1:
            span = max(0.0001, p1 - p0)
            t = (p - p0) / span
            r0, g0, b0 = _hex_to_rgb_tuple(c0)
            r1, g1, b1 = _hex_to_rgb_tuple(c1)
            r = int(round(r0 + (r1 - r0) * t))
            g = int(round(g0 + (g1 - g0) * t))
            b = int(round(b0 + (b1 - b0) * t))
            return f"#{r:02X}{g:02X}{b:02X}"
    return ordered[-1][1]


def build_gradient_lut(stops: List[Tuple[float, str]]) -> Tuple[List[int], List[int], List[int]]:
    ordered = sorted(stops, key=lambda item: item[0])
    parsed = [(max(0.0, min(100.0, float(p))), _hex_to_rgb_tuple(c)) for p, c in ordered]
    if not parsed:
        ident = list(range(256))
        return ident, ident, ident
    lut_r: List[int] = [0] * 256
    lut_g: List[int] = [0] * 256
    lut_b: List[int] = [0] * 256
    seg = 0
    last_idx = len(parsed) - 1
    for i in range(256):
        pos = (i / 255.0) * 100.0
        while seg < last_idx - 1 and pos > parsed[seg + 1][0]:
            seg += 1
        p0, rgb0 = parsed[seg]
        p1, rgb1 = parsed[min(last_idx, seg + 1)]
        if pos <= p0 or p1 <= p0:
            r, g, b = rgb0
        elif pos >= p1:
            r, g, b = rgb1
        else:
            t = (pos - p0) / (p1 - p0)
            r = int(round(rgb0[0] + (rgb1[0] - rgb0[0]) * t))
            g = int(round(rgb0[1] + (rgb1[1] - rgb0[1]) * t))
            b = int(round(rgb0[2] + (rgb1[2] - rgb0[2]) * t))
        lut_r[i] = max(0, min(255, r))
        lut_g[i] = max(0, min(255, g))
        lut_b[i] = max(0, min(255, b))
    return lut_r, lut_g, lut_b


def apply_color_and_size(
    pil_img: Image.Image,
    hue_deg: int,
    sat_pct: int,
    bri_pct: int,
    tint_hex: str,
    tint_pct: int,
    tint_mode: str,
    target_w: int,
    target_h: int,
    pixelated: bool = False,
    trim_box: Optional[Tuple[int, int, int, int]] = None,
    flip_h: bool = False,
    flip_v: bool = False,
    grad_enabled: bool = False,
    grad_strength: int = 100,
    grad_stops: Optional[List[Tuple[float, str]]] = None,
) -> Image.Image:
    img = pil_img.convert("RGBA")
    if trim_box is not None:
        lx, ty, rx, by = trim_box
        lx = max(0, min(img.width - 1, lx))
        ty = max(0, min(img.height - 1, ty))
        rx = max(lx + 1, min(img.width, rx))
        by = max(ty + 1, min(img.height, by))
        img = img.crop((lx, ty, rx, by))

    if flip_h:
        img = img.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    if flip_v:
        img = img.transpose(Image.Transpose.FLIP_TOP_BOTTOM)

    use_grad = bool(grad_enabled and grad_strength > 0 and grad_stops and len(grad_stops) >= 2)
    if hue_deg != 0 or sat_pct != 100 or bri_pct != 100 or (tint_pct > 0 and tint_hex) or use_grad:
        r, g, b, a = img.split()
        rgb = Image.merge("RGB", (r, g, b))

        if hue_deg != 0:
            hsv = rgb.convert("HSV")
            h_ch, s_ch, v_ch = hsv.split()
            shift = int(round((hue_deg % 360) * 255.0 / 360.0))
            h_ch = h_ch.point(lambda p: (p + shift) % 256)
            rgb = Image.merge("HSV", (h_ch, s_ch, v_ch)).convert("RGB")

        if sat_pct != 100:
            rgb = ImageEnhance.Color(rgb).enhance(sat_pct / 100.0)
        if bri_pct != 100:
            rgb = ImageEnhance.Brightness(rgb).enhance(bri_pct / 100.0)

        if tint_pct > 0 and tint_hex:
            qc = QColor(tint_hex)
            if qc.isValid():
                overlay = Image.new("RGB", rgb.size, (qc.red(), qc.green(), qc.blue()))
                if tint_mode == "multiply":
                    blended = ImageChops.multiply(rgb, overlay)
                elif tint_mode == "screen":
                    blended = ImageChops.screen(rgb, overlay)
                else:
                    blended = overlay
                rgb = Image.blend(rgb, blended, min(1.0, max(0.0, tint_pct / 100.0)))

        if use_grad and grad_stops:
            lut_r, lut_g, lut_b = build_gradient_lut(grad_stops)
            gray = rgb.convert("L")
            mapped = Image.merge("RGB", (gray.point(lut_r), gray.point(lut_g), gray.point(lut_b)))
            mix = min(1.0, max(0.0, grad_strength / 100.0))
            rgb = mapped if mix >= 0.999 else Image.blend(rgb, mapped, mix)

        out = Image.merge("RGBA", (*rgb.split(), a))
    else:
        out = img

    if target_w > 0 and target_h > 0 and (target_w != out.width or target_h != out.height):
        resample = Image.Resampling.NEAREST if pixelated else Image.Resampling.LANCZOS
        out = out.resize((target_w, target_h), resample)
    return out


def pil_to_pixmap(pil_img: Image.Image) -> QPixmap:
    rgba = pil_img.convert("RGBA")
    data = rgba.tobytes("raw", "RGBA")
    qimg = QImage(data, rgba.width, rgba.height, rgba.width * 4, QImage.Format_RGBA8888)
    return QPixmap.fromImage(qimg.copy())


def make_checker_pixmap(tile_size: int = 10, c1: str = "#12151C", c2: str = "#1B202B") -> QPixmap:
    pm = QPixmap(tile_size * 2, tile_size * 2)
    painter = QPainter(pm)
    painter.fillRect(0, 0, tile_size * 2, tile_size * 2, QColor(c1))
    painter.fillRect(tile_size, 0, tile_size, tile_size, QColor(c2))
    painter.fillRect(0, tile_size, tile_size, tile_size, QColor(c2))
    painter.end()
    return pm


def tint_pixmap_for_onion(pm: QPixmap, color: QColor) -> QPixmap:
    """Fast hardware-friendly tint for Spine onion-skin ghosts (-1f orange / +1f cyan)."""
    out = QPixmap(pm.size())
    out.fill(Qt.transparent)
    p = QPainter(out)
    p.drawPixmap(0, 0, pm)
    p.setCompositionMode(QPainter.CompositionMode_SourceIn)
    p.fillRect(out.rect(), color)
    p.end()
    return out


class ThumbWorkerSignals(QObject):
    loaded = Signal(str, QImage)


class ThumbLoadRunnable(QRunnable):
    def __init__(self, cache_key: str, path: Path, signals: ThumbWorkerSignals):
        super().__init__()
        self.cache_key = cache_key
        self.path = path
        self.signals = signals

    def run(self):
        img = read_scaled_image(self.path, 260, 190)
        if img is not None:
            self.signals.loaded.emit(self.cache_key, img)


class HoverWorkerSignals(QObject):
    loaded = Signal(int, list)


class HoverLoadRunnable(QRunnable):
    """Decodes up to 8 hover frames off the UI thread so mouse hover & drag never stutter."""

    def __init__(self, token: int, paths: List[Path], signals: HoverWorkerSignals):
        super().__init__()
        self.token = token
        self.paths = paths
        self.signals = signals

    def run(self):
        imgs: List[QImage] = []
        for fp in self.paths:
            img = read_scaled_image(fp, 200, 150)
            if img is not None:
                imgs.append(img)
        if imgs:
            self.signals.loaded.emit(self.token, imgs)


class ThumbLruCache:
    """Bounded LRU thumbnail cache in QPixmap form — caps RAM strictly for 1,000+ VFX."""

    def __init__(self, max_items: int = MAX_THUMB_CACHE):
        self.max_items = max_items
        self._store: OrderedDict[str, QPixmap] = OrderedDict()

    def get(self, key: str) -> Optional[QPixmap]:
        pm = self._store.get(key)
        if pm is not None:
            self._store.move_to_end(key)
        return pm

    def put(self, key: str, pm: QPixmap):
        self._store[key] = pm
        self._store.move_to_end(key)
        while len(self._store) > self.max_items:
            self._store.popitem(last=False)

    def clear(self):
        self._store.clear()


class ConflictDialog(QDialog):
    """Prompts user to Rename, Overwrite, or Skip when an imported/moved sequence name already exists."""

    def __init__(
        self,
        parent: QWidget,
        seq_name: str,
        target_folder_name: str,
        existing_lower: set,
        suggested_name: str,
    ):
        super().__init__(parent)
        self.setWindowTitle("Sequence Name Conflict")
        self.setModal(True)
        self.resize(440, 230)
        self.existing_lower = existing_lower

        layout = QVBoxLayout(self)
        layout.setSpacing(10)

        msg = QLabel(
            f"Sequence <b>{seq_name}</b> already exists in folder <b>{target_folder_name}</b>.<br>"
            "Choose to rename before importing, overwrite existing frames, or skip:"
        )
        msg.setWordWrap(True)
        layout.addWidget(msg)

        self.rb_rename = QRadioButton("Rename sequence and import")
        self.rb_rename.setChecked(True)
        self.rb_overwrite = QRadioButton("Overwrite all existing frames")
        self.rb_skip = QRadioButton("Skip this sequence")
        layout.addWidget(self.rb_rename)
        layout.addWidget(self.rb_overwrite)
        layout.addWidget(self.rb_skip)

        self.name_edit = QLineEdit(suggested_name)
        layout.addWidget(self.name_edit)

        self.rb_rename.toggled.connect(lambda c: self.name_edit.setEnabled(c))

        buttons = QDialogButtonBox(QDialogButtonBox.Ok | QDialogButtonBox.Cancel)
        buttons.accepted.connect(self._validate_and_accept)
        buttons.rejected.connect(self.reject)
        layout.addWidget(buttons)

    def _validate_and_accept(self):
        if self.rb_rename.isChecked():
            candidate = self.name_edit.text().strip()
            if not candidate or re.search(r'[\\\\/:*?"<>|]', candidate):
                QMessageBox.warning(self, "Invalid Name", "Please enter a valid sequence name.")
                return
            if candidate.lower() in self.existing_lower:
                QMessageBox.warning(self, "Duplicate Name", f"The name '{candidate}' already exists in this folder.")
                return
        self.accept()

    def result_action(self) -> Tuple[str, str]:
        if self.rb_overwrite.isChecked():
            return ("overwrite", "")
        if self.rb_skip.isChecked():
            return ("skip", "")
        return ("rename", self.name_edit.text().strip())


def parse_internal_drag_payload(mime: QMimeData) -> Optional[dict]:
    if not mime.hasFormat(INTERNAL_MIME):
        return None
    raw = bytes(mime.data(INTERNAL_MIME)).decode("utf-8", errors="ignore").strip()
    if not raw:
        return None
    try:
        data = json.loads(raw)
        if isinstance(data, dict) and data.get("seq_id"):
            return data
    except Exception:
        return {"win_id": "", "seq_id": raw, "paths": []}
    return None


class SidebarNavRow(QFrame):
    """Clean left-sidebar row with icon, truncated label, right-aligned count, and zero-lag Drop support."""

    clicked = Signal()
    externalDropped = Signal(object, list)
    payloadDropped = Signal(object, dict, bool)

    def __init__(
        self,
        icon_char: str,
        label: str,
        count: int,
        folder_path: Optional[Path] = None,
        active: bool = False,
    ):
        super().__init__()
        self.folder_path = folder_path
        self._drag_over = False
        self.setObjectName("SidebarRow")
        self.setCursor(Qt.PointingHandCursor)
        self.setFixedHeight(30)
        if folder_path is not None:
            self.setAcceptDrops(True)

        hl = QHBoxLayout(self)
        hl.setContentsMargins(9, 0, 9, 0)
        hl.setSpacing(7)

        self.icon_lbl = QLabel(icon_char)
        self.icon_lbl.setFixedWidth(14)
        self.icon_lbl.setStyleSheet("color: #6B7280; font-size: 12px;")
        hl.addWidget(self.icon_lbl)

        self.name_lbl = QLabel(label)
        self.name_lbl.setSizePolicy(QSizePolicy.Ignored, QSizePolicy.Preferred)
        self.name_lbl.setToolTip(label)
        hl.addWidget(self.name_lbl, 1)

        self.count_lbl = QLabel(str(count))
        self.count_lbl.setStyleSheet("color: #6B7280; font-family: Consolas, monospace; font-size: 11px;")
        hl.addWidget(self.count_lbl)

        self.set_active(active)

    def set_count(self, count: int):
        self.count_lbl.setText(str(count))

    def set_active(self, active: bool):
        self.setProperty("active", "true" if active else "false")
        self.name_lbl.setStyleSheet(
            "color: #F3F6FC; font-size: 12px; font-weight: 600;"
            if active
            else "color: #9BA3B4; font-size: 12px; font-weight: 400;"
        )
        repolish(self)

    def mousePressEvent(self, event):
        if event.button() == Qt.LeftButton:
            self.clicked.emit()
        super().mousePressEvent(event)

    def dragEnterEvent(self, event):
        if self.folder_path is None:
            return
        mime = event.mimeData()
        if mime.hasFormat(INTERNAL_MIME) or mime.hasUrls():
            event.acceptProposedAction()
            if not self._drag_over:
                self._drag_over = True
                self.update()

    def dragLeaveEvent(self, event):
        if self._drag_over:
            self._drag_over = False
            self.update()

    def dropEvent(self, event):
        if self._drag_over:
            self._drag_over = False
            self.update()
        if self.folder_path is None:
            return
        mime = event.mimeData()
        payload = parse_internal_drag_payload(mime)
        if payload is not None:
            is_shift = bool(event.modifiers() & Qt.ShiftModifier)
            self.payloadDropped.emit(self.folder_path, payload, is_shift)
            event.acceptProposedAction()
            return
        if mime.hasUrls():
            paths = [Path(u.toLocalFile()) for u in mime.urls() if u.isLocalFile()]
            if paths:
                self.externalDropped.emit(self.folder_path, paths)
                event.acceptProposedAction()

    def paintEvent(self, event):
        super().paintEvent(event)
        if self._drag_over:
            p = QPainter(self)
            p.setRenderHint(QPainter.Antialiasing, True)
            p.fillRect(self.rect().adjusted(1, 1, -1, -1), QColor(29, 53, 87, 130))
            p.setPen(QPen(QColor("#3B82F6"), 1.5))
            p.drawRoundedRect(self.rect().adjusted(1, 1, -1, -1), 6, 6)
            p.end()


class ThumbImageBox(QWidget):
    """Viewport-lazy thumbnail with async non-blocking hover preview (zero UI thread freeze)."""

    def __init__(
        self,
        sequence: VfxSequence,
        cache: ThumbLruCache,
        request_thumb_fn,
        get_hover_enabled_fn,
        height_px: int = 176,
        use_mid_frame: bool = False,
    ):
        super().__init__()
        self.sequence = sequence
        self.cache = cache
        self.request_thumb_fn = request_thumb_fn
        self.get_hover_enabled_fn = get_hover_enabled_fn
        self.use_mid_frame = use_mid_frame
        self.setFixedHeight(height_px)
        self.setMouseTracking(True)
        self._checker = make_checker_pixmap(8, "#12151C", "#1B202B")
        self._hover_frames: List[QPixmap] = []
        self._hover_idx: int = -1
        self._hover_token: int = 0
        self._is_hovered: bool = False

        self._hover_signals = HoverWorkerSignals()
        self._hover_signals.loaded.connect(self._on_hover_frames_loaded)

        self._hover_delay_timer = QTimer(self)
        self._hover_delay_timer.setSingleShot(True)
        self._hover_delay_timer.timeout.connect(self._start_hover_playback)

        self._hover_play_timer = QTimer(self)
        self._hover_play_timer.timeout.connect(self._advance_hover_frame)

    def default_frame_path(self) -> Optional[Path]:
        if not self.sequence.frame_paths:
            return None
        idx = len(self.sequence.frame_paths) // 2 if self.use_mid_frame else 0
        return self.sequence.frame_paths[idx]

    def cache_key(self) -> str:
        fp = self.default_frame_path()
        return f"{self.sequence.seq_id}|{fp.name if fp else ''}"

    def cached_pixmap(self) -> Optional[QPixmap]:
        return self.cache.get(self.cache_key())

    def ensure_loaded_if_visible(self):
        fp = self.default_frame_path()
        if not fp:
            return
        key = self.cache_key()
        if self.cache.get(key) is None:
            self.request_thumb_fn(key, fp, self)

    def on_thumb_ready(self):
        self.update()

    def set_use_mid_frame(self, use_mid: bool):
        self.use_mid_frame = use_mid
        self.ensure_loaded_if_visible()
        self.update()

    def stop_hover(self):
        self._is_hovered = False
        self._hover_token += 1
        self._hover_delay_timer.stop()
        self._hover_play_timer.stop()
        if self._hover_frames or self._hover_idx != -1:
            self._hover_frames.clear()
            self._hover_idx = -1
            self.update()

    def enterEvent(self, event):
        self._is_hovered = True
        if (
            self.get_hover_enabled_fn()
            and len(self.sequence.frame_paths) > 1
            and QApplication.mouseButtons() == Qt.NoButton
        ):
            self._hover_delay_timer.start(190)
        super().enterEvent(event)

    def leaveEvent(self, event):
        self.stop_hover()
        super().leaveEvent(event)

    def _start_hover_playback(self):
        if not self._is_hovered or QApplication.mouseButtons() != Qt.NoButton:
            return
        total = len(self.sequence.frame_paths)
        if total <= 1:
            return
        sample_count = min(total, 8)
        sample_paths = [self.sequence.frame_paths[int(i * total / sample_count)] for i in range(sample_count)]
        self._hover_token += 1
        QThreadPool.globalInstance().start(HoverLoadRunnable(self._hover_token, sample_paths, self._hover_signals))

    def _on_hover_frames_loaded(self, token: int, imgs: list):
        if token != self._hover_token or not self._is_hovered or QApplication.mouseButtons() != Qt.NoButton:
            return
        self._hover_frames = [QPixmap.fromImage(im) for im in imgs]
        if self._hover_frames:
            self._hover_idx = 0
            self.update()
            self._hover_play_timer.start(110)

    def _advance_hover_frame(self):
        if not self._hover_frames or QApplication.mouseButtons() != Qt.NoButton:
            self.stop_hover()
            return
        self._hover_idx = (self._hover_idx + 1) % len(self._hover_frames)
        self.update()

    def paintEvent(self, event):
        painter = QPainter(self)
        painter.setRenderHint(QPainter.SmoothPixmapTransform, True)
        rect = self.rect()
        painter.fillRect(rect, QBrush(self._checker))

        pm: Optional[QPixmap] = None
        if 0 <= self._hover_idx < len(self._hover_frames):
            pm = self._hover_frames[self._hover_idx]
        else:
            pm = self.cache.get(self.cache_key())

        if pm and not pm.isNull():
            target_size = pm.size().scaled(rect.size() - QSize(16, 16), Qt.KeepAspectRatio)
            x = (rect.width() - target_size.width()) // 2
            y = (rect.height() - target_size.height()) // 2
            painter.drawPixmap(QRect(x, y, target_size.width(), target_size.height()), pm)

        if self._hover_idx >= 0 and self._hover_frames:
            ratio = (self._hover_idx + 1) / len(self._hover_frames)
            painter.fillRect(0, rect.height() - 3, rect.width(), 3, QColor(0, 0, 0, 160))
            painter.fillRect(0, rect.height() - 3, int(rect.width() * ratio), 3, QColor("#3B82F6"))

        painter.end()


class ThumbnailCard(QFrame):
    pressed = Signal(object)
    clicked = Signal(object)
    favoriteToggled = Signal(object)
    renameRequested = Signal(object)
    deleteRequested = Signal(object)

    def __init__(
        self,
        sequence: VfxSequence,
        cache: ThumbLruCache,
        request_thumb_fn,
        get_hover_enabled_fn,
        window_id: str,
        thumb_height: int = 176,
        is_favorite: bool = False,
        use_mid_frame: bool = False,
    ):
        super().__init__()
        self.sequence = sequence
        self.window_id = window_id
        self._selected = False
        self._favorite = is_favorite
        self._drag_start_pos: Optional[QPoint] = None
        self._did_drag = False
        self.setCursor(Qt.PointingHandCursor)
        self.setObjectName("ThumbCard")
        self.setSizePolicy(QSizePolicy.Expanding, QSizePolicy.Fixed)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(1, 1, 1, 1)
        layout.setSpacing(0)

        self.thumb_box = ThumbImageBox(
            sequence,
            cache,
            request_thumb_fn,
            get_hover_enabled_fn,
            height_px=thumb_height,
            use_mid_frame=use_mid_frame,
        )
        layout.addWidget(self.thumb_box)

        footer = QWidget()
        footer.setObjectName("ThumbFooter")
        fl = QVBoxLayout(footer)
        fl.setContentsMargins(12, 9, 12, 9)
        fl.setSpacing(2)

        top_row = QHBoxLayout()
        top_row.setSpacing(4)
        title = QLabel(sequence.name)
        title.setStyleSheet("color: #F1F5F9; font-size: 13px; font-weight: 600;")
        title.setToolTip(f"{sequence.folder_path} / {sequence.name} ({len(sequence.frame_paths)} frames)")
        top_row.addWidget(title, 1)

        if self._favorite:
            star = QLabel("★")
            star.setStyleSheet("color: #FBBF24; font-size: 12px;")
            top_row.addWidget(star)
        fl.addLayout(top_row)

        ext_clean = sequence.extension.lstrip(".").upper()
        meta = QLabel(f"{len(sequence.frame_paths)}f  ·  {ext_clean}")
        meta.setStyleSheet("color: #7E8799; font-size: 11px; font-family: Consolas, monospace;")
        fl.addWidget(meta)

        layout.addWidget(footer)
        self.setProperty("selected", "false")

    def set_selected(self, selected: bool):
        if self._selected == selected:
            return
        self._selected = selected
        self.setProperty("selected", "true" if selected else "false")
        repolish(self)

    def _build_drag_pixmap(self) -> QPixmap:
        """Creates a crisp lightweight pill ghost for butter-smooth dragging."""
        label = f"{self.sequence.name}  ({len(self.sequence.frame_paths)}f)"
        pm = QPixmap(220, 44)
        pm.fill(Qt.transparent)
        p = QPainter(pm)
        p.setRenderHint(QPainter.Antialiasing, True)
        p.setBrush(QColor(16, 20, 29, 240))
        p.setPen(QPen(QColor("#3B82F6"), 1.5))
        p.drawRoundedRect(1, 1, 218, 42, 8, 8)
        thumb = self.thumb_box.cached_pixmap()
        if thumb and not thumb.isNull():
            scaled = thumb.scaled(32, 32, Qt.KeepAspectRatio, Qt.SmoothTransformation)
            p.drawPixmap(8 + (32 - scaled.width()) // 2, 6 + (32 - scaled.height()) // 2, scaled)
        p.setPen(QColor("#F3F6FC"))
        p.drawText(QRect(48, 0, 164, 44), Qt.AlignVCenter | Qt.AlignLeft, label)
        p.end()
        return pm

    def mousePressEvent(self, event):
        if event.button() == Qt.LeftButton:
            self._drag_start_pos = event.position().toPoint()
            self._did_drag = False
            self.thumb_box.stop_hover()
            self.pressed.emit(self.sequence)
        super().mousePressEvent(event)

    def mouseMoveEvent(self, event):
        if (
            event.buttons() & Qt.LeftButton
            and self._drag_start_pos is not None
            and (event.position().toPoint() - self._drag_start_pos).manhattanLength()
            >= QApplication.startDragDistance()
        ):
            self._did_drag = True
            self._drag_start_pos = None
            self.thumb_box.stop_hover()

            drag = QDrag(self)
            mime = QMimeData()
            payload = {
                "win_id": self.window_id,
                "seq_id": self.sequence.seq_id,
                "name": self.sequence.name,
                "paths": [str(p) for p in self.sequence.frame_paths],
            }
            mime.setData(INTERNAL_MIME, json.dumps(payload).encode("utf-8"))
            # Also attach native file URLs so dropping into Window 2, Windows Explorer, or Spine works seamlessly
            mime.setUrls([QUrl.fromLocalFile(str(p)) for p in self.sequence.frame_paths])
            drag.setMimeData(mime)

            ghost = self._build_drag_pixmap()
            drag.setPixmap(ghost)
            drag.setHotSpot(QPoint(20, 22))
            drag.exec(Qt.CopyAction | Qt.MoveAction, Qt.MoveAction)
            return
        super().mouseMoveEvent(event)

    def mouseReleaseEvent(self, event):
        if event.button() == Qt.LeftButton and not self._did_drag:
            self.clicked.emit(self.sequence)
        self._drag_start_pos = None
        self._did_drag = False
        super().mouseReleaseEvent(event)

    def contextMenuEvent(self, event):
        menu = QMenu(self)
        act_fav = QAction("Remove from Favorites" if self._favorite else "Add to Favorites", self)
        act_fav.triggered.connect(lambda: self.favoriteToggled.emit(self.sequence))
        menu.addAction(act_fav)

        act_rename = QAction("Rename Sequence", self)
        act_rename.triggered.connect(lambda: self.renameRequested.emit(self.sequence))
        menu.addAction(act_rename)

        act_del = QAction("Delete Sequence from Disk", self)
        act_del.triggered.connect(lambda: self.deleteRequested.emit(self.sequence))
        menu.addAction(act_del)

        menu.addSeparator()
        act_open = QAction("Reveal Folder in Explorer", self)
        act_open.triggered.connect(self._open_in_explorer)
        menu.addAction(act_open)
        menu.exec(event.globalPos())

    def _open_in_explorer(self):
        path_str = str(self.sequence.folder_path)
        if sys.platform.startswith("win"):
            os.startfile(path_str)
        elif sys.platform == "darwin":
            subprocess.Popen(["open", path_str])
        else:
            subprocess.Popen(["xdg-open", path_str])


class FolderDropSection(QFrame):
    """Folder section Drop Zone with zero-repolish QPainter highlight (butter-smooth with 1,000+ cards)."""

    externalDropped = Signal(object, list)
    payloadDropped = Signal(object, dict, bool)

    def __init__(self, folder_path: Path):
        super().__init__()
        self.folder_path = folder_path
        self._drag_over = False
        self.setAcceptDrops(True)
        self.setObjectName("FolderDropSection")

    def dragEnterEvent(self, event):
        mime = event.mimeData()
        if mime.hasFormat(INTERNAL_MIME) or mime.hasUrls():
            event.acceptProposedAction()
            if not self._drag_over:
                self._drag_over = True
                self.update()

    def dragLeaveEvent(self, event):
        if self._drag_over:
            self._drag_over = False
            self.update()

    def dropEvent(self, event):
        if self._drag_over:
            self._drag_over = False
            self.update()
        mime = event.mimeData()
        payload = parse_internal_drag_payload(mime)
        if payload is not None:
            is_shift = bool(event.modifiers() & Qt.ShiftModifier)
            self.payloadDropped.emit(self.folder_path, payload, is_shift)
            event.acceptProposedAction()
            return
        if mime.hasUrls():
            paths = [Path(u.toLocalFile()) for u in mime.urls() if u.isLocalFile()]
            if paths:
                self.externalDropped.emit(self.folder_path, paths)
                event.acceptProposedAction()

    def paintEvent(self, event):
        super().paintEvent(event)
        if self._drag_over:
            p = QPainter(self)
            p.setRenderHint(QPainter.Antialiasing, True)
            r = self.rect().adjusted(2, 2, -2, -2)
            p.fillRect(r, QColor(29, 53, 87, 90))
            pen = QPen(QColor("#3B82F6"), 1.6, Qt.DashLine)
            p.setPen(pen)
            p.drawRoundedRect(r, 10, 10)
            p.end()


class SequenceCanvas(QWidget):
    def __init__(self):
        super().__init__()
        self.setMinimumSize(340, 210)
        self.setMouseTracking(True)
        self._pixmap: Optional[QPixmap] = None
        self._prev_pixmap: Optional[QPixmap] = None
        self._next_pixmap: Optional[QPixmap] = None
        self._alpha_pixmap: Optional[QPixmap] = None
        self._backdrop = DEFAULT_BACKDROP
        self._channel_mode = "rgb"
        self._show_guides = False
        self._pivot_mode = "off"  # "off" | "center" | "bottom"
        self._onion_skin = False
        self._additive_blend = False
        self._frame_filename = ""
        self._frame_counter = ""
        self._zoom = 1.0
        self._pan = QPointF(0.0, 0.0)
        self._dragging = False
        self._drag_start = QPoint()
        self._checker = make_checker_pixmap(12, "#12151C", "#1B202B")

    def set_frame_pixmap(
        self,
        pm: Optional[QPixmap],
        filename: str = "",
        counter: str = "",
        prev_pm: Optional[QPixmap] = None,
        next_pm: Optional[QPixmap] = None,
    ):
        self._pixmap = pm
        self._prev_pixmap = prev_pm
        self._next_pixmap = next_pm
        self._alpha_pixmap = None
        self._frame_filename = filename
        self._frame_counter = counter
        self.update()

    def set_backdrop(self, mode: str):
        self._backdrop = mode
        self.update()

    def set_channel_mode(self, mode: str):
        self._channel_mode = mode
        self.update()

    def set_show_guides(self, show: bool):
        self._show_guides = show
        self.update()

    def set_pivot_mode(self, mode: str):
        self._pivot_mode = mode
        self.update()

    def set_onion_skin(self, enabled: bool):
        self._onion_skin = enabled
        self.update()

    def set_additive_blend(self, enabled: bool):
        self._additive_blend = enabled
        self.update()

    def reset_view(self):
        self._zoom = 1.0
        self._pan = QPointF(0.0, 0.0)
        self.update()

    def zoom_by(self, factor: float):
        self._zoom = max(0.2, min(8.0, self._zoom * factor))
        self.update()

    def _get_alpha_pixmap(self) -> Optional[QPixmap]:
        if self._pixmap is None:
            return None
        if self._alpha_pixmap is not None:
            return self._alpha_pixmap
        img = self._pixmap.toImage().convertToFormat(QImage.Format_RGBA8888)
        alpha_img = img.convertToFormat(QImage.Format_Alpha8)
        self._alpha_pixmap = QPixmap.fromImage(alpha_img)
        return self._alpha_pixmap

    def wheelEvent(self, event):
        delta = event.angleDelta().y()
        if delta > 0:
            self.zoom_by(1.15)
        elif delta < 0:
            self.zoom_by(1.0 / 1.15)

    def mousePressEvent(self, event):
        if event.button() in (Qt.LeftButton, Qt.MiddleButton):
            self._dragging = True
            self._drag_start = event.pos()
            self.setCursor(Qt.ClosedHandCursor)

    def mouseMoveEvent(self, event):
        if self._dragging:
            delta = event.pos() - self._drag_start
            self._drag_start = event.pos()
            self._pan += QPointF(delta.x(), delta.y())
            self.update()

    def mouseReleaseEvent(self, event):
        self._dragging = False
        self.setCursor(Qt.ArrowCursor)

    def mouseDoubleClickEvent(self, event):
        self.reset_view()

    def paintEvent(self, event):
        painter = QPainter(self)
        painter.setRenderHint(QPainter.SmoothPixmapTransform, True)
        rect = self.rect()

        if self._backdrop == "checker":
            painter.fillRect(rect, QBrush(self._checker))
        elif self._backdrop == "black":
            painter.fillRect(rect, QColor("#050608"))
        elif self._backdrop == "gray":
            painter.fillRect(rect, QColor("#2B303B"))
        elif self._backdrop == "green":
            painter.fillRect(rect, QColor("#15803D"))
        else:
            painter.fillRect(rect, QColor("#F3F4F6"))

        pm = self._get_alpha_pixmap() if self._channel_mode == "alpha" else self._pixmap
        target: Optional[QRect] = None
        if pm and not pm.isNull():
            avail = rect.size() - QSize(28, 28)
            base_size = pm.size().scaled(avail, Qt.KeepAspectRatio)
            draw_w = max(1, int(base_size.width() * self._zoom))
            draw_h = max(1, int(base_size.height() * self._zoom))
            cx = rect.width() / 2.0 + self._pan.x()
            cy = rect.height() / 2.0 + self._pan.y()
            target = QRect(int(cx - draw_w / 2.0), int(cy - draw_h / 2.0), draw_w, draw_h)

            # Onion Skin (-1f warm orange, +1f cool cyan)
            if self._onion_skin and self._channel_mode == "rgb":
                if self._prev_pixmap and not self._prev_pixmap.isNull():
                    painter.save()
                    painter.setOpacity(0.28)
                    painter.drawPixmap(target, tint_pixmap_for_onion(self._prev_pixmap, QColor("#F97316")))
                    painter.restore()
                if self._next_pixmap and not self._next_pixmap.isNull():
                    painter.save()
                    painter.setOpacity(0.24)
                    painter.drawPixmap(target, tint_pixmap_for_onion(self._next_pixmap, QColor("#38BDF8")))
                    painter.restore()

            # Active frame (supports Spine Additive slot preview)
            painter.save()
            if self._additive_blend and self._channel_mode == "rgb":
                painter.setCompositionMode(QPainter.CompositionMode_Plus)
            painter.drawPixmap(target, pm)
            painter.restore()
        else:
            painter.setPen(QColor("#7E8799"))
            painter.drawText(rect, Qt.AlignCenter, "Select a VFX sequence to preview")

        if self._show_guides:
            pen = QPen(QColor(59, 130, 246, 130), 1, Qt.DashLine)
            painter.setPen(pen)
            painter.drawLine(rect.width() // 2, 0, rect.width() // 2, rect.height())
            painter.drawLine(0, rect.height() // 2, rect.width(), rect.height() // 2)

        # Spine 2D Bone Pivot / Origin Crosshair Overlay
        if self._pivot_mode != "off" and target is not None:
            painter.save()
            painter.setRenderHint(QPainter.Antialiasing, True)
            # Attachment bounding frame
            painter.setPen(QPen(QColor(56, 189, 248, 120), 1, Qt.DashLine))
            painter.drawRect(target)

            px = target.center().x()
            py = target.bottom() if self._pivot_mode == "bottom" else target.center().y()

            # Spine Red X-Axis
            painter.setPen(QPen(QColor(239, 68, 68, 210), 1.2))
            painter.drawLine(0, py, rect.width(), py)

            # Spine Green Y-Axis
            painter.setPen(QPen(QColor(34, 197, 94, 210), 1.2))
            painter.drawLine(px, 0, px, rect.height())

            # Bone origin diamond
            diamond = QPolygonF(
                [
                    QPointF(px, py - 6),
                    QPointF(px + 6, py),
                    QPointF(px, py + 6),
                    QPointF(px - 6, py),
                ]
            )
            painter.setBrush(QColor("#3B82F6"))
            painter.setPen(QPen(QColor("#FFFFFF"), 1.2))
            painter.drawPolygon(diamond)

            tag = "(0, bottom)" if self._pivot_mode == "bottom" else "(0, 0)"
            painter.setPen(QColor("#E6EAF2"))
            painter.drawText(int(px + 10), int(py - 8), tag)
            painter.restore()

        if self._frame_filename:
            fm = painter.fontMetrics()
            tw = min(rect.width() - 120, fm.horizontalAdvance(self._frame_filename) + 14)
            badge = QRect(10, rect.height() - 28, tw, 20)
            painter.fillRect(badge, QColor(11, 13, 18, 210))
            painter.setPen(QColor("#D0D7E3"))
            painter.drawText(badge.adjusted(6, 0, -6, 0), Qt.AlignVCenter | Qt.AlignLeft, self._frame_filename)

        if self._frame_counter:
            fm = painter.fontMetrics()
            cw = fm.horizontalAdvance(self._frame_counter) + 16
            cbadge = QRect(rect.width() - cw - 10, rect.height() - 28, cw, 20)
            painter.fillRect(cbadge, QColor(11, 13, 18, 210))
            painter.setPen(QColor("#D0D7E3"))
            painter.drawText(cbadge, Qt.AlignCenter, self._frame_counter)

        painter.end()


class GradientRampWidget(QWidget):
    """Interactive multi-stop gradient bar for luminance-to-color VFX remapping."""

    changed = Signal()
    selectionChanged = Signal(int)

    def __init__(self, initial_stops: List[Tuple[float, str]]):
        super().__init__()
        self.stops: List[Tuple[float, str]] = list(initial_stops)
        self.selected_idx: int = 0
        self._dragging_idx: int = -1
        self.setFixedHeight(42)
        self.setCursor(Qt.PointingHandCursor)
        self.setToolTip("Click bar to add stop · Drag handle to move · Double-click handle for color · Right-click to delete")

    def _bar_rect(self) -> QRect:
        return QRect(8, 2, max(20, self.width() - 16), 22)

    def _pos_to_x(self, pos: float) -> float:
        r = self._bar_rect()
        return r.left() + (max(0.0, min(100.0, pos)) / 100.0) * r.width()

    def _x_to_pos(self, x: float) -> float:
        r = self._bar_rect()
        if r.width() <= 0:
            return 0.0
        return round(max(0.0, min(100.0, ((x - r.left()) / r.width()) * 100.0)))

    def _hit_stop(self, pt: QPoint) -> int:
        best = -1
        best_dist = 11.0
        for idx, (pos, _) in enumerate(self.stops):
            hx = self._pos_to_x(pos)
            dist = abs(pt.x() - hx)
            if dist <= best_dist and pt.y() >= 14:
                best_dist = dist
                best = idx
        return best

    def set_stops(self, stops: List[Tuple[float, str]], selected_idx: int = 0):
        self.stops = [(float(p), str(c).upper()) for p, c in stops]
        self.selected_idx = max(0, min(len(self.stops) - 1, selected_idx))
        self.update()
        self.selectionChanged.emit(self.selected_idx)

    def get_selected_stop(self) -> Tuple[float, str]:
        if not self.stops:
            return (0.0, "#FFFFFF")
        idx = max(0, min(len(self.stops) - 1, self.selected_idx))
        return self.stops[idx]

    def set_selected_color(self, hex_color: str):
        if 0 <= self.selected_idx < len(self.stops):
            pos, _ = self.stops[self.selected_idx]
            self.stops[self.selected_idx] = (pos, hex_color.upper())
            self.update()
            self.changed.emit()

    def set_selected_pos(self, pos: float):
        if 0 <= self.selected_idx < len(self.stops):
            _, col = self.stops[self.selected_idx]
            self.stops[self.selected_idx] = (max(0.0, min(100.0, float(pos))), col)
            self.update()
            self.changed.emit()

    def add_stop_midpoint(self):
        ordered = sorted(self.stops, key=lambda item: item[0])
        best_gap = -1.0
        mid = 50.0
        for i in range(len(ordered) - 1):
            gap = ordered[i + 1][0] - ordered[i][0]
            if gap > best_gap:
                best_gap = gap
                mid = round((ordered[i][0] + ordered[i + 1][0]) / 2.0)
        col = sample_gradient_hex(self.stops, mid)
        self.stops.append((float(mid), col))
        self.selected_idx = len(self.stops) - 1
        self.update()
        self.selectionChanged.emit(self.selected_idx)
        self.changed.emit()

    def delete_selected_stop(self):
        if len(self.stops) <= 2 or not (0 <= self.selected_idx < len(self.stops)):
            return
        self.stops.pop(self.selected_idx)
        self.selected_idx = max(0, min(len(self.stops) - 1, self.selected_idx - 1))
        self.update()
        self.selectionChanged.emit(self.selected_idx)
        self.changed.emit()

    def reverse_stops(self):
        self.stops = [(round(100.0 - p), c) for p, c in self.stops]
        self.update()
        self.selectionChanged.emit(self.selected_idx)
        self.changed.emit()

    def mousePressEvent(self, event):
        pt = event.position().toPoint()
        hit = self._hit_stop(pt)
        if event.button() == Qt.RightButton:
            if hit >= 0 and len(self.stops) > 2:
                self.selected_idx = hit
                self.delete_selected_stop()
            return
        if event.button() != Qt.LeftButton:
            return
        if hit >= 0:
            self.selected_idx = hit
            self._dragging_idx = hit
            self.update()
            self.selectionChanged.emit(self.selected_idx)
            return
        if self._bar_rect().adjusted(-2, -2, 2, 2).contains(pt):
            pos = self._x_to_pos(pt.x())
            col = sample_gradient_hex(self.stops, pos)
            self.stops.append((pos, col))
            self.selected_idx = len(self.stops) - 1
            self._dragging_idx = self.selected_idx
            self.update()
            self.selectionChanged.emit(self.selected_idx)
            self.changed.emit()

    def mouseMoveEvent(self, event):
        if self._dragging_idx >= 0 and self._dragging_idx < len(self.stops):
            pos = self._x_to_pos(event.position().x())
            _, col = self.stops[self._dragging_idx]
            if pos != self.stops[self._dragging_idx][0]:
                self.stops[self._dragging_idx] = (pos, col)
                self.update()
                self.selectionChanged.emit(self.selected_idx)
                self.changed.emit()

    def mouseReleaseEvent(self, event):
        self._dragging_idx = -1

    def mouseDoubleClickEvent(self, event):
        hit = self._hit_stop(event.position().toPoint())
        if hit >= 0:
            self.selected_idx = hit
            self.selectionChanged.emit(self.selected_idx)
            _, cur_hex = self.stops[hit]
            color = QColorDialog.getColor(QColor(cur_hex), self, "Pick Gradient Stop Color")
            if color.isValid():
                self.set_selected_color(color.name())

    def paintEvent(self, event):
        painter = QPainter(self)
        painter.setRenderHint(QPainter.Antialiasing, True)
        bar = self._bar_rect()

        grad = QLinearGradient(bar.left(), 0, bar.right(), 0)
        for pos, hx in sorted(self.stops, key=lambda item: item[0]):
            grad.setColorAt(max(0.0, min(1.0, pos / 100.0)), QColor(hx))

        painter.setPen(QPen(QColor("#334155"), 1))
        painter.setBrush(QBrush(grad))
        painter.drawRoundedRect(bar, 5, 5)

        for idx, (pos, hx) in enumerate(self.stops):
            hx_pos = self._pos_to_x(pos)
            is_sel = idx == self.selected_idx
            tri = QPolygonF([
                QPointF(hx_pos, bar.bottom() + 1),
                QPointF(hx_pos - 5, bar.bottom() + 7),
                QPointF(hx_pos + 5, bar.bottom() + 7),
            ])
            painter.setPen(Qt.NoPen)
            painter.setBrush(QColor("#3B82F6") if is_sel else QColor("#64748B"))
            painter.drawPolygon(tri)

            box = QRect(int(hx_pos - 6), bar.bottom() + 7, 12, 10)
            painter.setBrush(QColor(hx))
            painter.setPen(QPen(QColor("#3B82F6") if is_sel else QColor("#94A3B8"), 1.6 if is_sel else 1.0))
            painter.drawRoundedRect(box, 2, 2)

        painter.end()


class MainWindow(QMainWindow):
    def __init__(self, window_index: int = 1):
        super().__init__()
        self.window_id = str(id(self))
        self.window_index = window_index
        suffix = "" if window_index <= 1 else f" — Window {window_index}"
        self.setWindowTitle(f"{APP_NAME} — VFX PNG Sequence Studio{suffix}")
        self.resize(1520, 900)
        self.setAcceptDrops(True)

        self.root_dir: Optional[Path] = None
        self.active_folder: Optional[Path] = None
        self.filter_mode: str = "all"
        self.filter_folder_path: Optional[Path] = None
        self.favorite_ids: Set[str] = set()

        self.folders: List[Tuple[Path, str, List[VfxSequence]]] = []
        self.seq_by_id: Dict[str, VfxSequence] = {}
        self.cards: Dict[str, ThumbnailCard] = {}
        self._selected_seq_id: Optional[str] = None
        self.sidebar_folder_rows: Dict[Path, SidebarNavRow] = {}
        self.frame_mode_btns: Dict[str, QPushButton] = {}
        self.col_btns: Dict[int, QPushButton] = {}
        self.tint_mode_btns: Dict[str, QPushButton] = {}
        self.fps_preset_btns: Dict[int, QPushButton] = {}

        # Bounded RAM caches
        self.thumb_cache = ThumbLruCache(MAX_THUMB_CACHE)
        self.thumb_pool = QThreadPool.globalInstance()
        self.thumb_pool.setMaxThreadCount(min(4, max(2, os.cpu_count() or 2)))
        self.thumb_signals = ThumbWorkerSignals()
        self.thumb_signals.loaded.connect(self._on_thumb_decoded)
        self.pending_thumb_boxes: Dict[str, List[ThumbImageBox]] = {}

        # Active-sequence-only preview cache
        self.current_sequence: Optional[VfxSequence] = None
        self.preview_frame_cache: OrderedDict[int, QPixmap] = OrderedDict()
        self.current_frame_idx = 0
        self.is_playing = False
        self.play_direction = 1
        self.loop_mode = "loop"
        self.columns = DEFAULT_COLUMNS
        self.use_mid_thumb = False
        self.hover_preview_enabled = True

        # Live folder streaming watcher
        self.fs_watcher = QFileSystemWatcher(self)
        self.fs_watcher.directoryChanged.connect(self._schedule_rescan)
        self._rescan_timer = QTimer(self)
        self._rescan_timer.setSingleShot(True)
        self._rescan_timer.timeout.connect(self._reload_from_disk)
        self._suppress_watch = False

        # Color & Size tool states
        self.hue_deg = 0
        self.sat_pct = 100
        self.bri_pct = 100
        self.tint_hex = "#3B82F6"
        self.tint_pct = 0
        self.tint_mode = "tint"
        self.grad_enabled = False
        self.grad_strength = 100
        self.grad_stops: List[Tuple[float, str]] = list(VFX_GRADIENT_PRESETS[0][1])
        self._updating_grad_ui = False
        self.orig_w = 0
        self.orig_h = 0
        self.base_w = 0
        self.base_h = 0
        self.target_w = 0
        self.target_h = 0
        self.lock_aspect = True
        self.pixelated = False
        self._updating_size = False

        # Spine 2D VFX Animator Toolkit states
        self.pivot_mode = "off"  # "off" | "center" | "bottom"
        self.onion_skin = False
        self.additive_blend = False
        self.trim_box: Optional[Tuple[int, int, int, int]] = None
        self.trim_keep_pivot = True
        self.flip_h = False
        self.flip_v = False
        self.reverse_frames = False
        self.decimate_step = 1  # 1 = all frames, 2 = 1/2 frames

        self.timer = QTimer(self)
        self.timer.timeout.connect(self._on_tick)

        self._scroll_lazy_timer = QTimer(self)
        self._scroll_lazy_timer.setSingleShot(True)
        self._scroll_lazy_timer.timeout.connect(self._load_visible_thumbnails)

        self._build_ui()
        self._bind_shortcuts()
        if self.window_index == 1:
            QTimer.singleShot(60, self._autoload_default_folder)

    def closeEvent(self, event):
        if self in OPEN_WINDOWS:
            OPEN_WINDOWS.remove(self)
        super().closeEvent(event)

    def _build_ui(self):
        central = QWidget()
        self.setCentralWidget(central)
        root_layout = QVBoxLayout(central)
        root_layout.setContentsMargins(0, 0, 0, 0)
        root_layout.setSpacing(0)

        # ==================== TOP HEADER BAR ====================
        topbar = QFrame()
        topbar.setObjectName("TopBar")
        topbar.setFixedHeight(52)
        top_l = QHBoxLayout(topbar)
        top_l.setContentsMargins(12, 0, 12, 0)
        top_l.setSpacing(8)

        self.sidebar_toggle_btn = QPushButton("☰")
        self.sidebar_toggle_btn.setFixedSize(30, 30)
        self.sidebar_toggle_btn.clicked.connect(self._toggle_sidebar)
        top_l.addWidget(self.sidebar_toggle_btn)

        badge = QLabel("V")
        badge.setObjectName("BrandBadge")
        badge.setFixedSize(26, 26)
        badge.setAlignment(Qt.AlignCenter)
        top_l.addWidget(badge)

        brand = QLabel(APP_NAME)
        brand.setObjectName("BrandTitle")
        top_l.addWidget(brand)

        self.root_summary = QLabel("/ No folder open")
        self.root_summary.setObjectName("MutedMeta")
        top_l.addWidget(self.root_summary)

        top_l.addStretch(1)

        self.search_input = QLineEdit()
        self.search_input.setPlaceholderText("Filter VFX sequence")
        self.search_input.setFixedWidth(240)
        self.search_input.textChanged.connect(self._render_explorer)
        top_l.addWidget(self.search_input)

        self.hover_btn = QPushButton("▶ Hover")
        self.hover_btn.setCheckable(True)
        self.hover_btn.setChecked(True)
        self.hover_btn.toggled.connect(self._on_hover_toggled)
        top_l.addWidget(self.hover_btn)

        two_win_btn = QPushButton("⧉ 2 Windows")
        two_win_btn.setToolTip("Open a second window for side-by-side drag & drop (hold Shift on drop to Move)")
        two_win_btn.clicked.connect(self._open_second_window)
        top_l.addWidget(two_win_btn)

        top_l.addStretch(1)

        self.recent_btn = QPushButton("Recent ▾")
        self.recent_btn.setToolTip("Open recent folders & set default startup folder")
        self.recent_btn.clicked.connect(self._show_recent_menu)
        top_l.addWidget(self.recent_btn)

        exe_btn = QPushButton("Build .exe")
        exe_btn.clicked.connect(self._build_exe_from_app)
        top_l.addWidget(exe_btn)

        import_btn = QPushButton("+ Import Folder")
        import_btn.setObjectName("PrimaryBtn")
        import_btn.clicked.connect(self._open_root_folder)
        top_l.addWidget(import_btn)

        root_layout.addWidget(topbar)

        # ==================== 3-COLUMN WORKSPACE ====================
        main_row = QHBoxLayout()
        main_row.setContentsMargins(0, 0, 0, 0)
        main_row.setSpacing(0)
        root_layout.addLayout(main_row, 1)

        # COLUMN 1: LEFT SIDEBAR
        self.sidebar = QFrame()
        self.sidebar.setObjectName("Sidebar")
        self.sidebar.setFixedWidth(228)
        sb_l = QVBoxLayout(self.sidebar)
        sb_l.setContentsMargins(10, 12, 10, 12)
        sb_l.setSpacing(4)

        lib_hdr = QLabel("Library")
        lib_hdr.setObjectName("SectionCaption")
        lib_hdr.setContentsMargins(8, 0, 0, 4)
        sb_l.addWidget(lib_hdr)

        self.all_seq_row = SidebarNavRow("⊞", "All Sequences", 0, active=True)
        self.all_seq_row.clicked.connect(lambda: self._set_filter_mode("all"))
        sb_l.addWidget(self.all_seq_row)

        self.fav_seq_row = SidebarNavRow("☆", "Favorites", 0, active=False)
        self.fav_seq_row.clicked.connect(lambda: self._set_filter_mode("favorites"))
        sb_l.addWidget(self.fav_seq_row)

        folder_hdr_row = QHBoxLayout()
        folder_hdr_row.setContentsMargins(8, 12, 4, 4)
        self.folders_count_lbl = QLabel("Folders  0")
        self.folders_count_lbl.setObjectName("SectionCaption")
        folder_hdr_row.addWidget(self.folders_count_lbl, 1)

        btn_new_folder = QPushButton("+ New")
        btn_new_folder.setObjectName("GhostBtn")
        btn_new_folder.clicked.connect(self._create_new_folder)
        folder_hdr_row.addWidget(btn_new_folder)
        sb_l.addLayout(folder_hdr_row)

        self.sidebar_scroll = QScrollArea()
        self.sidebar_scroll.setObjectName("SidebarScroll")
        self.sidebar_scroll.setWidgetResizable(True)
        self.sidebar_scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
        self.sidebar_folders_widget = QWidget()
        self.sidebar_folders_widget.setObjectName("SidebarFoldersWidget")
        self.sidebar_folders_layout = QVBoxLayout(self.sidebar_folders_widget)
        self.sidebar_folders_layout.setContentsMargins(0, 0, 2, 0)
        self.sidebar_folders_layout.setSpacing(2)
        self.sidebar_folders_layout.addStretch(1)
        self.sidebar_scroll.setWidget(self.sidebar_folders_widget)
        sb_l.addWidget(self.sidebar_scroll, 1)

        sb_div = QFrame()
        sb_div.setObjectName("Hairline")
        sb_l.addWidget(sb_div)

        btn_connect = QPushButton("Connect / Import Root")
        btn_connect.clicked.connect(self._open_root_folder)
        sb_l.addWidget(btn_connect)

        main_row.addWidget(self.sidebar)

        # SPLITTER FOR CENTER EXPLORER + RIGHT PREVIEW
        splitter = QSplitter(Qt.Horizontal)
        main_row.addWidget(splitter, 1)

        # COLUMN 2: CENTER EXPLORER GRID
        self.scroll_area = QScrollArea()
        self.scroll_area.setObjectName("ExplorerScroll")
        self.scroll_area.setWidgetResizable(True)
        self.scroll_area.setHorizontalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
        self.scroll_area.verticalScrollBar().valueChanged.connect(lambda _: self._scroll_lazy_timer.start(40))
        self.explorer_container = QWidget()
        self.explorer_container.setObjectName("ExplorerContainer")
        self.explorer_layout = QVBoxLayout(self.explorer_container)
        self.explorer_layout.setContentsMargins(18, 14, 18, 24)
        self.explorer_layout.setSpacing(18)
        self.explorer_layout.addStretch(1)
        self.scroll_area.setWidget(self.explorer_container)
        splitter.addWidget(self.scroll_area)

        # COLUMN 3: RIGHT PREVIEW + TOOLS INSPECTOR
        right_panel = QFrame()
        right_panel.setObjectName("RightPanel")
        right_l = QVBoxLayout(right_panel)
        right_l.setContentsMargins(0, 0, 0, 0)
        right_l.setSpacing(0)

        # Preview Header
        prev_hdr_box = QFrame()
        prev_hdr_box.setObjectName("PreviewHeader")
        prev_hdr = QHBoxLayout(prev_hdr_box)
        prev_hdr.setContentsMargins(14, 10, 14, 10)
        prev_hdr.setSpacing(6)

        title_col = QVBoxLayout()
        title_col.setSpacing(1)
        self.seq_name_label = QLabel("No sequence selected")
        self.seq_name_label.setStyleSheet("font-size: 13px; font-weight: 700; color: #F3F6FC;")
        title_col.addWidget(self.seq_name_label)
        self.seq_meta_label = QLabel("—")
        self.seq_meta_label.setStyleSheet("color: #7E8799; font-size: 11px; font-family: Consolas, monospace;")
        title_col.addWidget(self.seq_meta_label)
        prev_hdr.addLayout(title_col, 1)

        # 5 Backdrop Swatches (Checker, White, Black, Gray, Green)
        for mode, color_css, tip in [
            ("checker", "qlineargradient(x1:0,y1:0,x2:1,y2:1, stop:0 #1B202B, stop:1 #2A3140)", "Checkerboard Backdrop"),
            ("white", "#F3F4F6", "White Backdrop"),
            ("black", "#050608", "Black Backdrop"),
            ("gray", "#3F4552", "Neutral Gray Backdrop"),
            ("green", "#16A34A", "Chroma Green Backdrop"),
        ]:
            sw = QPushButton()
            sw.setFixedSize(18, 18)
            sw.setToolTip(tip)
            sw.setStyleSheet(
                f"QPushButton {{ background: {color_css}; border: 1px solid #475569; border-radius: 3px; padding: 0px; }}"
                f"QPushButton:hover {{ border: 1.5px solid #3B82F6; }}"
            )
            sw.clicked.connect(lambda _, m=mode: self.canvas.set_backdrop(m))
            prev_hdr.addWidget(sw)

        self.pivot_btn = QPushButton("✛")
        self.pivot_btn.setFixedSize(26, 26)
        self.pivot_btn.setToolTip("Spine Bone Pivot Guide: Off → Center (0,0) → Foot (0,bottom) [P]")
        self.pivot_btn.clicked.connect(self._cycle_pivot_mode)
        prev_hdr.addWidget(self.pivot_btn)

        self.onion_btn = QPushButton("◎")
        self.onion_btn.setCheckable(True)
        self.onion_btn.setFixedSize(26, 26)
        self.onion_btn.setToolTip("Onion Skin (-1f orange / +1f cyan) [O]")
        self.onion_btn.toggled.connect(self._on_onion_toggled)
        prev_hdr.addWidget(self.onion_btn)

        self.add_blend_btn = QPushButton("✦")
        self.add_blend_btn.setCheckable(True)
        self.add_blend_btn.setFixedSize(26, 26)
        self.add_blend_btn.setToolTip("Spine Additive Glow Blend Preview [G]")
        self.add_blend_btn.toggled.connect(self._on_additive_toggled)
        prev_hdr.addWidget(self.add_blend_btn)

        self.grid_btn = QPushButton("#")
        self.grid_btn.setCheckable(True)
        self.grid_btn.setFixedSize(26, 26)
        self.grid_btn.setToolTip("Center Axis Grid")
        self.grid_btn.toggled.connect(lambda c: self.canvas.set_show_guides(c))
        prev_hdr.addWidget(self.grid_btn)

        self.alpha_btn = QPushButton("A")
        self.alpha_btn.setCheckable(True)
        self.alpha_btn.setFixedSize(26, 26)
        self.alpha_btn.setToolTip("Alpha Channel Matte")
        self.alpha_btn.toggled.connect(lambda c: self.canvas.set_channel_mode("alpha" if c else "rgb"))
        prev_hdr.addWidget(self.alpha_btn)

        right_l.addWidget(prev_hdr_box)

        # Canvas Area (expands to fill right panel when Tools drawer is collapsed)
        self.canvas = SequenceCanvas()
        self.canvas.setMinimumSize(360, 260)
        self.canvas.setSizePolicy(QSizePolicy.Expanding, QSizePolicy.Expanding)
        right_l.addWidget(self.canvas, 1)

        # Transport Bar
        trans_box = QFrame()
        trans_box.setObjectName("TransBox")
        trans_v = QVBoxLayout(trans_box)
        trans_v.setContentsMargins(14, 10, 14, 10)
        trans_v.setSpacing(8)

        self.scrubber = QSlider(Qt.Horizontal)
        self.scrubber.setMinimum(0)
        self.scrubber.setMaximum(0)
        self.scrubber.valueChanged.connect(self._on_scrub)
        trans_v.addWidget(self.scrubber)

        transport = QHBoxLayout()
        transport.setSpacing(5)
        b_prev = QPushButton("|<")
        b_prev.setFixedSize(30, 30)
        b_prev.clicked.connect(lambda: self._step_frame(-1))
        transport.addWidget(b_prev)

        self.play_btn = QPushButton("▶")
        self.play_btn.setObjectName("PrimaryBtn")
        self.play_btn.setFixedSize(36, 30)
        self.play_btn.clicked.connect(self._toggle_play)
        transport.addWidget(self.play_btn)

        b_next = QPushButton(">|")
        b_next.setFixedSize(30, 30)
        b_next.clicked.connect(lambda: self._step_frame(1))
        transport.addWidget(b_next)

        self.loop_btn = QPushButton("Loop")
        self.loop_btn.setFixedHeight(30)
        self.loop_btn.clicked.connect(self._cycle_loop_mode)
        transport.addWidget(self.loop_btn)
        transport.addStretch(1)

        fps_seg = QFrame()
        fps_seg.setObjectName("SegGroup")
        fps_l = QHBoxLayout(fps_seg)
        fps_l.setContentsMargins(2, 2, 2, 2)
        fps_l.setSpacing(1)
        for preset in (12, 24, 30, 60):
            fb = QPushButton(str(preset))
            fb.setObjectName("SegBtn")
            fb.setMinimumWidth(34)
            fb.setProperty("active", "true" if preset == DEFAULT_FPS else "false")
            fb.clicked.connect(lambda _, p=preset: self.fps_spin.setValue(p))
            self.fps_preset_btns[preset] = fb
            fps_l.addWidget(fb)
        transport.addWidget(fps_seg)

        self.fps_spin = QSpinBox()
        self.fps_spin.setRange(1, 120)
        self.fps_spin.setValue(DEFAULT_FPS)
        self.fps_spin.setSuffix(" fps")
        self.fps_spin.setFixedWidth(74)
        self.fps_spin.valueChanged.connect(self._update_timer_interval)
        transport.addWidget(self.fps_spin)

        trans_v.addLayout(transport)
        right_l.addWidget(trans_box)

        # Collapsible Tools Toggle Bar (collapsed by default for larger Preview)
        tools_bar = QFrame()
        tools_bar.setObjectName("ToolsBar")
        tb_l = QHBoxLayout(tools_bar)
        tb_l.setContentsMargins(14, 8, 14, 8)
        tb_l.setSpacing(8)

        self.tools_toggle_btn = QPushButton("⚙ Tools ▴")
        self.tools_toggle_btn.setCheckable(True)
        self.tools_toggle_btn.setChecked(False)
        self.tools_toggle_btn.setToolTip("Show / Hide VFX Tools panel [T]")
        self.tools_toggle_btn.toggled.connect(self._toggle_tools_drawer)
        tb_l.addWidget(self.tools_toggle_btn)

        tb_l.addStretch(1)

        reset_btn = QPushButton("↺ Reset")
        reset_btn.setObjectName("GhostBtn")
        reset_btn.clicked.connect(self._reset_tools)
        tb_l.addWidget(reset_btn)
        right_l.addWidget(tools_bar)

        # Scrollable Tools Inspector (hidden until user clicks Tools button)
        self.tools_scroll = QScrollArea()
        self.tools_scroll.setObjectName("ToolsScroll")
        self.tools_scroll.setWidgetResizable(True)
        self.tools_scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
        self.tools_scroll.setMaximumHeight(420)
        self.tools_scroll.setVisible(False)
        tools_inner = QWidget()
        tools_inner.setObjectName("ToolsInner")
        tl = QVBoxLayout(tools_inner)
        tl.setContentsMargins(14, 12, 14, 16)
        tl.setSpacing(10)

        # Change Color Header + Tint / Multiply / Screen segmented control
        cc_hdr = QHBoxLayout()
        cc_lbl = QLabel("Change Color")
        cc_lbl.setStyleSheet("font-size: 12px; font-weight: 600; color: #D0D7E3;")
        cc_hdr.addWidget(cc_lbl)
        cc_hdr.addStretch(1)

        tm_box = QFrame()
        tm_box.setObjectName("SegGroup")
        tm_l = QHBoxLayout(tm_box)
        tm_l.setContentsMargins(2, 2, 2, 2)
        tm_l.setSpacing(2)
        for tid, tlabel in (("tint", "Tint"), ("multiply", "Multiply"), ("screen", "Screen")):
            tb = QPushButton(tlabel)
            tb.setObjectName("SegBtn")
            tb.setProperty("active", "true" if tid == "tint" else "false")
            tb.clicked.connect(lambda _, m=tid: self._set_tint_mode(m))
            self.tint_mode_btns[tid] = tb
            tm_l.addWidget(tb)
        cc_hdr.addWidget(tm_box)
        tl.addLayout(cc_hdr)

        # Color Swatches + Picker
        sw_row = QHBoxLayout()
        sw_row.setSpacing(6)
        clear_sw = QPushButton("✕")
        clear_sw.setFixedSize(24, 24)
        clear_sw.setToolTip("Clear Tint")
        clear_sw.setStyleSheet(
            "QPushButton { background: #14171F; color: #EF4444; border: 1.5px solid #3B82F6; border-radius: 4px; padding: 0px; font-weight: 700; }"
        )
        clear_sw.clicked.connect(lambda: self.tint_slider.setValue(0))
        sw_row.addWidget(clear_sw)

        for hx in ("#F97316", "#38BDF8", "#22C55E", "#A855F7", "#EF4444", "#EAB308"):
            cb = QPushButton()
            cb.setFixedSize(24, 24)
            cb.setStyleSheet(
                f"QPushButton {{ background: {hx}; border: 1px solid #334155; border-radius: 4px; padding: 0px; }}"
                f"QPushButton:hover {{ border: 1.5px solid #FFFFFF; }}"
            )
            cb.clicked.connect(lambda _, h=hx: self._apply_swatch_color(h))
            sw_row.addWidget(cb)
        sw_row.addStretch(1)

        self.tint_btn = QPushButton(self.tint_hex)
        self.tint_btn.setFixedHeight(26)
        self.tint_btn.clicked.connect(self._pick_tint_color)
        sw_row.addWidget(self.tint_btn)
        tl.addLayout(sw_row)

        # Sliders: Tint Intensity, Hue Shift, Saturation & Brightness
        self.tint_slider = QSlider(Qt.Horizontal)
        self.tint_slider.setRange(0, 100)
        self.tint_val_lbl = QLabel("0%")
        self.tint_slider.valueChanged.connect(self._on_color_changed)

        self.hue_slider = QSlider(Qt.Horizontal)
        self.hue_slider.setRange(-180, 180)
        self.hue_val_lbl = QLabel("0°")
        self.hue_slider.valueChanged.connect(self._on_color_changed)

        self.sat_slider = QSlider(Qt.Horizontal)
        self.sat_slider.setRange(0, 200)
        self.sat_slider.setValue(100)
        self.sat_val_lbl = QLabel("100%")
        self.sat_slider.valueChanged.connect(self._on_color_changed)

        self.bri_slider = QSlider(Qt.Horizontal)
        self.bri_slider.setRange(50, 200)
        self.bri_slider.setValue(100)
        self.bri_val_lbl = QLabel("100%")
        self.bri_slider.valueChanged.connect(self._on_color_changed)

        for lbl_text, slider, val_lbl in [
            ("Tint Intensity", self.tint_slider, self.tint_val_lbl),
            ("Hue Shift", self.hue_slider, self.hue_val_lbl),
        ]:
            r_hdr = QHBoxLayout()
            l1 = QLabel(lbl_text)
            l1.setStyleSheet("color: #8B95A7; font-size: 11px;")
            val_lbl.setStyleSheet("color: #E6EAF2; font-size: 11px; font-family: Consolas, monospace;")
            r_hdr.addWidget(l1)
            r_hdr.addStretch(1)
            r_hdr.addWidget(val_lbl)
            tl.addLayout(r_hdr)
            tl.addWidget(slider)

        # Side-by-side Saturation & Brightness matching reference layout
        sb_grid = QGridLayout()
        sb_grid.setHorizontalSpacing(14)
        sb_grid.setVerticalSpacing(4)

        sat_h = QHBoxLayout()
        sat_lbl = QLabel("Saturation")
        sat_lbl.setStyleSheet("color: #8B95A7; font-size: 11px;")
        self.sat_val_lbl.setStyleSheet("color: #E6EAF2; font-size: 11px; font-family: Consolas, monospace;")
        sat_h.addWidget(sat_lbl)
        sat_h.addStretch(1)
        sat_h.addWidget(self.sat_val_lbl)
        sb_grid.addLayout(sat_h, 0, 0)
        sb_grid.addWidget(self.sat_slider, 1, 0)

        bri_h = QHBoxLayout()
        bri_lbl = QLabel("Brightness")
        bri_lbl.setStyleSheet("color: #8B95A7; font-size: 11px;")
        self.bri_val_lbl.setStyleSheet("color: #E6EAF2; font-size: 11px; font-family: Consolas, monospace;")
        bri_h.addWidget(bri_lbl)
        bri_h.addStretch(1)
        bri_h.addWidget(self.bri_val_lbl)
        sb_grid.addLayout(bri_h, 0, 1)
        sb_grid.addWidget(self.bri_slider, 1, 1)
        tl.addLayout(sb_grid)

        # Gradient Color Remap Section
        gr_div = QFrame()
        gr_div.setObjectName("Hairline")
        tl.addWidget(gr_div)

        gr_hdr = QHBoxLayout()
        gr_lbl = QLabel("Gradient Remap")
        gr_lbl.setStyleSheet("font-size: 12px; font-weight: 600; color: #D0D7E3;")
        gr_hdr.addWidget(gr_lbl)
        gr_hdr.addStretch(1)

        gr_flip_btn = QPushButton("⇄ Flip")
        gr_flip_btn.setFixedHeight(22)
        gr_flip_btn.setToolTip("Reverse gradient direction")
        gr_flip_btn.setStyleSheet("QPushButton { padding: 1px 7px; font-size: 11px; }")
        gr_flip_btn.clicked.connect(self._flip_grad_stops)
        gr_hdr.addWidget(gr_flip_btn)

        self.grad_toggle_btn = QPushButton("OFF")
        self.grad_toggle_btn.setCheckable(True)
        self.grad_toggle_btn.setChecked(False)
        self.grad_toggle_btn.setFixedHeight(22)
        self.grad_toggle_btn.setStyleSheet("QPushButton { padding: 1px 9px; font-size: 11px; font-weight: 600; }")
        self.grad_toggle_btn.toggled.connect(self._on_grad_toggled)
        gr_hdr.addWidget(self.grad_toggle_btn)
        tl.addLayout(gr_hdr)

        # VFX Gradient Presets (7 presets in a clean 4-column grid)
        preset_grid = QGridLayout()
        preset_grid.setSpacing(4)
        for p_idx, (p_name, p_stops) in enumerate(VFX_GRADIENT_PRESETS):
            pb = QPushButton(p_name)
            pb.setFixedHeight(22)
            pb.setStyleSheet("QPushButton { padding: 1px 6px; font-size: 11px; }")
            pb.clicked.connect(lambda _, stops=p_stops: self._apply_grad_preset(stops))
            preset_grid.addWidget(pb, p_idx // 4, p_idx % 4)
        tl.addLayout(preset_grid)

        self.grad_ramp = GradientRampWidget(self.grad_stops)
        self.grad_ramp.changed.connect(self._on_gradient_changed)
        self.grad_ramp.selectionChanged.connect(lambda _: self._sync_grad_stop_controls())
        tl.addWidget(self.grad_ramp)

        stop_row = QHBoxLayout()
        stop_row.setSpacing(6)
        self.grad_color_btn = QPushButton("#1C0300")
        self.grad_color_btn.setFixedHeight(24)
        self.grad_color_btn.clicked.connect(self._pick_grad_stop_color)
        stop_row.addWidget(self.grad_color_btn, 1)

        self.grad_pos_spin = QSpinBox()
        self.grad_pos_spin.setRange(0, 100)
        self.grad_pos_spin.setSuffix("%")
        self.grad_pos_spin.setFixedWidth(64)
        self.grad_pos_spin.valueChanged.connect(self._on_grad_stop_pos_changed)
        stop_row.addWidget(self.grad_pos_spin)

        btn_add_stop = QPushButton("+ Stop")
        btn_add_stop.setFixedHeight(24)
        btn_add_stop.setStyleSheet("QPushButton { padding: 1px 7px; font-size: 11px; }")
        btn_add_stop.clicked.connect(self._add_grad_stop)
        stop_row.addWidget(btn_add_stop)

        self.grad_del_btn = QPushButton("✕")
        self.grad_del_btn.setFixedSize(24, 24)
        self.grad_del_btn.setToolTip("Delete selected color stop")
        self.grad_del_btn.clicked.connect(self._delete_grad_stop)
        stop_row.addWidget(self.grad_del_btn)
        tl.addLayout(stop_row)

        gs_hdr = QHBoxLayout()
        gs_lbl = QLabel("Remap Strength")
        gs_lbl.setStyleSheet("color: #8B95A7; font-size: 11px;")
        self.grad_strength_lbl = QLabel("100%")
        self.grad_strength_lbl.setStyleSheet("color: #E6EAF2; font-size: 11px; font-family: Consolas, monospace;")
        gs_hdr.addWidget(gs_lbl)
        gs_hdr.addStretch(1)
        gs_hdr.addWidget(self.grad_strength_lbl)
        tl.addLayout(gs_hdr)

        self.grad_strength_slider = QSlider(Qt.Horizontal)
        self.grad_strength_slider.setRange(0, 100)
        self.grad_strength_slider.setValue(100)
        self.grad_strength_slider.valueChanged.connect(self._on_grad_strength_changed)
        tl.addWidget(self.grad_strength_slider)

        self._sync_grad_stop_controls()

        sz_div = QFrame()
        sz_div.setObjectName("Hairline")
        tl.addWidget(sz_div)

        # Change Size
        size_hdr = QHBoxLayout()
        sz_lbl = QLabel("Change Size")
        sz_lbl.setStyleSheet("font-size: 12px; font-weight: 600; color: #D0D7E3;")
        size_hdr.addWidget(sz_lbl)
        size_hdr.addStretch(1)
        for pct in (50, 100, 150, 200):
            pb = QPushButton(f"{pct}%")
            pb.setFixedHeight(24)
            pb.setStyleSheet("QPushButton { padding: 2px 7px; font-size: 11px; font-family: Consolas, monospace; }")
            pb.clicked.connect(lambda _, p=pct: self._apply_scale_preset(p))
            size_hdr.addWidget(pb)
        tl.addLayout(size_hdr)

        wh_row = QHBoxLayout()
        wh_row.setSpacing(6)
        self.width_spin = QSpinBox()
        self.width_spin.setRange(16, 4096)
        self.width_spin.setValue(512)
        self.width_spin.setPrefix("W ")
        self.width_spin.valueChanged.connect(self._on_width_changed)
        wh_row.addWidget(self.width_spin, 1)

        self.height_spin = QSpinBox()
        self.height_spin.setRange(16, 4096)
        self.height_spin.setValue(512)
        self.height_spin.setPrefix("H ")
        self.height_spin.valueChanged.connect(self._on_height_changed)
        wh_row.addWidget(self.height_spin, 1)

        self.lock_cb = QCheckBox("Lock")
        self.lock_cb.setChecked(True)
        self.lock_cb.toggled.connect(lambda c: setattr(self, "lock_aspect", c))
        wh_row.addWidget(self.lock_cb)

        self.pixel_cb = QCheckBox("Pixel")
        self.pixel_cb.toggled.connect(self._on_pixelated_changed)
        wh_row.addWidget(self.pixel_cb)
        tl.addLayout(wh_row)

        # Spine 2D VFX Optimize Section
        sp_div = QFrame()
        sp_div.setObjectName("Hairline")
        tl.addWidget(sp_div)

        sp_hdr = QHBoxLayout()
        sp_lbl = QLabel("Spine VFX Optimize")
        sp_lbl.setStyleSheet("font-size: 12px; font-weight: 600; color: #D0D7E3;")
        sp_hdr.addWidget(sp_lbl)
        sp_hdr.addStretch(1)
        self.keep_pivot_cb = QCheckBox("Keep Pivot (0,0)")
        self.keep_pivot_cb.setChecked(True)
        self.keep_pivot_cb.toggled.connect(lambda c: setattr(self, "trim_keep_pivot", c))
        sp_hdr.addWidget(self.keep_pivot_cb)
        tl.addLayout(sp_hdr)

        trim_row = QHBoxLayout()
        trim_row.setSpacing(6)
        self.auto_trim_btn = QPushButton("✂ Auto-Trim Alpha")
        self.auto_trim_btn.setToolTip("Trim transparent margins uniformly across all frames (even px for Spine Atlas)")
        self.auto_trim_btn.clicked.connect(self._run_auto_trim)
        trim_row.addWidget(self.auto_trim_btn, 1)

        self.clear_trim_btn = QPushButton("✕")
        self.clear_trim_btn.setFixedWidth(28)
        self.clear_trim_btn.setToolTip("Clear Auto-Trim")
        self.clear_trim_btn.setVisible(False)
        self.clear_trim_btn.clicked.connect(self._clear_auto_trim)
        trim_row.addWidget(self.clear_trim_btn)
        tl.addLayout(trim_row)

        self.trim_info_lbl = QLabel("")
        self.trim_info_lbl.setStyleSheet("color: #38BDF8; font-size: 11px; font-family: Consolas, monospace;")
        self.trim_info_lbl.setVisible(False)
        tl.addWidget(self.trim_info_lbl)

        sp_ops_row = QHBoxLayout()
        sp_ops_row.setSpacing(5)
        self.flip_h_btn = QPushButton("⇄ Flip H")
        self.flip_h_btn.setCheckable(True)
        self.flip_h_btn.toggled.connect(self._on_spine_transform_changed)
        sp_ops_row.addWidget(self.flip_h_btn, 1)

        self.flip_v_btn = QPushButton("⇅ Flip V")
        self.flip_v_btn.setCheckable(True)
        self.flip_v_btn.toggled.connect(self._on_spine_transform_changed)
        sp_ops_row.addWidget(self.flip_v_btn, 1)

        self.rev_btn = QPushButton("↺ Reverse")
        self.rev_btn.setCheckable(True)
        self.rev_btn.toggled.connect(self._on_spine_frame_ops_changed)
        sp_ops_row.addWidget(self.rev_btn, 1)

        self.decim_btn = QPushButton("½ Frames")
        self.decim_btn.setCheckable(True)
        self.decim_btn.setToolTip("Reduce frame count by half (60fps → 30fps, cuts 50% Atlas size)")
        self.decim_btn.toggled.connect(self._on_spine_frame_ops_changed)
        sp_ops_row.addWidget(self.decim_btn, 1)
        tl.addLayout(sp_ops_row)

        tl.addStretch(1)
        self.tools_scroll.setWidget(tools_inner)
        right_l.addWidget(self.tools_scroll, 0)

        # Sticky Save & Export Footer (pinned below tools_scroll so buttons are NEVER clipped)
        self.sticky_actions_bar = QFrame()
        self.sticky_actions_bar.setObjectName("ToolsBar")
        self.sticky_actions_bar.setVisible(False)
        sa_v = QVBoxLayout(self.sticky_actions_bar)
        sa_v.setContentsMargins(14, 10, 14, 10)
        sa_v.setSpacing(6)

        act_row1 = QHBoxLayout()
        act_row1.setSpacing(6)
        overwrite_btn = QPushButton("Overwrite (Auto-Backup)")
        overwrite_btn.setObjectName("PrimaryBtn")
        overwrite_btn.setFixedHeight(32)
        overwrite_btn.setToolTip("Automatically backs up originals into .vfx_backup/ before overwriting")
        overwrite_btn.clicked.connect(self._overwrite_current_sequence)
        act_row1.addWidget(overwrite_btn, 1)

        create_new_btn = QPushButton("Save as New")
        create_new_btn.setFixedHeight(32)
        create_new_btn.clicked.connect(self._save_as_new_sequence)
        act_row1.addWidget(create_new_btn, 1)
        sa_v.addLayout(act_row1)

        act_row2 = QHBoxLayout()
        act_row2.setSpacing(6)
        btn_sheet = QPushButton("⊞ Sheet .png")
        btn_sheet.setToolTip("Export transparent Sprite Sheet / Flipbook PNG")
        btn_sheet.clicked.connect(self._export_sprite_sheet)
        act_row2.addWidget(btn_sheet)

        btn_rename_seq = QPushButton("Rename")
        btn_rename_seq.clicked.connect(lambda: self.current_sequence and self._rename_sequence(self.current_sequence))
        act_row2.addWidget(btn_rename_seq)

        btn_del_seq = QPushButton("Delete")
        btn_del_seq.setObjectName("DangerBtn")
        btn_del_seq.clicked.connect(lambda: self.current_sequence and self._delete_sequence(self.current_sequence))
        act_row2.addWidget(btn_del_seq)
        act_row2.addStretch(1)
        sa_v.addLayout(act_row2)

        right_l.addWidget(self.sticky_actions_bar, 0)

        splitter.addWidget(right_panel)
        splitter.setSizes([720, 580])

        # ==================== BOTTOM VIEW BAR ====================
        bottom_bar = QFrame()
        bottom_bar.setObjectName("BottomBar")
        bottom_bar.setFixedHeight(38)
        bot_l = QHBoxLayout(bottom_bar)
        bot_l.setContentsMargins(14, 0, 14, 0)
        bot_l.setSpacing(10)

        self.bottom_status_lbl = QLabel("No folder open")
        self.bottom_status_lbl.setObjectName("MutedMeta")
        bot_l.addWidget(self.bottom_status_lbl)

        bot_l.addStretch(1)

        # Frame 1 | Mid Frame segmented control
        fm_box = QFrame()
        fm_box.setObjectName("SegGroup")
        fm_l = QHBoxLayout(fm_box)
        fm_l.setContentsMargins(2, 2, 2, 2)
        fm_l.setSpacing(2)
        for fid, flabel in (("first", "Frame 1"), ("middle", "Mid Frame")):
            btn = QPushButton(flabel)
            btn.setObjectName("SegBtn")
            btn.setProperty("active", "true" if fid == "first" else "false")
            btn.clicked.connect(lambda _, m=fid: self._set_thumb_mode(m))
            self.frame_mode_btns[fid] = btn
            fm_l.addWidget(btn)
        bot_l.addWidget(fm_box)

        # 2 | 3 | 4 Columns segmented control
        col_box = QFrame()
        col_box.setObjectName("SegGroup")
        col_l = QHBoxLayout(col_box)
        col_l.setContentsMargins(2, 2, 2, 2)
        col_l.setSpacing(2)
        for c in (2, 3, 4):
            btn = QPushButton(str(c))
            btn.setObjectName("SegBtn")
            btn.setFixedWidth(28)
            btn.setProperty("active", "true" if c == self.columns else "false")
            btn.clicked.connect(lambda _, val=c: self._set_columns(val))
            self.col_btns[c] = btn
            col_l.addWidget(btn)
        bot_l.addWidget(col_box)

        root_layout.addWidget(bottom_bar)

    def _toggle_tools_drawer(self, checked: bool):
        self.tools_scroll.setVisible(checked)
        self.sticky_actions_bar.setVisible(checked)
        self.tools_toggle_btn.setText("⚙ Tools ▾" if checked else "⚙ Tools ▴")

    def _bind_shortcuts(self):
        QShortcut(QKeySequence(Qt.Key_Space), self, activated=self._toggle_play)
        QShortcut(QKeySequence(Qt.Key_Left), self, activated=lambda: self._step_frame(-1))
        QShortcut(QKeySequence(Qt.Key_Right), self, activated=lambda: self._step_frame(1))
        QShortcut(QKeySequence("L"), self, activated=self._cycle_loop_mode)
        QShortcut(QKeySequence("R"), self, activated=lambda: self.canvas.reset_view())
        QShortcut(QKeySequence("O"), self, activated=lambda: self.onion_btn.toggle())
        QShortcut(QKeySequence("P"), self, activated=self._cycle_pivot_mode)
        QShortcut(QKeySequence("G"), self, activated=lambda: self.add_blend_btn.toggle())
        QShortcut(QKeySequence("T"), self, activated=lambda: self.tools_toggle_btn.toggle())

    def _open_second_window(self):
        next_idx = len(OPEN_WINDOWS) + 1
        win2 = MainWindow(window_index=next_idx)
        OPEN_WINDOWS.append(win2)
        screen = QApplication.primaryScreen()
        if screen:
            avail = screen.availableGeometry()
            half_w = max(720, avail.width() // 2)
            win2.resize(half_w, avail.height() - 40)
            if self.width() > half_w + 40:
                self.resize(half_w, avail.height() - 40)
                self.move(avail.left(), avail.top())
                win2.move(avail.left() + half_w, avail.top())
            else:
                win2.move(min(avail.right() - half_w, self.x() + 48), min(avail.bottom() - 200, self.y() + 32))
        win2.show()
        win2.raise_()
        win2.activateWindow()

    def _toggle_sidebar(self):
        self.sidebar.setVisible(not self.sidebar.isVisible())

    def _set_filter_mode(self, mode: str, folder_path: Optional[Path] = None):
        self.filter_mode = mode
        self.filter_folder_path = folder_path
        if mode == "folder" and folder_path is not None:
            self.active_folder = folder_path
        self._refresh_sidebar()
        self._render_explorer()

    def _toggle_favorite(self, seq: VfxSequence):
        if seq.seq_id in self.favorite_ids:
            self.favorite_ids.remove(seq.seq_id)
        else:
            self.favorite_ids.add(seq.seq_id)
        self._refresh_sidebar()
        self._render_explorer()

    def dragEnterEvent(self, event):
        mime = event.mimeData()
        if mime.hasFormat(INTERNAL_MIME) or mime.hasUrls():
            event.acceptProposedAction()

    def dropEvent(self, event):
        mime = event.mimeData()
        if not self.active_folder or not self.active_folder.exists():
            return
        payload = parse_internal_drag_payload(mime)
        if payload is not None:
            is_shift = bool(event.modifiers() & Qt.ShiftModifier)
            self._handle_payload_drop(self.active_folder, payload, is_shift)
            event.acceptProposedAction()
            return
        if mime.hasUrls():
            paths = [Path(u.toLocalFile()) for u in mime.urls() if u.isLocalFile()]
            if paths:
                self._import_external_paths_to_folder(self.active_folder, paths)
                event.acceptProposedAction()

    def resizeEvent(self, event):
        super().resizeEvent(event)
        self._scroll_lazy_timer.start(60)

    def _load_root_path(self, folder: Path, mark_as_default: bool = False):
        resolved = folder.resolve()
        if not resolved.exists() or not resolved.is_dir():
            QMessageBox.warning(self, "Folder Not Found", f"This folder no longer exists:\\n{resolved}")
            return
        self.root_dir = resolved
        self.active_folder = self.root_dir
        self.filter_mode = "all"
        self.filter_folder_path = None
        cfg = load_app_config()
        path_str = str(resolved)
        recents = [p for p in cfg.get("recent_folders", []) if p.lower() != path_str.lower()]
        recents.insert(0, path_str)
        cfg["recent_folders"] = recents[:MAX_RECENT_FOLDERS]
        if mark_as_default:
            cfg["default_folder"] = path_str
        save_app_config(cfg)
        self._reload_from_disk(select_first=True)

    def _autoload_default_folder(self):
        if self.root_dir is not None:
            return
        cfg = load_app_config()
        default_str = cfg.get("default_folder", "")
        if default_str:
            p = Path(default_str)
            if p.exists() and p.is_dir():
                self._load_root_path(p)
                return
        for rec_str in cfg.get("recent_folders", []):
            p = Path(rec_str)
            if p.exists() and p.is_dir():
                self._load_root_path(p)
                return

    def _set_default_folder_path(self, path_str: str):
        cfg = load_app_config()
        cfg["default_folder"] = path_str
        if path_str:
            recents = [p for p in cfg.get("recent_folders", []) if p.lower() != path_str.lower()]
            recents.insert(0, path_str)
            cfg["recent_folders"] = recents[:MAX_RECENT_FOLDERS]
        save_app_config(cfg)

    def _pick_default_folder(self):
        chosen = QFileDialog.getExistingDirectory(self, "Choose Default VFX Folder (auto-opens on startup)")
        if not chosen:
            return
        self._load_root_path(Path(chosen), mark_as_default=True)

    def _clear_recent_folders(self):
        cfg = load_app_config()
        cfg["recent_folders"] = []
        save_app_config(cfg)

    def _show_recent_menu(self):
        cfg = load_app_config()
        default_str = cfg.get("default_folder", "")
        recents = cfg.get("recent_folders", [])

        menu = QMenu(self)
        if self.root_dir and self.root_dir.exists():
            cur_str = str(self.root_dir.resolve())
            if default_str and default_str.lower() == cur_str.lower():
                act_unpin = QAction(f"★ Default folder: {self.root_dir.name} (Unpin)", self)
                act_unpin.triggered.connect(lambda: self._set_default_folder_path(""))
                menu.addAction(act_unpin)
            else:
                act_pin = QAction(f"☆ Set '{self.root_dir.name}' as Default Folder", self)
                act_pin.triggered.connect(lambda: self._set_default_folder_path(cur_str))
                menu.addAction(act_pin)

        act_pick_def = QAction("Choose Default Folder...", self)
        act_pick_def.triggered.connect(self._pick_default_folder)
        menu.addAction(act_pick_def)

        menu.addSeparator()
        if recents:
            for rec_str in recents:
                p = Path(rec_str)
                is_def = bool(default_str and default_str.lower() == rec_str.lower())
                prefix = "★ " if is_def else "   "
                label = f"{prefix}{p.name}  —  {rec_str}"
                if len(label) > 76:
                    label = f"{prefix}{p.name}  —  ...{rec_str[-46:]}"
                act = QAction(label, self)
                if not p.exists():
                    act.setEnabled(False)
                    act.setText(f"{label} (missing)")
                else:
                    act.triggered.connect(lambda _, target=p: self._load_root_path(target))
                menu.addAction(act)
            menu.addSeparator()
            act_clear = QAction("Clear Recent History", self)
            act_clear.triggered.connect(self._clear_recent_folders)
            menu.addAction(act_clear)
        else:
            empty_act = QAction("No recent folders yet", self)
            empty_act.setEnabled(False)
            menu.addAction(empty_act)

        menu.exec(self.recent_btn.mapToGlobal(QPoint(0, self.recent_btn.height() + 4)))

    def _open_root_folder(self):
        chosen = QFileDialog.getExistingDirectory(self, "Select Root Folder Containing VFX Folders")
        if not chosen:
            return
        self._load_root_path(Path(chosen))

    def _schedule_rescan(self):
        if not self._suppress_watch:
            self._rescan_timer.start(250)

    def _update_watcher(self):
        existing = self.fs_watcher.directories()
        if existing:
            self.fs_watcher.removePaths(existing)
        if not self.root_dir or not self.root_dir.exists():
            return
        watch_dirs = [str(self.root_dir)]
        for folder_path, _, _ in self.folders:
            if folder_path.exists():
                watch_dirs.append(str(folder_path))
        self.fs_watcher.addPaths(list(set(watch_dirs)))

    def _reload_from_disk(self, select_first: bool = False, prefer_seq_id: Optional[str] = None):
        if not self.root_dir or not self.root_dir.exists():
            return
        self.folders = scan_root_folder(self.root_dir)
        self.seq_by_id = {}
        total_seqs = 0
        for _, _, seqs in self.folders:
            total_seqs += len(seqs)
            for s in seqs:
                self.seq_by_id[s.seq_id] = s

        if self.active_folder is None or not self.active_folder.exists():
            self.active_folder = self.folders[0][0] if self.folders else self.root_dir

        self._update_watcher()
        self.root_summary.setText(f"/ {self.root_dir.name} · {total_seqs} fx · Live Sync")
        self.bottom_status_lbl.setText(f"{self.root_dir.name} · {len(self.folders)} folders · {total_seqs} fx")
        self._refresh_sidebar()
        self._render_explorer()

        if prefer_seq_id and prefer_seq_id in self.seq_by_id:
            self._select_sequence(self.seq_by_id[prefer_seq_id])
        elif select_first and self.seq_by_id:
            first_seq = next(iter(self.seq_by_id.values()))
            self._select_sequence(first_seq)
        elif self.current_sequence and self.current_sequence.seq_id not in self.seq_by_id:
            self._clear_preview()

    def _refresh_sidebar(self):
        total_seqs = len(self.seq_by_id)
        fav_count = sum(1 for sid in self.favorite_ids if sid in self.seq_by_id)
        self.all_seq_row.set_count(total_seqs)
        self.fav_seq_row.set_count(fav_count)
        self.all_seq_row.set_active(self.filter_mode == "all")
        self.fav_seq_row.set_active(self.filter_mode == "favorites")
        self.folders_count_lbl.setText(f"Folders  {len(self.folders)}")

        while self.sidebar_folders_layout.count():
            item = self.sidebar_folders_layout.takeAt(0)
            w = item.widget()
            if w:
                w.deleteLater()
        self.sidebar_folder_rows.clear()

        for folder_path, group_name, seqs in self.folders:
            is_act = self.filter_mode == "folder" and self.filter_folder_path == folder_path
            row = SidebarNavRow("📁", group_name, len(seqs), folder_path=folder_path, active=is_act)
            row.clicked.connect(lambda fp=folder_path: self._set_filter_mode("folder", fp))
            row.externalDropped.connect(self._import_external_paths_to_folder)
            row.payloadDropped.connect(self._handle_payload_drop)
            self.sidebar_folder_rows[folder_path] = row
            self.sidebar_folders_layout.addWidget(row)

        self.sidebar_folders_layout.addStretch(1)

    def _request_thumb(self, key: str, fp: Path, box: ThumbImageBox):
        if key in self.pending_thumb_boxes:
            self.pending_thumb_boxes[key].append(box)
            return
        self.pending_thumb_boxes[key] = [box]
        self.thumb_pool.start(ThumbLoadRunnable(key, fp, self.thumb_signals))

    def _on_thumb_decoded(self, key: str, img: QImage):
        pm = QPixmap.fromImage(img)
        self.thumb_cache.put(key, pm)
        boxes = self.pending_thumb_boxes.pop(key, [])
        for box in boxes:
            try:
                box.on_thumb_ready()
            except RuntimeError:
                pass

    def _load_visible_thumbnails(self):
        viewport = self.scroll_area.viewport()
        if not viewport:
            return
        vp_rect = QRect(0, -180, viewport.width(), viewport.height() + 360)
        for card in self.cards.values():
            top_left = card.mapTo(viewport, QPoint(0, 0))
            card_rect = QRect(top_left, card.size())
            if vp_rect.intersects(card_rect):
                card.thumb_box.ensure_loaded_if_visible()

    def _render_explorer(self):
        while self.explorer_layout.count():
            item = self.explorer_layout.takeAt(0)
            w = item.widget()
            if w:
                w.deleteLater()
        self.cards.clear()

        query = self.search_input.text().strip().lower()
        if not self.folders:
            empty = QLabel("Click '+ Import Folder' to open a root VFX folder (optimized for 1,000+ files).")
            empty.setStyleSheet("color: #7E8799; font-size: 13px; padding: 48px;")
            empty.setAlignment(Qt.AlignCenter)
            self.explorer_layout.addWidget(empty)
            self.explorer_layout.addStretch(1)
            return

        thumb_h = {2: 185, 3: 145, 4: 118}.get(self.columns, 165)

        for folder_path, group_name, sequences in self.folders:
            if self.filter_mode == "folder" and self.filter_folder_path != folder_path:
                continue

            filtered = []
            for s in sequences:
                if self.filter_mode == "favorites" and s.seq_id not in self.favorite_ids:
                    continue
                if query and query not in s.name.lower() and query not in group_name.lower():
                    continue
                filtered.append(s)

            if (query or self.filter_mode == "favorites") and not filtered:
                continue

            sec = FolderDropSection(folder_path)
            sec.externalDropped.connect(self._import_external_paths_to_folder)
            sec.payloadDropped.connect(self._handle_payload_drop)

            sec_l = QVBoxLayout(sec)
            sec_l.setContentsMargins(6, 6, 6, 6)
            sec_l.setSpacing(12)

            hdr = QHBoxLayout()
            hdr.setSpacing(10)

            lbl = QLabel(group_name)
            lbl.setStyleSheet("font-size: 13px; font-weight: 700; color: #F3F6FC;")
            hdr.addWidget(lbl)

            line = QFrame()
            line.setObjectName("Hairline")
            hdr.addWidget(line, 1)

            add_btn = QPushButton("↑ Add Files")
            add_btn.setObjectName("GhostBtn")
            add_btn.clicked.connect(lambda _, fp=folder_path: self._add_files_to_folder(fp))
            hdr.addWidget(add_btn)

            cnt = QLabel(f"{len(filtered)} fx")
            cnt.setStyleSheet("color: #6B7280; font-family: Consolas, monospace; font-size: 11px;")
            hdr.addWidget(cnt)
            sec_l.addLayout(hdr)

            if not filtered:
                hint = QLabel("Empty folder — drag & drop PNG files here or click Add Files")
                hint.setStyleSheet("color: #6B7280; font-size: 11px; padding: 18px; border: 1px dashed #232834; border-radius: 8px;")
                hint.setAlignment(Qt.AlignCenter)
                sec_l.addWidget(hint)
            else:
                grid = QGridLayout()
                grid.setSpacing(14)
                # Keep equal column widths even when a folder has fewer items than self.columns
                for col_i in range(self.columns):
                    grid.setColumnStretch(col_i, 1)

                for idx, seq in enumerate(filtered):
                    card = ThumbnailCard(
                        seq,
                        self.thumb_cache,
                        self._request_thumb,
                        lambda: self.hover_preview_enabled,
                        window_id=self.window_id,
                        thumb_height=thumb_h,
                        is_favorite=(seq.seq_id in self.favorite_ids),
                        use_mid_frame=self.use_mid_thumb,
                    )
                    card.pressed.connect(self._on_card_pressed)
                    card.clicked.connect(self._on_card_clicked)
                    card.favoriteToggled.connect(self._toggle_favorite)
                    card.renameRequested.connect(self._rename_sequence)
                    card.deleteRequested.connect(self._delete_sequence)
                    if self._selected_seq_id and seq.seq_id == self._selected_seq_id:
                        card.set_selected(True)
                    self.cards[seq.seq_id] = card
                    grid.addWidget(card, idx // self.columns, idx % self.columns)

                if len(filtered) < self.columns:
                    for pad_col in range(len(filtered), self.columns):
                        spacer = QWidget()
                        spacer.setStyleSheet("background: transparent;")
                        grid.addWidget(spacer, 0, pad_col)

                sec_l.addLayout(grid)

            self.explorer_layout.addWidget(sec)

        self.explorer_layout.addStretch(1)
        QTimer.singleShot(30, self._load_visible_thumbnails)

    def _set_selected_card_highlight(self, seq_id: Optional[str]):
        """O(1) card highlight update — never loops over all cards or freezes on 1,000+ VFX."""
        if self._selected_seq_id == seq_id:
            return
        if self._selected_seq_id and self._selected_seq_id in self.cards:
            try:
                self.cards[self._selected_seq_id].set_selected(False)
            except RuntimeError:
                pass
        self._selected_seq_id = seq_id
        if seq_id and seq_id in self.cards:
            try:
                self.cards[seq_id].set_selected(True)
            except RuntimeError:
                pass

    def _on_card_pressed(self, seq: VfxSequence):
        self.active_folder = seq.folder_path
        self._set_selected_card_highlight(seq.seq_id)

    def _on_card_clicked(self, seq: VfxSequence):
        self.active_folder = seq.folder_path
        self._select_sequence(seq)

    def _clear_preview(self):
        self.timer.stop()
        self.is_playing = False
        self.play_btn.setText("▶")
        self.current_sequence = None
        self._set_selected_card_highlight(None)
        self.preview_frame_cache.clear()
        self.canvas.set_frame_pixmap(None)
        self.seq_name_label.setText("No sequence selected")
        self.seq_meta_label.setText("—")

    def _effective_frame_indices(self) -> List[int]:
        if not self.current_sequence or not self.current_sequence.frame_paths:
            return []
        indices = list(range(0, len(self.current_sequence.frame_paths), self.decimate_step))
        if self.reverse_frames:
            indices.reverse()
        return indices

    def _select_sequence(self, seq: VfxSequence):
        self.timer.stop()
        self.is_playing = False
        self.play_btn.setText("▶")
        self.play_direction = 1
        self.preview_frame_cache.clear()

        self.current_sequence = seq
        self.current_frame_idx = 0
        self._set_selected_card_highlight(seq.seq_id)

        # Clear sequence-specific trim box when switching sequence
        self.trim_box = None
        self.clear_trim_btn.setVisible(False)
        self.trim_info_lbl.setVisible(False)

        if seq.frame_paths:
            # Ultra-fast header-only read (<0.2ms, decodes ZERO pixels!)
            sz = QImageReader(str(seq.frame_paths[0])).size()
            if sz.isValid() and sz.width() > 0 and sz.height() > 0:
                self.orig_w, self.orig_h = sz.width(), sz.height()
            else:
                with Image.open(seq.frame_paths[0]) as first_im:
                    self.orig_w, self.orig_h = first_im.size
            self.base_w, self.base_h = self.orig_w, self.orig_h
            self._updating_size = True
            self.target_w, self.target_h = self.orig_w, self.orig_h
            self.width_spin.setValue(self.orig_w)
            self.height_spin.setValue(self.orig_h)
            self._updating_size = False

        eff_count = len(self._effective_frame_indices())
        self.scrubber.blockSignals(True)
        self.scrubber.setMinimum(0)
        self.scrubber.setMaximum(max(0, eff_count - 1))
        self.scrubber.setValue(0)
        self.scrubber.blockSignals(False)

        self._show_frame(0)
        if eff_count > 1:
            self._start_playback()

    def _is_tools_modified(self) -> bool:
        return (
            self.hue_deg != 0
            or self.sat_pct != 100
            or self.bri_pct != 100
            or self.tint_pct != 0
            or (self.grad_enabled and self.grad_strength > 0)
            or self.trim_box is not None
            or self.flip_h
            or self.flip_v
            or (self.base_w > 0 and (self.target_w != self.base_w or self.target_h != self.base_h))
        )

    def _get_preview_pixmap(self, raw_idx: int) -> Optional[QPixmap]:
        if not self.current_sequence or not (0 <= raw_idx < len(self.current_sequence.frame_paths)):
            return None
        cached = self.preview_frame_cache.get(raw_idx)
        if cached is not None:
            self.preview_frame_cache.move_to_end(raw_idx)
            return cached

        fp = self.current_sequence.frame_paths[raw_idx]
        if not self._is_tools_modified():
            pm = QPixmap(str(fp))
        else:
            with Image.open(fp) as im:
                processed = apply_color_and_size(
                    im,
                    self.hue_deg,
                    self.sat_pct,
                    self.bri_pct,
                    self.tint_hex,
                    self.tint_pct,
                    self.tint_mode,
                    self.target_w,
                    self.target_h,
                    self.pixelated,
                    trim_box=self.trim_box,
                    flip_h=self.flip_h,
                    flip_v=self.flip_v,
                    grad_enabled=self.grad_enabled,
                    grad_strength=self.grad_strength,
                    grad_stops=self.grad_stops,
                )
            pm = pil_to_pixmap(processed)

        self.preview_frame_cache[raw_idx] = pm
        self.preview_frame_cache.move_to_end(raw_idx)
        while len(self.preview_frame_cache) > MAX_PREVIEW_FRAMES_IN_RAM:
            self.preview_frame_cache.popitem(last=False)
        return pm

    def _show_frame(self, idx: int):
        if not self.current_sequence or not self.current_sequence.frame_paths:
            return
        eff_indices = self._effective_frame_indices()
        total = len(eff_indices)
        if total == 0:
            return
        idx = max(0, min(total - 1, idx))
        self.current_frame_idx = idx

        raw_idx = eff_indices[idx]
        fp = self.current_sequence.frame_paths[raw_idx]
        counter = f"{idx + 1:02d} / {total:02d}"
        pm = self._get_preview_pixmap(raw_idx)

        prev_pm = None
        next_pm = None
        if self.onion_skin and total > 1:
            prev_pm = self._get_preview_pixmap(eff_indices[(idx - 1) % total])
            next_pm = self._get_preview_pixmap(eff_indices[(idx + 1) % total])

        self.canvas.set_frame_pixmap(pm, fp.name, counter, prev_pm=prev_pm, next_pm=next_pm)

        self.scrubber.blockSignals(True)
        self.scrubber.setValue(idx)
        self.scrubber.blockSignals(False)

        vram_text = format_vram_estimate(self.target_w, self.target_h, total)
        self.seq_name_label.setText(self.current_sequence.name)
        self.seq_meta_label.setText(
            f"{self.current_sequence.group_name} · {total}f · {self.target_w}×{self.target_h} · {vram_text}"
        )

    # =========================================================================
    # DIRECT STREAMING OPERATIONS
    # =========================================================================
    def _existing_seq_names_in_folder(self, folder_path: Path) -> Dict[str, VfxSequence]:
        out: Dict[str, VfxSequence] = {}
        for fp, _, seqs in self.folders:
            if fp.resolve() == folder_path.resolve():
                for s in seqs:
                    out[s.name.lower()] = s
                break
        return out

    def _suggest_unique_name(self, base: str, existing_lower: set) -> str:
        if base.lower() not in existing_lower:
            return base
        n = 2
        while f"{base}_{n}".lower() in existing_lower:
            n += 1
        return f"{base}_{n}"

    def _create_new_folder(self):
        if not self.root_dir:
            QMessageBox.information(self, "No Folder Open", "Please click '+ Import Folder' first.")
            return
        name, ok = QInputDialog.getText(self, "Create New VFX Folder", "Enter new folder name:")
        if not ok or not name.strip():
            return
        clean = name.strip()
        if re.search(r'[\\\\/:*?"<>|]', clean):
            QMessageBox.warning(self, "Invalid Name", "Folder name contains invalid characters.")
            return
        new_dir = self.root_dir / clean
        self._suppress_watch = True
        try:
            new_dir.mkdir(parents=True, exist_ok=True)
            self.active_folder = new_dir
        finally:
            self._suppress_watch = False
        self._reload_from_disk()

    def _add_files_to_folder(self, target: Path):
        if not target.exists():
            return
        files, _ = QFileDialog.getOpenFileNames(
            self,
            f"Select PNG sequence files to add to {target.name}",
            str(target),
            "Images (*.png *.webp *.jpg *.jpeg)",
        )
        if files:
            self._import_external_paths_to_folder(target, [Path(f) for f in files])

    def _import_external_paths_to_folder(self, target_folder: Path, dropped_paths: List[Path]):
        if not target_folder.exists():
            return
        flat_images: List[Path] = []
        for p in dropped_paths:
            if p.is_file() and p.suffix.lower() in IMAGE_EXTS:
                flat_images.append(p)
            elif p.is_dir():
                for cur, _, fs in os.walk(p):
                    for fn in fs:
                        fp = Path(cur) / fn
                        if fp.suffix.lower() in IMAGE_EXTS:
                            flat_images.append(fp)

        if not flat_images:
            return

        incoming_seqs = split_files_into_sequences(target_folder, target_folder.name, flat_images)
        existing_map = self._existing_seq_names_in_folder(target_folder)
        existing_lower = set(existing_map.keys())
        last_seq_id: Optional[str] = None

        self._suppress_watch = True
        try:
            for seq in incoming_seqs:
                target_name = seq.name
                overwrite_old: Optional[VfxSequence] = None

                if target_name.lower() in existing_lower:
                    suggested = self._suggest_unique_name(target_name, existing_lower)
                    dlg = ConflictDialog(self, seq.name, target_folder.name, existing_lower, suggested)
                    if dlg.exec() != QDialog.Accepted:
                        continue
                    action, new_name = dlg.result_action()
                    if action == "skip":
                        continue
                    elif action == "overwrite":
                        overwrite_old = existing_map.get(target_name.lower())
                    else:
                        target_name = new_name

                if overwrite_old:
                    for old_fp in overwrite_old.frame_paths:
                        if old_fp.exists():
                            old_fp.unlink(missing_ok=True)

                total = len(seq.frame_paths)
                for idx, src_fp in enumerate(seq.frame_paths):
                    if target_name == seq.name:
                        dest_name = src_fp.name
                    else:
                        dest_name = build_frame_filename(
                            target_name,
                            idx,
                            seq.frame_numbers[idx],
                            seq.separator,
                            seq.padding,
                            seq.tail_suffix,
                            seq.extension,
                            total,
                        )
                    dest_fp = target_folder / dest_name
                    if src_fp.resolve() != dest_fp.resolve():
                        shutil.copy2(str(src_fp), str(dest_fp))

                existing_lower.add(target_name.lower())
                last_seq_id = f"{target_folder.resolve()}::{target_name.lower()}::{seq.extension}"
        finally:
            self._suppress_watch = False

        self.thumb_cache.clear()
        self.active_folder = target_folder
        self._reload_from_disk(prefer_seq_id=last_seq_id)

    def _handle_payload_drop(self, target_folder: Path, payload: dict, is_shift: bool = False):
        src_win_id = payload.get("win_id", "")
        seq_id = payload.get("seq_id", "")
        if src_win_id == self.window_id and seq_id in self.seq_by_id:
            self._move_sequence_to_folder(target_folder, seq_id)
            return

        # Cross-window drag & drop (Window 1 <-> Window 2)
        paths = [Path(p) for p in payload.get("paths", []) if Path(p).exists()]
        if not paths:
            return
        src_folder = paths[0].parent.resolve()
        if src_folder == target_folder.resolve():
            return

        self._import_external_paths_to_folder(target_folder, paths)

        # Hold Shift while dropping across windows to Move instead of Copy
        if is_shift:
            for src_fp in paths:
                if src_fp.exists():
                    src_fp.unlink(missing_ok=True)
            for win in list(OPEN_WINDOWS):
                if win.window_id == src_win_id:
                    win.thumb_cache.clear()
                    win._reload_from_disk()
                    break

    def _move_sequence_to_folder(self, target_folder: Path, seq_id: str):
        seq = self.seq_by_id.get(seq_id)
        if not seq or seq.folder_path.resolve() == target_folder.resolve():
            return

        existing_map = self._existing_seq_names_in_folder(target_folder)
        existing_lower = set(existing_map.keys())
        target_name = seq.name
        overwrite_old: Optional[VfxSequence] = None

        if target_name.lower() in existing_lower:
            suggested = self._suggest_unique_name(target_name, existing_lower)
            dlg = ConflictDialog(self, seq.name, target_folder.name, existing_lower, suggested)
            if dlg.exec() != QDialog.Accepted:
                return
            action, new_name = dlg.result_action()
            if action == "skip":
                return
            elif action == "overwrite":
                overwrite_old = existing_map.get(target_name.lower())
            else:
                target_name = new_name

        self._suppress_watch = True
        try:
            if overwrite_old:
                for old_fp in overwrite_old.frame_paths:
                    old_fp.unlink(missing_ok=True)
            total = len(seq.frame_paths)
            for idx, src_fp in enumerate(seq.frame_paths):
                if target_name == seq.name:
                    dest_name = src_fp.name
                else:
                    dest_name = build_frame_filename(
                        target_name,
                        idx,
                        seq.frame_numbers[idx],
                        seq.separator,
                        seq.padding,
                        seq.tail_suffix,
                        seq.extension,
                        total,
                    )
                shutil.move(str(src_fp), str(target_folder / dest_name))
        finally:
            self._suppress_watch = False

        self.thumb_cache.clear()
        self.active_folder = target_folder
        new_id = f"{target_folder.resolve()}::{target_name.lower()}::{seq.extension}"
        if seq_id in self.favorite_ids:
            self.favorite_ids.discard(seq_id)
            self.favorite_ids.add(new_id)
        self._reload_from_disk(prefer_seq_id=new_id)

    def _rename_sequence(self, seq: VfxSequence):
        new_name, ok = QInputDialog.getText(
            self, "Rename Sequence", f"New name for {seq.name} ({len(seq.frame_paths)} frames):", text=seq.name
        )
        if not ok or not new_name.strip() or new_name.strip() == seq.name:
            return
        clean = new_name.strip()
        if re.search(r'[\\\\/:*?"<>|]', clean):
            QMessageBox.warning(self, "Invalid Name", "The name contains invalid characters.")
            return
        existing_lower = set(self._existing_seq_names_in_folder(seq.folder_path).keys())
        if clean.lower() in existing_lower and clean.lower() != seq.name.lower():
            QMessageBox.warning(self, "Duplicate Name", f"The name '{clean}' already exists in this folder.")
            return

        self._suppress_watch = True
        try:
            total = len(seq.frame_paths)
            for idx, src_fp in enumerate(seq.frame_paths):
                dest_name = build_frame_filename(
                    clean,
                    idx,
                    seq.frame_numbers[idx],
                    seq.separator,
                    seq.padding,
                    seq.tail_suffix,
                    seq.extension,
                    total,
                )
                src_fp.rename(seq.folder_path / dest_name)
        finally:
            self._suppress_watch = False

        self.thumb_cache.clear()
        new_id = f"{seq.folder_path.resolve()}::{clean.lower()}::{seq.extension}"
        if seq.seq_id in self.favorite_ids:
            self.favorite_ids.discard(seq.seq_id)
            self.favorite_ids.add(new_id)
        self._reload_from_disk(prefer_seq_id=new_id)

    def _delete_sequence(self, seq: VfxSequence):
        reply = QMessageBox.question(
            self,
            "Delete Sequence",
            f"Permanently delete sequence '{seq.name}' ({len(seq.frame_paths)} image files) in folder {seq.group_name}?",
        )
        if reply != QMessageBox.Yes:
            return

        self._suppress_watch = True
        try:
            for fp in seq.frame_paths:
                fp.unlink(missing_ok=True)
        finally:
            self._suppress_watch = False

        self.favorite_ids.discard(seq.seq_id)
        self.thumb_cache.clear()
        self._reload_from_disk()

    def _overwrite_current_sequence(self):
        if not self.current_sequence:
            return
        seq = self.current_sequence
        eff_indices = self._effective_frame_indices()
        if not eff_indices:
            return
        orig_vram = len(seq.frame_paths) * max(1, self.orig_w) * max(1, self.orig_h) * 4
        next_vram = len(eff_indices) * max(1, self.target_w) * max(1, self.target_h) * 4
        diff_mb = (orig_vram - next_vram) / (1024 * 1024)
        vram_note = f"Saves {diff_mb:.2f} MB VRAM" if diff_mb > 0.01 else (f"+{abs(diff_mb):.2f} MB VRAM" if diff_mb < -0.01 else "Same VRAM")
        reply = QMessageBox.question(
            self,
            "Confirm Backup & Overwrite",
            (
                f"Sequence: {seq.name}\\n"
                f"Frames: {len(seq.frame_paths)} → {len(eff_indices)}\\n"
                f"Size: {self.orig_w}×{self.orig_h} → {self.target_w}×{self.target_h} ({vram_note})\\n\\n"
                f"Original files will be automatically backed up into .vfx_backup/ before overwriting. Continue?"
            ),
        )
        if reply != QMessageBox.Yes:
            return

        self._suppress_watch = True
        temp_outputs: List[Tuple[Path, Path]] = []
        try:
            # Auto-backup originals into <root>/.vfx_backup/<folder>/<seq>_<timestamp>/
            if self.root_dir:
                stamp = time.strftime("%Y%m%d_%H%M%S")
                rel_folder = seq.folder_path.relative_to(self.root_dir) if str(seq.folder_path).startswith(str(self.root_dir)) else Path(seq.folder_path.name)
                backup_dir = self.root_dir / ".vfx_backup" / rel_folder / f"{seq.name}_{stamp}"
                backup_dir.mkdir(parents=True, exist_ok=True)
                for src_fp in seq.frame_paths:
                    if src_fp.exists():
                        shutil.copy2(str(src_fp), str(backup_dir / src_fp.name))
            total_out = len(eff_indices)
            for out_idx, raw_idx in enumerate(eff_indices):
                src_fp = seq.frame_paths[raw_idx]
                dest_name = build_frame_filename(
                    seq.name,
                    out_idx,
                    out_idx + 1 if (self.reverse_frames or self.decimate_step > 1) else seq.frame_numbers[raw_idx],
                    seq.separator,
                    seq.padding,
                    seq.tail_suffix,
                    ".png",
                    total_out,
                )
                tmp_fp = seq.folder_path / f".__vfx_tmp_{out_idx:04d}.png"
                dest_fp = seq.folder_path / dest_name
                with Image.open(src_fp) as im:
                    processed = apply_color_and_size(
                        im,
                        self.hue_deg,
                        self.sat_pct,
                        self.bri_pct,
                        self.tint_hex,
                        self.tint_pct,
                        self.tint_mode,
                        self.target_w,
                        self.target_h,
                        self.pixelated,
                        trim_box=self.trim_box,
                        flip_h=self.flip_h,
                        flip_v=self.flip_v,
                        grad_enabled=self.grad_enabled,
                        grad_strength=self.grad_strength,
                        grad_stops=self.grad_stops,
                    )
                    processed.save(tmp_fp, format="PNG")
                temp_outputs.append((tmp_fp, dest_fp))

            # Replace safely after all source frames have been read (prevents Reverse clobbering!)
            for old_fp in seq.frame_paths:
                if old_fp.exists():
                    old_fp.unlink(missing_ok=True)
            for tmp_fp, dest_fp in temp_outputs:
                shutil.move(str(tmp_fp), str(dest_fp))
        finally:
            for tmp_fp, _ in temp_outputs:
                if tmp_fp.exists():
                    tmp_fp.unlink(missing_ok=True)
            self._suppress_watch = False

        self._reset_tools()
        self.thumb_cache.clear()
        new_id = f"{seq.folder_path.resolve()}::{seq.name.lower()}::.png"
        self._reload_from_disk(prefer_seq_id=new_id)
        QMessageBox.information(self, "Done", f"Overwrote {len(eff_indices)} PNG files directly on disk.")

    def _save_as_new_sequence(self):
        if not self.current_sequence:
            return
        seq = self.current_sequence
        eff_indices = self._effective_frame_indices()
        if not eff_indices:
            return
        existing_lower = set(self._existing_seq_names_in_folder(seq.folder_path).keys())
        suggested = self._suggest_unique_name(f"{seq.name}_edit", existing_lower)
        new_name, ok = QInputDialog.getText(
            self,
            "Save as New Sequence",
            f"Save as a new sequence ({len(eff_indices)} frames) in {seq.group_name}:",
            text=suggested,
        )
        if not ok or not new_name.strip():
            return
        clean = new_name.strip()
        if clean.lower() in existing_lower:
            QMessageBox.warning(self, "Duplicate Name", f"The name '{clean}' already exists in this folder.")
            return

        self._suppress_watch = True
        try:
            total_out = len(eff_indices)
            for out_idx, raw_idx in enumerate(eff_indices):
                src_fp = seq.frame_paths[raw_idx]
                dest_name = build_frame_filename(
                    clean,
                    out_idx,
                    out_idx + 1 if (self.reverse_frames or self.decimate_step > 1) else seq.frame_numbers[raw_idx],
                    seq.separator,
                    seq.padding,
                    "",
                    ".png",
                    total_out,
                )
                with Image.open(src_fp) as im:
                    processed = apply_color_and_size(
                        im,
                        self.hue_deg,
                        self.sat_pct,
                        self.bri_pct,
                        self.tint_hex,
                        self.tint_pct,
                        self.tint_mode,
                        self.target_w,
                        self.target_h,
                        self.pixelated,
                        trim_box=self.trim_box,
                        flip_h=self.flip_h,
                        flip_v=self.flip_v,
                        grad_enabled=self.grad_enabled,
                        grad_strength=self.grad_strength,
                        grad_stops=self.grad_stops,
                    )
                    processed.save(seq.folder_path / dest_name, format="PNG")
        finally:
            self._suppress_watch = False

        self.thumb_cache.clear()
        new_id = f"{seq.folder_path.resolve()}::{clean.lower()}::.png"
        self._reload_from_disk(prefer_seq_id=new_id)

    def _export_sprite_sheet(self):
        if not self.current_sequence:
            return
        seq = self.current_sequence
        eff_indices = self._effective_frame_indices()
        if not eff_indices:
            return
        default_path = str(seq.folder_path / f"{seq.name}_sheet_{len(eff_indices)}f.png")
        out_path, _ = QFileDialog.getSaveFileName(self, "Export Sprite Sheet / Flipbook PNG", default_path, "PNG Image (*.png)")
        if not out_path:
            return

        rendered: List[Image.Image] = []
        for raw_idx in eff_indices:
            with Image.open(seq.frame_paths[raw_idx]) as im:
                rendered.append(
                    apply_color_and_size(
                        im,
                        self.hue_deg,
                        self.sat_pct,
                        self.bri_pct,
                        self.tint_hex,
                        self.tint_pct,
                        self.tint_mode,
                        self.target_w,
                        self.target_h,
                        self.pixelated,
                        trim_box=self.trim_box,
                        flip_h=self.flip_h,
                        flip_v=self.flip_v,
                        grad_enabled=self.grad_enabled,
                        grad_strength=self.grad_strength,
                        grad_stops=self.grad_stops,
                    )
                )
        sheet = build_sprite_sheet_image(rendered)
        if sheet:
            sheet.save(out_path, format="PNG")
            QMessageBox.information(
                self,
                "Sprite Sheet Exported",
                f"Saved Sprite Sheet ({sheet.width}×{sheet.height}, {len(rendered)} frames) to:\\n{out_path}",
            )

    # =========================================================================
    # SPINE 2D VFX ANIMATOR TOOLKIT HANDLERS
    # =========================================================================
    def _cycle_pivot_mode(self):
        order = ["off", "center", "bottom"]
        self.pivot_mode = order[(order.index(self.pivot_mode) + 1) % len(order)]
        self.canvas.set_pivot_mode(self.pivot_mode)
        if self.pivot_mode == "off":
            self.pivot_btn.setText("✛")
            self.pivot_btn.setStyleSheet("")
        elif self.pivot_mode == "center":
            self.pivot_btn.setText("✛0")
            self.pivot_btn.setStyleSheet("QPushButton { background: #1D3557; color: #93C5FD; border-color: #3B82F6; }")
        else:
            self.pivot_btn.setText("✛⊥")
            self.pivot_btn.setStyleSheet("QPushButton { background: #1D3557; color: #93C5FD; border-color: #3B82F6; }")

    def _on_onion_toggled(self, checked: bool):
        self.onion_skin = checked
        self.canvas.set_onion_skin(checked)
        self._show_frame(self.current_frame_idx)

    def _on_additive_toggled(self, checked: bool):
        self.additive_blend = checked
        self.canvas.set_additive_blend(checked)

    def _run_auto_trim(self):
        if not self.current_sequence or not self.current_sequence.frame_paths:
            return
        QApplication.setOverrideCursor(Qt.WaitCursor)
        try:
            res = compute_unified_trim_box(self.current_sequence.frame_paths, keep_pivot_centered=self.trim_keep_pivot)
        finally:
            QApplication.restoreOverrideCursor()

        if res is None:
            QMessageBox.information(self, "Auto-Trim Alpha", "No non-transparent pixels found to trim.")
            return

        lx, ty, rx, by, ow, oh = res
        tw, th = rx - lx, by - ty
        saved_pct = max(0, int(round((1.0 - (tw * th) / max(1, ow * oh)) * 100)))
        self.trim_box = (lx, ty, rx, by)
        self.base_w, self.base_h = tw, th
        self._updating_size = True
        self.target_w, self.target_h = tw, th
        self.width_spin.setValue(tw)
        self.height_spin.setValue(th)
        self._updating_size = False

        self.clear_trim_btn.setVisible(True)
        self.trim_info_lbl.setText(f"Trim: {ow}×{oh} → {tw}×{th} (-{saved_pct}% px)")
        self.trim_info_lbl.setVisible(True)
        self.preview_frame_cache.clear()
        self._show_frame(self.current_frame_idx)

    def _clear_auto_trim(self):
        self.trim_box = None
        self.clear_trim_btn.setVisible(False)
        self.trim_info_lbl.setVisible(False)
        if self.orig_w > 0 and self.orig_h > 0:
            self.base_w, self.base_h = self.orig_w, self.orig_h
            self._updating_size = True
            self.target_w, self.target_h = self.orig_w, self.orig_h
            self.width_spin.setValue(self.orig_w)
            self.height_spin.setValue(self.orig_h)
            self._updating_size = False
        self.preview_frame_cache.clear()
        self._show_frame(self.current_frame_idx)

    def _on_spine_transform_changed(self):
        self.flip_h = self.flip_h_btn.isChecked()
        self.flip_v = self.flip_v_btn.isChecked()
        self.preview_frame_cache.clear()
        self._show_frame(self.current_frame_idx)

    def _on_spine_frame_ops_changed(self):
        self.reverse_frames = self.rev_btn.isChecked()
        self.decimate_step = 2 if self.decim_btn.isChecked() else 1
        eff_count = len(self._effective_frame_indices())
        self.scrubber.blockSignals(True)
        self.scrubber.setMaximum(max(0, eff_count - 1))
        self.current_frame_idx = min(self.current_frame_idx, max(0, eff_count - 1))
        self.scrubber.setValue(self.current_frame_idx)
        self.scrubber.blockSignals(False)
        self._show_frame(self.current_frame_idx)

    # =========================================================================
    # VIEW / PLAYBACK / TOOLS CONTROLS
    # =========================================================================
    def _on_hover_toggled(self, checked: bool):
        self.hover_preview_enabled = checked

    def _set_columns(self, cols: int):
        self.columns = cols
        for c, btn in self.col_btns.items():
            btn.setProperty("active", "true" if c == cols else "false")
            repolish(btn)
        self._render_explorer()

    def _set_thumb_mode(self, mode: str):
        self.use_mid_thumb = mode == "middle"
        for m, btn in self.frame_mode_btns.items():
            btn.setProperty("active", "true" if m == mode else "false")
            repolish(btn)
        for card in self.cards.values():
            card.thumb_box.set_use_mid_frame(self.use_mid_thumb)

    def _set_tint_mode(self, mode: str):
        self.tint_mode = mode
        for m, btn in self.tint_mode_btns.items():
            btn.setProperty("active", "true" if m == mode else "false")
            repolish(btn)
        self.preview_frame_cache.clear()
        self._show_frame(self.current_frame_idx)

    def _apply_swatch_color(self, hex_code: str):
        self.tint_hex = hex_code.upper()
        self.tint_btn.setText(self.tint_hex)
        if self.tint_pct == 0:
            self.tint_slider.setValue(45)
        else:
            self._on_color_changed()

    def _on_color_changed(self):
        self.hue_deg = self.hue_slider.value()
        self.sat_pct = self.sat_slider.value()
        self.bri_pct = self.bri_slider.value()
        self.tint_pct = self.tint_slider.value()
        self.hue_val_lbl.setText(f"{self.hue_deg}°")
        self.sat_val_lbl.setText(f"{self.sat_pct}%")
        self.bri_val_lbl.setText(f"{self.bri_pct}%")
        self.tint_val_lbl.setText(f"{self.tint_pct}%")
        self.preview_frame_cache.clear()
        self._show_frame(self.current_frame_idx)

    def _pick_tint_color(self):
        color = QColorDialog.getColor(QColor(self.tint_hex), self, "Pick Tint Color")
        if color.isValid():
            self._apply_swatch_color(color.name())

    def _on_grad_toggled(self, checked: bool):
        self.grad_enabled = checked
        self.grad_toggle_btn.setText("ON" if checked else "OFF")
        if checked:
            self.grad_toggle_btn.setStyleSheet(
                "QPushButton { background: #3B82F6; color: #FFFFFF; border-color: #3B82F6; padding: 1px 9px; font-size: 11px; font-weight: 600; }"
            )
        else:
            self.grad_toggle_btn.setStyleSheet("QPushButton { padding: 1px 9px; font-size: 11px; font-weight: 600; }")
        self.preview_frame_cache.clear()
        self._show_frame(self.current_frame_idx)

    def _apply_grad_preset(self, stops: List[Tuple[float, str]]):
        self.grad_stops = list(stops)
        self.grad_ramp.set_stops(self.grad_stops, 0)
        if not self.grad_toggle_btn.isChecked():
            self.grad_toggle_btn.setChecked(True)
        else:
            self.preview_frame_cache.clear()
            self._show_frame(self.current_frame_idx)

    def _flip_grad_stops(self):
        self.grad_ramp.reverse_stops()

    def _on_grad_strength_changed(self, val: int):
        self.grad_strength = val
        self.grad_strength_lbl.setText(f"{val}%")
        if self.grad_enabled:
            self.preview_frame_cache.clear()
            self._show_frame(self.current_frame_idx)

    def _sync_grad_stop_controls(self):
        pos, hx = self.grad_ramp.get_selected_stop()
        self._updating_grad_ui = True
        self.grad_color_btn.setText(hx)
        self.grad_color_btn.setStyleSheet(
            f"QPushButton {{ background: {hx}; color: {'#0B0D12' if QColor(hx).lightness() > 140 else '#FFFFFF'}; border: 1px solid #475569; border-radius: 4px; font-family: Consolas, monospace; font-size: 11px; font-weight: 600; }}"
        )
        self.grad_pos_spin.setValue(int(round(pos)))
        self.grad_del_btn.setEnabled(len(self.grad_ramp.stops) > 2)
        self._updating_grad_ui = False

    def _pick_grad_stop_color(self):
        _, hx = self.grad_ramp.get_selected_stop()
        color = QColorDialog.getColor(QColor(hx), self, "Pick Gradient Stop Color")
        if color.isValid():
            self.grad_ramp.set_selected_color(color.name())
            self._sync_grad_stop_controls()

    def _on_grad_stop_pos_changed(self, val: int):
        if self._updating_grad_ui:
            return
        self.grad_ramp.set_selected_pos(float(val))

    def _add_grad_stop(self):
        self.grad_ramp.add_stop_midpoint()
        self._sync_grad_stop_controls()

    def _delete_grad_stop(self):
        self.grad_ramp.delete_selected_stop()
        self._sync_grad_stop_controls()

    def _on_gradient_changed(self):
        self.grad_stops = list(self.grad_ramp.stops)
        self._sync_grad_stop_controls()
        if not self.grad_toggle_btn.isChecked():
            self.grad_toggle_btn.setChecked(True)
        else:
            self.preview_frame_cache.clear()
            self._show_frame(self.current_frame_idx)

    def _on_width_changed(self, val: int):
        if self._updating_size:
            return
        self._updating_size = True
        self.target_w = val
        if self.lock_aspect and self.base_w > 0 and self.base_h > 0:
            self.target_h = max(16, int(round(val * (self.base_h / self.base_w))))
            self.height_spin.setValue(self.target_h)
        self._updating_size = False
        self.preview_frame_cache.clear()
        self._show_frame(self.current_frame_idx)

    def _on_height_changed(self, val: int):
        if self._updating_size:
            return
        self._updating_size = True
        self.target_h = val
        if self.lock_aspect and self.base_w > 0 and self.base_h > 0:
            self.target_w = max(16, int(round(val * (self.base_w / self.base_h))))
            self.width_spin.setValue(self.target_w)
        self._updating_size = False
        self.preview_frame_cache.clear()
        self._show_frame(self.current_frame_idx)

    def _apply_scale_preset(self, pct: int):
        if self.base_w <= 0 or self.base_h <= 0:
            return
        self._updating_size = True
        self.target_w = max(16, int(round(self.base_w * pct / 100.0)))
        self.target_h = max(16, int(round(self.base_h * pct / 100.0)))
        self.width_spin.setValue(self.target_w)
        self.height_spin.setValue(self.target_h)
        self._updating_size = False
        self.preview_frame_cache.clear()
        self._show_frame(self.current_frame_idx)

    def _on_pixelated_changed(self, checked: bool):
        self.pixelated = checked
        self.preview_frame_cache.clear()
        self._show_frame(self.current_frame_idx)

    def _reset_tools(self):
        self.hue_slider.setValue(0)
        self.sat_slider.setValue(100)
        self.bri_slider.setValue(100)
        self.tint_slider.setValue(0)
        self._set_tint_mode("tint")
        self.grad_stops = list(VFX_GRADIENT_PRESETS[0][1])
        self.grad_ramp.set_stops(self.grad_stops, 0)
        self.grad_strength_slider.setValue(100)
        self.grad_toggle_btn.setChecked(False)
        self._sync_grad_stop_controls()
        self.pixel_cb.setChecked(False)
        self.flip_h_btn.setChecked(False)
        self.flip_v_btn.setChecked(False)
        self.rev_btn.setChecked(False)
        self.decim_btn.setChecked(False)
        self.trim_box = None
        self.clear_trim_btn.setVisible(False)
        self.trim_info_lbl.setVisible(False)
        if self.orig_w > 0 and self.orig_h > 0:
            self.base_w, self.base_h = self.orig_w, self.orig_h
            self._apply_scale_preset(100)

    def _start_playback(self):
        if not self.current_sequence or len(self._effective_frame_indices()) <= 1:
            return
        self.is_playing = True
        self.play_btn.setText("❚❚")
        self._update_timer_interval()
        self.timer.start()

    def _toggle_play(self):
        if self.is_playing:
            self.timer.stop()
            self.is_playing = False
            self.play_btn.setText("▶")
        else:
            self._start_playback()

    def _update_timer_interval(self):
        fps = max(1, self.fps_spin.value())
        for p, btn in self.fps_preset_btns.items():
            btn.setProperty("active", "true" if p == fps else "false")
            repolish(btn)
        self.timer.setInterval(max(8, int(round(1000.0 / fps))))

    def _on_tick(self):
        if not self.current_sequence:
            return
        total = len(self._effective_frame_indices())
        if total <= 1:
            return
        if self.loop_mode == "loop":
            nxt = (self.current_frame_idx + 1) % total
        elif self.loop_mode == "pingpong":
            nxt = self.current_frame_idx + self.play_direction
            if nxt >= total:
                self.play_direction = -1
                nxt = max(0, total - 2)
            elif nxt < 0:
                self.play_direction = 1
                nxt = min(total - 1, 1)
        else:
            if self.current_frame_idx + 1 >= total:
                self._toggle_play()
                return
            nxt = self.current_frame_idx + 1
        self._show_frame(nxt)

    def _on_scrub(self, val: int):
        self._show_frame(val)

    def _step_frame(self, delta: int):
        if not self.current_sequence:
            return
        if self.is_playing:
            self._toggle_play()
        total = len(self._effective_frame_indices())
        if total > 0:
            self._show_frame((self.current_frame_idx + delta) % total)

    def _cycle_loop_mode(self):
        order = ["loop", "pingpong", "once"]
        labels = {"loop": "Loop", "pingpong": "Ping-Pong", "once": "Once"}
        self.loop_mode = order[(order.index(self.loop_mode) + 1) % len(order)]
        self.loop_btn.setText(labels[self.loop_mode])

    def _build_exe_from_app(self):
        if getattr(sys, "frozen", False):
            QMessageBox.information(self, "Already Running .exe", f"This app is already running as an executable:\\n{sys.executable}")
            return

        script_path = Path(__file__).resolve()
        cmd = [
            sys.executable,
            "-m",
            "PyInstaller",
            "--noconfirm",
            ${onefileFlag},
            ${consoleFlag},
            "--name",
            APP_NAME,
            str(script_path),
        ]
        reply = QMessageBox.question(
            self,
            "Build Windows .exe",
            f"Run PyInstaller to build {APP_NAME}.exe into the dist/ folder?\\n\\nCommand:\\n{' '.join(cmd)}",
        )
        if reply != QMessageBox.Yes:
            return

        try:
            subprocess.check_call(cmd, cwd=str(script_path.parent))
            dist_dir = script_path.parent / "dist"
            QMessageBox.information(self, "Build Complete", f"Successfully created .exe in:\\n{dist_dir}")
            if sys.platform.startswith("win") and dist_dir.exists():
                os.startfile(str(dist_dir))
        except Exception as exc:
            QMessageBox.warning(
                self,
                "Build Failed",
                f"Could not run PyInstaller automatically:\\n{exc}\\n\\nDouble-click the included BUILD_EXE.bat file to install dependencies and compile the .exe automatically.",
            )


def main():
    app = QApplication(sys.argv)
    # Fusion style prevents native Win32 scrollbars/spinboxes from overriding dark QSS
    app.setStyle("Fusion")
    app.setStyleSheet(APP_QSS)
    win = MainWindow(window_index=1)
    OPEN_WINDOWS.append(win)
    win.show()
    sys.exit(app.exec())


if __name__ == "__main__":
    main()
`;
}

export function generateBuildBat(config: ExeBuildConfig): string {
  const safeName = sanitizeExeName(config.appName);
  const bundleFlag = config.bundleMode === 'onefile' ? '--onefile' : '--onedir';
  const windowFlag = config.hideConsole ? '--windowed' : '--console';

  return `@echo off
chcp 65001 >nul
setlocal
title Build ${safeName}.exe

echo ========================================================
echo   Building ${safeName}.exe (Python + PySide6 + Pillow)
echo ========================================================
echo.

where python >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Python was not found on your Windows PC.
    echo Please install Python 3.10+ from https://www.python.org/downloads/
    echo Make sure to check "Add python.exe to PATH" during installation.
    pause
    exit /b 1
)

if not exist ".venv" (
    echo [1/3] Creating virtual environment .venv...
    python -m venv .venv
)

call .venv\\Scripts\\activate.bat

echo [2/3] Installing PySide6, Pillow, and PyInstaller...
python -m pip install --upgrade pip
pip install -r requirements.txt

echo [3/3] Compiling ${safeName}.exe...
pyinstaller --noconfirm ${bundleFlag} ${windowFlag} --name "${safeName}" vfx_previewer.py

if %errorlevel% neq 0 (
    echo.
    echo [ERROR] Build failed. Please inspect the log above.
    pause
    exit /b 1
)

echo.
echo ========================================================
echo   DONE! Your .exe is ready in the folder: dist\\
echo ========================================================
if exist "dist" explorer dist
pause
`;
}

export function generateBuildPs1(config: ExeBuildConfig): string {
  const safeName = sanitizeExeName(config.appName);
  const bundleFlag = config.bundleMode === 'onefile' ? '--onefile' : '--onedir';
  const windowFlag = config.hideConsole ? '--windowed' : '--console';

  return `$ErrorActionPreference = "Stop"
Write-Host "=== Building ${safeName}.exe ===" -ForegroundColor Cyan

if (-not (Test-Path ".venv")) {
    python -m venv .venv
}

& .\\.venv\\Scripts\\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
pyinstaller --noconfirm ${bundleFlag} ${windowFlag} --name "${safeName}" vfx_previewer.py

Write-Host "Done! Opening dist folder..." -ForegroundColor Green
if (Test-Path "dist") { Start-Process explorer.exe "dist" }
`;
}

export function generateRequirementsTxt(): string {
  return `PySide6>=6.7.0
Pillow>=10.4.0
pyinstaller>=6.6.0
`;
}

export function generateReadmeTxt(config: ExeBuildConfig): string {
  const safeName = sanitizeExeName(config.appName);
  return `${safeName} — WINDOWS .EXE BUILD GUIDE
==============================================================

1. Requirements:
   - Windows PC with Python 3.10 or newer (https://www.python.org/downloads/)
   - During Python setup, make sure to check "Add Python to PATH".

2. One-Click .exe Build:
   - Extract this entire folder.
   - Double-click: BUILD_EXE.bat
   - Wait 1–2 minutes while PySide6, Pillow, and PyInstaller install and compile.
   - When finished, the dist\\ folder will open automatically containing ${safeName}.exe.

3. Features & Spine 2D VFX Animator Toolkit:
   - Fusion + scoped #ObjectName QSS styling keeps the dark workstation theme, #3B82F6 accents, modern scrollbars, and exact column ratios intact when packaged as a Windows .exe.
   - Side-by-Side 2 Windows Drag & Drop: Click '2 Windows' to open a second independent window and drag VFX between windows (Copy by default, hold Shift while dropping to Move) or drag PNGs straight into Windows Explorer / Spine 2D.
   - Lag-Free 1,000+ File Performance: O(1) card highlight, header-only image size reads (<0.2ms), async QThreadPool hover preview, and zero-repolish drop zone indicators.
   - Expanded Preview & Collapsible Tools: Preview canvas expands by default; click '⚙ Tools' (or press T) to toggle the full Tools drawer.
   - Bottom View Bar: Frame 1 / Mid Frame and 2 / 3 / 4 column selectors live in a compact footer bar at the bottom.
   - Open Recent & Default Startup Folder: Use 'Recent ▾' in the top bar to reopen recent folders or pin a default folder that auto-loads on launch.
   - Gradient Color Remap: Interactive multi-stop luminance-to-color gradient bar with VFX presets (Fire, Ice, Poison, Arcane, Holy, Void, Electric), draggable color stops, Flip, and Remap Strength — previewed live and baked into Overwrite, Save as New, and Sprite Sheet exports.
   - Spine 2D VFX Toolkit: Bone Pivot Guide (P: Center 0,0 / Foot 0,bottom), Onion Skin (O: -1f orange / +1f cyan), Additive Glow Preview (G), GPU VRAM estimate, unified Auto-Trim Alpha (even px + centered pivot), Flip H/V, Reverse, 1/2 Frames, and transparent Sprite Sheet .png export.
`;
}
