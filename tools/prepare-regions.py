"""Build the regional GLBs from EARTH_SOURCE with numpy and Pillow."""

import hashlib
import io
import json
import os
import struct
from pathlib import Path

import numpy as np
from PIL import Image

root = Path(os.getenv("EARTH_SOURCE", "E:/WorkHold/.source/earth"))
town = "small-town-planet-cc0-assets-compat/models/"
folder = Path("web/assets/models")
manifest = Path("web/data/models.json")
models = json.loads(manifest.read_text(encoding="utf8"))


def read(name):
    raw = (root / name).read_bytes()
    n = struct.unpack_from("<I", raw, 12)[0]
    return json.loads(raw[20 : 20 + n]), raw[28 + n :]


def attr(i):
    a = g["accessors"][i]
    v = g["bufferViews"][a["bufferView"]]
    t = np.dtype(
        {5126: "<f4", 5125: "<u4", 5123: "<u2", 5121: "u1"}[a["componentType"]]
    )
    dim = {"VEC3": 3, "VEC2": 2, "SCALAR": 1, "VEC4": 4, "MAT4": 16}[a["type"]]
    return np.ndarray(
        (a["count"], dim),
        t,
        data,
        v.get("byteOffset", 0) + a.get("byteOffset", 0),
        (v.get("byteStride", t.itemsize * dim), t.itemsize),
    )


def texture():
    view = g["bufferViews"][g["images"][0]["bufferView"]]
    start = view.get("byteOffset", 0)
    return np.asarray(
        Image.open(io.BytesIO(data[start : start + view["byteLength"]])).convert("RGBA")
    )[:, :, :3]


def faces(p):
    q = p["attributes"]
    idx = attr(p["indices"]).reshape(-1, 3)
    xyz = attr(q["POSITION"])[idx].astype(float)
    uv = attr(q["TEXCOORD_0"])[idx].mean(1) % 1
    rgb = tex[(uv[:, 1] * len(tex)).astype(int), (uv[:, 0] * tex.shape[1]).astype(int)]
    return xyz, rgb


def buffer_view(raw):
    blob.extend(bytes(-len(blob) % 4))
    out["bufferViews"].append(
        {"buffer": 0, "byteOffset": len(blob), "byteLength": len(raw)}
    )
    blob.extend(raw)
    return len(out["bufferViews"]) - 1


