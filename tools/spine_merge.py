#!/usr/bin/env python3
"""
Spine Project Merger Tool
Import trực tiếp Skeleton + Animation từ dự án Spine nguồn vào dự án Spine đích.
Tự động đổi tên nếu trùng (bone, slot, constraint, event, animation) và remap toàn bộ tham chiếu.

Khác version: mỗi file nguồn/đích được đưa về cùng một version Spine (mặc định: version của dự án đích).
  - .spine: mở bằng version đó và export JSON (Spine nâng dự án cũ lên được, không hạ được).
  - .json/.skel khác version: import vào dự án tạm bằng đúng version đã export ra file đó
    (Spine Launcher tự tải version này nếu máy chưa có), rồi export JSON bằng version chung.
Ảnh: ảnh của nguồn được copy vào thư mục ảnh của đích (không ghi đè; trùng tên khác nội dung thì
đặt vào thư mục con riêng và sửa path của attachment).

Ví dụ:
  python spine_merge.py --source fx.spine --target hero.spine --output hero_with_fx.spine --wrap-bone IMPORTED_FX
"""

import argparse
import hashlib
import re
import struct
import sys
import copy
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple


def unique_anim_name(name: str, existing: Set[str]) -> str:
    """Animation trùng tên: thêm số vào cuối (action -> action1, action2, ...)."""
    if name not in existing:
        existing.add(name)
        return name
    idx = 1
    while f"{name}{idx}" in existing:
        idx += 1
    existing.add(f"{name}{idx}")
    return f"{name}{idx}"


def make_unique_name(name: str, existing: Set[str]) -> str:
    """Tạo tên không trùng bằng cách thêm hậu tố _2, _3, ..."""
    if name not in existing:
        existing.add(name)
        return name
    idx = 2
    while f"{name}_{idx}" in existing:
        idx += 1
    new_name = f"{name}_{idx}"
    existing.add(new_name)
    return new_name


def remap_weighted_vertices(vertices: List[float], bone_index_map: Dict[int, int]) -> List[float]:
    """
    Remap bone index trong mảng vertices có weights của Mesh/Path/BoundingBox/Clipping.
    Cấu trúc Spine: [boneCount, boneIdx1, x1, y1, weight1, boneIdx2, x2, y2, weight2, ...]
    """
    result = []
    i = 0
    n = len(vertices)
    while i < n:
        bone_count = int(vertices[i])
        result.append(bone_count)
        i += 1
        for _ in range(bone_count):
            old_bone_idx = int(vertices[i])
            new_bone_idx = bone_index_map.get(old_bone_idx, old_bone_idx)
            result.append(new_bone_idx)
            result.extend(vertices[i + 1 : i + 4])  # x, y, weight
            i += 4
    return result


def is_weighted_attachment(att_data: dict) -> bool:
    """Kiểm tra attachment có chứa bone weights hay không."""
    if "vertices" not in att_data:
        return False
    att_type = att_data.get("type", "region")
    verts = att_data["vertices"]
    if att_type == "mesh":
        uvs = att_data.get("uvs", [])
        return len(verts) > len(uvs)
    if att_type in ("path", "boundingbox", "clipping"):
        v_count = att_data.get("vertexCount", 0)
        return len(verts) > v_count * 2
    return False


def normalize_skins_to_list(skins_data) -> Tuple[List[dict], bool]:
    """
    Chuẩn hóa skins về dạng list (Spine 3.8/4.x).
    Trả về (skins_list, was_dict_format).
    """
    if isinstance(skins_data, list):
        return skins_data, False
    if isinstance(skins_data, dict):
        result = []
        for skin_name, attachments in skins_data.items():
            result.append({"name": skin_name, "attachments": attachments})
        return result, True
    return [], False


def restore_skins_format(skins_list: List[dict], as_dict: bool):
    if not as_dict:
        return skins_list
    return {s["name"]: s.get("attachments", {}) for s in skins_list}


def _sequence_names(img_rel_path: str, sequence: Optional[dict]) -> List[str]:
    """Tên ảnh của một attachment; attachment có sequence (Spine 4.1+) dùng path + số thứ tự."""
    if not sequence:
        return [img_rel_path]
    start, count, digits = sequence.get("start", 1), sequence.get("count", 1), sequence.get("digits", 0)
    return [f"{img_rel_path}{str(start + i).zfill(digits)}" for i in range(count)]


def _find_image(base: Path, rel: str) -> Optional[Path]:
    for cand in (base / f"{rel}.png", base / f"{rel}.jpg", base / rel):
        if cand.is_file():
            return cand
    return None


def _same_file(a: Path, b: Path) -> bool:
    if a.stat().st_size != b.stat().st_size:
        return False
    return hashlib.md5(a.read_bytes()).digest() == hashlib.md5(b.read_bytes()).digest()


def copy_image_if_needed(
    img_rel_path: str,
    src_images_dir: Optional[Path],
    dst_images_dir: Optional[Path],
    copied_log: Dict[str, str],
    prefix: str = "imported",
    sequence: Optional[dict] = None,
) -> Optional[str]:
    """Copy ảnh của attachment từ thư mục nguồn sang đích. Không ghi đè: khi đích đã có ảnh cùng tên mà khác
    nội dung, ảnh được đặt vào <prefix>/<tên> và hàm trả về path mới cho attachment. Trả về None khi không copy."""
    if not src_images_dir or not dst_images_dir or not img_rel_path:
        return None
    if img_rel_path in copied_log:
        return copied_log[img_rel_path]
    names = _sequence_names(img_rel_path, sequence)
    files = [(n, _find_image(src_images_dir, n)) for n in names]
    if not all(f for _, f in files):
        return None
    clash = False
    for n, f in files:
        dst = dst_images_dir / (n + f.suffix)
        if dst.exists() and not _same_file(f, dst):
            clash = True
    final = f"{prefix}/{img_rel_path}" if clash else img_rel_path
    for n, f in files:
        rel = (f"{prefix}/{n}" if clash else n) + f.suffix
        dst = dst_images_dir / rel
        if not dst.exists():
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(f, dst)
    copied_log[img_rel_path] = final
    return final


