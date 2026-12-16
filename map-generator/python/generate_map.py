"""TeamStats.Pro: a Python port of the Go map generator (map_generator.go) for
machines without Go. Same rules, same output files:

    python map-generator/python/generate_map.py pirateseas [--check]

reads  map-generator/assets/maps/<name>/image.png
writes resources/maps/<name>/map.bin, map4x.bin, map16x.bin, thumbnail.webp
and updates the map/map4x/map16x sizes and land tile counts in manifest.json.
--check only compares the result with the files already there (to prove the
port matches the Go generator) and writes nothing.

Needs numpy, scipy and Pillow.
"""

import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

LAND, WATER, IMPASSABLE = 0, 1, 2
MIN_ISLAND = 30
MIN_LAKE = 200
FOUR = ndimage.generate_binary_structure(2, 1)

ROOT = Path(__file__).resolve().parents[2]


class Terrain:
    """Arrays indexed [x, y] like the Go terrain[x][y] grid."""

    def __init__(self, typ, mag, shore=None, ocean=None):
        self.typ = typ
        self.mag = mag
        self.shore = shore if shore is not None else np.zeros(typ.shape, bool)
        self.ocean = ocean if ocean is not None else np.zeros(typ.shape, bool)


def from_image(path: Path) -> Terrain:
    img = np.array(Image.open(path).convert("RGBA")).astype(np.int32)
    h, w = img.shape[:2]
    w -= w % 4
    h -= h % 4
    a = img[:h, :w].transpose(1, 0, 2)  # [x, y, c]
    r, g, b, al = a[..., 0], a[..., 1], a[..., 2], a[..., 3]
    typ = np.full((w, h), LAND, np.uint8)
    water = (al < 20) | (b == 106)
    imp = ~water & (r == 0) & (g == 0) & (b == 0)
    typ[water] = WATER
    typ[imp] = IMPASSABLE
    mag = np.where(typ == LAND, (np.clip(b, 140, 200) - 140) / 2.0, 0.0)
    return Terrain(typ, mag)


def neighbor_mask(mask):
    """Tiles 4-adjacent to `mask` (not including mask itself)."""
    return ndimage.binary_dilation(mask, FOUR) & ~mask


def majority(t: Terrain, comp, sl):
    """majorityNeighborType: counts unique outside neighbours by type."""
    x0, x1 = max(sl[0].start - 1, 0), min(sl[0].stop + 1, t.typ.shape[0])
    y0, y1 = max(sl[1].start - 1, 0), min(sl[1].stop + 1, t.typ.shape[1])
    sub = comp[x0:x1, y0:y1]
    ring = neighbor_mask(sub)
    types = t.typ[x0:x1, y0:y1][ring]
    counts = [int((types == k).sum()) for k in (LAND, WATER, IMPASSABLE)]
    best, best_n = WATER, counts[WATER]
    if counts[IMPASSABLE] > best_n:
        best, best_n = IMPASSABLE, counts[IMPASSABLE]
    if counts[LAND] > best_n:
        best = LAND
    return best


def components(mask):
    """4-connected components, numbered in the Go scan order (x outer)."""
    labels, n = ndimage.label(mask, FOUR)
    return labels, n


def remove_small_islands(t: Terrain, min_size: int):
    labels, n = components(t.typ == LAND)
    if n == 0:
        return
    sizes = ndimage.sum_labels(np.ones_like(labels), labels, range(1, n + 1))
    objs = ndimage.find_objects(labels)
    for i in range(n):
        if sizes[i] >= min_size:
            continue
        sl = objs[i]
        comp_full = labels == (i + 1) if False else None
        x0, x1 = max(sl[0].start - 1, 0), min(sl[0].stop + 1, t.typ.shape[0])
        y0, y1 = max(sl[1].start - 1, 0), min(sl[1].stop + 1, t.typ.shape[1])
        comp = np.zeros(t.typ.shape, bool)
        comp[x0:x1, y0:y1] = labels[x0:x1, y0:y1] == (i + 1)
        rep = majority(t, comp, sl)
        t.typ[comp] = rep
        t.mag[comp] = 0


