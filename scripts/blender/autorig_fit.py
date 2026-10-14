"""
Amplify — rig an unrigged NON-humanoid GLB (quadruped, serpent, bird …) with a donor rig of the same
body plan (e.g. Quaternius wolf / snake) and export it with the donor's full animation library.
  blender -b -P scripts/blender/autorig_fit.py -- --mesh ai.glb --donor wolf.raw.glb --out rigged.glb \
      [--pose Idle] [--rotz 0] [--fit box|uniform] [--k 6]
How it works
1. The donor is evaluated in a fit pose (first frame of --pose). Quaternius rigs bind in a pose that
   differs from their armature rest, so the fit pose — not the rest pose — is what the mesh looks like.
2. The AI mesh is rotated (--rotz) and fitted into the donor mesh's fit-pose bounding box
   (per-axis for --fit box, single scale + centring for --fit uniform).
3. Skin weights come from the donor mesh itself: inverse-distance blend of the k nearest donor vertices
   (the donor is hand-weighted, so legs, jaw, tail and ears follow the right bones).
4. Every vertex is inverse-skinned from the fit pose back to rest space, so all donor actions play unchanged.
"""
import re
import bpy, sys, math
from mathutils import Vector, Matrix
from mathutils.kdtree import KDTree


def args():
    argv = sys.argv[sys.argv.index("--") + 1:]
    # IK targets / foot-roll helpers (IKFrontLeg, FF, FFB, Pole...) carry weights in some donor exports but are
    # control bones: binding to them makes vertices fly off in clips where the controller moves independently.
    out = {"pose": "Idle", "rotz": "0", "fit": "box", "k": "6", "smooth": "0", "helpers": r"^(IK|FFB?\.|Pole|Target|Ctrl)"}
    for i, key in enumerate(argv):
        if key.startswith("--"):
            out[key[2:]] = argv[i + 1]
    out["rotz"] = float(out["rotz"])
    out["k"] = int(out["k"])
    out["smooth"] = int(out["smooth"])
    out["helpers"] = re.compile(out["helpers"])
    return out


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def select_only(objs, active=None):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or objs[0]


def find_action(name):
    acts = list(bpy.data.actions)
    # Quaternius: "AnimalArmature|Idle_AnimalArmature"; KayKit: "Idle".
    for a in acts:
        clip = a.name.split("|")[-1]
        rig_suffix = "_" + a.name.split("|")[0] if "|" in a.name else ""
        if clip == name or (rig_suffix and clip == name + rig_suffix):
            return a
    for a in acts:
        if name.lower() in a.name.lower():
            return a
    return acts[0]