def merge_spine_json(
    target: dict,
    source: dict,
    wrap_bone_name: Optional[str] = None,
    merge_same_anims: bool = False,
    src_images_dir: Optional[Path] = None,
    dst_images_dir: Optional[Path] = None,
    image_prefix: str = "imported",
) -> dict:
    """Gộp toàn bộ skeleton và animation từ source vào target."""
    merged = copy.deepcopy(target)

    # 1. BONES & BONE INDEX MAP
    merged.setdefault("bones", [{"name": "root"}])
    existing_bones = {b["name"] for b in merged["bones"]}
    bone_name_map: Dict[str, str] = {}
    bone_index_map: Dict[int, int] = {}

    # Tạo xương tổng bọc bộ xương nguồn nếu người dùng yêu cầu (giống EFFECT_IDLE trong video)
    root_target_name = merged["bones"][0]["name"]
    root_target_idx = 0
    if wrap_bone_name:
        actual_wrap = make_unique_name(wrap_bone_name, existing_bones)
        merged["bones"].append({"name": actual_wrap, "parent": root_target_name})
        root_target_name = actual_wrap
        root_target_idx = len(merged["bones"]) - 1

    src_bones = source.get("bones", [])
    added_bones = []
    for old_idx, bone in enumerate(src_bones):
        old_name = bone["name"]
        if old_idx == 0 and old_name == "root":
            bone_name_map["root"] = root_target_name
            bone_index_map[0] = root_target_idx
            continue

        new_bone = copy.deepcopy(bone)
        new_name = make_unique_name(old_name, existing_bones)
        bone_name_map[old_name] = new_name
        new_bone["name"] = new_name
        merged["bones"].append(new_bone)
        bone_index_map[old_idx] = len(merged["bones"]) - 1
        added_bones.append(new_bone)

    # Cập nhật parent cho các xương vừa thêm
    for b in added_bones:
        if "parent" in b:
            b["parent"] = bone_name_map.get(b["parent"], root_target_name)
        else:
            b["parent"] = root_target_name

    # 2. SLOTS
    merged.setdefault("slots", [])
    existing_slots = {s["name"] for s in merged["slots"]}
    slot_name_map: Dict[str, str] = {}

    for slot in source.get("slots", []):
        new_slot = copy.deepcopy(slot)
        old_name = slot["name"]
        new_name = make_unique_name(old_name, existing_slots)
        slot_name_map[old_name] = new_name
        new_slot["name"] = new_name
        if "bone" in new_slot:
            new_slot["bone"] = bone_name_map.get(new_slot["bone"], new_slot["bone"])
        merged["slots"].append(new_slot)

    # 3. CONSTRAINTS (ik, transform, path, physics)
    constraint_types = ("ik", "transform", "path", "physics")
    constraint_maps: Dict[str, Dict[str, str]] = {ct: {} for ct in constraint_types}

    # Tính order lớn nhất hiện tại để tránh đụng thứ tự thực thi constraint
    max_order = -1
    for ct in constraint_types:
        for c in merged.get(ct, []):
            max_order = max(max_order, c.get("order", 0))  # Spine bỏ "order" khi bằng 0
    order_offset = max_order + 1

    for ct in constraint_types:
        src_list = source.get(ct, [])
        if not src_list:
            continue
        merged.setdefault(ct, [])
        existing_c = {c["name"] for c in merged[ct]}

        for c in src_list:
            nc = copy.deepcopy(c)
            old_name = c["name"]
            new_name = make_unique_name(old_name, existing_c)
            constraint_maps[ct][old_name] = new_name
            nc["name"] = new_name

            nc["order"] = nc.get("order", 0) + order_offset
            if "bones" in nc:
                nc["bones"] = [bone_name_map.get(bn, bn) for bn in nc["bones"]]
            if "bone" in nc:
                nc["bone"] = bone_name_map.get(nc["bone"], nc["bone"])
            if "target" in nc:
                # Path constraint trỏ vào slot; các constraint khác trỏ vào bone
                if ct == "path":
                    nc["target"] = slot_name_map.get(nc["target"], nc["target"])
                else:
                    nc["target"] = bone_name_map.get(nc["target"], nc["target"])

            merged[ct].append(nc)

    # 4. SKINS & ATTACHMENTS (bao gồm remap Mesh Weights & copy ảnh)
    tgt_skins_list, was_dict = normalize_skins_to_list(merged.get("skins", []))
    src_skins_list, _ = normalize_skins_to_list(source.get("skins", []))
    tgt_skins_by_name = {s["name"]: s for s in tgt_skins_list}
    copied_images: Dict[str, str] = {}

    for src_skin in src_skins_list:
        skin_name = src_skin["name"]
        if skin_name not in tgt_skins_by_name:
            new_skin = {"name": skin_name, "attachments": {}}
            tgt_skins_list.append(new_skin)
            tgt_skins_by_name[skin_name] = new_skin

        tgt_skin = tgt_skins_by_name[skin_name]
        tgt_skin.setdefault("attachments", {})

        # Remap skin bones/constraints nếu là skin của Spine 3.8+/4.x
        for field, mapping in (
            ("bones", bone_name_map),
            ("ik", constraint_maps["ik"]),
            ("transform", constraint_maps["transform"]),
            ("path", constraint_maps["path"]),
            ("physics", constraint_maps["physics"]),
        ):
            if field in src_skin:
                tgt_skin.setdefault(field, [])
                for item in src_skin[field]:
                    remapped = mapping.get(item, item)
                    if remapped not in tgt_skin[field]:
                        tgt_skin[field].append(remapped)

        for old_slot, attachments in src_skin.get("attachments", {}).items():
            new_slot = slot_name_map.get(old_slot, old_slot)
            tgt_skin["attachments"].setdefault(new_slot, {})

            for att_name, att_data in attachments.items():
                new_att = copy.deepcopy(att_data)
                if is_weighted_attachment(new_att):
                    new_att["vertices"] = remap_weighted_vertices(
                        new_att["vertices"], bone_index_map
                    )
                if new_att.get("type") == "clipping" and "end" in new_att:
                    new_att["end"] = slot_name_map.get(new_att["end"], new_att["end"])

                # Copy ảnh nếu có cung cấp thư mục ảnh (đổi path khi trùng tên khác nội dung)
                img_path = new_att.get("path") or new_att.get("name") or att_name
                if new_att.get("type", "region") in ("region", "mesh", "linkedmesh"):
                    new_path = copy_image_if_needed(
                        img_path, src_images_dir, dst_images_dir, copied_images, image_prefix,
                        new_att.get("sequence"),
                    )
                    if new_path and new_path != img_path:
                        new_att["path"] = new_path

                tgt_skin["attachments"][new_slot][att_name] = new_att

    merged["skins"] = restore_skins_format(tgt_skins_list, was_dict)

    # 5. EVENTS
    merged.setdefault("events", {})
    existing_events = set(merged["events"].keys())
    event_name_map: Dict[str, str] = {}

    for ev_name, ev_data in source.get("events", {}).items():
        new_ev = make_unique_name(ev_name, existing_events)
        event_name_map[ev_name] = new_ev
        merged["events"][new_ev] = copy.deepcopy(ev_data)

    # 6. ANIMATIONS
    merged.setdefault("animations", {})
    existing_anims = set(merged["animations"].keys())

    for anim_name, anim_data in source.get("animations", {}).items():
        remapped_anim = {}

        if "bones" in anim_data:
            remapped_anim["bones"] = {
                bone_name_map.get(bn, bn): copy.deepcopy(tl)
                for bn, tl in anim_data["bones"].items()
            }

        if "slots" in anim_data:
            remapped_anim["slots"] = {
                slot_name_map.get(sn, sn): copy.deepcopy(tl)
                for sn, tl in anim_data["slots"].items()
            }

        for ct in constraint_types:
            if ct in anim_data:
                remapped_anim[ct] = {
                    constraint_maps[ct].get(cn, cn): copy.deepcopy(tl)
                    for cn, tl in anim_data[ct].items()
                }

        # Deform (Spine 3.8) & Attachments (Spine 4.x)
        for att_tl_key in ("deform", "attachments"):
            if att_tl_key in anim_data:
                remapped_anim[att_tl_key] = {}
                for skin_name, slots_dict in anim_data[att_tl_key].items():
                    remapped_anim[att_tl_key][skin_name] = {
                        slot_name_map.get(sn, sn): copy.deepcopy(atts)
                        for sn, atts in slots_dict.items()
                    }

        if "drawOrder" in anim_data:
            new_do = copy.deepcopy(anim_data["drawOrder"])
            for kf in new_do:
                for off in kf.get("offsets", []):
                    if "slot" in off:
                        off["slot"] = slot_name_map.get(off["slot"], off["slot"])
            remapped_anim["drawOrder"] = new_do

        if "events" in anim_data:
            new_evs = copy.deepcopy(anim_data["events"])
            for kf in new_evs:
                if "name" in kf:
                    kf["name"] = event_name_map.get(kf["name"], kf["name"])
            remapped_anim["events"] = new_evs

        # Xử lý trùng tên Animation
        if merge_same_anims and anim_name in merged["animations"]:
            tgt_anim = merged["animations"][anim_name]
            for section in ("bones", "slots", "ik", "transform", "path", "physics"):
                if section in remapped_anim:
                    tgt_anim.setdefault(section, {}).update(remapped_anim[section])
            for att_tl_key in ("deform", "attachments"):
                if att_tl_key in remapped_anim:
                    tgt_anim.setdefault(att_tl_key, {})
                    for sk, s_dict in remapped_anim[att_tl_key].items():
                        tgt_anim[att_tl_key].setdefault(sk, {}).update(s_dict)
            if "events" in remapped_anim:
                tgt_anim.setdefault("events", []).extend(remapped_anim["events"])
                tgt_anim["events"].sort(key=lambda x: x.get("time", 0))
            if "drawOrder" in remapped_anim and "drawOrder" not in tgt_anim:
                tgt_anim["drawOrder"] = remapped_anim["drawOrder"]
        else:
            final_anim_name = unique_anim_name(anim_name, existing_anims)
            merged["animations"][final_anim_name] = remapped_anim

    return merged


