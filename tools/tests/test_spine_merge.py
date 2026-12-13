"""Tests for the "import to Spine" merge script (Spine Project Merger Tool).

    python tools/tests/test_spine_merge.py              unit tests + Spine CLI tests (when Spine is installed)
    set SPINE_MERGE_SCRIPT=<path>                       script under test (default: the user's copy in Downloads)
    set SPINE_EXE=<path to Spine.com>                   Spine CLI (default: C:\\Program Files\\Spine\\Spine.com)
    set SPINE_MERGE_KEEP=<folder>                       keep the CLI test output there instead of a temp folder

Unit tests use small hand-made skeletons. CLI tests merge real VFX from the library, import the result with the
Spine CLI (-r) and export it again (-e json): when Spine accepts the merged data, the round trip has the same bones,
slots, animations and events.
"""
import copy
import importlib.util
import json
import re
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path  # noqa: E402

SCRIPT = os.environ.get('SPINE_MERGE_SCRIPT', str(Path(__file__).resolve().parents[1] / 'spine_merge.py'))
SPINE = os.environ.get('SPINE_EXE', r'C:\Program Files\Spine\Spine.com')
VFXS = Path(r'C:\Users\imglo\Downloads\VFXs')
KEEP = os.environ.get('SPINE_MERGE_KEEP')

spec = importlib.util.spec_from_file_location('spine_merge', SCRIPT)
sm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sm)


# ---------------------------------------------------------------- reference checker

def skins_list(d):
    s = d.get('skins', [])
    return s if isinstance(s, list) else [{'name': k, 'attachments': v} for k, v in s.items()]


def weighted_bone_indices(att):
    v = att['vertices']
    out, i = [], 0
    while i < len(v):
        n = int(v[i]); i += 1
        for _ in range(n):
            out.append(int(v[i])); i += 4
    return out


def problems(d):
    """Every reference in a skeleton that points at nothing, or a bone listed before its parent."""
    errs = []
    bones = [b['name'] for b in d.get('bones', [])]
    bset, slots = set(bones), {s['name'] for s in d.get('slots', [])}
    seen = set()
    for i, b in enumerate(d.get('bones', [])):
        if i and b.get('parent') not in seen: errs.append(f'bone {b["name"]}: parent {b.get("parent")} not before it')
        seen.add(b['name'])
    if len(bones) != len(bset): errs.append('duplicate bone names')
    if len(slots) != len(d.get('slots', [])): errs.append('duplicate slot names')
    for s in d.get('slots', []):
        if s.get('bone') not in bset: errs.append(f'slot {s["name"]}: bone {s.get("bone")} missing')
    cons = {}
    for ct in ('ik', 'transform', 'path', 'physics'):
        cons[ct] = {c['name'] for c in d.get(ct, [])}
        for c in d.get(ct, []):
            for b in c.get('bones', []) + ([c['bone']] if 'bone' in c else []):
                if b not in bset: errs.append(f'{ct} {c["name"]}: bone {b} missing')
            if 'target' in c and c['target'] not in (slots if ct == 'path' else bset):
                errs.append(f'{ct} {c["name"]}: target {c["target"]} missing')
    for sk in skins_list(d):
        for sn, atts in sk.get('attachments', {}).items():
            if sn not in slots: errs.append(f'skin {sk["name"]}: slot {sn} missing')
            for an, a in atts.items():
                if sm.is_weighted_attachment(a):
                    bad = [k for k in weighted_bone_indices(a) if k >= len(bones)]
                    if bad: errs.append(f'{sn}/{an}: weight bone index {bad[0]} >= {len(bones)} bones')
                if a.get('type') == 'clipping' and a.get('end') and a['end'] not in slots:
                    errs.append(f'{sn}/{an}: clipping end {a["end"]} missing')
        for b in sk.get('bones', []):
            if b not in bset: errs.append(f'skin {sk["name"]}: bone {b} missing')
    events = set(d.get('events', {}))
    for an, a in d.get('animations', {}).items():
        for b in a.get('bones', {}):
            if b not in bset: errs.append(f'anim {an}: bone {b} missing')
        for s in a.get('slots', {}):
            if s not in slots: errs.append(f'anim {an}: slot {s} missing')
        for ct in ('ik', 'transform', 'path', 'physics'):
            for c in a.get(ct, {}):
                if c not in cons[ct]: errs.append(f'anim {an}: {ct} {c} missing')
        for key in ('deform', 'attachments'):
            for sk, sd in a.get(key, {}).items():
                for s in sd:
                    if s not in slots: errs.append(f'anim {an}: {key} slot {s} missing')
        for kf in a.get('drawOrder', a.get('draworder', [])):
            for off in kf.get('offsets', []):
                if off.get('slot') not in slots: errs.append(f'anim {an}: drawOrder slot {off.get("slot")} missing')
        for kf in a.get('events', []):
            if kf.get('name') not in events: errs.append(f'anim {an}: event {kf.get("name")} missing')
    return errs


# ---------------------------------------------------------------- small hand-made skeletons

