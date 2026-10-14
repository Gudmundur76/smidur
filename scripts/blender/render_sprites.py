"""
Amplify — pre-rendered 2D sprites from a rigged 3D character (Blender, headless).

  blender -b -P scripts/blender/render_sprites.py -- --config job.json

job.json:
{
  "glb": "/path/char.glb",
  "out": "/path/out/hero",            # writes hero/frames/*.png (raw cells, RGBA)
  "cell": 256,                         # square render size per frame
  "style": "painted",                  # painted | toon | pixel | clean
  "yaw": 62,                           # degrees: 90 = pure side view facing right, <90 turns toward camera
  "elevation": 8,                      # camera tilt in degrees (0 = straight side view)
  "weapon": {"glb": "/path/axe.glb", "bone": "handslot.r", "scale": 1.0},   # optional
  "palette": {"key": "#E0622A", "rim": "#7FB7C9", "ambient": "#1E2B1F"},
  "states": {"idle": {"action": "Idle", "frames": 8, "loop": true}, ...}
}
The cell layout/anchor is identical for every frame (feet at a fixed baseline) so the game can swap
frames without jitter. Atlas packing + JSON happen in Node (server/spriteBake.ts).
"""
import bpy, json, math, os, sys
from mathutils import Vector


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    path = argv[argv.index("--config") + 1]
    with open(path) as handle:
        return json.load(handle)


def hex_rgb(value):
    value = value.lstrip("#")
    return tuple(int(value[i:i + 2], 16) / 255.0 for i in (0, 2, 4))


def srgb_to_linear(c):
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [obj for obj in bpy.data.objects if obj not in before]


def find_armature(objects):
    for obj in objects:
        if obj.type == "ARMATURE":
            return obj
    raise SystemExit("no armature in GLB")


def attach_weapon(armature, weapon):
    objs = import_glb(weapon["glb"])
    bone = weapon.get("bone", "handslot.r")
    if bone not in armature.data.bones:
        print("[sprites] weapon bone missing:", bone)
        return
    roots = [o for o in objs if o.parent is None]
    for obj in roots:
        world = obj.matrix_world.copy()
        obj.parent = armature
        obj.parent_type = "BONE"
        obj.parent_bone = bone
        # Bone parenting places the child at the bone TAIL; reset to the slot origin.
        obj.matrix_parent_inverse.identity()
        obj.location = (0, -armature.data.bones[bone].length, 0)
        obj.rotation_euler = (0, 0, 0)
        k = float(weapon.get("scale", 1.0))
        obj.scale = obj.scale * k  # relative to the prop's own import scale
    # Optional glow (e.g. a flaming sword): {"emission": "#FF6A1A", "strength": 6}
    if weapon.get("emission"):
        col = (*srgb_to_linear(hex_rgb(weapon["emission"])), 1)
        for obj in objs:
            if obj.type != "MESH":
                continue
            for slot in obj.material_slots:
                mat = slot.material
                bsdf = mat and mat.use_nodes and next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
                if bsdf:
                    bsdf.inputs["Emission Color"].default_value = col
                    bsdf.inputs["Emission Strength"].default_value = float(weapon.get("strength", 5))


def hide_accessories(objects, keep):
    """KayKit characters ship every hand prop (crossbows, knives, throwables) visible at once.
    Hide meshes parented to hand-slot bones and loose helper meshes unless listed in `keep`."""
    hidden = []
    for obj in objects:
        if obj.type != "MESH" or any(k.lower() in obj.name.lower() for k in keep):
            continue
        slot_prop = obj.parent_type == "BONE" and "slot" in (obj.parent_bone or "").lower()
        loose = obj.parent is None
        if slot_prop or loose:
            obj.hide_render = True
            obj.hide_viewport = True
            hidden.append(obj.name)
    print("[sprites] hidden props:", hidden)


