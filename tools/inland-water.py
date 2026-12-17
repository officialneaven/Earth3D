"""Rasterize Natural Earth lake polygons and river paths into the land shader's mask."""

import json
from pathlib import Path

from PIL import Image, ImageDraw

size = 8192
mask = Image.new("L", (size, size // 2))
draw = ImageDraw.Draw(mask)


def coords(line):
    return [((x + 180) * size / 360, (90 - y) * size / 360) for x, y, *_ in line]


def features(name):
    return json.loads(Path("_atlas", name + ".json").read_text(encoding="utf8"))[
        "features"
    ]


lakes = features("lakes")
rivers = features("rivers")
for f in rivers:
    p, g = f["properties"], f["geometry"]
    if p["featurecla"] != "River":
        continue
    width = max(1, round(4 - p["scalerank"] * 0.4))
    for line in (
        g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]
    ):
        draw.line(coords(line), fill=185, width=width)
for f in lakes:
    g = f["geometry"]
    for poly in g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]:
        for k, ring in enumerate(poly):
            draw.polygon(coords(ring), fill=255 if k == 0 else 0)
for w in [4096, 2048]:
    result = mask.resize((w, w // 2), Image.Resampling.LANCZOS)
    result.save("web/src/textures/inland-" + str(w) + ".png", optimize=True)
print(
    len(lakes),
    "lakes and reservoirs,",
    sum(f["properties"]["featurecla"] == "River" for f in rivers),
    "river features",
)