def append(arr, dtype="f4", **extra):
    a = np.asarray(arr, dtype).reshape(len(arr), -1)
    kind = {1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4", 16: "MAT4"}[a.shape[1]]
    out["accessors"].append(
        dict(
            bufferView=buffer_view(a.tobytes()),
            count=len(a),
            type=kind,
            componentType={"u1": 5121, "u2": 5123, "f4": 5126}[dtype],
            **extra,
        )
    )
    return len(out["accessors"]) - 1


def positions(xyz):
    p = xyz.astype("f4")
    return append(p, min=p.min(0).tolist(), max=p.max(0).tolist())


def save(kind, key, label, src, license, **extra):
    out["buffers"] = [{"byteLength": len(blob)}]
    head = json.dumps(out, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    blob.extend(bytes(-len(blob) % 4))
    raw = (
        struct.pack(
            "<4sIII4s", b"glTF", 2, 28 + len(head) + len(blob), len(head), b"JSON"
        )
        + head
        + struct.pack("<I4s", len(blob), b"BIN\0")
        + blob
    )
    path = folder / kind / (key + ".glb")
    path.write_bytes(raw)
    triangles = sum(
        out["accessors"][p["indices"]]["count"] // 3
        for m in out["meshes"]
        for p in m["primitives"]
    )
    animal = kind == "animals"
    models["models" if animal else "landmarkModels"][key] = dict(
        id=key,
        label=label,
        file="../assets/models/" + kind + "/" + path.name,
        bytes=len(raw),
        sha256=hashlib.sha256(raw).hexdigest(),
        triangles={"lod0": triangles} if animal else triangles,
        source={"name": src, "license": license},
        **extra,
    )
    print(key, triangles, len(raw))


def animal(key, label, src, clips):
    global g, data, blob, out
    g, data = read(src)
    blob = bytearray()
    out = {k: g[k] for k in ("asset", "scene", "scenes", "nodes", "skins")}
    out.update(accessors=[], bufferViews=[], animations=[], meshes=[])
    for skin in out["skins"]:
        skin["inverseBindMatrices"] = append(attr(skin["inverseBindMatrices"]))
    # Keep the original skeleton and just the clips used at runtime. The
    # FBX export also contains duplicate tracks under qualified names.
    copied = {}
    for clip in g["animations"]:
        name = clip["name"]
        if name not in clips.values() and not (
            "|" in name and name.split("|")[-1] in clips.values() and key == "shark"
        ):
            continue
        if key == "shark":
            clip["name"] = name.split("|")[-1]
        for s in clip["samplers"]:
            for k in ("input", "output"):
                i = s[k]
                if i not in copied:
                    meta = g["accessors"][i]
                    copied[i] = append(
                        attr(i), **{k: meta[k] for k in ("min", "max") if k in meta}
                    )
                s[k] = copied[i]
        out["animations"].append(clip)
    assert set(clips.values()) == {a["name"] for a in out["animations"]}
    textured = key == "shark"
    if textured:
        for k in ("images", "textures", "samplers", "materials"):
            if k in g:
                out[k] = g[k]
        v = g["bufferViews"][g["images"][0]["bufferView"]]
        offset = v.get("byteOffset", 0)
        out["images"][0]["bufferView"] = buffer_view(
            data[offset : offset + v["byteLength"]]
        )
    else:
        out["materials"] = [
            {"pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 0.85}}
        ]
    points = []
    for m in g["meshes"]:
        # Merge solid swatches into one skinned draw, keeping hard normals.
        attrs = {k: [] for k in ("POSITION", "NORMAL", "JOINTS_0", "WEIGHTS_0")}
        attrs["TEXCOORD_0" if textured else "COLOR_0"] = []
        indices = []
        offset = 0
        for p in m["primitives"]:
            idx = attr(p["indices"]).astype(int) + offset
            indices.append(idx)
            n = len(attr(p["attributes"]["POSITION"]))
            for k, chunks in attrs.items():
                if k == "COLOR_0":
                    rgb = g["materials"][p["material"]]["pbrMetallicRoughness"][
                        "baseColorFactor"
                    ][:3]
                    c = np.tile(rgb, (n, 1))
                    if k in p["attributes"]:
                        c *= attr(p["attributes"][k])[:, :3]
                    chunks.append(c)
                else:
                    chunks.append(attr(p["attributes"][k]))
            offset += n
        assert offset < 65536
        xyz = np.vstack(attrs.pop("POSITION"))
        points.append(xyz)
        attributes = {"POSITION": positions(xyz)}
        for k, v in attrs.items():
            attributes[k] = append(np.vstack(v), "u2" if k == "JOINTS_0" else "f4")
        out["meshes"].append(
            {
                "name": m["name"],
                "primitives": [
                    {
                        "attributes": attributes,
                        "material": 0,
                        "indices": append(np.vstack(indices), "u2"),
                    }
                ],
            }
        )
    # Source transforms rotate Blender's Z up to Y and scale by 100.
    _dx, length, height = np.ptp(np.vstack(points), 0) * 100
    save(
        "animals",
        key,
        label,
        src,
        "Supplied GLB, no license metadata embedded",
        height=round(float(height), 6),
        length=round(float(length), 6),
        singleLod=True,
        clips=clips,
        forward="+Z",
        up="+Y",
    )


for name, label in [
    ("Alpaca", "Alpaca"),
    ("Horse", "Ngựa"),
    ("Deer", "Hươu"),
    ("Wolf", "Sói"),
]:
    animal(
        name.lower(),
        label,
        "Animated Animal Pack-glb/" + name + ".glb",
        {"idle": "Idle", "walk": "Walk", "run": "Gallop", "graze": "Eating"},
    )
animal(
    "clownfish", "Cá hề", "Animals.undefined-glb/Fish.glb", {"idle": "Armature|Swim"}
)
animal(
    "shark", "Cá mập", "Pirate kit-glb/Shark.glb", {"idle": "Swim", "fast": "Swim_Fast"}
)


def landscape(key, label, src):
    global g, data, tex, blob, out
    g, data = read(src)
    tex = texture()
    parts = []
    blob = bytearray()
    out = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": key, "mesh": 0}],
        "meshes": [],
        "accessors": [],
        "bufferViews": [],
        "materials": [
            {"doubleSided": True, "pbrMetallicRoughness": {"metallicFactor": 0}}
        ],
    }
    license = "CC0-1.0"

    def part(xyz, rgb):
        parts.append((xyz, np.broadcast_to(rgb, (len(xyz), 3))))

    def node(n):
        p = g["meshes"][n["mesh"]]["primitives"][0]
        idx = attr(p["indices"]).reshape(-1, 3)
        xyz = attr(p["attributes"]["POSITION"])[idx].astype(float) + n["translation"]
        c = attr(p["attributes"]["COLOR_0"])[idx][:, :, :3].mean(1)
        return xyz, 255 * (c / 255) ** (1 / 2.2)

    # These exports bake several objects together. Whitelist only natural
    # sections of the source, never the common base, buildings or props.
    xyz, col = faces(g["meshes"][0]["primitives"][0])
    if key == "rice":
        assert len(xyz) == 3684
        for i, start in enumerate([60, 360, 672, 984, 1296, 1608]):
            # Soil, raised rims and irrigated plots of each terrace.
            part(xyz[start : start + 12], [152, 112, 59])
            part(xyz[start + 216 : start + 300], col[start + 216 : start + 300])
        shoots = [
            n
            for n in g["nodes"]
            if n.get("name", "").startswith("seedling") and "bundle" not in n["name"]
        ]
        for n in shoots[::3]:
            v, c = node(n)
            v[:, :, 1] += (v[:, :, 1] - v[:, :, 1].min()) * 0.65
            part(v, c * [0.86, 1.13, 0.74])
    elif key == "tea":
        # Repeat the original two hedge sections on each of the six terraces.
        hedges = [
            node(n)
            for n in g["nodes"]
            if n.get("name") in ("tea_hedge_3", "tea_hedge_4")
        ]
        assert len(hedges) == 2
        for n in g["nodes"]:
            if not n.get("name", "").startswith("tea_terrace_top"):
                continue
            y, z = n["translation"][1:]
            p = g["meshes"][n["mesh"]]["primitives"][0]
            v, c = faces(p)
            v += n["translation"]
            v[:, :, 1] = np.where(v[:, :, 1] < y, 0, v[:, :, 1])
            v[:, :, 2] = z + (v[:, :, 2] - z) * 1.046
            part(v, c)
            for hedge, colour in hedges:
                part(hedge + [0, y - 0.625, z + 2.46875], colour * [1, 1.13, 0.92])
    elif key == "falls":
        assert len(xyz) == 3264
        # The rock wall has two wings and an inner stack. Retain the
        # central ledge, cascade and stream. Widen the sheet of water.
        for i in range(12, 2304, 12):
            v = xyz[i : i + 12]
            if abs(v[:, :, 0].mean()) < 3.7 and v[:, :, 1].min() >= 0.01:
                part(v, col[i : i + 12])
        part(xyz[2304:2328], col[2304:2328])
        part(xyz[2328:2484] * [1.55, 1, 1], col[2328:2484] * [0.55, 0.93, 1.1])
        part(xyz[2484:2520] * [1.6, 1, 1], col[2484:2520])
        # The pooled water is a separate mesh in the source.
        p = g["meshes"][17]["primitives"][0]
        v = attr(p["attributes"]["POSITION"])[attr(p["indices"]).reshape(-1, 3)]
        part(v, [103, 206, 236])
    elif key == "karst":
        out["asset"] = g["asset"]
        out["asset"]["extras"]["changes"] = (
            "Selected, grouped, scaled and recoloured for Earth3D"
        )
        license = g["asset"]["extras"]["license"]
        for i, x, z, h in [
            (3, 0, 0, 1),
            (10, -0.46, 0.04, 0.7),
            (5, 0.45, 0.02, 0.57),
            (16, 0.18, -0.18, 0.43),
        ]:
            v, c = faces(g["meshes"][i]["primitives"][0])
            # In the modular set local Z points up.
            v = v[:, :, [0, 2, 1]] * [1, 1, -1]
            v[:, :, 1] -= v[:, :, 1].min()
            v /= v[:, :, 1].max()
            v = v * [0.38, 1, 0.32] * h + [x, 0, z]
            rgb = np.clip(c.mean(1, keepdims=True) * [1.06, 1.22, 1.19], 60, 184)
            rgb[v[:, :, 1].mean(1) > 0.83 * h] = [65, 137, 67]
            part(v, rgb)
    pts = np.vstack([v for v, c in parts])
    colours = np.vstack([c for v, c in parts])
    if key in ("tea", "rice"):
        # Taper the ends of the terraces to fit the slope.
        pts[:, :, 0] *= 1 - 0.018 * pts[:, :, 2] ** 2
        pts[:, :, 1] *= 1.6
    lo = pts.min((0, 1))
    hi = pts.max((0, 1))
    pts = (pts - [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2]) / (hi[1] - lo[1])
    values = np.column_stack((pts.reshape(-1, 3), np.repeat(colours, 3, axis=0)))
    vertices, idx = np.unique(values.round(6), axis=0, return_inverse=True)
    assert len(vertices) < 65536
    rgb = np.round((np.clip(vertices[:, 3:], 0, 255) / 255) ** 2.2 * 255)
    attrs = {
        "POSITION": positions(vertices[:, :3]),
        "COLOR_0": append(rgb, "u1", normalized=True),
    }
    out["meshes"].append(
        {
            "primitives": [
                {
                    "attributes": attrs,
                    "material": 0,
                    "indices": append(idx.ravel(), "u2"),
                }
            ]
        }
    )
    radius = round(float(np.linalg.norm(vertices[:, [0, 2]], axis=1).max()), 5)
    save("landmarks", key, label, src, license, height=1, radius=radius)
    if key == "karst":
        extras = out["asset"]["extras"]
        models["landmarkModels"][key]["source"].update(
            author=extras["author"], url=extras["source"], changes=extras["changes"]
        )


landscape("rice", "Ruộng bậc thang", town + "terraced_rice_fields.glb")
landscape("tea", "Đồi chè", town + "tea_field.glb")
landscape("falls", "Thác nước", town + "waterfall.glb")
landscape("karst", "Núi đá vôi", "free_modular_cliffs.glb")
manifest.write_text(
    json.dumps(models, indent=2, ensure_ascii=False) + "\n",
    encoding="utf8",
    newline="\n",
)
