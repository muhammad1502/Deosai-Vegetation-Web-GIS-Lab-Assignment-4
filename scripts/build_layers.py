"""Turns the 10 m GeoTIFF parts exported by gee/ndvi_deosai.js into the web map layers.

Usage: python scripts/build_layers.py boundary.geojson part1.tif part2.tif part3.tif part4.tif
Needs rasterio, shapely, numpy and pillow. Writes to public/data/ and public/tiles/.
"""
import json
import sys
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.features import geometry_mask
from rasterio.merge import merge
from rasterio.transform import from_bounds
from rasterio.warp import reproject, transform_bounds, transform_geom
from shapely.geometry import box, mapping, shape

PUBLIC = Path(__file__).resolve().parent.parent / "public"
CLASSES = [(-1, 0.1, "Bare or water"), (0.1, 0.2, "Very sparse"), (0.2, 0.35, "Sparse"),
           (0.35, 0.5, "Moderate"), (0.5, 1.01, "Dense")]
RAMP = ["E3FDFD", "A6E3E9", "71C9CE", "2E8F96", "0E4A50"]
NODATA = -32768
CELL, HECTARE = 1000, 100
ZOOMS = range(8, 15)
WORLD = 20037508.342789244


def cover(value):
    return next(name for low, high, name in CLASSES if low <= value < high)


def colourise(grid):
    """Colours an NDVI array with the page's ramp; missing pixels become transparent."""
    stops = np.linspace(0, 0.7, len(RAMP))
    rgb = np.array([[int(c[i:i + 2], 16) for i in (0, 2, 4)] for c in RAMP])
    filled = np.nan_to_num(grid)
    bands = [np.interp(filled, stops, rgb[:, i]) for i in range(3)] + [np.where(np.isnan(grid), 0, 255)]
    return Image.fromarray(np.dstack(bands).astype("uint8"))


def warp(ndvi, transform, crs, bounds, width, height):
    out = np.full((height, width), np.nan, "f4")
    target = from_bounds(*bounds, width, height)
    finer = target.a < transform.a * 1.3
    reproject(ndvi, out, src_transform=transform, src_crs=crs, dst_transform=target, dst_crs="EPSG:3857",
              src_nodata=np.nan, dst_nodata=np.nan, resampling=Resampling.nearest if finer else Resampling.average,
              num_threads=4)
    return out


