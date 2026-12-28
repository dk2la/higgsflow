# Blender runs this at its start, when HiggsFlow opens a 3D model in it. The file comes as an argument, never as a part of this text.
import os
import sys
from contextlib import suppress

import bpy

# For each ending: the importer that is part of Blender, since which version it is no experiment any more, and the one of an
# add-on that comes with Blender. `FORMATS_OF_BLENDER` in src/shared/media.ts has the same endings.
USD = ("wm.usd_import", (3, 0), None)
GLTF = (None, (3, 0), "import_scene.gltf")
IMPORTERS = {
    ".glb": GLTF,
    ".gltf": GLTF,
    ".obj": ("wm.obj_import", (3, 3), None),
    ".stl": ("wm.stl_import", (4, 1), "import_mesh.stl"),
    ".ply": ("wm.ply_import", (4, 0), "import_mesh.ply"),
    ".fbx": ("wm.fbx_import", (5, 0), "import_scene.fbx"),
    ".usd": USD,
    ".usda": USD,
    ".usdc": USD,
    ".usdz": USD,
}


def importer_for(ending):
    built_in, finished, add_on = IMPORTERS[ending]
    order = [built_in, add_on] if bpy.app.version >= finished else [add_on, built_in]
    for name in filter(None, order):
        module, operator = name.split(".")
        operators = getattr(bpy.ops, module)
        # Blender gives something for every name. Only `dir` tells what there is.
        if operator in dir(operators):
            return getattr(operators, operator)
    raise RuntimeError("This Blender has no importer for " + ending)


path = sys.argv[sys.argv.index("--") + 1]
importer = importer_for(os.path.splitext(path)[1].lower())

# What the user has set up stays, but nothing is in the scene.
bpy.ops.wm.read_homefile(use_empty=True)

# After it has opened a file, Blender leaves a script without a window, and most importers refuse to work without one.
with bpy.context.temp_override(window=bpy.context.window_manager.windows[0]):
    importer(filepath=path)
    # Some importers only print what is wrong. Failing here ends Blender, and HiggsFlow tells the user.
    if not bpy.data.objects:
        raise RuntimeError("Nothing was imported")

    # Pictures beside the model are taken in. Otherwise Blender would save what the user paints on them over the original.
    for image in bpy.data.images:
        if image.source in {"FILE", "TILED"} and not image.packed_file:
            # One that is not there is shown as missing by Blender itself.
            with suppress(RuntimeError):
                image.pack()

    # Otherwise the first undo of the user would take the model away.
    with suppress(RuntimeError):
        bpy.ops.ed.undo_push(message="Open in Blender")