def process_shore(t: Terrain):
    land = t.typ == LAND
    water = t.typ == WATER
    near_water = ndimage.binary_dilation(water, FOUR) & ~water
    near_land = ndimage.binary_dilation(land, FOUR) & ~land
    t.shore = (land & near_water) | (water & near_land)
    return water & near_land


def process_dist_to_land(t: Terrain, start):
    water = t.typ == WATER
    visited = start.copy()
    t.mag[start] = 0
    frontier = start
    d = 0
    while frontier.any():
        d += 1
        nxt = ndimage.binary_dilation(frontier, FOUR) & water & ~visited
        t.mag[nxt] = d
        visited |= nxt
        frontier = nxt


def process_water(t: Terrain, remove_small: bool):
    t.ocean[:] = False
    labels, n = components(t.typ == WATER)
    if n == 0:
        return
    sizes = ndimage.sum_labels(np.ones_like(labels), labels, range(1, n + 1))
    # Go: swap sort by size, largest first
    order = list(range(n))
    for i in range(n - 1):
        for j in range(i + 1, n):
            if sizes[order[j]] > sizes[order[i]]:
                order[i], order[j] = order[j], order[i]
    t.ocean[labels == order[0] + 1] = True
    if remove_small:
        objs = ndimage.find_objects(labels)
        for k in order[1:]:
            if sizes[k] >= MIN_LAKE:
                continue
            comp = labels == k + 1
            rep = majority(t, comp, objs[k])
            t.typ[comp] = rep
            t.mag[comp] = 0
    start = process_shore(t)
    process_dist_to_land(t, start)


def set_impassable_neighbor_water_depth(t: Terrain):
    near_imp = ndimage.binary_dilation(t.typ == IMPASSABLE, FOUR)
    t.mag[(t.typ == WATER) & near_imp] = 20


def mini_map(t: Terrain) -> Terrain:
    w, h = t.typ.shape
    mw, mh = w // 2, h // 2
    # visiting order inside a 2x2 block: (0,0) (0,1) (1,0) (1,1)
    order = [(0, 0), (0, 1), (1, 0), (1, 1)]
    typs = [t.typ[dx : 2 * mw : 2, dy : 2 * mh : 2] for dx, dy in order]

    pick = np.full((mw, mh), 3, np.int8)  # index into order
    # water: first water wins
    for i in reversed(range(4)):
        pick[typs[i] == WATER] = i
    has_water = np.any([ty == WATER for ty in typs], axis=0)
    imp_pick = np.full((mw, mh), -1, np.int8)
    for i in reversed(range(4)):
        imp_pick[typs[i] == IMPASSABLE] = i
    use_imp = ~has_water & (imp_pick >= 0)
    pick[use_imp] = imp_pick[use_imp]
    rest = ~has_water & ~use_imp
    pick[rest] = 3  # last land wins

    out_typ = np.zeros((mw, mh), np.uint8)
    out_mag = np.zeros((mw, mh))
    out_shore = np.zeros((mw, mh), bool)
    out_ocean = np.zeros((mw, mh), bool)
    for i, (dx, dy) in enumerate(order):
        m = pick == i
        out_typ[m] = t.typ[dx : 2 * mw : 2, dy : 2 * mh : 2][m]
        out_mag[m] = t.mag[dx : 2 * mw : 2, dy : 2 * mh : 2][m]
        out_shore[m] = t.shore[dx : 2 * mw : 2, dy : 2 * mh : 2][m]
        out_ocean[m] = t.ocean[dx : 2 * mw : 2, dy : 2 * mh : 2][m]
    return Terrain(out_typ, out_mag, out_shore, out_ocean)


def pack(t: Terrain):
    land = t.typ == LAND
    imp = t.typ == IMPASSABLE
    b = np.zeros(t.typ.shape, np.uint8)
    b[land] |= 0x80
    b[t.shore] |= 0x40
    b[t.ocean] |= 0x20
    land_mag = np.minimum(np.ceil(t.mag), 31).astype(np.uint8)
    water_mag = np.minimum(np.ceil(t.mag / 2), 31).astype(np.uint8)
    b |= np.where(land, land_mag, water_mag)
    b[imp] = 0b10011111
    return b.T.tobytes(), int(land.sum())