def write_tiles(ndvi, transform, crs, bounds):
    count = 0
    for z in ZOOMS:
        size = 2 * WORLD / 2 ** z
        x0, x1 = (int((bounds[i] + WORLD) // size) for i in (0, 2))
        y0, y1 = (int((WORLD - bounds[i]) // size) for i in (3, 1))
        area = (x0 * size - WORLD, WORLD - (y1 + 1) * size, (x1 + 1) * size - WORLD, WORLD - y0 * size)
        picture = colourise(warp(ndvi, transform, crs, area, (x1 - x0 + 1) * 256, (y1 - y0 + 1) * 256))
        for x in range(x0, x1 + 1):
            for y in range(y0, y1 + 1):
                left, top = (x - x0) * 256, (y - y0) * 256
                tile = picture.crop((left, top, left + 256, top + 256))
                path = PUBLIC / "tiles" / str(z) / str(x)
                path.mkdir(parents=True, exist_ok=True)
                tile.save(path / f"{y}.webp", quality=80, method=4)
                count += 1
    return count


def write_hectares(ndvi, elev, valid, transform):
    """Average NDVI (times 10,000) and elevation of every hectare, as two little-endian int16 blocks."""
    step = int(HECTARE / transform.a)
    west, north = np.floor(transform.c / HECTARE) * HECTARE, np.ceil(transform.f / HECTARE) * HECTARE
    left, top = round((transform.c - west) / transform.a), round((north - transform.f) / transform.a)
    cols, rows = -(-(left + ndvi.shape[1]) // step), -(-(top + ndvi.shape[0]) // step)

    def blocks(array):
        full = np.zeros((rows * step, cols * step), "f8")
        full[top:top + array.shape[0], left:left + array.shape[1]] = array
        return full.reshape(rows, step, cols, step).sum((1, 3))

    n = blocks(valid)
    ok = n >= step * step / 4
    with np.errstate(invalid="ignore", divide="ignore"):
        parts = [np.where(ok, np.round(blocks(np.where(valid, a, 0)) / n * k), NODATA).astype("<i2")
                 for a, k in ((ndvi, 10000), (elev, 1))]
    (PUBLIC / "data" / "hectares.i16").write_bytes(b"".join(p.tobytes() for p in parts))
    return {"west": int(west), "north": int(north), "cols": int(cols), "rows": int(rows), "count": int(ok.sum())}


def main(boundary, *tifs):
    wgs_park = json.load(open(boundary, encoding="utf8"))
    sources = [rasterio.open(t) for t in tifs]
    crs = sources[0].crs
    data, transform = merge(sources, nodata=NODATA)
    raw, elev = data
    park = shape(transform_geom("EPSG:4326", crs, wgs_park))
    valid = (raw != NODATA) & ~geometry_mask([mapping(park)], raw.shape, transform)
    ndvi = np.where(valid, raw / 10000, np.nan).astype("f4")
    px = transform.a ** 2 / 1e6

    # 1 km grid, clipped to the park. Slivers with almost no clear pixels are dropped.
    west, south, east, north = park.bounds
    x0, y1 = west // CELL * CELL, (north // CELL + 1) * CELL
    step = int(CELL / transform.a)
    features = []
    for row in range(int((y1 - south) // CELL) + 1):
        for col in range(int((east - x0) // CELL) + 1):
            x, y = x0 + col * CELL, y1 - row * CELL
            geom = box(x, y - CELL, x + CELL, y).intersection(park)
            c = round((x - transform.c) / transform.a)
            r = round((transform.f - y) / transform.a)
            window = np.s_[max(r, 0):max(r + step, 0), max(c, 0):max(c + step, 0)]
            ok = valid[window]
            if geom.area < 20000 or ok.sum() * px < 0.016:
                continue
            v, h = ndvi[window][ok], elev[window][ok]
            mean = round(float(v.mean()), 3)
            geometry = transform_geom(crs, "EPSG:4326", mapping(geom), precision=5)
            features.append({"type": "Feature", "geometry": geometry, "properties": {
                "cell_id": f"D{row + 1:02d}-{col + 1:02d}", "ndvi_mean": mean, "ndvi_max": round(float(v.max()), 3),
                "veg_pct": round(float((v >= 0.2).mean() * 100), 1), "cover": cover(mean),
                "elev_m": round(float(h.mean())), "area_km2": round(geom.area / 1e6, 3)}})
    write("deosai_vegetation_grid.geojson", {"type": "FeatureCollection", "features": features})
    simple = mapping(shape(wgs_park).simplify(0.0004))
    write("park_boundary.geojson", {"type": "FeatureCollection", "features": [
        {"type": "Feature", "geometry": simple, "properties": {"name": "Deosai National Park"}}]})

    values, heights = ndvi[valid].astype("f8"), elev[valid]
    bands = []
    for low in range(3600, 5000, 200):
        inside = (heights >= low) & (heights < low + 200)
        bands.append({"low": low, "high": low + 200, "km2": round(float(inside.sum() * px), 1),
                      "ndvi": round(float(values[inside].mean()), 3)})
    classes = [{"name": n, "km2": round(float(((values >= a) & (values < b)).sum() * px), 1),
                "pct": round(float(((values >= a) & (values < b)).mean() * 100), 1)} for a, b, n in CLASSES]
    bounds = transform_bounds("EPSG:4326", "EPSG:3857", *shape(wgs_park).bounds)
    summary = {
        "cells": len(features), "pixels": int(valid.sum()), "park_km2": round(park.area / 1e6),
        "mean": round(float(values.mean()), 3), "median": round(float(np.median(values)), 3),
        "vegetated_pct": round(float((values >= 0.2).mean() * 100), 1), "classes": classes, "bands": bands,
        "image_extent": [round(b, 1) for b in bounds], "hectares": write_hectares(ndvi, elev, valid, transform)}
    write("summary.json", summary)

    width = 1800
    height = round(width * (bounds[3] - bounds[1]) / (bounds[2] - bounds[0]))
    colourise(warp(ndvi, transform, crs, bounds, width, height)).save(PUBLIC / "data" / "ndvi_2026.webp", quality=86, method=6)
    print(json.dumps(summary), "tiles", write_tiles(ndvi, transform, crs, bounds))
    assert abs(sum(f["properties"]["area_km2"] for f in features) - park.area / 1e6) < 10


def write(name, data):
    (PUBLIC / "data" / name).write_text(json.dumps(data, separators=(",", ":")), encoding="utf8")


if __name__ == "__main__":
    main(*sys.argv[1:])
