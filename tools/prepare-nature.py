"""Build local GLB assets. Requires numpy, Pillow, scipy and fast-simplification 0.2."""

import hashlib
import json
import os
import pathlib
import struct

import fast_simplification
from scipy.spatial import cKDTree

D = pathlib.Path(os.environ.get("EARTH_SOURCE", "E:/WorkHold/.source/earth"))


def gl(f):
    b = pathlib.Path(f).read_bytes()
    n = struct.unpack_from("<I", b, 12)[0]
    g = json.loads(b[20 : 20 + n])
    return g, b[n + 28 :]


import io

import numpy as np
from PIL import Image


def acc(i):
    a = g["accessors"][i]
    v = g["bufferViews"][a["bufferView"]]
    dt = np.dtype(
        {5126: "<f4", 5125: "<u4", 5123: "<u2", 5121: "u1"}[a["componentType"]]
    )
    s = {"VEC3": 3, "VEC2": 2, "SCALAR": 1, "VEC4": 4}[a["type"]]
    return np.ndarray(
        (a["count"], s),
        dt,
        b,
        v.get("byteOffset", 0) + a.get("byteOffset", 0),
        (v.get("byteStride", dt.itemsize * s), dt.itemsize),
    )


def faces(p):
    q = p["attributes"]
    v = acc(q["POSITION"])
    idx = (
        acc(p["indices"]).reshape(-1, 3)
        if "indices" in p
        else np.arange(len(v)).reshape(-1, 3)
    )
    mat = g["materials"][p["material"]].get("pbrMetallicRoughness", {})
    col = np.tile(
        np.array(mat.get("baseColorFactor", [1, 1, 1, 1])[:3]) ** (1 / 2.2),
        (len(idx), 1),
    )
    if "baseColorTexture" in mat:
        vi = g["bufferViews"][
            g["images"][g["textures"][mat["baseColorTexture"]["index"]]["source"]][
                "bufferView"
            ]
        ]
        im = np.array(
            Image.open(
                io.BytesIO(
                    b[
                        vi.get("byteOffset", 0) : vi.get("byteOffset", 0)
                        + vi["byteLength"]
                    ]
                )
            ).convert("RGB")
        )
        uv = acc(q["TEXCOORD_0"])[idx].mean(1) % 1
        col *= (
            im[
                (uv[:, 1] * len(im)).astype(int) % len(im),
                (uv[:, 0] * im.shape[1]).astype(int) % im.shape[1],
            ]
            / 255.0
        )
    return v[idx], (col * 255).astype(int)