# ---------------------------------------------------------------- Spine CLI và version

DEFAULT_SPINE = (
    r"C:\Program Files\Spine\Spine.com" if os.name == "nt" else "/Applications/Spine.app/Contents/MacOS/Spine"
)


def run_spine_cli(spine_exe: str, args: List[str], version: Optional[str] = None, timeout: int = 900) -> str:
    cmd = [spine_exe] + (["-u", version] if version else []) + args
    print(f"[Spine CLI] {' '.join(cmd)}")
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout)
    except subprocess.TimeoutExpired:
        raise RuntimeError(f"Spine CLI không trả lời sau {timeout} giây: {' '.join(cmd)}")
    out = (res.stdout or "") + (res.stderr or "")
    # Spine đôi khi trả mã 0 kể cả khi lỗi: xem cả nội dung
    if res.returncode != 0 or "ERROR:" in out or "\nError:" in out:
        lines = [l for l in out.splitlines() if not l.strip().startswith("at ")]
        raise RuntimeError("Spine CLI lỗi:\n" + "\n".join(lines[-25:]))
    return out


def _read_varint(b: bytes, i: int) -> Tuple[int, int]:
    result = shift = 0
    while True:
        c = b[i]
        i += 1
        result |= (c & 0x7F) << shift
        if not c & 0x80:
            return result, i
        shift += 7


def _read_string(b: bytes, i: int) -> Tuple[Optional[str], int]:
    n, i = _read_varint(b, i)
    if n == 0:
        return None, i
    return b[i : i + n - 1].decode("utf-8", "replace"), i + n - 1


def data_version(path: Path, spine_exe: str) -> str:
    """Version Spine của file .json / .skel / .spine."""
    suf = path.suffix.lower()
    if suf == ".json":
        with open(path, "r", encoding="utf-8") as f:
            return str(json.load(f).get("skeleton", {}).get("spine", ""))
    if suf == ".skel":
        b = path.read_bytes()[:256]
        # 4.x: 8 byte hash rồi chuỗi version; 3.x: chuỗi hash rồi chuỗi version
        for start in (8, None):
            try:
                i = start if start is not None else _read_string(b, 0)[1]
                v, _ = _read_string(b, i)
                if v and re.fullmatch(r"\d+\.\d+\.\d+", v):
                    return v
            except (IndexError, UnicodeDecodeError):
                pass
        raise ValueError(f"Không đọc được version của {path}")
    if suf == ".spine":
        return project_info(spine_exe, path)["version"]
    raise ValueError(f"Không hỗ trợ file {path}")