def skel(prefix='', anim='fx', weighted_bones=(1, 2)):
    """root -> body -> arm, slot 'glow' on arm with a weighted mesh, an ik, a path on slot 'line', an event."""
    p = prefix
    return {
        'skeleton': {'spine': '3.8.99', 'images': './images/'},
        'bones': [{'name': 'root'}, {'name': 'body', 'parent': 'root', 'x': 5}, {'name': 'arm', 'parent': 'body'},
                  {'name': p + 'tip', 'parent': 'arm'}],
        'slots': [{'name': 'glow', 'bone': 'arm', 'attachment': 'glow'}, {'name': 'line', 'bone': 'root'},
                  {'name': 'clip', 'bone': 'root', 'attachment': 'clip'}],
        'ik': [{'name': 'aim', 'order': 0, 'bones': ['arm'], 'target': p + 'tip'}],
        'path': [{'name': 'follow', 'order': 1, 'bones': ['body'], 'target': 'line'}],
        'skins': [{'name': 'default', 'attachments': {
            'glow': {'glow': {'type': 'mesh', 'uvs': [0, 0, 1, 0, 1, 1], 'triangles': [0, 1, 2], 'hull': 3,
                              # 3 vertices, each bound to two bones: [n, bone, x, y, w, ...]
                              'vertices': [2, weighted_bones[0], 0, 0, 0.5, weighted_bones[1], 0, 0, 0.5,
                                           1, weighted_bones[1], 10, 0, 1,
                                           1, 0, 10, 10, 1]}},
            'line': {'line': {'type': 'path', 'vertexCount': 3, 'vertices': [0, 0, 1, 1, 2, 2], 'lengths': [1]}},
            'clip': {'clip': {'type': 'clipping', 'end': 'glow', 'vertexCount': 3, 'vertices': [0, 0, 1, 0, 1, 1]}},
        }}],
        'events': {'hit': {}},
        'animations': {anim: {
            'bones': {'arm': {'rotate': [{'time': 0, 'angle': 10}]}},
            'slots': {'glow': {'color': [{'time': 0, 'color': 'ff0000ff'}]}},
            'ik': {'aim': [{'time': 0, 'mix': 1}]},
            'path': {'follow': {'position': [{'time': 0}]}},
            'deform': {'default': {'glow': {'glow': [{'time': 0}]}}},
            'drawOrder': [{'time': 0, 'offsets': [{'slot': 'glow', 'offset': 1}]}],
            'events': [{'time': 0.5, 'name': 'hit'}],
        }},
    }


