# Deosai vegetation map: Lab Assignment 4

A one-page Web GIS that shows where vegetation grew in Deosai National Park in summer 2026, built for the Web GIS Application course.

- **Topic:** Vegetation Assessment in National Parks, Deosai National Park
- **Student:** Muhammad Abdullah (FA23-BRG-040)
- **Live application:** https://deosai-vegetation-web-gis.vercel.app
- **Stack:** Google Earth Engine, ArcGIS Online, ArcGIS Maps SDK for JavaScript 5.2, plain HTML, CSS and JavaScript, hosted on Vercel

## The four parts

| Part | Where |
| --- | --- |
| Build | 1,706 one-kilometre squares with NDVI, cover class and elevation, shared publicly in ArcGIS Online |
| Code | `public/`: basemaps, layer switches, legend, pop-ups, search, zoom and CSV download |
| Analyze | `gee/ndvi_deosai.js`: median Sentinel-2 NDVI, 10 July to 31 August 2026 |
| Reflect | The "Comparing the platforms" section of the page |

## Results

- The mean NDVI across the park (1,590 km²) was 0.26 and the median was 0.23.
- 57% of the park had an NDVI of 0.2 or higher.
- NDVI was highest between 4,000 and 4,200 m (0.37 on average) and fell to 0.07 between 4,600 and 4,800 m.

![NDVI of Deosai National Park in Google Earth Engine](docs/earth-engine-ndvi.png)

The class limits (0.1, 0.2, 0.35 and 0.5) were chosen for this project and have not been checked against field plots. The lowest class includes water and snow as well as bare ground.

## Hosted feature layer

ArcGIS public accounts [cannot publish hosted feature layers](https://support.esri.com/en-us/knowledge-base/faq-can-a-user-with-a-public-account-publish-hosted-fea-000012093), so the map reads the GeoJSON item shared in ArcGIS Online. To use a hosted layer, publish `public/data/deosai_vegetation_grid.geojson` from an organizational account, share it with everyone, and put its `/FeatureServer/0` address in `HOSTED_LAYER` at the top of `public/app.js`.

If ArcGIS Online does not answer, the page falls back to the copy in `public/data/` and says so under the map.

## Rebuild the data

1. Run `gee/ndvi_deosai.js` in the Earth Engine Code Editor and download the GeoTIFF and PNG it prints.
2. Run `python scripts/build_layers.py deosai_ndvi_2026.tif boundary.geojson`, where the boundary is the geometry of OpenStreetMap relation 17007574.

## Run locally

Node.js 20 or later:

```
npm run dev
```

Then open http://localhost:3000.

## Data

Contains modified Copernicus Sentinel data 2026 and Copernicus DEM GLO-30. Park boundary © OpenStreetMap contributors (ODbL). Place coordinates from Wikidata (CC0). Basemaps by Esri. Inter font under the SIL Open Font License.