def save(file, data, blob):
    data["buffers"][0]["byteLength"] = len(blob)
    head = json.dumps(data, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    blob += b"\0" * (-len(blob) % 4)
    pathlib.Path(file).write_bytes(
        struct.pack(
            "<4sIII4s", b"glTF", 2, 28 + len(head) + len(blob), len(head), b"JSON"
        )
        + head
        + struct.pack("<I4s", len(blob), b"BIN\0")
        + blob
    )


# The seawater and white surf share the single texture atlas with the tower.
folder = pathlib.Path("web/assets/models")
g, b = gl(D / "Lighthouse scene by Poly by Google - 1O6BWfUB6ta.glb")
p = g["meshes"][0]["primitives"][0]
pts, col = faces(p)
sea = (col[:, 1] > col[:, 0] * 2) & (col[:, 2] > col[:, 0] * 2)
foam = (col[:, 0] == 242) & (pts.mean(1)[:, 1] < 0)
assert sea.sum() == 12 and foam.sum() == 1008
indices = acc(p["indices"]).reshape(-1, 3)[~(sea | foam)].flatten()
a = g["accessors"][p["indices"]]
v = g["bufferViews"][a["bufferView"]]
blob = bytearray(b)
start = v.get("byteOffset", 0) + a.get("byteOffset", 0)
blob[start : start + indices.nbytes] = indices.tobytes()
a.update(count=len(indices), min=[int(indices.min())], max=[int(indices.max())])
pos = acc(p["attributes"]["POSITION"])[indices]
g["accessors"][p["attributes"]["POSITION"]].update(
    min=pos.min(0).tolist(), max=pos.max(0).tolist()
)
save(folder / "landmarks/lighthouse.glb", g, blob)

out = {
    "asset": {"version": "2.0"},
    "scene": 0,
    "scenes": [{"nodes": []}],
    "nodes": [],
    "meshes": [],
    "buffers": [{}],
    "bufferViews": [],
    "accessors": [],
}
binary = bytearray()


def attr(data, kind, dtype, **extra):
    binary.extend(b"\0" * (-len(binary) % 4))
    arr = np.array(data, dtype)
    out["bufferViews"].append(
        {"buffer": 0, "byteOffset": len(binary), "byteLength": arr.nbytes}
    )
    binary.extend(arr.tobytes())
    out["accessors"].append(
        dict(
            bufferView=len(out["bufferViews"]) - 1,
            componentType={"f4": 5126, "u2": 5123, "u1": 5121}[dtype],
            type=kind,
            count=len(arr),
            **extra,
        )
    )
    return len(out["accessors"]) - 1


def add(name, meshes, limit=300, zup=False):
    parts = []
    uvs = []
    # Keep the alpha cutout of each leaf card. The trunk samples a solid
    # texel in the corner of the same map, so each tree stays one draw.
    masked = zup and name != "volcano"
    for m in meshes:
        for p in m["primitives"]:
            xyz, colors = faces(p)
            if "COLOR_0" in p["attributes"]:
                colors = (
                    acc(p["attributes"]["COLOR_0"])[
                        acc(p["indices"]).reshape(-1, 3)[:, 0], :3
                    ]
                    * 255
                )
            if zup:
                xyz = xyz[:, :, [0, 2, 1]] * [1, 1, -1]
            if masked:
                if p["material"] == 1:
                    uvs.append(
                        acc(p["attributes"]["TEXCOORD_0"])[
                            acc(p["indices"]).reshape(-1, 3)
                        ]
                    )
                else:
                    uvs.append(np.full((len(xyz), 3, 2), 0.015))
            if masked and p["material"] == 1:
                hue = [73, 166, 56] if name.startswith("palm") else [30, 123, 63]
                colors = (
                    np.clip(colors.mean(1, keepdims=True) / colors.mean(), 0.72, 1.2)
                    * hue
                )
            elif name.startswith(("oak", "spruce", "bush", "pineTall")):
                colors = colors * np.where(
                    (colors[:, 1] > colors[:, 0])[:, None],
                    [1.18, 1.78, 1.32],
                    [1.28, 1.24, 1.09],
                )
            if name == "volcano":
                # The original palette includes dark bleed outside UV islands.
                # Keep the volcanic rock and beach legible at world zoom.
                colors = np.maximum(colors, [64, 53, 42])
                if m is g["meshes"][11]:
                    colors = np.tile([218, 166, 97], (len(colors), 1))
                if m is g["meshes"][8]:
                    colors = np.tile([255, 107, 29], (len(colors), 1))
            if name == "ridge":
                colors = np.tile(
                    [111, 95, 83] if not p["material"] else [166, 135, 100],
                    (len(colors), 1),
                )
            parts.append((xyz, colors))
    xyz = np.concatenate([a for a, c in parts])
    colors = np.concatenate([c for a, c in parts])
    lo = xyz[:, :, 1].min()
    h = xyz[:, :, 1].max() - lo
    foot = xyz[xyz[:, :, 1] < lo + 0.035 * h]
    center = foot.mean(0)
    center[1] = lo
    xyz = (xyz - center) / h
    if name in ("peak", "ridge"):
        xyz[:, :, [0, 2]] *= 0.72
    if len(xyz) > limit:
        v, idx = np.unique(xyz.reshape(-1, 3).round(6), axis=0, return_inverse=True)
        vv, ii = fast_simplification.simplify(
            v.astype(float), idx.reshape(-1, 3).astype("i4"), target_count=limit
        )
        new = vv[ii]
        # Preserve source material swatches across decimation.
        centers = xyz.mean(1)
        colors = colors[cKDTree(centers).query(new.mean(1))[1]]
        xyz = new
    xyz[:, :, 1] -= xyz[:, :, 1].min()
    xyz /= xyz[:, :, 1].max()
    if name in ("peak", "ridge"):
        xyz[:, :, [0, 2]] -= xyz[:, :, [0, 2]].reshape(-1, 2).mean(0)
    data = [xyz.reshape(-1, 3), np.repeat(np.clip(colors, 0, 255).round(), 3, axis=0)]
    if masked:
        data.append(np.concatenate(uvs).reshape(-1, 2))
    pts = np.unique(np.column_stack(data), axis=0, return_inverse=True)
    v, idx = pts
    pos = v[:, :3].astype("f4")
    attrs = {
        "POSITION": attr(
            pos, "VEC3", "f4", min=pos.min(0).tolist(), max=pos.max(0).tolist()
        ),
        "COLOR_0": attr(
            np.round((v[:, 3:6] / 255) ** 2.2 * 255), "VEC3", "u1", normalized=True
        ),
    }
    r = round(float(np.linalg.norm(pos[:, [0, 2]], axis=1).max()), 4)
    out["scenes"][0]["nodes"].append(len(out["nodes"]))
    out["nodes"].append(
        {"name": name, "mesh": len(out["meshes"]), "extras": {"radius": r}}
    )
    primitive = {"attributes": attrs, "indices": attr(idx.flatten(), "SCALAR", "u2")}
    if masked:
        attrs["TEXCOORD_0"] = attr(v[:, 6:], "VEC2", "f4")
        primitive["material"] = len(out["materials"]) - 1
    out["meshes"].append({"name": name, "primitives": [primitive]})
    print(name, len(xyz), r)


out.update(images=[], textures=[], materials=[])
for kind, names in [("Palm", ["palm", "palmShort"]), ("Pine", ["pine"])]:
    g, b = gl(D / ("Ultimate Stylized Nature Pack-glb/" + kind + " Trees.glb"))
    mat = g["materials"][1]["pbrMetallicRoughness"]
    image = g["images"][g["textures"][mat["baseColorTexture"]["index"]]["source"]]
    view = g["bufferViews"][image["bufferView"]]
    start = view.get("byteOffset", 0)
    alpha = (
        Image.open(io.BytesIO(b[start : start + view["byteLength"]]))
        .getchannel("A")
        .resize((256, 256))
    )
    alpha.paste(255, (0, 0, 9, 9))
    tex = Image.new("RGBA", alpha.size, "white")
    tex.putalpha(alpha)
    stream = io.BytesIO()
    tex.save(stream, format="PNG")
    binary.extend(b"\0" * (-len(binary) % 4))
    out["bufferViews"].append(
        {"buffer": 0, "byteOffset": len(binary), "byteLength": stream.tell()}
    )
    binary.extend(stream.getvalue())
    out["images"].append(
        {"mimeType": "image/png", "bufferView": len(out["bufferViews"]) - 1}
    )
    out["textures"].append({"source": len(out["images"]) - 1})
    out["materials"].append(
        {
            "alphaMode": "MASK",
            "alphaCutoff": 0.3,
            "pbrMetallicRoughness": {
                "baseColorTexture": {"index": len(out["textures"]) - 1}
            },
        }
    )
    for i, name in enumerate(names):
        add(name, [g["meshes"][i]], 900, True)
g, b = gl(D / "Pirate kit-glb/Palm Tree.glb")
add("palmFan", g["meshes"], 540)
add("palmLite", g["meshes"], 150)
g, b = gl(D / "low_poly_nature_pack____1000_game_assets.glb")
for name, key, limit in [
    ("oak", "tree_oak_01_", 310),
    ("oakWide", "tree_oak_18_", 320),
    ("spruce", "tree_spruce_01_", 260),
    ("pineTall", "tree_spruce_14_", 310),
    ("bush", "shrub_juniper_13_", 135),
    ("sandstone", "rock_sandstone_01_", 80),
    ("granite", "rock_granite_03_", 80),
]:
    node = next(n for n in g["nodes"] if n["name"].startswith(key))
    mesh = g["meshes"][g["nodes"][node["children"][0]]["mesh"]]
    add(name, [mesh], limit)
    if name in ("oak", "spruce", "bush"):
        add(name + "Lite", [mesh], 76)
# Broadleaf crowns from artikora's World props. See web/assets/CREDITS.txt.
pack = D / "world_props_-_stylized_low_poly_asset_pack"
g = json.loads((pack / "scene.gltf").read_text())
b = (pack / "scene.bin").read_bytes()
texture = (pack / g["images"][0]["uri"]).read_bytes()
g["images"][0]["bufferView"] = len(g["bufferViews"])
g["bufferViews"].append({"byteOffset": len(b), "byteLength": len(texture)})
b += texture
for name, source in [("canopy", "Tree_2"), ("canopyWide", "Flat_tree_1")]:
    n = next(n for n in g["nodes"] if n["name"] == source)
    mesh = g["meshes"][g["nodes"][n["children"][0]]["mesh"]]
    add(name, [mesh], 170)
    if name == "canopy":
        add("canopyLite", [mesh], 78)
g, b = gl(D / "Space Habitat Kit.undefined-glb/Cactus.glb")
add("cactus", g["meshes"], 270)
g, b = gl(D / "low_poly_mountain_free.glb")
add("peak", g["meshes"], 430)
add("ridge", g["meshes"], 260)
save(folder / "nature.glb", out, binary)

# Standalone CC0 monument meshes from Mint's free collection. Coordinates
# are from Earth3D's geography atlas and are never snapped to country centres.
monuments = [
    ("pagoda", "one-pillar-pagoda", "Chùa Một Cột", "VNM", 21.036, 105.834, 0.022, 0),
    (
        "giza",
        "low-poly-egyptian-pyramids",
        "Kim tự tháp Giza",
        "EGY",
        29.9792,
        31.1342,
        0.025,
        0,
    ),
    (
        "eiffel",
        "low-poly-eiffel-tower",
        "Tháp Eiffel",
        "FRA",
        48.85832,
        2.29452,
        0.051,
        0,
    ),
    ("angkor", "low-poly-angkor-wat", "Angkor", "KHM", 13.438889, 103.867778, 0.021, 0),
    ("taj", "low-poly-taj-mahal", "Taj Mahal", "IND", 27.17417, 78.04222, 0.039, 0),
    (
        "stonehenge",
        "stonehenge-stone-circle",
        "Stonehenge",
        "GBR",
        51.178861,
        -1.825444,
        0.010,
        0.3,
    ),
    (
        "chichen",
        "chichen-itza-pyramid",
        "Chichén Itzá",
        "MEX",
        20.682739,
        -88.568654,
        0.023,
        0,
    ),
    (
        "greatwall",
        "great-wall-of-china-diorama",
        "Vạn Lý Trường Thành",
        "CHN",
        40.35,
        116.016667,
        0.028,
        1.2,
    ),
    (
        "colosseum",
        "roman-colosseum",
        "Đấu trường Colosseum",
        "ITA",
        41.89018,
        12.49231,
        0.016,
        0.5,
    ),
]
manifest = pathlib.Path("web/data/models.json")
models = json.loads(manifest.read_text(encoding="utf8"))
for name, slug, label, iso, lat, lon, height, yaw in monuments:
    file = pathlib.Path(os.environ.get("MINT_ASSETS", "D:/#download")) / (slug + ".glb")
    g, b = gl(file)
    out = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": []}],
        "nodes": [],
        "meshes": [],
        "buffers": [{}],
        "bufferViews": [],
        "accessors": [],
    }
    binary = bytearray()
    add(name, g["meshes"], 4200 if name in ("eiffel", "angkor", "taj") else 2650)
    dest = folder / ("landmarks/" + name + ".glb")
    save(dest, out, binary)
    payload = dest.read_bytes()
    models["landmarkModels"][name] = {
        "id": name,
        "label": label,
        "file": "../assets/models/landmarks/" + dest.name,
        "bytes": len(payload),
        "sha256": hashlib.sha256(payload).hexdigest(),
        "height": 1,
        "triangles": out["accessors"][-1]["count"] // 3,
        "source": {
            "name": file.name,
            "url": "https://mint.gg/free-3d-models/" + slug,
            "license": "CC0-1.0",
        },
    }
    previous = next((a for a in models["landmarks"] if a["model"] == name), {})
    models["landmarks"] = [a for a in models["landmarks"] if a["model"] != name]
    models["landmarks"].append(
        {
            "id": name + "-" + iso.lower(),
            "model": name,
            "iso": iso,
            "lat": lat,
            "lon": lon,
            "scale": height,
            "yaw": yaw,
            "depth": previous.get("depth", round(height * 0.052, 6)),
            "width": previous.get("width", 1),
        }
    )