def project_info(spine_exe: str, path: Path) -> dict:
    """Version và tên các skeleton của dự án .spine. Dự án mới hơn editor mặc định được đọc lại bằng đúng version của nó."""
    def run(version: Optional[str]) -> str:
        cmd = [spine_exe] + (["-u", version] if version else []) + ["-i", str(path)]
        try:
            r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=900)
        except subprocess.TimeoutExpired:
            raise RuntimeError(f"Spine CLI không trả lời khi đọc {path}")
        return (r.stdout or "") + (r.stderr or "")

    out = run(None)
    m = re.search(r"^\s*Spine version:\s*([\d.]+)\s*$", out, re.M)
    if not m or "Project info:" not in out:
        newer = re.search(r"Project version:\s*([\d.]+)", out)
        if newer:
            out = run(newer.group(1))
            m = re.search(r"^\s*Spine version:\s*([\d.]+)\s*$", out, re.M)
    if not m or "Project info:" not in out:
        lines = [l for l in out.splitlines() if "rror" in l or "version" in l.lower()]
        raise ValueError(f"Không đọc được dự án {path}:\n" + "\n".join(lines[-6:]))
    info = out[out.index("Project info:"):]
    return {"version": m.group(1), "skeletons": re.findall(r"^\s*Skeleton:\s*(.+?)\s*$", info, re.M)}


def _vkey(v: str) -> Tuple[int, ...]:
    return tuple(int(x) for x in re.findall(r"\d+", v)[:3])


def export_settings(work: Path) -> Path:
    """File cài đặt export JSON (Spine 3.x không hiểu "-e json", chỉ nhận file cài đặt)."""
    p = work / "export-json.json"
    if not p.exists():
        p.write_text(json.dumps({
            "class": "export-json", "name": "JSON", "open": False, "extension": ".json", "format": "JSON",
            "prettyPrint": False, "nonessential": True, "cleanUp": False, "warnings": False,
            "packAtlas": None, "packSource": "attachments", "packTarget": "perskeleton",
        }), encoding="utf-8")
    return p


def export_to_json(spine_exe: str, path: Path, version: str, work: Path, name: str, skeleton: Optional[str] = None) -> Path:
    """File nguồn/đích -> JSON của `version`. Dự án .spine được Spine nâng version khi mở."""
    work.mkdir(parents=True, exist_ok=True)
    suf = path.suffix.lower()
    if suf in (".json", ".skel"):
        own = data_version(path, spine_exe)
        if suf == ".json" and own == version:
            return path
        if _vkey(own) > _vkey(version):
            raise RuntimeError(
                f"{path.name} là Spine {own}, mới hơn {version}: Spine không hạ version được. "
                f"Dùng --spine-version {own} (dự án đích sẽ được nâng lên {own})."
            )
        if _vkey(own) < (3, 7):
            # CLI của Spine 3.6 trở về trước không có lệnh import (-r): chỉ mở được dự án .spine
            projects = sorted(path.parent.glob("*.spine"))
            same = [p for p in projects if p.stem.lower() == path.stem.lower()]
            if len(same) == 1 or len(projects) == 1:
                proj = (same or projects)[0]
                print(f"  {path.name} là Spine {own}: dùng dự án {proj.name} cạnh nó")
                return export_to_json(spine_exe, proj, version, work, name)
            raise RuntimeError(
                f"{path.name} là Spine {own}: Spine CLI {own} không import được file data. "
                f"Hãy dùng file dự án .spine của nó"
                + (f" (có sẵn: {', '.join(p.name for p in path.parent.glob('*.spine'))})" if any(path.parent.glob('*.spine')) else "")
                + "."
            )
        # import bằng đúng version đã tạo ra file (data JSON/binary chỉ đọc được bởi version đó)
        project = work / f"{name}.spine"
        run_spine_cli(spine_exe, ["-i", str(path), "-o", str(project), "-r", name], own)
        path = project
    out_dir = work / f"{name}_json"
    run_spine_cli(spine_exe, ["-i", str(path), "-o", str(out_dir), "-e", str(export_settings(work))], version)
    files = sorted(out_dir.rglob("*.json"))
    if not files:
        raise FileNotFoundError(f"Không tìm thấy file JSON sau khi export {path}")
    if skeleton:
        pick = [f for f in files if f.stem == skeleton]
        if not pick:
            raise RuntimeError(f"Dự án {path.name} không có skeleton '{skeleton}' (có: {', '.join(f.stem for f in files)})")
        return pick[0]
    if len(files) > 1:
        print(f"  Dự án có {len(files)} skeleton, dùng {files[0].stem}")
    return files[0]


def _inside(p: Path, root: Optional[Path]) -> bool:
    if not root:
        return False
    try:
        p.resolve().relative_to(root.resolve())
        return True
    except ValueError:
        return False


def _dir_has_images(d: Path, data: dict) -> bool:
    """Thư mục có chứa ảnh của skeleton không (skeleton không có ảnh: luôn đúng)."""
    imgs = attachment_images(data)
    if not imgs:
        return True
    for rel, seq in imgs[:40]:
        names = _sequence_names(rel, seq)
        if names and _find_image(d, names[0]):
            return True
    return False


def images_dir_of(data: dict, json_path: Path, original: Path, avoid: Optional[Path] = None) -> Optional[Path]:
    """Thư mục ảnh của skeleton: đường dẫn "images" (tương đối với file JSON) hoặc images/ cạnh file gốc.
    Chỉ nhận thư mục thật sự chứa ảnh của skeleton, và không nằm trong thư mục tạm `avoid`."""
    rel = data.get("skeleton", {}).get("images")
    cands = []
    if rel:
        p = Path(rel)
        cands += [p] if p.is_absolute() else [json_path.parent / p, original.parent / p]
    cands.append(original.parent / "images")
    cands.append(original.parent)
    for c in cands:
        if c.is_dir() and not _inside(c, avoid) and _dir_has_images(c, data):
            return c.resolve()
    return None