class MergeUnitTests(unittest.TestCase):
    def merge(self, tgt, src, **kw):
        return sm.merge_spine_json(target=tgt, source=src, **kw)

    def test_all_references_resolve_after_name_clashes(self):
        tgt, src = skel(), skel()
        m = self.merge(tgt, src)
        self.assertEqual(problems(m), [])
        self.assertEqual(len(m['bones']), 4 + 3)          # source root maps onto target root
        self.assertEqual(len(m['slots']), 6)
        self.assertIn('fx1', m['animations'])
        self.assertIn('hit_2', m['events'])

    def test_source_animation_points_at_renamed_things(self):
        m = self.merge(skel(), skel())
        a = m['animations']['fx1']
        self.assertEqual(set(a['bones']), {'arm_2'})
        self.assertEqual(set(a['slots']), {'glow_2'})
        self.assertEqual(set(a['ik']), {'aim_2'})
        self.assertEqual(set(a['path']), {'follow_2'})
        self.assertEqual(set(a['deform']['default']), {'glow_2'})
        self.assertEqual(a['drawOrder'][0]['offsets'][0]['slot'], 'glow_2')
        self.assertEqual(a['events'][0]['name'], 'hit_2')

    def test_target_animation_untouched(self):
        tgt = skel()
        m = self.merge(tgt, skel())
        self.assertEqual(m['animations']['fx'], tgt['animations']['fx'])

    def test_weights_follow_the_same_bones(self):
        src = skel()
        m = self.merge(skel(), src)
        old = src['skins'][0]['attachments']['glow']['glow']
        new = m['skins'][0]['attachments']['glow_2']['glow']
        src_names = [b['name'] for b in src['bones']]
        names = [b['name'] for b in m['bones']]
        rename = {'root': 'root', 'body': 'body_2', 'arm': 'arm_2', 'tip': 'tip_2'}
        self.assertEqual([names[i] for i in weighted_bone_indices(new)],
                         [rename[src_names[i]] for i in weighted_bone_indices(old)])

    def test_constraints_and_clipping_remapped(self):
        m = self.merge(skel(), skel())
        ik = next(c for c in m['ik'] if c['name'] == 'aim_2')
        self.assertEqual((ik['bones'], ik['target']), (['arm_2'], 'tip_2'))
        path = next(c for c in m['path'] if c['name'] == 'follow_2')
        self.assertEqual(path['target'], 'line_2')
        self.assertEqual(m['skins'][0]['attachments']['clip_2']['clip']['end'], 'glow_2')
        orders = [c['order'] for ct in ('ik', 'path') for c in m[ct]]
        self.assertEqual(len(orders), len(set(orders)), 'constraint orders clash')

    def test_constraint_order_zero_is_implicit(self):
        # Spine leaves "order" out when it is 0; orders must stay 0..n-1 without gaps or repeats
        tgt, src = skel(), skel()
        del tgt['ik'][0]['order']; del src['ik'][0]['order']
        m = self.merge(tgt, src)
        orders = sorted(c.get('order', 0) for ct in ('ik', 'transform', 'path', 'physics') for c in m.get(ct, []))
        self.assertEqual(orders, list(range(len(orders))))

    def test_wrap_bone(self):
        m = self.merge(skel(), skel(), wrap_bone_name='IMPORTED_FX')
        self.assertEqual(problems(m), [])
        wrap = next(b for b in m['bones'] if b['name'] == 'IMPORTED_FX')
        self.assertEqual(wrap['parent'], 'root')
        self.assertEqual(next(b for b in m['bones'] if b['name'] == 'body_2')['parent'], 'IMPORTED_FX')
        # weights that pointed at the source root now point at the wrap bone
        new = m['skins'][0]['attachments']['glow_2']['glow']
        names = [b['name'] for b in m['bones']]
        self.assertIn('IMPORTED_FX', [names[i] for i in weighted_bone_indices(new)])
        slot_line = next(s for s in m['slots'] if s['name'] == 'line_2')
        self.assertEqual(slot_line['bone'], 'IMPORTED_FX')

    def test_merge_same_animation_names(self):
        m = self.merge(skel(), skel(), merge_same_anims=True)
        self.assertEqual(problems(m), [])
        a = m['animations']['fx']
        self.assertEqual(set(a['bones']), {'arm', 'arm_2'})
        self.assertEqual([e['name'] for e in a['events']], ['hit', 'hit_2'])

    def test_old_dict_skins_stay_dicts(self):
        def old(d):
            d = copy.deepcopy(d)
            d['skins'] = {s['name']: s['attachments'] for s in d['skins']}
            return d
        m = self.merge(old(skel()), old(skel()))
        self.assertIsInstance(m['skins'], dict)
        self.assertEqual(problems(m), [])

    def test_inputs_not_modified(self):
        tgt, src = skel(), skel()
        t0, s0 = copy.deepcopy(tgt), copy.deepcopy(src)
        self.merge(tgt, src)
        self.assertEqual((tgt, src), (t0, s0))

    def test_unweighted_mesh_untouched(self):
        src = skel()
        src['skins'][0]['attachments']['glow']['glow']['vertices'] = [0, 0, 10, 0, 10, 10]
        m = self.merge(skel(), src)
        self.assertEqual(m['skins'][0]['attachments']['glow_2']['glow']['vertices'], [0, 0, 10, 0, 10, 10])

    def test_image_name_clash_gets_own_folder(self):
        with tempfile.TemporaryDirectory() as t:
            src_dir, dst_dir = Path(t, 'src'), Path(t, 'dst')
            src_dir.mkdir(); dst_dir.mkdir()
            (src_dir / 'glow.png').write_bytes(b'source')
            (dst_dir / 'glow.png').write_bytes(b'target')
            (src_dir / 'same.png').write_bytes(b'same')
            (dst_dir / 'same.png').write_bytes(b'same')
            src = skel()
            atts = src['skins'][0]['attachments']
            atts['line'] = {'same': {'x': 0}}
            m = self.merge(skel(), src, src_images_dir=src_dir, dst_images_dir=dst_dir, image_prefix='fx')
            new = m['skins'][0]['attachments']
            self.assertEqual(new['glow_2']['glow']['path'], 'fx/glow')
            self.assertEqual((dst_dir / 'fx' / 'glow.png').read_bytes(), b'source')
            self.assertEqual((dst_dir / 'glow.png').read_bytes(), b'target', 'target image overwritten')
            self.assertNotIn('path', new['line_2']['same'])

    def test_sequence_images_copied(self):
        with tempfile.TemporaryDirectory() as t:
            src_dir, dst_dir = Path(t, 'src'), Path(t, 'dst')
            src_dir.mkdir(); dst_dir.mkdir()
            for i in range(1, 4): (src_dir / f'fire{i:02d}.png').write_bytes(b'f')
            src = skel()
            src['skins'][0]['attachments']['clip'] = {'fire': {'sequence': {'count': 3, 'start': 1, 'digits': 2}}}
            self.merge(skel(), src, src_images_dir=src_dir, dst_images_dir=dst_dir)
            self.assertEqual(sorted(p.name for p in dst_dir.iterdir()), ['fire01.png', 'fire02.png', 'fire03.png'])

    def test_images_copied(self):
        with tempfile.TemporaryDirectory() as t:
            src_dir, dst_dir = Path(t, 'src'), Path(t, 'dst')
            (src_dir / 'fx').mkdir(parents=True)
            (src_dir / 'fx' / 'glow.png').write_bytes(b'png')
            src = skel()
            src['skins'][0]['attachments']['glow']['glow']['path'] = 'fx/glow'
            self.merge(skel(), src, src_images_dir=src_dir, dst_images_dir=dst_dir)
            self.assertTrue((dst_dir / 'fx' / 'glow.png').is_file())


# ---------------------------------------------------------------- Spine CLI round trip on real VFX

LIBRARY = Path(r'D:\SPINE\Library')   # sorted packs (folders moved out of VFXS)


def find(rel):
    p = VFXS / rel
    if p.is_file():
        return p
    rel = Path(rel)
    hits = sorted(LIBRARY.glob(f'*/{rel.parent.name}/{rel.name}')) if LIBRARY.is_dir() else []
    return hits[0] if hits else None


SAMPLES = {
    'weighted': '1000+ UI FX-20261212T020336Z-1-001/1000+ UI FX/1000+ UI FX/1000+ UI FX/spine/baoxiang_1/baoxiang_1.json',
    'path': '1000+ UI FX-20261212T020336Z-1-001/1000+ UI FX/1000+ UI FX/1000+ UI FX/spine/effect_altar_activation/effect_altar_activation.json',
    'transform': '1000+ UI FX-20261212T020336Z-1-001/1000+ UI FX/1000+ UI FX/1000+ UI FX/spine/effect_denglu/effect_denglu.json',
    'events': '1000+ UI FX-20261212T020336Z-1-001/1000+ UI FX/1000+ UI FX/1000+ UI FX/spine/default_qx/default_qx.json',
    'ik': '4000+ FX/4000+ FX/2/lrsc858/lrsc858.json',
}


