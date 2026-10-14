"""Render a static prop GLB (rocks, beams, wrecks) to a transparent side-view PNG for 2D games.

Usage:
  blender -b -P render_prop.py -- --glb in.glb --out out.png [--width 1024] [--yaw 0] [--pitch 8]
         [--key "#E8E1D1"] [--rim "#7FB7C9"] [--keyEnergy 5] [--rimEnergy 9] [--fillEnergy 2]
         [--ambient "#1E2B1F"] [--ambientEnergy 1.2] [--samples 32] [--align long]

--align long  rotates the model about Z so its longest horizontal axis faces the camera (beams/ledges).
The output is cropped to the visible pixels (straight alpha).
"""
import bpy, sys, math, argparse
from mathutils import Vector


def args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--glb", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--width", type=int, default=1024)
    p.add_argument("--yaw", type=float, default=0)
    p.add_argument("--pitch", type=float, default=8)
    p.add_argument("--key", default="#E8E1D1")
    p.add_argument("--rim", default="#7FB7C9")
    p.add_argument("--keyEnergy", type=float, default=5.0)
    p.add_argument("--rimEnergy", type=float, default=9.0)
    p.add_argument("--fillEnergy", type=float, default=2.0)
    p.add_argument("--ambient", default="#1E2B1F")
    p.add_argument("--ambientEnergy", type=float, default=1.2)
    p.add_argument("--samples", type=int, default=32)
    p.add_argument("--align", default="none")
    return p.parse_args(argv)


def hex_rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def lin(c):
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


def light(name, energy, color, rot, angle):
    d = bpy.data.lights.new(name, "SUN")
    d.energy = energy
    d.color = lin(hex_rgb(color))
    d.angle = math.radians(angle)
    o = bpy.data.objects.new(name, d)
    o.rotation_euler = tuple(math.radians(v) for v in rot)
    bpy.context.scene.collection.objects.link(o)


def main():
    a = args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=a.glb)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    root = bpy.data.objects.new("PropRoot", None)
    bpy.context.scene.collection.objects.link(root)
    for o in bpy.context.scene.objects:
        if o.parent is None and o is not root:
            o.parent = root

    def bounds():
        bpy.context.view_layer.update()
        lo = Vector((1e9, 1e9, 1e9))
        hi = Vector((-1e9, -1e9, -1e9))
        for o in meshes:
            for c in o.bound_box:
                w = o.matrix_world @ Vector(c)
                lo = Vector(map(min, lo, w))
                hi = Vector(map(max, hi, w))
        return lo, hi

    lo, hi = bounds()
    yaw = a.yaw
    if a.align == "long":
        # Camera looks along +Y; put the longest horizontal extent on X.
        if (hi.y - lo.y) > (hi.x - lo.x):
            yaw += 90
    root.rotation_euler = (0, 0, math.radians(yaw))
    lo, hi = bounds()
    centre = (lo + hi) / 2
    size = hi - lo

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = a.samples
    scene.cycles.use_denoising = True
    scene.render.film_transparent = True
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "Medium High Contrast"

    world = bpy.data.worlds.new("PropWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (*lin(hex_rgb(a.ambient)), 1)
    bg.inputs[1].default_value = a.ambientEnergy

    light("Key", a.keyEnergy, a.key, (50, 0, -40), 6)
    light("Rim", a.rimEnergy, a.rim, (60, 0, 150), 2)
    light("Fill", a.fillEnergy, "#FFFFFF", (80, 0, 60), 20)

    cam_data = bpy.data.cameras.new("Cam")
    cam_data.type = "ORTHO"
    cam = bpy.data.objects.new("Cam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    pitch = math.radians(a.pitch)
    dist = max(size) * 4 + 5
    cam.location = centre + Vector((0, -math.cos(pitch) * dist, math.sin(pitch) * dist))
    cam.rotation_euler = (math.radians(90) - pitch, 0, 0)
    vis_h = size.z * math.cos(pitch) + size.y * math.sin(pitch)
    aspect = size.x / max(1e-4, vis_h)
    cam_data.ortho_scale = max(size.x, vis_h) * 1.08
    scene.render.resolution_x = a.width
    scene.render.resolution_y = max(64, int(a.width / max(aspect, 0.2)))
    if aspect < 1:
        scene.render.resolution_y = a.width
        scene.render.resolution_x = max(64, int(a.width * aspect))
    scene.render.resolution_percentage = 100
    scene.render.filepath = a.out
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    bpy.ops.render.render(write_still=True)
    print("PROP", a.out, scene.render.resolution_x, scene.render.resolution_y)


main()
