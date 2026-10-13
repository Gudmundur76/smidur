"""
Amplify — auto-rig an unrigged humanoid GLB (e.g. image-to-3D output in T-pose) with a donor rig's
skeleton AND animation library (KayKit rigs: 70+ clips), then export a rigged, animated GLB.

  blender -b -P scripts/blender/autorig.py -- --mesh ai.glb --donor kaykit.raw.glb --out rigged.glb [--height 1.8]

How it works
1. The donor rig keeps bone names, hierarchy and rest orientations, so every donor action plays on
   the new skeleton unchanged (actions bind by bone name).
2. Joint positions are fitted to the new mesh from vertex statistics (T-pose, realistic proportions).
3. Skin weights are computed with Blender's bone-heat on a voxel-remeshed proxy (robust against the
   non-manifold, self-intersecting meshes image-to-3D produces) and transferred to the real mesh.
4. Location channels of the donor's actions are scaled to the new hip height (bob, crouch, death fall).
"""
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix


def args():
    argv = sys.argv[sys.argv.index("--") + 1:]
    out = {"height": 1.8, "voxel": 0.012}
    for i, key in enumerate(argv):
        if key.startswith("--"):
            out[key[2:]] = argv[i + 1]
    out["height"] = float(out["height"])
    out["voxel"] = float(out["voxel"])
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


def world_verts(obj):
    m = obj.matrix_world
    return [m @ v.co for v in obj.data.vertices]