def cli(*args, timeout=300):
    r = subprocess.run([SPINE, *args], capture_output=True, text=True, timeout=timeout)
    return r.returncode, (r.stdout or '') + (r.stderr or '')


@unittest.skipUnless(os.path.isfile(SPINE) and VFXS.is_dir(), 'Spine CLI or the VFX library is not available')
class SpineCliTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(KEEP) if KEEP else Path(tempfile.mkdtemp(prefix='spine_merge_'))
        cls.tmp.mkdir(parents=True, exist_ok=True)

    @classmethod
    def tearDownClass(cls):
        if not KEEP: shutil.rmtree(cls.tmp, ignore_errors=True)

    def load(self, key):
        """The sample's .spine project exported to JSON by the installed Spine (the version the script works with)."""
        p = find(SAMPLES[key])
        if not p: self.skipTest(f'sample {key} missing')
        proj = p.with_suffix('.spine')
        out = self.tmp / 'samples' / key
        if not list(out.rglob('*.json')):
            out.mkdir(parents=True, exist_ok=True)
            code, log = cli('-i', str(proj), '-o', str(out), '-e', 'json')
            self.assertEqual(code, 0, f'export of {proj.name} failed:\n{log[-1200:]}')
        f = next(out.rglob('*.json'))
        return proj, json.loads(f.read_text(encoding='utf-8'))

    def roundtrip(self, name, merged):
        """merged JSON -> Spine project (-r) -> JSON (-e json). Returns the exported skeleton."""
        d = self.tmp / name
        shutil.rmtree(d, ignore_errors=True); d.mkdir(parents=True)
        mj = d / f'{name}.json'
        mj.write_text(json.dumps(merged), encoding='utf-8')
        code, out = cli('-i', str(mj), '-o', str(d / f'{name}.spine'), '-r', name)
        self.assertEqual(code, 0, f'import failed:\n{out[-1500:]}')
        self.assertTrue((d / f'{name}.spine').is_file(), out[-800:])
        code, out = cli('-i', str(d / f'{name}.spine'), '-o', str(d / 'export'), '-e', 'json')
        self.assertEqual(code, 0, f'export failed:\n{out[-1500:]}')
        files = list((d / 'export').rglob('*.json'))
        self.assertTrue(files, out[-800:])
        return json.loads(files[0].read_text(encoding='utf-8')), out

    def check_pair(self, a, b, **kw):
        pa, ta = self.load(a)
        pb, sb = self.load(b)
        merged = sm.merge_spine_json(target=ta, source=sb, **kw)
        self.assertEqual(problems(merged), [])
        back, _ = self.roundtrip(f'{a}_{b}' + ('_wrap' if kw.get('wrap_bone_name') else ''), merged)
        for key in ('bones', 'slots'):
            self.assertEqual(len(back.get(key, [])), len(merged.get(key, [])), key)
        self.assertEqual(sorted(back.get('animations', {})), sorted(merged.get('animations', {})))
        self.assertEqual(sorted(back.get('events', {})), sorted(merged.get('events', {})))
        self.assertEqual(problems(back), [])
        return merged, back

    def test_merge_weighted_into_events(self):
        self.check_pair('events', 'weighted')

    def test_merge_path_into_transform(self):
        self.check_pair('transform', 'path')

    def test_merge_ik_into_weighted_with_wrap_bone(self):
        self.check_pair('weighted', 'ik', wrap_bone_name='IMPORTED_FX')

    def test_merge_skeleton_into_itself(self):
        merged, back = self.check_pair('weighted', 'weighted')
        self.assertGreater(len(back['animations']), 1)

    def test_script_end_to_end_with_spine_projects(self):
        """The script's own command line: .spine source + .spine target -> .spine output."""
        work = self.tmp / 'e2e'
        shutil.rmtree(work, ignore_errors=True); work.mkdir(parents=True)
        made = []
        for key in ('weighted', 'events'):   # copies, so the library's projects are never written
            p, _ = self.load(key)
            shutil.copy2(p, work / f'{key}.spine')
            made.append(work / f'{key}.spine')
        out_spine = work / 'merged.spine'
        r = subprocess.run([sys.executable, SCRIPT, '--source', str(made[0]), '--target', str(made[1]),
                            '--output', str(out_spine), '--spine-exe', SPINE], capture_output=True, text=True, timeout=900)
        self.assertEqual(r.returncode, 0, (r.stdout + r.stderr)[-2000:])
        self.assertTrue(out_spine.is_file())
        code, out = cli('-i', str(out_spine), '-o', str(work / 'export'), '-e', 'json')
        self.assertEqual(code, 0, out[-800:])
        back = json.loads(next((work / 'export').rglob('*.json')).read_text(encoding='utf-8'))
        _, w = self.load('weighted')
        _, e = self.load('events')
        self.assertEqual(len(back['animations']), len(w['animations']) + len(e['animations']))


    # ---------------- other Spine versions

    def run_script(self, *args):
        r = subprocess.run([sys.executable, SCRIPT, *map(str, args), '--spine-exe', SPINE],
                           capture_output=True, text=True, timeout=1800, encoding='utf-8', errors='replace')
        return r.returncode, r.stdout + r.stderr

    def project_41(self, key, work):
        """A Spine 4.1 project made from a library sample (in the test folder)."""
        _, data = self.load(key)
        j = work / f'{key}41.json'
        j.write_text(json.dumps(data), encoding='utf-8')
        code, out = cli('-u', '4.1.24', '-i', str(j), '-o', str(work / f'{key}41.spine'), '-r', key)
        self.assertEqual(code, 0, out[-800:])
        return work / f'{key}41.spine', data

    def export_json(self, project, work):
        code, out = cli('-u', '4.1.24', '-i', str(project), '-o', str(work / 'export'), '-e', 'json')
        self.assertEqual(code, 0, out[-800:])
        return json.loads(next((work / 'export').rglob('*.json')).read_text(encoding='utf-8'))

    def test_json_38_into_41_project(self):
        work = self.tmp / 'v38_41'
        shutil.rmtree(work, ignore_errors=True); work.mkdir(parents=True)
        target, tdata = self.project_41('events', work)
        src = find(SAMPLES['weighted'])            # Spine 3.8.75 JSON straight from the library
        sdata = json.loads(src.read_text(encoding='utf-8'))
        self.assertTrue(sdata['skeleton']['spine'].startswith('3.8'))
        code, out = self.run_script('--source', src, '--target', target, '--output', work / 'merged.spine',
                                    '--dst-images', work / 'images', '--wrap-bone', 'IMPORTED_FX')
        self.assertEqual(code, 0, out[-2500:])
        self.assertIn('Kết quả: Spine 4.1.24', out)
        back = self.export_json(work / 'merged.spine', work)
        self.assertTrue(back['skeleton']['spine'].startswith('4.1'))
        self.assertEqual(len(back['animations']), len(tdata['animations']) + len(sdata['animations']))
        self.assertIn('IMPORTED_FX', [b['name'] for b in back['bones']])
        self.assertEqual(problems(back), [])
        self.assertTrue(any((work / 'images').rglob('*.png')), 'source images not copied')

    def test_old_36_data_file_gives_clear_error(self):
        skel = next(iter(sorted((VFXS / '200+ Character VFX-20261212T020517Z-1-001').rglob('effect_skill0.skel'))), None)
        if not skel: self.skipTest('no 3.6 .skel sample')
        work = self.tmp / 'v36'
        shutil.rmtree(work, ignore_errors=True); work.mkdir(parents=True)
        alone = work / 'alone'
        alone.mkdir()
        shutil.copy2(skel, alone / skel.name)          # no project next to it: a clear error
        code, out = self.run_script('--source', alone / skel.name, '--target', find(SAMPLES['events']), '--output', work / 'x.json', '--no-images')
        self.assertNotEqual(code, 0)
        self.assertIn('.spine', out.splitlines()[-1])
        if list(skel.parent.glob('*.spine')):           # its project next to it is used instead
            code, out = self.run_script('--source', skel, '--target', find(SAMPLES['events']), '--output', work / 'y.json', '--no-images')
            self.assertEqual(code, 0, out[-1500:])
            self.assertIn('dùng dự án', out)

    def test_spine_36_project_into_41_json(self):
        """A Spine 3.6 project opens in 4.1 and is merged as 4.1 data."""
        proj = next(iter(sorted((VFXS / '200+ Character VFX-20261212T020517Z-1-001').rglob('10001/skeleton.spine'))), None)
        if not proj: self.skipTest('no 3.6 .spine sample')
        work = self.tmp / 'v36_41'
        shutil.rmtree(work, ignore_errors=True); work.mkdir(parents=True)
        shutil.copy2(proj, work / 'old36.spine')      # a copy: the library project is never written
        _, tdata = self.load('events')
        tj = work / 'target41.json'
        tj.write_text(json.dumps(tdata), encoding='utf-8')
        code, out = self.run_script('--source', work / 'old36.spine', '--target', tj, '--output', work / 'merged.json', '--no-images')
        self.assertEqual(code, 0, out[-2500:])
        self.assertIn('Nguồn: Spine 3.6', out)
        merged = json.loads((work / 'merged.json').read_text(encoding='utf-8'))
        self.assertTrue(merged['skeleton']['spine'].startswith('4.1'))
        self.assertGreater(len(merged['animations']), len(tdata['animations']))
        self.assertEqual(problems(merged), [])
        back, _ = self.roundtrip('v36_41_check', merged)
        self.assertEqual(sorted(back['animations']), sorted(merged['animations']))

    def test_cannot_go_down_a_version(self):
        work = self.tmp / 'down'
        shutil.rmtree(work, ignore_errors=True); work.mkdir(parents=True)
        _, sdata = self.load('weighted')               # 4.1 JSON
        sj = work / 'src41.json'
        sj.write_text(json.dumps(sdata), encoding='utf-8')
        tgt = find(SAMPLES['events'])                  # 3.8 JSON
        code, out = self.run_script('--source', sj, '--target', tgt, '--output', work / 'x.json',
                                    '--spine-version', '3.8.75', '--no-images')
        self.assertNotEqual(code, 0)
        self.assertIn('không hạ version', out)
        self.assertFalse((work / 'x.json').exists())

    def test_output_must_differ_from_target(self):
        tgt = find(SAMPLES['events'])
        code, out = self.run_script('--source', tgt, '--target', tgt, '--output', tgt)
        self.assertNotEqual(code, 0)
        self.assertIn('--output', out)

    # ---------------- modes used by the app (Import to Spine)

    def result_of(self, out):
        line = [l for l in out.splitlines() if l.startswith('@@RESULT ')]
        self.assertTrue(line, out[-1500:])
        return json.loads(line[-1][len('@@RESULT '):])

    def two_skeleton_project(self, work):
        """A Spine 4.1 project with two skeletons (events, path) made from library samples."""
        target, tdata = self.project_41('events', work)
        _, pdata = self.load('path')
        pj = work / 'second.json'
        pj.write_text(json.dumps(pdata), encoding='utf-8')
        code, out = cli('-u', '4.1.24', '-i', str(pj), '-o', str(target), '-r', 'second')
        self.assertEqual(code, 0, out[-800:])
        return target

    def test_info_lists_version_and_skeletons(self):
        work = self.tmp / 'info'
        shutil.rmtree(work, ignore_errors=True); work.mkdir(parents=True)
        target = self.two_skeleton_project(work)
        code, out = self.run_script('--info', target)
        self.assertEqual(code, 0, out[-1500:])
        r = self.result_of(out)
        self.assertEqual(r['version'], '4.1.24')
        self.assertEqual(r['skeletons'], ['events', 'second'])
        code, out = self.run_script('--info', find(SAMPLES['weighted']))
        self.assertEqual(self.result_of(out)['version'], '3.8.75')

    def test_info_of_a_project_newer_than_the_default_editor(self):
        work = self.tmp / 'info42'
        shutil.rmtree(work, ignore_errors=True); work.mkdir(parents=True)
        _, data = self.load('events')
        j = work / 'e.json'
        j.write_text(json.dumps(data), encoding='utf-8')
        code, out = cli('-u', '4.1.24', '-i', str(j), '-o', str(work / 'p41.spine'), '-r', 'events')
        code, out = cli('-u', '4.2.43', '-i', str(work / 'p41.spine'), '-o', str(work / 'p42.spine'), '-r', 'events')
        if code != 0 or not (work / 'p42.spine').is_file(): self.skipTest('Spine 4.2 not available')
        code, out = self.run_script('--info', work / 'p42.spine')
        self.assertEqual(code, 0, out[-1500:])
        self.assertEqual(self.result_of(out)['version'], '4.2.43')

    def test_mode_skeleton_adds_a_38_fx_to_a_41_project(self):
        """Option A: the FX becomes one more skeleton; the project's skeletons stay; images go to the project's images folder."""
        work = self.tmp / 'modeA'
        shutil.rmtree(work, ignore_errors=True); work.mkdir(parents=True)
        target = self.two_skeleton_project(work)
        before = target.read_bytes()
        src = find(SAMPLES['weighted'])            # Spine 3.8.75 JSON with images next to it
        out_spine = work / 'hero_fx.spine'
        code, out = self.run_script('--mode', 'skeleton', '--source', src, '--target', target,
                                    '--output', out_spine, '--result-json')
        self.assertEqual(code, 0, out[-2000:])
        r = self.result_of(out)
        self.assertTrue(r['ok']); self.assertEqual(r['version'], '4.1.24'); self.assertEqual(r['skeleton'], src.stem)
        self.assertEqual(target.read_bytes(), before, 'the target project must not change')
        info = sm.project_info(SPINE, out_spine)
        self.assertEqual(info['skeletons'], ['events', 'second', src.stem])
        self.assertGreater(r['images'], 0)
        self.assertTrue(any((work / 'images').rglob('*.png')))
        self.assertEqual(self.images_ok(out_spine, src.stem, work), (work / 'images').resolve())
        d = work / 'exportA'
        code, log = cli('-u', '4.1.24', '-i', str(out_spine), '-o', str(d), '-e', 'json')
        self.assertEqual(code, 0, log[-800:])
        fx = json.loads((d / f'{src.stem}.json').read_text(encoding='utf-8'))
        orig = json.loads(src.read_text(encoding='utf-8'))
        self.assertEqual(sorted(fx['animations']), sorted(orig['animations']))
        self.assertEqual(len(fx['bones']), len(orig['bones']))
        # a second import gets a new skeleton name and a new file name
        code, out = self.run_script('--mode', 'skeleton', '--source', src, '--target', out_spine,
                                    '--output', out_spine, '--result-json')
        self.assertNotEqual(code, 0)
        code, out = self.run_script('--mode', 'skeleton', '--source', src, '--target', out_spine,
                                    '--output', work / 'hero_fx.spine', '--auto-output', '--result-json')
        self.assertEqual(code, 0, out[-1500:])
        r2 = self.result_of(out)
        self.assertEqual(r2['skeleton'], f'{src.stem}_2')
        self.assertTrue(r2['output'].endswith('hero_fx_2.spine'))

    def test_mode_merge_into_a_chosen_skeleton_keeping_the_others(self):
        """Option B: merged into 'second'; the result project keeps events and second and adds second_<fx>."""
        work = self.tmp / 'modeB'
        shutil.rmtree(work, ignore_errors=True); work.mkdir(parents=True)
        target = self.two_skeleton_project(work)
        src = find(SAMPLES['weighted'])
        out_spine = work / 'merged.spine'
        code, out = self.run_script('--source', src, '--target', target, '--output', out_spine,
                                    '--target-skeleton', 'second', '--keep-target', '--spine-version', '4.1.24',
                                    '--wrap-bone', 'FX', '--result-json')
        self.assertEqual(code, 0, out[-2000:])
        r = self.result_of(out)
        self.assertEqual(r['skeleton'], f'second_{src.stem}')
        self.assertEqual(sm.project_info(SPINE, out_spine)['skeletons'], ['events', 'second', f'second_{src.stem}'])
        d = work / 'exportB'
        code, log = cli('-u', '4.1.24', '-i', str(out_spine), '-o', str(d), '-e', 'json')
        merged = json.loads((d / f'second_{src.stem}.json').read_text(encoding='utf-8'))
        second = json.loads((d / 'second.json').read_text(encoding='utf-8'))
        orig = json.loads(src.read_text(encoding='utf-8'))
        self.assertEqual(len(merged['animations']), len(second['animations']) + len(orig['animations']))
        self.assertIn('FX', [b['name'] for b in merged['bones']])
        self.assertEqual(problems(merged), [])

    def test_mode_merge_refuses_a_newer_fx(self):
        work = self.tmp / 'modeB_down'
        shutil.rmtree(work, ignore_errors=True); work.mkdir(parents=True)
        _, data = self.load('events')
        j = work / 'e.json'
        j.write_text(json.dumps(data), encoding='utf-8')
        target = work / 'old.spine'
        code, out = cli('-u', '3.8.75', '-i', str(find(SAMPLES['events'])), '-o', str(target), '-r', 'events')
        self.assertEqual(code, 0, out[-800:])
        code, out = self.run_script('--source', j, '--target', target, '--output', work / 'x.spine',
                                    '--keep-target', '--spine-version', '3.8.75', '--result-json')
        self.assertNotEqual(code, 0)
        r = self.result_of(out)
        self.assertFalse(r['ok']); self.assertIn('không hạ version', r['error'])
        self.assertFalse((work / 'x.spine').exists())


    # ------------------------------------------------ images go into the folder the project uses

    def images_ok(self, project, skel, work):
        """The skeleton's images path (from an export) and every image of its attachments found there."""
        d = work / ('exp_' + skel)
        shutil.rmtree(d, ignore_errors=True)
        code, out = cli('-u', '4.1.24', '-i', str(project), '-o', str(d), '-e', 'json')
        self.assertEqual(code, 0, out[-800:])
        self.assertNotIn('Images path not found', out)
        data = json.loads((d / f'{skel}.json').read_text(encoding='utf-8'))
        rel = data['skeleton'].get('images')
        self.assertTrue(rel, 'no images path')
        # the export writes the images path relative to the .spine project
        folder = (Path(rel) if Path(rel).is_absolute() else Path(project).parent / rel).resolve()
        missing = [r for r, seq in sm.attachment_images(data) if not sm._find_image(folder, sm._sequence_names(r, seq)[0])]
        self.assertEqual(missing, [], f'missing images in {folder}')
        return folder

    def empty_project(self, work):
        j = work / 'skeleton.json'
        j.write_text(json.dumps({'skeleton': {'spine': '4.1.24'}, 'bones': [{'name': 'root'}], 'slots': [],
                                 'skins': [{'name': 'default', 'attachments': {}}], 'animations': {'idle': {}}}), encoding='utf-8')
        target = work / 'proj' / 'game.spine'
        target.parent.mkdir(parents=True)
        code, out = cli('-u', '4.1.24', '-i', str(j), '-o', str(target), '-r', 'skeleton')
        self.assertEqual(code, 0, out[-800:])
        return target

    def test_images_into_project_without_images_folder(self):
        """The user's case: a project with an empty skeleton and no images folder, FX lrsc45 (A and B)."""
        src = find('4000+ FX/4000+ FX/1/lrsc45/lrsc45.json')
        if not src:
            self.skipTest('lrsc45 not found')
        for mode in ('skeleton', 'merge'):
            work = self.tmp / f'img_{mode}'
            shutil.rmtree(work, ignore_errors=True); work.mkdir(parents=True)
            target = self.empty_project(work)
            out_spine = target.parent / 'result.spine'
            extra = ['--keep-target', '--target-skeleton', 'skeleton'] if mode == 'merge' else []
            code, out = self.run_script('--source', src, '--target', target, '--output', out_spine, '--mode', mode,
                                        '--spine-version', '4.1.24', '--result-json', *extra)
            self.assertEqual(code, 0, out[-2000:])
            skel = self.result_of(out)['skeleton']
            folder = self.images_ok(out_spine, skel, work)
            self.assertEqual(folder, (target.parent / 'images').resolve())

    def test_images_into_the_folder_the_project_uses(self):
        """The project's skeleton has its images elsewhere (art/): the FX images go there too."""
        work = self.tmp / 'img_custom'
        shutil.rmtree(work, ignore_errors=True); work.mkdir(parents=True)
        p, data = self.load('events')
        art = work / 'art'
        shutil.copytree(find(SAMPLES['events']).parent / 'images', art)
        data['skeleton']['images'] = str(art).replace('\\', '/') + '/'
        j = work / 'hero.json'
        j.write_text(json.dumps(data), encoding='utf-8')
        target = work / 'proj' / 'hero.spine'
        target.parent.mkdir(parents=True)
        code, out = cli('-u', '4.1.24', '-i', str(j), '-o', str(target), '-r', 'hero')
        self.assertEqual(code, 0, out[-800:])
        src = find(SAMPLES['weighted'])
        for mode in ('skeleton', 'merge'):
            out_spine = target.parent / f'r_{mode}.spine'
            extra = ['--keep-target', '--target-skeleton', 'hero'] if mode == 'merge' else []
            code, out = self.run_script('--source', src, '--target', target, '--output', out_spine, '--mode', mode,
                                        '--spine-version', '4.1.24', '--result-json', *extra)
            self.assertEqual(code, 0, out[-2000:])
            skel = self.result_of(out)['skeleton']
            self.assertEqual(self.images_ok(out_spine, skel, work), art.resolve())


    # ------------------------------------------------ prepare (cache) and merge straight into the chosen skeleton

    def test_prepare_then_import_uses_one_spine_start(self):
        """--prepare caches the FX at the project's version and the project's JSON; the import then starts Spine once."""
        work = self.tmp / 'prep'
        shutil.rmtree(work, ignore_errors=True); work.mkdir(parents=True)
        target = self.two_skeleton_project(work)
        src = find('4000+ FX/4000+ FX/1/lrsc45/lrsc45.json') or find(SAMPLES['weighted'])
        cache = work / 'cache'
        code, out = self.run_script('--prepare', '--source', src, '--target', target, '--spine-version', '4.1.24',
                                    '--cache-dir', cache, '--result-json')
        self.assertEqual(code, 0, out[-2000:])
        r = self.result_of(out)
        self.assertTrue(r['ok']); self.assertFalse(r['cached'])
        code, out = self.run_script('--prepare', '--source', src, '--target', target, '--spine-version', '4.1.24',
                                    '--cache-dir', cache, '--result-json')
        self.assertTrue(self.result_of(out)['cached'])
        self.assertNotIn('[Spine CLI]', out, 'the second prepare must reuse the cache')
        out_spine = work / 'prep_out.spine'
        code, out = self.run_script('--source', src, '--target', target, '--output', out_spine, '--mode', 'skeleton',
                                    '--spine-version', '4.1.24', '--target-skeletons-json', '["events","second"]',
                                    '--prepared', r['manifest'], '--result-json')
        self.assertEqual(code, 0, out[-2000:])
        self.assertEqual(out.count('[Spine CLI]'), 1, out[-2000:])
        skel = self.result_of(out)['skeleton']
        self.assertEqual(sm.project_info(SPINE, out_spine)['skeletons'], ['events', 'second', skel])
        self.images_ok(out_spine, skel, work)

    def test_merge_replace_puts_the_fx_into_the_chosen_skeleton(self):
        """B with --replace: no new skeleton; 'second' holds its own animations plus the FX ones; 'events' unchanged."""
        work = self.tmp / 'replace'
        shutil.rmtree(work, ignore_errors=True); work.mkdir(parents=True)
        target = self.two_skeleton_project(work)
        before = work / 'before'
        code, log = cli('-u', '4.1.24', '-i', str(target), '-o', str(before), '-e', 'json')
        self.assertEqual(code, 0, log[-800:])
        src = find('4000+ FX/4000+ FX/1/lrsc45/lrsc45.json') or find(SAMPLES['weighted'])
        out_spine = work / 'replaced.spine'
        code, out = self.run_script('--source', src, '--target', target, '--output', out_spine, '--mode', 'merge',
                                    '--target-skeleton', 'second', '--replace', '--spine-version', '4.1.24',
                                    '--wrap-bone', 'FX', '--result-json')
        self.assertEqual(code, 0, out[-2000:])
        self.assertEqual(self.result_of(out)['skeleton'], 'second')
        self.assertEqual(sm.project_info(SPINE, out_spine)['skeletons'], ['events', 'second'])
        d = work / 'after'
        code, log = cli('-u', '4.1.24', '-i', str(out_spine), '-o', str(d), '-e', 'json')
        second = json.loads((d / 'second.json').read_text(encoding='utf-8'))
        events = json.loads((d / 'events.json').read_text(encoding='utf-8'))
        fx = json.loads(sm.export_to_json(SPINE, src, '4.1.24', work / 'fxjson', 'fx').read_text(encoding='utf-8'))
        old_second = json.loads((before / 'second.json').read_text(encoding='utf-8'))
        for name in old_second['animations']:
            self.assertIn(name, second['animations'])
        names = set(second['animations'])
        for name in fx['animations']:
            self.assertTrue(name in names or f'{name}1' in names, name)
        self.assertIn('FX', [b['name'] for b in second['bones']])
        self.assertEqual(problems(second), [])
        self.assertEqual(len(events['animations']), len(json.loads((before / 'events.json').read_text(encoding='utf-8'))['animations']))
        # every FX image is in the folder 'second' uses (its own images were missing before: made from a sample JSON)
        rel = second['skeleton'].get('images')
        self.assertTrue(rel)
        folder = (Path(rel) if Path(rel).is_absolute() else out_spine.parent / rel).resolve()
        prefix = re.sub(r'[^A-Za-z0-9_-]+', '_', src.stem)
        missing = [r for r, seq in sm.attachment_images(fx)
                   if not (sm._find_image(folder, sm._sequence_names(r, seq)[0]) or sm._find_image(folder, f'{prefix}/' + sm._sequence_names(r, seq)[0]))]
        self.assertEqual(missing, [], f'FX images missing in {folder}')


if __name__ == '__main__':
    unittest.main(verbosity=2)