manifest.write_text(
    json.dumps(models, indent=2, ensure_ascii=False) + "\n",
    encoding="utf8",
    newline="\n",
)

# Animated fleets use a shared scene with a single mesh per class.
binary = bytearray()
out = {
    "asset": {"version": "2.0"},
    "scene": 0,
    "scenes": [{"nodes": []}],
    "nodes": [],
    "meshes": [],
    "buffers": [{}],
    "bufferViews": [],
    "accessors": [],
}
for name, source, limit in [
    ("mackerel", "Pirate kit-glb/Fish Mackerel", 260),
    ("tuna", "Pirate kit-glb/Fish Tuna", 350),
    ("dolphin", "Animals.undefined-glb/Dolphin", 560),
    ("sail", "Pirate kit-glb/Ship", 1300),
    ("boat", "Pirate kit-glb/Small Ship", 820),
]:
    g, b = gl(D / (source + ".glb"))
    add(name, g["meshes"], limit)
g, b = gl(
    pathlib.Path(os.environ.get("MINT_ASSETS", "D:/#download"))
    / "low-poly-jet-airliner.glb"
)
add("jet", g["meshes"], 1400)
save(folder / "traffic.glb", out, binary)

# Extract only the natural parts of the source island, omitting its cartoon
# sea, buildings, clouds and beach props.
binary = bytearray()
out = {
    "asset": {"version": "2.0"},
    "scene": 0,
    "scenes": [{"nodes": []}],
    "nodes": [],
    "meshes": [],
    "buffers": [{}],
    "bufferViews": [],
    "accessors": [],
}
g, b = gl(D / "volcano_island_lowpoly.glb")
add("volcano", [g["meshes"][i] for i in [5, 6, 8, 9, 10, 11, 13, 14]], 2800, True)
dest = folder / "landmarks/volcano.glb"
save(dest, out, binary)
payload = dest.read_bytes()
models["landmarkModels"]["volcano"] = {
    "id": "volcano",
    "label": "Đảo núi lửa",
    "file": "../assets/models/landmarks/volcano.glb",
    "bytes": len(payload),
    "sha256": hashlib.sha256(payload).hexdigest(),
    "height": 1,
    "triangles": out["accessors"][-1]["count"] // 3,
    "source": {
        "name": "volcano_island_lowpoly.glb",
        "path": str(D),
        "license": "Not recorded; supplied in local source folder",
    },
}
manifest.write_text(
    json.dumps(models, indent=2, ensure_ascii=False) + "\n",
    encoding="utf8",
    newline="\n",
)