def project_images_dir(json_dir: Path, tgt_path: Path, prefer: Optional[str], avoid: Optional[Path]) -> Path:
    """Thư mục ảnh mà dự án đích đang dùng: của skeleton `prefer`, rồi của các skeleton khác; không có thì
    images/ cạnh file .spine (được tạo khi chưa có)."""
    files = sorted(json_dir.glob("*.json"), key=lambda f: (f.stem != prefer, f.stem))
    for f in files:
        try:
            with open(f, "r", encoding="utf-8") as fh:
                d = json.load(fh)
        except (OSError, ValueError):
            continue
        rel = d.get("skeleton", {}).get("images")
        if not rel:
            continue
        p = Path(rel)
        # Spine ghi đường dẫn ảnh tương đối với file .spine của dự án (không phải với file JSON xuất ra)
        for c in ([p] if p.is_absolute() else [tgt_path.parent / p, f.parent / p]):
            if c.is_dir() and not _inside(c, avoid) and attachment_images(d) and _dir_has_images(c, d):
                return c.resolve()
    d = tgt_path.parent / "images"
    d.mkdir(parents=True, exist_ok=True)
    return d.resolve()


def set_attachment_path(data: dict, old: str, new: str) -> None:
    """Đổi path ảnh của mọi attachment đang dùng `old` (sau khi ảnh được đặt vào thư mục con vì trùng tên)."""
    skins, _ = normalize_skins_to_list(data.get("skins", []))
    for sk in skins:
        for atts in sk.get("attachments", {}).values():
            for att_name, att in atts.items():
                if att.get("type", "region") in ("region", "mesh", "linkedmesh") and (att.get("path") or att.get("name") or att_name) == old:
                    att["path"] = new


def attachment_images(data: dict) -> List[Tuple[str, Optional[dict]]]:
    """(path ảnh, sequence) của mọi attachment có ảnh trong skeleton."""
    out = []
    skins, _ = normalize_skins_to_list(data.get("skins", []))
    for sk in skins:
        for atts in sk.get("attachments", {}).values():
            for att_name, att in atts.items():
                if att.get("type", "region") in ("region", "mesh", "linkedmesh"):
                    out.append((att.get("path") or att.get("name") or att_name, att.get("sequence")))
    return out


def unique_file(p: Path) -> Path:
    if not p.exists():
        return p
    n = 2
    while p.with_name(f"{p.stem}_{n}{p.suffix}").exists():
        n += 1
    return p.with_name(f"{p.stem}_{n}{p.suffix}")


def emit_result(enabled: bool, **data) -> None:
    """Dòng kết quả cho app (SpineStage đọc dòng bắt đầu bằng @@RESULT)."""
    if enabled:
        print("@@RESULT " + json.dumps(data, ensure_ascii=False), flush=True)


# ---------------------------------------------------------------- chuẩn bị trước (cho app)
# Mỗi lần gọi Spine CLI tốn ~4 s chỉ để khởi động Spine. App gọi --prepare ngay khi hộp thoại mở: FX được chuyển sang
# version của dự án và dự án đích được xuất ra JSON (một lần khởi động, các lệnh nối nhau), kết quả lưu trong thư mục
# cache theo (file, ngày sửa, kích thước, version). Khi bấm Import chỉ còn một lần gọi Spine.

CACHE_ROOT = Path(tempfile.gettempdir()) / "spinestage-import"


def _fkey(p: Path, version: str) -> str:
    st = p.stat()
    return hashlib.sha1(f"{p.resolve()}|{st.st_mtime_ns}|{st.st_size}|{version}".encode("utf-8")).hexdigest()[:16]


def _absolute_paths(d: dict, base: Path) -> None:
    """Đường dẫn ảnh/âm thanh tương đối (Spine ghi tương đối với file .spine) -> tuyệt đối."""
    sk = d.setdefault("skeleton", {})
    for k in ("images", "audio"):
        v = sk.get(k)
        if v and not Path(v).is_absolute():
            sk[k] = str((base / v).resolve()).replace("\\", "/") + "/"


def _absolutize_dir(json_dir: Path, project: Path) -> None:
    for f in json_dir.glob("*.json"):
        d = json.loads(f.read_text(encoding="utf-8"))
        _absolute_paths(d, project.parent)
        f.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")


def _source_project(src: Path) -> Optional[Path]:
    """Dự án .spine của FX (cùng tên, cạnh file data): Spine mới hơn mở thẳng được, khỏi qua version cũ."""
    if src.suffix.lower() == ".spine":
        return src
    p = src.with_suffix(".spine")
    return p if p.is_file() else None


def _prune_cache(root: Path, days: int = 7) -> None:
    import time
    if not root.is_dir():
        return
    for d in root.iterdir():
        try:
            if d.is_dir() and time.time() - d.stat().st_mtime > days * 86400:
                shutil.rmtree(d, ignore_errors=True)
        except OSError:
            pass