def setup_world(palette):
    world = bpy.data.worlds.new("SpriteWorld")
    bpy.context.scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (*srgb_to_linear(hex_rgb(palette.get("ambient", "#1E2B1F"))), 1)
    bg.inputs[1].default_value = float(palette.get("ambientEnergy", 0.9))


def add_light(name, kind, energy, color, rotation, size=1.0):
    data = bpy.data.lights.new(name, kind)
    data.energy = energy
    data.color = srgb_to_linear(hex_rgb(color))
    if kind == "SUN":
        data.angle = math.radians(size)
    obj = bpy.data.objects.new(name, data)
    obj.rotation_euler = tuple(math.radians(v) for v in rotation)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def setup_lights(palette, style):
    # Warm key from front-left-top, cool strong rim from behind-right: readable silhouette on dark scenes.
    # Energies are overridable per job (palette.keyEnergy / rimEnergy / fillEnergy) for dark game scenes.
    add_light("Key", "SUN", float(palette.get("keyEnergy", 3.2)), palette.get("key", "#FFD7A8"), (50, 0, -40), 6)
    add_light("Rim", "SUN", float(palette.get("rimEnergy", 5.5 if style != "clean" else 3.0)), palette.get("rim", "#9FD3FF"), (60, 0, 150), 2)
    add_light("Fill", "SUN", float(palette.get("fillEnergy", 0.9)), "#FFFFFF", (80, 0, 60), 20)


def material_tweaks(objects, style):
    for obj in objects:
        if obj.type != "MESH":
            continue
        for slot in obj.material_slots:
            mat = slot.material
            if not mat or not mat.use_nodes:
                continue
            bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if not bsdf:
                continue
            bsdf.inputs["Roughness"].default_value = 0.85 if style != "clean" else 0.6
            if "Specular IOR Level" in bsdf.inputs:
                bsdf.inputs["Specular IOR Level"].default_value = 0.25


def bounds_over_animation(armature, meshes, actions_frames):
    scene = bpy.context.scene
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for action, frames in actions_frames:
        armature.animation_data.action = action
        for frame in frames:
            scene.frame_set(int(frame), subframe=frame - int(frame))
            depsgraph = bpy.context.evaluated_depsgraph_get()
            for mesh in meshes:
                # bound_box of an armature-deformed mesh can lag behind the pose (it reported a 3.3 m wolf
                # that was really 5.3 m long), so measure the deformed vertices themselves.
                evaluated = mesh.evaluated_get(depsgraph)
                data = evaluated.to_mesh()
                mw = evaluated.matrix_world
                pts = [mw @ v.co for v in data.vertices]
                if pts:
                    lo = Vector((min(lo.x, min(p.x for p in pts)), min(lo.y, min(p.y for p in pts)), min(lo.z, min(p.z for p in pts))))
                    hi = Vector((max(hi.x, max(p.x for p in pts)), max(hi.y, max(p.y for p in pts)), max(hi.z, max(p.z for p in pts))))
                evaluated.to_mesh_clear()
    return lo, hi