def main():
    cfg = args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    donor = import_glb(cfg["donor"])
    rig = next(o for o in donor if o.type == "ARMATURE")
    skinned = [o for o in donor if o.type == "MESH" and any(m.type == "ARMATURE" for m in o.modifiers)]
    # Pose of every bone straight after import (glTF node TRS). Bones a clip does not key stay here.
    init_pose = {pb.name: (pb.location.copy(), pb.rotation_quaternion.copy(), pb.scale.copy()) for pb in rig.pose.bones}
    act = find_action(cfg["pose"])
    rig.animation_data_create()
    rig.animation_data.action = act
    scene = bpy.context.scene
    scene.frame_set(int(act.frame_range[0]))
    dg = bpy.context.evaluated_depsgraph_get()
    print("[fit] pose action:", act.name)
    # --- donor samples (fit-pose world position + weights by bone name) ------------------------
    samples = []
    for o in skinned:
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        names = {g.index: g.name for g in o.vertex_groups}
        for v_eval, v in zip(me.vertices, o.data.vertices):
            ws = {names[g.group]: g.weight for g in v.groups if g.weight > 0.001 and g.group in names}
            if ws:
                samples.append((o.matrix_world @ v_eval.co, ws))
        ev.to_mesh_clear()
    lo = Vector((min(p.x for p, _ in samples), min(p.y for p, _ in samples), min(p.z for p, _ in samples)))
    hi = Vector((max(p.x for p, _ in samples), max(p.y for p, _ in samples), max(p.z for p, _ in samples)))
    print(f"[fit] donor samples={len(samples)} bbox={tuple(round(x, 3) for x in lo)}..{tuple(round(x, 3) for x in hi)}")
    kd = KDTree(len(samples))
    for i, (p, _) in enumerate(samples):
        kd.insert(p, i)
    kd.balance()
    for o in donor:
        if o.type in {"MESH", "EMPTY"} and o is not rig:
            bpy.data.objects.remove(o, do_unlink=True)
    # --- AI mesh --------------------------------------------------------------------------------
    parts = [o for o in import_glb(cfg["mesh"]) if o.type == "MESH"]
    select_only(parts)
    if len(parts) > 1:
        bpy.ops.object.join()
    mesh = bpy.context.view_layer.objects.active
    for o in list(bpy.data.objects):
        if o.type == "EMPTY":
            bpy.data.objects.remove(o, do_unlink=True)
    mesh.parent = None
    mesh.rotation_euler.rotate_axis("Z", math.radians(cfg["rotz"]))
    select_only([mesh])
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    vs = mesh.data.vertices
    alo = Vector((min(v.co.x for v in vs), min(v.co.y for v in vs), min(v.co.z for v in vs)))
    ahi = Vector((max(v.co.x for v in vs), max(v.co.y for v in vs), max(v.co.z for v in vs)))
    dsz, asz = hi - lo, ahi - alo
    if cfg["fit"] == "uniform":
        s = min(dsz.y / max(asz.y, 1e-6), dsz.z / max(asz.z, 1e-6))
        scale = Vector((s, s, s))
        offset = (lo + hi) / 2 - Vector(((alo.x + ahi.x) / 2 * s, (alo.y + ahi.y) / 2 * s, alo.z * s - lo.z + (lo.z)))
        offset.z = lo.z - alo.z * s
    else:
        scale = Vector((dsz.x / max(asz.x, 1e-6), dsz.y / max(asz.y, 1e-6), dsz.z / max(asz.z, 1e-6)))
        offset = Vector((lo.x - alo.x * scale.x, lo.y - alo.y * scale.y, lo.z - alo.z * scale.z))
    print(f"[fit] ai bbox size={tuple(round(x, 3) for x in asz)} scale={tuple(round(x, 3) for x in scale)}")
    fitted = [Vector((v.co.x * scale.x, v.co.y * scale.y, v.co.z * scale.z)) + offset for v in vs]
    # --- weights from the donor -----------------------------------------------------------------
    groups = {}
    eps = 1e-6
    helper = cfg["helpers"]
    weights = []
    for p in fitted:
        acc = {}
        hits = kd.find_n(p, cfg["k"])
        tot = 0.0
        for _, idx, d in hits:
            w = 1.0 / (d * d + eps)
            tot += w
            for name, bw in samples[idx][1].items():
                if helper.match(name):
                    continue
                acc[name] = acc.get(name, 0.0) + w * bw
        if not acc:
            # Every close sample was a helper-only vertex: widen the search until real deform bones appear.
            for _, idx, d in kd.find_n(p, 256):
                for name, bw in samples[idx][1].items():
                    if not helper.match(name):
                        acc[name] = acc.get(name, 0.0) + bw / (d * d + eps)
                if acc:
                    break
        norm = sum(acc.values()) or 1.0
        top = sorted(acc.items(), key=lambda kv: -kv[1])[:4]
        s4 = sum(w for _, w in top) or 1.0
        kept = [(n, w) for n, w in top if w / s4 > 0.01]
        sk = sum(w for _, w in kept) or 1.0
        # Must sum to exactly 1: armature space is ~100x scaled, so a 0.99 sum shifts vertices visibly.
        weights.append([(n, w / sk) for n, w in kept])
    # Parts the donor does not have (a hanging chain, long fur, a mane) pick up weights from whatever donor
    # limb is nearest; neighbouring vertices then follow different bones and tear into long slabs once the
    # limbs move. Smoothing along the mesh's own edges makes them deform as one surface.
    if cfg["smooth"] > 0:
        nbrs = [[] for _ in vs]
        for e in mesh.data.edges:
            a, b = e.vertices
            nbrs[a].append(b)
            nbrs[b].append(a)
        cur = [dict(ws) for ws in weights]
        for _ in range(cfg["smooth"]):
            nxt = []
            for vi, own in enumerate(cur):
                nb = nbrs[vi]
                if not nb:
                    nxt.append(own)
                    continue
                acc = {n: 0.5 * w for n, w in own.items()}
                f = 0.5 / len(nb)
                for u in nb:
                    for n, w in cur[u].items():
                        acc[n] = acc.get(n, 0.0) + f * w
                nxt.append(acc)
            cur = nxt
        for vi, acc in enumerate(cur):
            top = sorted(acc.items(), key=lambda kv: -kv[1])[:4]
            top = [(n, w) for n, w in top if w > 0.01] or top[:1]
            tot = sum(w for _, w in top) or 1.0
            weights[vi] = [(n, w / tot) for n, w in top]
        print(f"[fit] smoothed weights x{cfg['smooth']}")
    for vi, ws in enumerate(weights):
        for name, w in ws:
            g = groups.get(name) or mesh.vertex_groups.new(name=name)
            groups[name] = g
            g.add([vi], w, "REPLACE")
    # --- inverse skinning: fit pose -> rest ------------------------------------------------------
    # Importing the AI mesh can move the scene frame: re-pose the rig in the fit pose first.
    rig.animation_data.action = act
    scene.frame_set(int(act.frame_range[0]))
    bpy.context.view_layer.update()
    A = rig.matrix_world
    Ai = A.inverted()
    skin = {pb.name: pb.matrix @ rig.data.bones[pb.name].matrix_local.inverted() for pb in rig.pose.bones}
    bad = 0
    sdet = {name: abs(m.to_3x3().determinant()) for name, m in skin.items()}
    for vi, (p, ws) in enumerate(zip(fitted, weights)):
        ws = [(n, w) for n, w in ws if n in skin] or [(next(iter(skin)), 1.0)]
        M = Matrix(((0, 0, 0, 0), (0, 0, 0, 0), (0, 0, 0, 0), (0, 0, 0, 0)))
        for name, w in ws:
            M = M + skin[name] * w
        # Blending bones that point in very different directions (both sides of a fold, an S-curve)
        # gives a near-singular matrix; its inverse would fling the vertex away in every other frame.
        ref = sum(sdet[n] * w for n, w in ws) or 1.0
        if abs(M.to_3x3().determinant()) < 0.35 * ref:
            top = max(ws, key=lambda nw: nw[1])[0]
            for name, _ in ws:
                if name != top:
                    groups[name].remove([vi])
            groups[top].add([vi], 1.0, "REPLACE")
            ws = [(top, 1.0)]
            weights[vi] = ws
            M = skin[top].copy()
            bad += 1
        rest = A @ (M.inverted() @ (Ai @ p))
        vs[vi].co = rest

    mesh.data.update()
    print(f"[fit] verts={len(vs)} groups={len(groups)} rigid-fallback={bad}")
    mesh.parent = rig
    mesh.matrix_parent_inverse = rig.matrix_world.inverted()
    mod = mesh.modifiers.new("Armature", "ARMATURE")
    mod.object = rig
    # Sanity: evaluated fit pose should reproduce the fitted positions.
    scene.frame_set(int(act.frame_range[0]))
    dg = bpy.context.evaluated_depsgraph_get()
    ev = mesh.evaluated_get(dg)
    me = ev.to_mesh()
    errs = sorted((mesh.matrix_world @ me.vertices[i].co - fitted[i]).length for i in range(0, len(vs), max(1, len(vs) // 2000)))
    ev.to_mesh_clear()
    print(f"[fit] fit-pose error median={errs[len(errs) // 2]:.4f} p95={errs[int(len(errs) * 0.95)]:.4f} max={errs[-1]:.4f} (donor height {dsz.z:.3f})")
    # Quaternius clips key only the bones they move; untouched bones would inherit whatever pose the previous
    # clip left behind (and glTF export bakes that in). Key every missing bone at its imported pose in every clip.
    filled = 0
    for action in bpy.data.actions:
        keyed = {fc.data_path.split('"')[1] for fc in action.fcurves if fc.data_path.startswith("pose.bones[")}
        rig.animation_data.action = action
        start = int(action.frame_range[0])
        for pb in rig.pose.bones:
            if pb.name in keyed:
                continue
            loc, rot, scl = init_pose[pb.name]
            pb.rotation_mode = "QUATERNION"
            pb.location = loc
            pb.rotation_quaternion = rot
            pb.scale = scl
            for path in ("location", "rotation_quaternion", "scale"):
                pb.keyframe_insert(path, frame=start, group=pb.name)
            filled += 1
    print(f"[fit] rest keys added for {filled} bone/clip pairs")
    rig.animation_data.action = None
    select_only([rig, mesh], active=rig)
    bpy.ops.export_scene.gltf(filepath=cfg["out"], export_format="GLB", use_selection=True, export_animations=True,
                              export_animation_mode="ACTIONS", export_skins=True, export_yup=True)
    print("[fit] wrote", cfg["out"])


main()