def prepare(args, src: Path, tgt: Path) -> dict:
    version = args.spine_version
    if not version:
        raise RuntimeError("--prepare cần --spine-version")
    root = Path(args.cache_dir) if args.cache_dir else CACHE_ROOT
    root.mkdir(parents=True, exist_ok=True)
    _prune_cache(root)
    sdir = root / f"src-{_fkey(src, version)}"
    tdir = root / f"tgt-{_fkey(tgt, version)}"
    st = export_settings(root)
    src_ready = (sdir / "done.json").is_file()
    tgt_ready = (tdir / "done.json").is_file()
    sproj = None if src_ready else _source_project(src)
    chain: List[str] = []
    if sproj:
        shutil.rmtree(sdir, ignore_errors=True)
        chain += ["-i", str(sproj), "-o", str(sdir / "json"), "-e", str(st)]
    if not tgt_ready:
        shutil.rmtree(tdir, ignore_errors=True)
        chain += ["-i", str(tgt), "-o", str(tdir / "json"), "-e", str(st)]
    if chain:
        try:
            run_spine_cli(args.spine_exe, chain, version)
        except RuntimeError:
            if not sproj:
                raise
            # dự án của FX không mở được bằng version này: FX đi đường file data, đích xuất riêng
            sproj = None
            shutil.rmtree(sdir, ignore_errors=True)
            if not tgt_ready:
                shutil.rmtree(tdir, ignore_errors=True)
                run_spine_cli(args.spine_exe, ["-i", str(tgt), "-o", str(tdir / "json"), "-e", str(st)], version)
    if not src_ready:
        (sdir / "json").mkdir(parents=True, exist_ok=True)
        files = sorted((sdir / "json").glob("*.json"))
        if not files:
            # không có .spine (hoặc mở lỗi): qua file data như cách cũ
            j = export_to_json(args.spine_exe, src, version, sdir / "work", "source")
            shutil.copy2(j, sdir / "json" / "source.json")
            files = [sdir / "json" / "source.json"]
            origin = j
        else:
            origin = None
        pick = [f for f in files if f.stem.lower() == src.stem.lower()] or files
        data = json.loads(pick[0].read_text(encoding="utf-8"))
        imgs = images_dir_of(data, origin or pick[0], src, root)
        if imgs:
            data.setdefault("skeleton", {})["images"] = str(imgs).replace("\\", "/") + "/"
        (sdir / "source.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        (sdir / "done.json").write_text(json.dumps({"images": str(imgs) if imgs else None}), encoding="utf-8")
    if not tgt_ready:
        _absolutize_dir(tdir / "json", tgt)
        (tdir / "done.json").write_text(json.dumps({"skeletons": sorted(f.stem for f in (tdir / "json").glob("*.json"))}), encoding="utf-8")
    sdone = json.loads((sdir / "done.json").read_text(encoding="utf-8"))
    manifest = {
        "version": version, "source": str(src), "sourceKey": sdir.name, "sourceJson": str(sdir / "source.json"),
        "srcImages": sdone.get("images"), "target": str(tgt), "targetKey": tdir.name, "targetDir": str(tdir / "json"),
    }
    mf = root / f"manifest-{sdir.name}-{tdir.name}.json"
    mf.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
    print(f"Sẵn sàng: FX và dự án đích đã ở Spine {version}" + (" (dùng lại kết quả lần trước)" if src_ready and tgt_ready else ""))
    return {"manifest": str(mf), "version": version, "cached": src_ready and tgt_ready}


def load_prepared(args, src: Path, tgt: Path, version: str) -> Tuple[Optional[Path], Optional[Path], Optional[Path]]:
    """(JSON của FX, thư mục ảnh của FX, thư mục JSON của dự án đích) từ --prepared, phần nào còn đúng với file hiện tại."""
    if not args.prepared:
        return None, None, None
    try:
        m = json.loads(Path(args.prepared).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None, None, None
    if m.get("version") != version:
        return None, None, None
    sj = si = td = None
    if Path(m["source"]).resolve() == src and m["sourceKey"] == f"src-{_fkey(src, version)}" and Path(m["sourceJson"]).is_file():
        sj = Path(m["sourceJson"])
        si = Path(m["srcImages"]) if m.get("srcImages") else None
    if Path(m["target"]).resolve() == tgt and m["targetKey"] == f"tgt-{_fkey(tgt, version)}" and Path(m["targetDir"]).is_dir():
        td = Path(m["targetDir"])
    if sj or td:
        print("Dùng dữ liệu đã chuẩn bị" + ("" if sj and td else " (một phần)"))
    return sj, si, td


def known_skeletons(args) -> Optional[List[str]]:
    if args.target_skeletons_json and args.spine_version:
        try:
            v = json.loads(args.target_skeletons_json)
            return [str(x) for x in v] if isinstance(v, list) else None
        except ValueError:
            return None
    return None


def rebuild_project(args, order: List[str], json_dir: Path, replace: Dict[str, Path], out_path: Path, version: str) -> None:
    """Dự án mới từ JSON của từng skeleton (theo thứ tự cũ), skeleton trong `replace` lấy file khác. Một lần gọi Spine."""
    chain: List[str] = []
    for n in order:
        f = replace.get(n) or json_dir / f"{n}.json"
        if not f.is_file():
            raise RuntimeError(f"Thiếu JSON của skeleton {n}")
        chain += ["-i", str(f), "-o", str(out_path), "-r", n]
    out_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        run_spine_cli(args.spine_exe, chain, version)
    except Exception:
        out_path.unlink(missing_ok=True)
        raise


def add_as_skeleton(args, src_path: Path, tgt_path: Path, out_path: Path) -> dict:
    """Cách A: thêm FX thành một skeleton mới trong bản sao của dự án đích (giữ mọi skeleton cũ)."""
    if tgt_path.suffix.lower() != ".spine" or out_path.suffix.lower() != ".spine":
        raise RuntimeError("Thêm skeleton mới cần dự án đích và file kết quả .spine")
    skels = known_skeletons(args)
    info = {"version": args.spine_version, "skeletons": skels} if skels is not None else project_info(args.spine_exe, tgt_path)
    version = args.spine_version or info["version"]
    src_v = data_version(src_path, args.spine_exe)
    print(f"Nguồn: Spine {src_v} | Đích: Spine {info['version']} | Kết quả: Spine {version}")
    name = make_unique_name(args.skeleton_name or src_path.stem, set(info["skeletons"]))
    p_src, p_imgs, p_tgt = load_prepared(args, src_path, tgt_path, version)
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        src_json = p_src or export_to_json(args.spine_exe, src_path, version, tmp_dir / "src", "source")
        with open(src_json, "r", encoding="utf-8") as f:
            data = json.load(f)
        src_images = (Path(args.src_images).resolve() if args.src_images
                      else p_imgs if p_src else images_dir_of(data, src_json, src_path, tmp_dir))
        copied = 0
        if src_images and not args.no_images:
            # ảnh của FX vào thư mục ảnh mà dự án đang dùng (ảnh trùng tên mà khác nội dung: vào <tên skeleton>/)
            if args.dst_images:
                dst_images = Path(args.dst_images).resolve()
            else:
                tgt_dir = p_tgt or export_to_json(args.spine_exe, tgt_path, version, tmp_dir / "tgt", "target").parent
                dst_images = project_images_dir(tgt_dir, tgt_path, None, tmp_dir)
            log: Dict[str, str] = {}
            for rel, seq in attachment_images(data):
                if rel in log:
                    continue
                final = copy_image_if_needed(rel, src_images, dst_images, log, name, seq)
                if final:
                    copied += 1
                    if final != rel:
                        set_attachment_path(data, rel, final)
            data.setdefault("skeleton", {})["images"] = str(dst_images).replace("\\", "/") + "/"
            print(f"Ảnh: {copied} ảnh -> {dst_images}")
        elif src_images:
            data.setdefault("skeleton", {})["images"] = str(src_images).replace("\\", "/") + "/"
        else:
            print("Ảnh: không tìm thấy thư mục ảnh của nguồn (dùng --src-images).")
        data.setdefault("skeleton", {})["spine"] = version
        fx_json = tmp_dir / f"{name}.json"
        with open(fx_json, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)
        shutil.copy2(tgt_path, out_path)
        try:
            run_spine_cli(args.spine_exe, ["-i", str(fx_json), "-o", str(out_path), "-r", name], version)
        except Exception:
            out_path.unlink(missing_ok=True)
            raise
    return {"output": str(out_path), "version": version, "skeleton": name, "images": copied}


def merge_into(args, src_path: Path, tgt_path: Path, out_path: Path) -> dict:
    """Cách B: gộp bone/slot/animation của nguồn vào một skeleton của đích."""
    needs_cli = any(p.suffix.lower() in (".spine", ".skel") for p in (src_path, tgt_path, out_path))
    if needs_cli and not os.path.isfile(args.spine_exe):
        raise RuntimeError(f"Cần Spine CLI nhưng không thấy {args.spine_exe} (dùng --spine-exe)")
    src_v = data_version(src_path, args.spine_exe)
    skels = known_skeletons(args)
    if tgt_path.suffix.lower() == ".spine":
        tgt_info = {"version": args.spine_version, "skeletons": skels} if skels is not None else project_info(args.spine_exe, tgt_path)
    else:
        tgt_info = None
    tgt_v = tgt_info["version"] if tgt_info else data_version(tgt_path, args.spine_exe)
    version = args.spine_version or max(src_v, tgt_v, key=_vkey)
    print(f"Nguồn: Spine {src_v} | Đích: Spine {tgt_v} | Kết quả: Spine {version}")
    if (src_v != version or tgt_v != version) and not os.path.isfile(args.spine_exe):
        raise RuntimeError(f"Cần Spine CLI nhưng không thấy {args.spine_exe} (dùng --spine-exe)")

    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        p_src, p_imgs, p_tgt = load_prepared(args, src_path, tgt_path, version)
        src_json = p_src or export_to_json(args.spine_exe, src_path, version, tmp_dir / "src", "source")
        if p_tgt:
            want = args.target_skeleton or (tgt_info["skeletons"][0] if tgt_info and tgt_info["skeletons"] else None)
            tgt_json = p_tgt / f"{want}.json" if want else next(iter(sorted(p_tgt.glob("*.json"))), None)
            if not tgt_json or not tgt_json.is_file():
                raise RuntimeError(f"Dự án {tgt_path.name} không có skeleton '{want}'")
        else:
            tgt_json = export_to_json(args.spine_exe, tgt_path, version, tmp_dir / "tgt", "target", args.target_skeleton)
            if tgt_path.suffix.lower() == ".spine":
                _absolutize_dir(tgt_json.parent, tgt_path)
        with open(src_json, "r", encoding="utf-8") as f:
            source_data = json.load(f)
        with open(tgt_json, "r", encoding="utf-8") as f:
            target_data = json.load(f)

        src_images = (Path(args.src_images).resolve() if args.src_images
                      else p_imgs if p_src else images_dir_of(source_data, src_json, src_path, tmp_dir))
        # thư mục ảnh mà dự án đích đang dùng (của skeleton đích trước), tạo images/ cạnh dự án khi chưa có
        dst_images = Path(args.dst_images).resolve() if args.dst_images else (
            project_images_dir(tgt_json.parent, tgt_path, tgt_json.stem, tmp_dir) if tgt_path.suffix.lower() == ".spine"
            else images_dir_of(target_data, tgt_json, tgt_path, tmp_dir))
        if args.no_images or not (src_images and dst_images) or src_images == dst_images:
            if not args.no_images and not (src_images and dst_images):
                print("Ảnh: không tìm thấy thư mục ảnh nguồn/đích, bỏ qua copy ảnh (dùng --src-images/--dst-images).")
            src_images = dst_images = None
        else:
            print(f"Ảnh: {src_images} -> {dst_images}")

        merged_data = merge_spine_json(
            target=target_data,
            source=source_data,
            wrap_bone_name=args.wrap_bone,
            merge_same_anims=args.merge_anims,
            src_images_dir=src_images,
            dst_images_dir=dst_images,
            image_prefix=re.sub(r"[^A-Za-z0-9_-]+", "_", src_path.stem) or "imported",
        )
        # đường dẫn ảnh tuyệt đối: file JSON tạm nằm ở thư mục khác dự án
        img = dst_images or images_dir_of(target_data, tgt_json, tgt_path, tmp_dir)
        if img:
            merged_data.setdefault("skeleton", {})["images"] = str(img).replace("\\", "/") + "/"
        merged_data.setdefault("skeleton", {})["spine"] = version

        skel_name = out_path.stem
        if out_path.suffix.lower() == ".spine" and args.replace:
            # gộp thẳng vào skeleton đã chọn: dựng lại dự án từ JSON các skeleton, skeleton đó thay bằng bản đã gộp
            if not tgt_info:
                raise RuntimeError("--replace cần dự án đích .spine")
            if tgt_v != version:
                raise RuntimeError("--replace cần dự án đích cùng version với kết quả")
            skel_name = tgt_json.stem
            merged_json_path = tmp_dir / "merged" / f"{skel_name}.json"
            merged_json_path.parent.mkdir(parents=True, exist_ok=True)
            with open(merged_json_path, "w", encoding="utf-8") as f:
                json.dump(merged_data, f, ensure_ascii=False)
            order = tgt_info["skeletons"] or sorted(x.stem for x in tgt_json.parent.glob("*.json"))
            print(f"Dựng lại dự án: {len(order)} skeleton, {skel_name} được thay bằng bản đã gộp")
            rebuild_project(args, order, tgt_json.parent, {skel_name: merged_json_path}, out_path, version)
            if not out_path.is_file():
                raise RuntimeError(f"Spine không tạo ra {out_path}")
        elif out_path.suffix.lower() == ".spine":
            if args.keep_target:
                # bản sao dự án đích + skeleton đã gộp thêm vào (skeleton cũ giữ nguyên)
                if not tgt_info:
                    raise RuntimeError("--keep-target cần dự án đích .spine")
                if tgt_v != version:
                    raise RuntimeError("--keep-target cần dự án đích cùng version với kết quả")
                have = set(tgt_info["skeletons"])
                skel_name = make_unique_name(f"{tgt_json.stem}_{src_path.stem}", have)
                shutil.copy2(tgt_path, out_path)
            merged_json_path = tmp_dir / f"{skel_name}.json"
            with open(merged_json_path, "w", encoding="utf-8") as f:
                json.dump(merged_data, f, ensure_ascii=False, indent=2)
            out_path.parent.mkdir(parents=True, exist_ok=True)
            try:
                run_spine_cli(args.spine_exe, ["-i", str(merged_json_path), "-o", str(out_path), "-r", skel_name], version)
            except Exception:
                if args.keep_target:
                    out_path.unlink(missing_ok=True)
                raise
            if not out_path.is_file():
                raise RuntimeError(f"Spine không tạo ra {out_path}")
        else:
            out_path.parent.mkdir(parents=True, exist_ok=True)
            with open(out_path, "w", encoding="utf-8") as f:
                json.dump(merged_data, f, ensure_ascii=False, indent=2)
    return {"output": str(out_path), "version": version, "skeleton": skel_name}


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Import Skeleton + Animation từ 1 dự án Spine sang dự án Spine khác, tự động đổi tên khi trùng."
    )
    parser.add_argument("--info", default=None, help="Chỉ in version (và skeleton của dự án .spine) dưới dạng @@RESULT rồi thoát")
    parser.add_argument("--source", help="File .spine / .json / .skel nguồn (Project mẫu)")
    parser.add_argument("--target", help="File .spine / .json / .skel đích (Project B)")
    parser.add_argument("--output", help="File .spine hoặc .json đầu ra (khác file đích)")
    parser.add_argument(
        "--mode", choices=("merge", "skeleton"), default="merge",
        help="merge: gộp vào skeleton của đích (mặc định). skeleton: thêm nguồn thành skeleton mới trong dự án đích",
    )
    parser.add_argument("--target-skeleton", default=None, help="merge: skeleton của dự án đích để gộp vào (mặc định: skeleton đầu tiên)")
    parser.add_argument("--keep-target", action="store_true", help="merge: kết quả là bản sao dự án đích + skeleton đã gộp")
    parser.add_argument("--skeleton-name", default=None, help="skeleton: tên skeleton mới (mặc định: tên file nguồn)")
    parser.add_argument("--replace", action="store_true",
                        help="merge: gộp thẳng vào skeleton đã chọn (dựng lại dự án từ JSON), không tạo skeleton mới")
    parser.add_argument("--prepare", action="store_true", help="Chỉ chuẩn bị trước (cho app): in @@RESULT {manifest}")
    parser.add_argument("--prepared", default=None, help="File manifest của --prepare (bỏ qua phần đã cũ)")
    parser.add_argument("--cache-dir", default=None, help="Thư mục cache của --prepare")
    parser.add_argument("--target-skeletons-json", default=None,
                        help='Danh sách skeleton của dự án đích (JSON, app đã đọc): khỏi đọc lại dự án')
    parser.add_argument("--auto-output", action="store_true", help="Nếu --output đã tồn tại thì thêm _2, _3...")
    parser.add_argument("--result-json", action="store_true", help="In dòng @@RESULT {json} khi xong (cho app)")
    parser.add_argument("--spine-exe", default=DEFAULT_SPINE, help="Đường dẫn Spine CLI (Windows: Spine.com)")
    parser.add_argument(
        "--spine-version",
        default=None,
        help="Version Spine của kết quả (VD 4.1.24). Mặc định: version của dự án đích, "
        "hoặc version mới hơn của nguồn nếu nguồn mới hơn đích.",
    )
    parser.add_argument("--wrap-bone", default=None, help="Tạo 1 xương tổng bọc toàn bộ xương import (VD: IMPORTED_FX)")
    parser.add_argument(
        "--merge-anims",
        action="store_true",
        help="Gộp keyframe nếu trùng tên animation (mặc định tự đổi tên thành _2, _3...)",
    )
    parser.add_argument("--src-images", default=None, help="Thư mục ảnh nguồn (mặc định: tự tìm)")
    parser.add_argument("--dst-images", default=None, help="Thư mục ảnh đích (mặc định: thư mục ảnh của đích)")
    parser.add_argument("--no-images", action="store_true", help="Không copy ảnh")
    args = parser.parse_args(argv)

    if args.info:
        p = Path(args.info).resolve()
        if not p.is_file():
            parser.error(f"Không thấy file {p}")
        if p.suffix.lower() == ".spine":
            emit_result(True, **project_info(args.spine_exe, p))
        else:
            emit_result(True, version=data_version(p, args.spine_exe), skeletons=[])
        return 0
    if args.prepare:
        for k in ("source", "target"):
            if not getattr(args, k):
                parser.error(f"--{k} là bắt buộc")
        src_p, tgt_p = Path(args.source).resolve(), Path(args.target).resolve()
        for x in (src_p, tgt_p):
            if not x.is_file():
                parser.error(f"Không thấy file {x}")
        emit_result(True, ok=True, **prepare(args, src_p, tgt_p))
        return 0
    for k in ("source", "target", "output"):
        if not getattr(args, k):
            parser.error(f"--{k} là bắt buộc")

    src_path = Path(args.source).resolve()
    tgt_path = Path(args.target).resolve()
    out_path = Path(args.output).resolve()
    for p in (src_path, tgt_path):
        if not p.is_file():
            parser.error(f"Không thấy file {p}")
    if args.auto_output:
        out_path = unique_file(out_path)
    if out_path == tgt_path:
        parser.error("--output phải khác --target (import vào dự án có sẵn sẽ thêm skeleton mới thay vì thay thế)")
    if out_path.suffix.lower() == ".spine" and out_path.exists():
        parser.error(f"{out_path} đã tồn tại: Spine sẽ thêm skeleton vào dự án đó. Hãy chọn tên khác hoặc xóa file.")
    if args.mode == "skeleton" and not os.path.isfile(args.spine_exe):
        parser.error(f"Cần Spine CLI nhưng không thấy {args.spine_exe} (dùng --spine-exe)")

    res = (add_as_skeleton if args.mode == "skeleton" else merge_into)(args, src_path, tgt_path, out_path)
    print(f"Hoàn tất! File đã được lưu tại: {res['output']}")
    emit_result(args.result_json, ok=True, **res)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (RuntimeError, ValueError, FileNotFoundError) as e:
        print(f"LỖI: {e}", file=sys.stderr)
        if "--result-json" in sys.argv:
            print("@@RESULT " + json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False), flush=True)
        sys.exit(1)