def median(values):
    values = sorted(values)
    return values[len(values) // 2] if values else 0.0


def main():
    cfg = args()
    bpy.ops.wm.read_factory_settings(use_empty=True)

    # --- donor rig + actions ---------------------------------------------------------------
    donor = import_glb(cfg["donor"])
    rig = next(o for o in donor if o.type == "ARMATURE")
    for o in donor:
        if o.type == "MESH" or (o.type == "EMPTY" and o is not rig and o.parent is None):
            bpy.data.objects.remove(o, do_unlink=True)
    rig.animation_data.action = None
    for pb in rig.pose.bones:
        pb.matrix_basis.identity()
    old_hips = (rig.matrix_world @ rig.data.bones["hips"].head_local).z

    # --- the new mesh ----------------------------------------------------------------------
    parts = [o for o in import_glb(cfg["mesh"]) if o.type == "MESH"]
    select_only(parts)
    if len(parts) > 1:
        bpy.ops.object.join()
    mesh = bpy.context.view_layer.objects.active
    for o in list(bpy.data.objects):
        if o.type == "EMPTY":
            bpy.data.objects.remove(o, do_unlink=True)
    mesh.parent = None
    select_only([mesh])
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    verts = world_verts(mesh)
    lo = Vector((min(v.x for v in verts), min(v.y for v in verts), min(v.z for v in verts)))
    hi = Vector((max(v.x for v in verts), max(v.y for v in verts), max(v.z for v in verts)))
    # Arms span the widest horizontal axis in a T-pose: make that X.
    if (hi.y - lo.y) > (hi.x - lo.x):
        mesh.data.transform(Matrix.Rotation(math.radians(90), 4, "Z"))
    verts = world_verts(mesh)
    lo = Vector((min(v.x for v in verts), min(v.y for v in verts), min(v.z for v in verts)))
    hi = Vector((max(v.x for v in verts), max(v.y for v in verts), max(v.z for v in verts)))
    scale = cfg["height"] / (hi.z - lo.z)
    center = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
    mesh.data.transform(Matrix.Scale(scale, 4) @ Matrix.Translation(-center))
    verts = world_verts(mesh)
    H = max(v.z for v in verts)
    # Facing: toes stick out forward at ankle height. The donor faces -Y.
    feet = [v for v in verts if v.z < 0.03 * H]
    ankles = [v for v in verts if 0.06 * H < v.z < 0.11 * H]
    if feet and ankles:
        forward = sum(v.y for v in feet) / len(feet) - sum(v.y for v in ankles) / len(ankles)
        if forward > 0:
            mesh.data.transform(Matrix.Rotation(math.radians(180), 4, "Z"))
            verts = world_verts(mesh)
    S = max(abs(v.x) for v in verts)
    arm_verts = [v for v in verts if abs(v.x) > 0.55 * S]
    zs = median([v.z for v in arm_verts]) if arm_verts else 0.81 * H
    leg_band = [v for v in verts if 0.18 * H < v.z < 0.34 * H and v.x > 0]
    leg_x = median([v.x for v in leg_band]) if leg_band else 0.09 * H
    torso = [v for v in verts if 0.45 * H < v.z < 0.75 * H and abs(v.x) < 0.15 * H]
    ty = median([v.y for v in torso]) if torso else 0.0
    print(f"[autorig] H={H:.3f} span={S:.3f} shoulderZ={zs:.3f} ({zs / H:.2f}H) legX={leg_x:.3f} torsoY={ty:.3f}")

    # --- fit joints (edit bones) --------------------------------------------------------------
    sh_x = max(0.085 * H, min(0.13 * H, S * 0.2))
    hand_len = 0.1 * H
    wrist_x = S - hand_len
    elbow_x = sh_x + (wrist_x - sh_x) * 0.47
    targets = {
        "root": ((0, ty, 0), (0, ty, 0.15 * H)),
        "hips": ((0, ty, 0.50 * H), (0, ty, 0.58 * H)),
        "spine": ((0, ty, 0.58 * H), (0, ty, 0.70 * H)),
        "chest": ((0, ty, 0.70 * H), (0, ty, min(zs + 0.03 * H, 0.84 * H))),
        "head": ((0, ty, min(zs + 0.035 * H, 0.845 * H)), (0, ty, H)),
    }
    for side, sign in (("l", 1), ("r", -1)):
        targets[f"upperarm.{side}"] = ((sign * sh_x, ty, zs), (sign * elbow_x, ty, zs))
        targets[f"lowerarm.{side}"] = ((sign * elbow_x, ty, zs), (sign * wrist_x, ty, zs))
        targets[f"wrist.{side}"] = ((sign * wrist_x, ty, zs), (sign * (wrist_x + 0.03 * H), ty, zs))
        targets[f"hand.{side}"] = ((sign * (wrist_x + 0.03 * H), ty, zs), (sign * S, ty, zs))
        targets[f"upperleg.{side}"] = ((sign * leg_x, ty, 0.49 * H), (sign * leg_x, ty, 0.27 * H))
        targets[f"lowerleg.{side}"] = ((sign * leg_x, ty, 0.27 * H), (sign * leg_x, ty + 0.01 * H, 0.05 * H))
        targets[f"foot.{side}"] = ((sign * leg_x, ty + 0.01 * H, 0.05 * H), (sign * leg_x, ty - 0.06 * H, 0.015 * H))
        targets[f"toes.{side}"] = ((sign * leg_x, ty - 0.06 * H, 0.015 * H), (sign * leg_x, ty - 0.13 * H, 0.015 * H))

    select_only([rig])
    inv = rig.matrix_world.inverted()
    bpy.ops.object.mode_set(mode="EDIT")
    ebones = rig.data.edit_bones
    old_heads = {b.name: (rig.matrix_world @ b.head).copy() for b in ebones}
    moved = {}
    for name, (head, tail) in targets.items():
        if name not in ebones:
            continue
        b = ebones[name]
        roll = b.roll
        b.use_connect = False
        b.head = inv @ Vector(head)
        b.tail = inv @ Vector(tail)
        b.roll = roll
        moved[name] = Vector(head) - old_heads[name]
    # Non-fitted bones (IK targets, hand slots, controls) follow their nearest fitted ancestor.
    for b in ebones:
        if b.name in targets:
            continue
        anchor = b.parent
        while anchor is not None and anchor.name not in targets:
            anchor = anchor.parent
        if anchor is None:
            # IK targets live under root; match them to the bone they drive by name.
            key = b.name.replace("IK", "").replace("kneeIK", "lowerleg").replace("handIK", "hand")
            key = {"hand.l": "hand.l", "hand.r": "hand.r"}.get(key, key)
            delta = moved.get(key) or moved.get(key.replace("knee", "lowerleg")) or Vector((0, 0, 0))
        else:
            delta = moved[anchor.name]
            if b.name.startswith("handslot"):
                side = b.name[-1]
                hand = ebones[f"hand.{side}"]
                length = b.length
                b.head = hand.head.lerp(hand.tail, 0.55)
                b.tail = b.head + (b.tail - b.head).normalized() * length if (b.tail - b.head).length > 0 else b.head + Vector((0, 0, length))
                continue
        b.head = b.head + inv.to_3x3() @ delta
        b.tail = b.tail + inv.to_3x3() @ delta
    bpy.ops.object.mode_set(mode="OBJECT")
    for bone in rig.data.bones:
        bone.use_deform = bone.name in targets and bone.name != "root"

    # --- weights via voxel proxy ------------------------------------------------------------------
    select_only([mesh])
    bpy.ops.object.duplicate()
    proxy = bpy.context.view_layer.objects.active
    proxy.name = "WeightProxy"
    remesh = proxy.modifiers.new("Remesh", "REMESH")
    remesh.mode = "VOXEL"
    remesh.voxel_size = cfg["voxel"] * H / 1.8
    select_only([proxy])
    bpy.ops.object.modifier_apply(modifier="Remesh")
    print(f"[autorig] proxy verts={len(proxy.data.vertices)} mesh verts={len(mesh.data.vertices)}")
    select_only([proxy, rig], active=rig)
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    counts = {g.index: 0 for g in proxy.vertex_groups}
    for v in proxy.data.vertices:
        for x in v.groups:
            if x.weight > 0.01:
                counts[x.group] = counts.get(x.group, 0) + 1
    print("[autorig] proxy groups:", {proxy.vertex_groups[i].name: n for i, n in counts.items()})
    # Fallback for bone-heat gaps: unweighted vertices get their nearest deform bone segment.
    deform = [b for b in rig.data.bones if b.use_deform]
    segs = [(b.name, rig.matrix_world @ b.head_local, rig.matrix_world @ b.tail_local) for b in deform]
    def nearest(p):
        best, bd = None, 1e9
        for name, h, t in segs:
            d = t - h
            u = max(0.0, min(1.0, (p - h).dot(d) / max(d.length_squared, 1e-9)))
            dist = (h + d * u - p).length
            if dist < bd:
                best, bd = name, dist
        return best
    pm = proxy.matrix_world
    covered = sum(1 for v in proxy.data.vertices if sum(x.weight for x in v.groups) >= 0.05)
    filled = 0
    if covered < 0.6 * len(proxy.data.vertices):
        # Bone heat failed (typical for image-to-3D shells): smooth inverse-distance skinning.
        for g in list(proxy.vertex_groups):
            proxy.vertex_groups.remove(g)
        groups = {name: proxy.vertex_groups.new(name=name) for name, _, _ in segs}
        eps = (0.01 * H) ** 4
        for v in proxy.data.vertices:
            p = pm @ v.co
            ds = []
            for name, h, t in segs:
                d = t - h
                u = max(0.0, min(1.0, (p - h).dot(d) / max(d.length_squared, 1e-9)))
                ds.append(((h + d * u - p).length, name))
            ds.sort()
            top = ds[:3]
            ws = [1.0 / (d ** 4 + eps) for d, _ in top]
            tot = sum(ws)
            for (d, name), w in zip(top, ws):
                if w / tot > 0.02:
                    groups[name].add([v.index], w / tot, "REPLACE")
            filled += 1
        select_only([proxy])
        bpy.ops.object.mode_set(mode="WEIGHT_PAINT")
        bpy.ops.object.vertex_group_smooth(group_select_mode="ALL", factor=0.5, repeat=4)
        bpy.ops.object.vertex_group_normalize_all(lock_active=False)
        bpy.ops.object.mode_set(mode="OBJECT")
    else:
        for v in proxy.data.vertices:
            if sum(x.weight for x in v.groups) < 0.05:
                name = nearest(pm @ v.co)
                g = proxy.vertex_groups.get(name) or proxy.vertex_groups.new(name=name)
                g.add([v.index], 1.0, "REPLACE")
                filled += 1
    print(f"[autorig] nearest-bone filled {filled}/{len(proxy.data.vertices)} proxy verts")
    # Transfer onto the real mesh.
    for g in proxy.vertex_groups:
        mesh.vertex_groups.new(name=g.name)
    transfer = mesh.modifiers.new("WeightTransfer", "DATA_TRANSFER")
    transfer.object = proxy
    transfer.use_vert_data = True
    transfer.data_types_verts = {"VGROUP_WEIGHTS"}
    transfer.vert_mapping = "POLYINTERP_NEAREST"
    transfer.layers_vgroup_select_src = "ALL"
    transfer.layers_vgroup_select_dst = "NAME"
    select_only([mesh])
    bpy.ops.object.datalayout_transfer(modifier="WeightTransfer")
    bpy.ops.object.modifier_apply(modifier="WeightTransfer")
    bpy.data.objects.remove(proxy, do_unlink=True)
    mesh.parent = rig
    mesh.matrix_parent_inverse = rig.matrix_world.inverted()
    arm = mesh.modifiers.new("Armature", "ARMATURE")
    arm.object = rig
    unweighted = sum(1 for v in mesh.data.vertices if not v.groups)
    print(f"[autorig] unweighted verts: {unweighted}/{len(mesh.data.vertices)}")

    # --- scale location channels to the new body --------------------------------------------
    k = (0.50 * H) / old_hips
    for action in bpy.data.actions:
        for fc in action.fcurves:
            if fc.data_path.endswith(".location"):
                for kp in fc.keyframe_points:
                    kp.co.y *= k
                    kp.handle_left.y *= k
                    kp.handle_right.y *= k
    print(f"[autorig] location scale k={k:.3f}, actions={len(bpy.data.actions)}")

    # --- export ---------------------------------------------------------------------------------
    select_only([rig, mesh], active=rig)
    bpy.ops.export_scene.gltf(filepath=cfg["out"], export_format="GLB", use_selection=True, export_animations=True,
                              export_animation_mode="ACTIONS", export_skins=True, export_yup=True)
    print("[autorig] wrote", cfg["out"])


main()
