"""Turns the GeoTIFF exported by gee/ndvi_deosai.js into the web map layers.

Usage: python scripts/build_layers.py deosai_ndvi_2026.tif boundary.geojson
Needs rasterio, shapely, numpy and pillow. Writes to public/data/.
"""
import json
import sys
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.features import geometry_mask
from rasterio.transform import from_bounds
from rasterio.warp import reproject, transform_bounds, transform_geom
from shapely.geometry import box, mapping, shape

OUT = Path(__file__).resolve().parent.parent / "public" / "data"
CLASSES = [(-1, 0.1, "Bare or water"), (0.1, 0.2, "Very sparse"), (0.2, 0.35, "Sparse"),
           (0.35, 0.5, "Moderate"), (0.5, 1.01, "Dense")]
RAMP = ["E3FDFD", "A6E3E9", "71C9CE", "2E8F96", "0E4A50"]
CELL = 1000


def cover(value):
    return next(name for low, high, name in CLASSES if low <= value < high)


def main(tif, boundary):
    wgs_park = json.load(open(boundary, encoding="utf8"))
    with rasterio.open(tif) as src:
        ndvi, elev = src.read()
        transform, crs = src.transform, src.crs
    park = shape(transform_geom("EPSG:4326", crs, wgs_park))
    valid = np.isfinite(ndvi) & (ndvi != 0) & ~geometry_mask([mapping(park)], ndvi.shape, transform)
    px = transform.a ** 2 / 1e6

    # 1 km grid, clipped to the park. Slivers without a clear pixel are dropped.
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
            if geom.area < 20000 or ok.sum() < 10:
                continue
            v, z = ndvi[window][ok], elev[window][ok]
            mean = round(float(v.mean()), 3)
            geometry = transform_geom(crs, "EPSG:4326", mapping(geom), precision=5)
            features.append({"type": "Feature", "geometry": geometry, "properties": {
                "cell_id": f"D{row + 1:02d}-{col + 1:02d}", "ndvi_mean": mean, "ndvi_max": round(float(v.max()), 3),
                "veg_pct": round(float((v >= 0.2).mean() * 100), 1), "cover": cover(mean),
                "elev_m": round(float(z.mean())), "area_km2": round(geom.area / 1e6, 3)}})
    write("deosai_vegetation_grid.geojson", {"type": "FeatureCollection", "features": features})
    simple = mapping(shape(wgs_park).simplify(0.0004))
    write("park_boundary.geojson", {"type": "FeatureCollection", "features": [
        {"type": "Feature", "geometry": simple, "properties": {"name": "Deosai National Park"}}]})

    values, heights = ndvi[valid], elev[valid]
    bands = []
    for low in range(3600, 5000, 200):
        inside = (heights >= low) & (heights < low + 200)
        bands.append({"low": low, "high": low + 200, "km2": round(float(inside.sum() * px), 1),
                      "ndvi": round(float(values[inside].mean()), 3)})
    summary = {
        "cells": len(features), "park_km2": round(park.area / 1e6), "mean": round(float(values.mean()), 3),
        "median": round(float(np.median(values)), 3), "vegetated_pct": round(float((values >= 0.2).mean() * 100), 1),
        "classes": [{"name": n, "km2": round(float(((values >= a) & (values < b)).sum() * px), 1),
                     "pct": round(float(((values >= a) & (values < b)).mean() * 100), 1)} for a, b, n in CLASSES],
        "bands": bands}

    # NDVI picture in Web Mercator, coloured with the same ramp as the grid.
    bounds = transform_bounds("EPSG:4326", "EPSG:3857", *shape(wgs_park).bounds)
    width = 1800
    height = round(width * (bounds[3] - bounds[1]) / (bounds[2] - bounds[0]))
    grid = np.full((height, width), np.nan, "f4")
    target = from_bounds(*bounds, width, height)
    reproject(np.where(valid, ndvi, np.nan).astype("f4"), grid, src_transform=transform, src_crs=crs,
              dst_transform=target, dst_crs="EPSG:3857", src_nodata=np.nan, dst_nodata=np.nan,
              resampling=Resampling.bilinear)
    stops = np.linspace(0, 0.7, len(RAMP))
    rgb = np.array([[int(c[i:i + 2], 16) for i in (0, 2, 4)] for c in RAMP])
    filled = np.nan_to_num(grid)
    rgba = np.dstack([np.interp(filled, stops, rgb[:, i]) for i in range(3)] + [np.where(np.isnan(grid), 0, 255)])
    Image.fromarray(rgba.astype("uint8")).save(OUT / "ndvi_2026.webp", quality=86, method=6)
    summary["image_extent"] = [round(b, 1) for b in bounds]
    write("summary.json", summary)
    print(json.dumps(summary, indent=1))
    assert abs(sum(f["properties"]["area_km2"] for f in features) - park.area / 1e6) < 10


def write(name, data):
    (OUT / name).write_text(json.dumps(data, separators=(",", ":")), encoding="utf8")


if __name__ == "__main__":
    main(*sys.argv[1:3])
