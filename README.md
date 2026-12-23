# Deosai vegetation map: Lab Assignment 4

A one-page Web GIS that shows where vegetation grew in Deosai National Park in summer 2026, built for the Web GIS Application course.

- **Topic:** Vegetation Assessment in National Parks, Deosai National Park
- **Student:** Muhammad Abdullah (FA23-BRG-040)
- **Live application:** https://deosai-vegetation-web-gis.vercel.app
- **Stack:** Google Earth Engine, ArcGIS Online, ArcGIS Maps SDK for JavaScript 5.2, plain HTML, CSS and JavaScript, hosted on Vercel

## The four parts

| Part | Where |
| --- | --- |
| Build | 1,704 one-kilometre squares with NDVI, cover class and elevation, published as a hosted feature layer; NDVI tiles at 10 m; 159,266 hectare readings |
| Code | `public/`: basemaps, layer switches, legend, pop-ups, search, zoom and CSV download |
| Analyze | `gee/ndvi_deosai.js`: median Sentinel-2 NDVI, 10 July to 31 August 2026 |
| Reflect | The "Comparing the platforms" section of the page |

## Results

- The mean NDVI across the park (1,590 km²) was 0.26 and the median was 0.22.
- 55% of the park had an NDVI of 0.2 or higher.
- NDVI was highest between 4,000 and 4,200 m (0.37 on average) and fell to 0.07 between 4,600 and 4,800 m.

![NDVI of Deosai National Park in Google Earth Engine](docs/earth-engine-ndvi.png)

The class limits (0.1, 0.2, 0.35 and 0.5) were chosen for this project and have not been checked against field plots. The lowest class includes water and snow as well as bare ground.

## Limits, with evidence

| Limit | Evidence |
| --- | --- |
| A hosted layer that needs no key | A free public account cannot publish hosted layers ([ArcGIS Online FAQ](https://doc.esri.com/en/arcgis-online/latest/reference/faq.html)). A free Location Platform account can, but [does not allow public sharing](https://location.arcgis.com/help/layers-and-data-services/) and asks for an API key instead |
| No NDVI finer than 10 m | The Earth Engine script prints the native pixel size of bands B4 and B8: 10 and 10 |

## Where the map data comes from

1. **Hosted feature layer** `Deosai_Vegetation_Grid_2026`, published from an ArcGIS Location Platform account. The key in `public/app.js` is public on purpose: it can only query this layer, only from the live site, and it expires on 20 December 2027.
2. **Public GeoJSON item** in ArcGIS Online with the same data. It takes over if the hosted layer does not answer, for example when its free monthly quota is used up, and whenever the site runs on another address such as localhost.
3. **The copy in `public/data/`**, if ArcGIS Online does not answer either.

The line under the map says which one is in use.

## Rebuild the data

1. Run `gee/ndvi_deosai.js` in the Earth Engine Code Editor and download the four GeoTIFF parts and the PNG it prints, one at a time.
2. Run `python scripts/build_layers.py boundary.geojson part1.tif part2.tif part3.tif part4.tif`, where the boundary is the geometry of OpenStreetMap relation 17007574.

## Run locally

Node.js 20 or later:

```
npm run dev
```

Then open http://localhost:3000.

## Data

Contains modified Copernicus Sentinel data 2026 and Copernicus DEM GLO-30. Park boundary © OpenStreetMap contributors (ODbL). Place coordinates from Wikidata (CC0). Basemaps by Esri. Inter font under the SIL Open Font License.