def setup_camera(lo, hi, elevation, cell_margin=0.08, fit_width=False):
    scene = bpy.context.scene
    cam_data = bpy.data.cameras.new("SpriteCam")
    cam_data.type = "ORTHO"
    cam = bpy.data.objects.new("SpriteCam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    width = max(hi.x - lo.x, 0.1)
    height = max(hi.z - lo.z, 0.1)
    # Lying/death poses and thrown props must not shrink the character in every other frame.
    # Long bodies (quadrupeds, serpents) set "fitWidth": the full length must stay in the cell.
    size = (max(height, width) if fit_width else max(height, min(width, height * 1.35))) * (1 + cell_margin * 2)  # noqa
    cam_data.ortho_scale = size
    center_x = (lo.x + hi.x) / 2
    # Feet on a fixed baseline: bottom of the frame + margin, regardless of pose.
    center_z = lo.z + size / 2 - size * cell_margin * 0.5
    tilt = math.radians(elevation)
    distance = 20
    cam.location = (center_x, -distance * math.cos(tilt), center_z + distance * math.sin(tilt))
    cam.rotation_euler = (math.radians(90) - tilt, 0, 0)
    cam_data.clip_end = 100
    return size, center_x, center_z


def setup_render(cfg):
    scene = bpy.context.scene
    style = cfg.get("style", "painted")
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = int(cfg.get("samples", 24))
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 3
    scene.render.film_transparent = True
    scene.render.resolution_x = scene.render.resolution_y = int(cfg.get("cell", 256))
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "Standard" if style in ("toon", "pixel") else "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast" if style == "painted" else "None"
    scene.render.threads_mode = "AUTO"
    if style in ("toon", "painted"):
        scene.render.use_freestyle = True
        scene.render.line_thickness_mode = "ABSOLUTE"
        scene.render.line_thickness = float(cfg.get("line", 1.0 if style == "painted" else 2.0))
        layer = scene.view_layers[0]
        layer.use_freestyle = True
        settings = layer.freestyle_settings
        lineset = settings.linesets[0] if settings.linesets else settings.linesets.new("Lines")
        lineset.select_by_visibility = True
        lineset.select_silhouette = True
        lineset.select_border = True
        lineset.select_crease = style == "toon"
        if lineset.linestyle is None:
            lineset.linestyle = bpy.data.linestyles.new("SpriteLine")
        lineset.linestyle.color = (0.05, 0.04, 0.035)
        lineset.linestyle.alpha = 0.7 if style == "painted" else 1.0
    if style == "painted" and int(cfg.get("brush", 0)) > 0:
        scene.use_nodes = True
        tree = scene.node_tree
        for node in list(tree.nodes):
            tree.nodes.remove(node)
        rl = tree.nodes.new("CompositorNodeRLayers")
        kuwahara = tree.nodes.new("CompositorNodeKuwahara")
        kuwahara.variation = "ANISOTROPIC"
        brush = int(cfg.get("brush", 3))
        if "Size" in kuwahara.inputs:
            kuwahara.inputs["Size"].default_value = brush
        elif hasattr(kuwahara, "size"):
            kuwahara.size = brush
        set_alpha = tree.nodes.new("CompositorNodeSetAlpha")
        set_alpha.mode = "REPLACE_ALPHA"
        out = tree.nodes.new("CompositorNodeComposite")
        tree.links.new(rl.outputs["Image"], kuwahara.inputs["Image"])
        tree.links.new(kuwahara.outputs["Image"], set_alpha.inputs["Image"])
        tree.links.new(rl.outputs["Alpha"], set_alpha.inputs["Alpha"])
        tree.links.new(set_alpha.outputs["Image"], out.inputs["Image"])


def main():
    cfg = parse_args()
    reset_scene()
    objects = import_glb(cfg["glb"])
    armature = find_armature(objects)
    hide_accessories(objects, cfg.get("keep", []))
    if cfg.get("weapon"):
        attach_weapon(armature, cfg["weapon"])
    meshes = [o for o in bpy.data.objects if o.type == "MESH" and not o.hide_render]
    # glTF nodes use quaternion rotation; turn the whole character with a pivot empty instead.
    pivot = bpy.data.objects.new("SpritePivot", None)
    bpy.context.scene.collection.objects.link(pivot)
    for obj in list(bpy.data.objects):
        if obj.parent is None and obj is not pivot and obj.type in ("ARMATURE", "MESH", "EMPTY"):
            obj.parent = pivot
    pivot.rotation_euler = (0, 0, math.radians(float(cfg.get("yaw", 62))))
    bpy.context.view_layer.update()
    palette = cfg.get("palette", {})
    style = cfg.get("style", "painted")
    setup_world(palette)
    setup_lights(palette, style)
    material_tweaks(meshes, style)
    if not armature.animation_data:
        armature.animation_data_create()
    plan = []
    for state, spec in cfg["states"].items():
        action = bpy.data.actions.get(spec["action"])
        if action is None:
            want = spec["action"].lower()
            matches = [a for a in bpy.data.actions if a.name.lower().startswith(want)]
            # "Death_A" must pick Death_A_Rig, not the static Death_A_Pose_Rig that sorts first.
            if "pose" not in want:
                matches = [a for a in matches if "pose" not in a.name.lower()[len(want):]] or matches
            matches.sort(key=lambda a: len(a.name))
            action = matches[0] if matches else None
        if action is None:
            print("[sprites] missing action", spec["action"], "available:", [a.name for a in bpy.data.actions][:12])
            continue
        start, end = action.frame_range
        count = int(spec.get("frames", 8))
        loop = bool(spec.get("loop", True))
        span = (end - start)
        trim = spec.get("range")  # optional [from, to] fractions of the clip
        a0 = start + span * (trim[0] if trim else 0)
        a1 = start + span * (trim[1] if trim else 1)
        step = (a1 - a0) / (count if loop else max(count - 1, 1))
        frames = [a0 + step * i for i in range(count)]
        plan.append((state, action, frames, spec))
    lo, hi = bounds_over_animation(armature, meshes, [(a, f) for _, a, f, _ in plan])
    idle = [(a, f[:1]) for name, a, f, _ in plan if name == "idle"] or [(plan[0][1], plan[0][2][:1])]
    ilo, ihi = bounds_over_animation(armature, meshes, idle)
    ref = max(ihi.z - ilo.z, 0.1)
    # Frame size follows the standing body (headroom x idle height); wild swings/thrown props may clip.
    hi = Vector((hi.x, hi.y, min(hi.z, ilo.z + ref * float(cfg.get('headroom', 1.12)))))
    # Feet baseline = standing feet (rise-from-ground / sink clips must not lift the character).
    # Humanoids: clamp width to the standing body. Long bodies ("fitWidth": quadrupeds, serpents) keep it all.
    half = ref * 0.6 if not cfg.get("fitWidth") else 1e9
    lo = Vector((max(lo.x, (ilo.x + ihi.x) / 2 - half), lo.y, max(lo.z, ilo.z - ref * 0.02)))
    hi = Vector((min(hi.x, (ilo.x + ihi.x) / 2 + half), hi.y, hi.z))
    print(f"[sprites] bounds lo={tuple(round(x,2) for x in lo)} hi={tuple(round(x,2) for x in hi)} idleH={ref:.2f} meshes={[m.name for m in meshes]}")
    size, cx, cz = setup_camera(lo, hi, float(cfg.get("elevation", 8)), fit_width=bool(cfg.get("fitWidth", False)))
    setup_render(cfg)
    out = cfg["out"]
    os.makedirs(os.path.join(out, "frames"), exist_ok=True)
    scene = bpy.context.scene
    manifest = {"cell": scene.render.resolution_x, "orthoScale": size, "worldHeight": hi.z - lo.z, "states": {}}
    # Baseline (feet) position inside the cell, as a fraction from the top.
    manifest["baseline"] = min(max(1 - (lo.z - (cz - size / 2)) / size, 0), 1)
    for state, action, frames, spec in plan:
        armature.animation_data.action = action
        names = []
        for index, frame in enumerate(frames):
            scene.frame_set(int(frame), subframe=frame - int(frame))
            name = f"{state}_{index:02d}.png"
            scene.render.filepath = os.path.join(out, "frames", name)
            bpy.ops.render.render(write_still=True)
            names.append(name)
        manifest["states"][state] = {"frames": names, "fps": spec.get("fps", 10), "loop": bool(spec.get("loop", True)), "action": action.name}
        print(f"[sprites] {state}: {len(names)} frames")
    with open(os.path.join(out, "manifest.json"), "w") as handle:
        json.dump(manifest, handle, indent=1)


main()