def thumbnail(t: Terrain) -> Image.Image:
    w, h = t.typ.shape
    tw, th = max(1, math.floor(w * 0.5)), max(1, math.floor(h * 0.5))
    xs = np.minimum(np.arange(tw) * 2, w - 1)
    ys = np.minimum(np.arange(th) * 2, h - 1)
    typ = t.typ[np.ix_(xs, ys)]
    mag = t.mag[np.ix_(xs, ys)]
    shore = t.shore[np.ix_(xs, ys)]
    rgba = np.zeros((tw, th, 4), np.uint8)
    water = typ == WATER
    adj = 11 - np.minimum(mag / 2, 10) - 10
    rgba[water] = np.stack(
        [
            np.maximum(70 + adj, 0),
            np.maximum(132 + adj, 0),
            np.maximum(180 + adj, 0),
            np.zeros_like(adj),
        ],
        -1,
    )[water].astype(np.uint8)
    rgba[water & shore] = (100, 143, 255, 0)
    land = typ == LAND
    plains = land & ~shore & (mag < 10)
    high = land & ~shore & (mag >= 10) & (mag < 20)
    mount = land & ~shore & (mag >= 20)
    rgba[plains] = np.stack(
        [np.full_like(mag, 190), 220 - 2 * mag, np.full_like(mag, 138), np.full_like(mag, 255)],
        -1,
    )[plains].astype(np.uint8)
    rgba[high] = np.stack(
        [200 + 2 * mag, 183 + 2 * mag, 138 + 2 * mag, np.full_like(mag, 255)], -1
    )[high].astype(np.uint8)
    m = np.floor(230 + mag / 2)
    rgba[mount] = np.stack([m, m, m, np.full_like(mag, 255)], -1)[mount].astype(
        np.uint8
    )
    rgba[land & shore] = (204, 203, 158, 255)
    return Image.fromarray(rgba.transpose(1, 0, 2), "RGBA")


def generate(name: str):
    t = from_image(ROOT / "map-generator/assets/maps" / name / "image.png")
    remove_small_islands(t, MIN_ISLAND)
    process_water(t, True)
    set_impassable_neighbor_water_depth(t)

    t4 = mini_map(t)
    remove_small_islands(t4, MIN_ISLAND // 2)
    process_water(t4, False)
    set_impassable_neighbor_water_depth(t4)

    t16 = mini_map(t4)
    process_water(t16, False)
    set_impassable_neighbor_water_depth(t16)

    out = {}
    for key, tt in (("map", t), ("map4x", t4), ("map16x", t16)):
        data, land = pack(tt)
        out[key] = (data, tt.typ.shape[0], tt.typ.shape[1], land)
    return out, thumbnail(t4)


def main():
    name = sys.argv[1]
    check = "--check" in sys.argv
    out, thumb = generate(name)
    dst = ROOT / "resources/maps" / name
    files = {"map": "map.bin", "map4x": "map4x.bin", "map16x": "map16x.bin"}
    if check:
        ok = True
        for key, fn in files.items():
            old = (dst / fn).read_bytes()
            same = old == out[key][0]
            diff = sum(1 for a, b in zip(old, out[key][0]) if a != b) if not same else 0
            print(f"{fn}: {'identical' if same else f'DIFFERENT ({diff} bytes)'}")
            ok = ok and same
        sys.exit(0 if ok else 1)
    for key, fn in files.items():
        (dst / fn).write_bytes(out[key][0])
    thumb.save(dst / "thumbnail.webp", "WEBP", quality=45, method=4)
    manifest_path = dst / "manifest.json"
    text = manifest_path.read_text(encoding="utf-8")
    manifest = json.loads(text)
    for key in files:
        _, w, h, land = out[key]
        manifest[key] = {"height": h, "num_land_tiles": land, "width": w}
    manifest_path.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    for key in files:
        _, w, h, land = out[key]
        print(f"{key}: {w}x{h}, {land} land tiles")


if __name__ == "__main__":
    main()
