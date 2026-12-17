"""Optional denser forest samples from the local atlas inputs (Shapely, pyogrio)."""

import json
import math
import pathlib
import random

import numpy as np
import shapely as sh
from pyogrio.raw import read

data = pathlib.Path("_atlas")


def features(name):
    return json.loads((data / (name + ".json")).read_text(encoding="utf8"))["features"]


land = features("land")
land_index = sh.STRtree([sh.geometry.shape(f["geometry"]) for f in land])
water = sh.STRtree([sh.geometry.shape(f["geometry"]) for f in features("lakes")])
rng = random.Random(427)
# Equal angular spacing with small deterministic offsets. Intersect actual
# ecoregion and land polygons, rejecting nearby lakes before the mesh test.
sites = []
step = 3.9
for lat in np.arange(-53, 64, step):
    dx = step / math.cos(math.radians(lat))
    for lon in np.arange(-178, 178, dx):
        x = lon + rng.uniform(-1, 1)
        y = lat + rng.uniform(-1, 1)
        sites.extend(
            [(x, y), (x + 1.2 * dx / step, y + 0.6), (x - 0.96 * dx / step, y + 1.2)]
        )
# Additional pass fills in gaps without altering the original 1,053 anchors.
original = len(sites)
step = 1.65
for lat in np.arange(-54, 64, step):
    dx = step / math.cos(math.radians(lat))
    for lon in np.arange(-179, 179, dx):
        sites.append((lon + rng.uniform(-0.7, 0.7), lat + rng.uniform(-0.7, 0.7)))
dense_start = len(sites)
for lat in np.arange(-49, 64, 0.86):
    dx = 0.86 / math.cos(math.radians(lat))
    for lon in np.arange(-179, 179, dx):
        sites.append((lon + rng.uniform(-0.34, 0.34), lat + rng.uniform(-0.34, 0.34)))
points = sh.points(sites)
river_shapes = [
    sh.geometry.shape(f["geometry"])
    for f in features("rivers")
    if f["properties"]["featurecla"] == "River"
]
rivers = sh.STRtree(river_shapes)
index = sh.STRtree(points)
_, _, polygons, fields = read(str(data / "eco.zip"), encoding="latin1")
out = []
for i, blob in enumerate(polygons):
    if fields[1][i] == "Rock and Ice":
        continue
    biome = int(fields[2][i])
    if biome == 11:
        continue
    g = sh.from_wkb(blob)
    for k in index.query(g, predicate="contains"):
        if k < original and biome not in [1, 2, 3, 4, 5, 6, 12, 14]:
            continue
        if k >= dense_start and biome not in (1, 3, 4, 5, 6, 14):
            continue
        pt = points[k]
        if len(rivers.query(pt, predicate="dwithin", distance=0.085)):
            continue
        if abs(pt.y) > 64 or len(water.query(pt, predicate="dwithin", distance=0.23)):
            continue
        for j in land_index.query(pt, predicate="within"):
            iso = land[j]["properties"]["ISO_A3"]
            if iso == "-99":
                continue
            out.append(
                {
                    "id": f"eco-{i + 1}-{k}",
                    "type": "eco",
                    "iso": iso,
                    "lat": round(pt.y, 5),
                    "lon": round(pt.x, 5),
                    "biome": biome,
                    "cluster": int(k % 3),
                    "extra": bool(k >= original),
                    "dense": bool(k >= dense_start),
                }
            )
            break
(data / "forests.json").write_text(json.dumps(out), encoding="utf8")
print(len(out), "land samples")
