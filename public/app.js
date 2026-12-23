// Where the grid comes from, in the order they are tried: the hosted feature layer,
// then the same data as a public GeoJSON item, then the copy in this site.
const HOSTED_LAYER = "https://services1.arcgis.com/EKNbkIb3eUUyvOtm/arcgis/rest/services/Deosai_Vegetation_Grid_2026/FeatureServer/0";
// Meant to be public: this key can only query that one layer, and only from the live site's address.
const HOSTED_KEY = "AAPTa998yHUNnM03OKXKGvoGmaA..dxVJgSkZyCVmcz-7cXM2O62RKnDlyePI6aujU7Uj5Xjx3E11FrrjWxt22qV7PuTtyx9LsU8FXASr4xtJa1oHOqJebXFSnmHXZOxrGamikksmhyqFFtwAKzmU1Sv3a79mJUz1HrTVYr7kxdEAoBVc98wx6AaLoe3Jg35E5kRGcjJqed22GwjXzPz1Czw3PaWaOAd2RiI-iVXQQHBYCfd4TJIuvkvjgdr8IQ..AT1_RbayKifg";
const SOURCES = [
  { type: "FeatureLayer", url: HOSTED_LAYER, apiKey: HOSTED_KEY, note: "live from the hosted feature layer" },
  { type: "GeoJSONLayer", url: "https://www.arcgis.com/sharing/rest/content/items/e2bef9d07c0a425aab473ebd2f920487/data", note: "live from ArcGIS Online" },
  { type: "GeoJSONLayer", url: "/data/deosai_vegetation_grid.geojson", note: "from a saved copy, because ArcGIS Online did not answer" }
];
const SAVED_KEY = "deosai-saved";

const RAMP = ["#e3fdfd", "#a6e3e9", "#71c9ce", "#2e8f96", "#0e4a50"];
const MODES = {
  ndvi: { field: "ndvi_mean", breaks: [-1, 0.1, 0.2, 0.35, 0.5, 1], labels: ["Bare or water, below 0.1", "Very sparse, 0.1 to 0.2", "Sparse, 0.2 to 0.35", "Moderate, 0.35 to 0.5", "Dense, 0.5 and above"] },
  cover: { field: "veg_pct", breaks: [0, 20, 40, 60, 80, 100.1], labels: ["Under 20% of the square", "20 to 40%", "40 to 60%", "60 to 80%", "80% and above"] },
  elevation: { field: "elev_m", breaks: [3000, 3900, 4100, 4300, 4600, 6000], labels: ["Below 3,900 m", "3,900 to 4,100 m", "4,100 to 4,300 m", "4,300 to 4,600 m", "4,600 m and above"] }
};

const root = document.documentElement;
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const isDark = () => root.dataset.theme === "dark";

let view, map, grid, savedLayer, sdk;
let basemapChoice = "canvas";
let selected = null;
const layers = {};

// Zoomed in, the squares fade away and the 10 m picture under them takes over.
const GRID_FADE = [{ scale: 160000, value: "opacity(100%)" }, { scale: 70000, value: "opacity(0%)" }];

/* Theme */

function setTheme(next) {
  root.dataset.theme = next;
  root.style.backgroundColor = next === "dark" ? "#061c1f" : "#ffffff";
  $('meta[name="theme-color"]').content = next === "dark" ? "#0b2a2e" : "#ffffff";
  syncTheme();
  if (map) map.basemap = basemapId();
}

function syncTheme() {
  $(".theme-toggle").setAttribute("aria-label", isDark() ? "Switch to light mode" : "Switch to dark mode");
  document.body.classList.toggle("calcite-mode-dark", isDark());
  const sheet = $("#esri-theme");
  const href = sheet.href.replace(/light|dark/, isDark() ? "dark" : "light");
  if (sheet.href !== href) sheet.href = href;
}

$(".theme-toggle").addEventListener("click", () => {
  const next = isDark() ? "light" : "dark";
  try { localStorage.setItem("theme-mode", next); } catch {}
  // A slow device can skip the fade; the theme still changes.
  if (document.startViewTransition) document.startViewTransition(() => setTheme(next)).ready.catch(() => {});
  else setTheme(next);
});
syncTheme();

/* Map */

const basemapId = () => (basemapChoice === "canvas" ? (isDark() ? "dark-gray-vector" : "gray-vector") : basemapChoice);

function renderer(mode) {
  const { field, breaks, labels } = MODES[mode];
  return {
    type: "class-breaks",
    field,
    classBreakInfos: RAMP.map((color, i) => ({
      minValue: breaks[i], maxValue: breaks[i + 1], label: labels[i],
      symbol: { type: "simple-fill", color, outline: { color: [14, 74, 80, 0.22], width: 0.5 } }
    }))
  };
}

function drawLegend(mode) {
  $("#legend").replaceChildren(...MODES[mode].labels.map((label, i) => {
    const li = document.createElement("li");
    const swatch = document.createElement("span");
    swatch.className = `swatch c${i}`;
    li.append(swatch, label);
    return li;
  }));
}

const gridOptions = () => ({
  title: "Deosai vegetation grid",
  outFields: ["*"],
  opacity: 0.88,
  // The hosted layer is set to hide when the whole park is in view.
  minScale: 0,
  maxScale: 0,
  renderer: renderer("ndvi"),
  popupTemplate: {
    title: "Square {cell_id}",
    content: [{
      type: "fields",
      fieldInfos: [
        { fieldName: "cover", label: "Cover class" },
        { fieldName: "ndvi_mean", label: "Average NDVI", format: { places: 2 } },
        { fieldName: "ndvi_max", label: "Highest NDVI", format: { places: 2 } },
        { fieldName: "veg_pct", label: "Area with NDVI 0.2 or more (%)", format: { places: 0 } },
        { fieldName: "elev_m", label: "Average elevation (m)", format: { places: 0, digitSeparator: true } },
        { fieldName: "area_km2", label: "Area inside the park (km²)", format: { places: 2 } }
      ]
    }]
  }
});

async function loadGrid() {
  for (const { type, url, apiKey, note } of SOURCES) {
    const layer = new sdk[type]({ url, ...(apiKey && { apiKey }), copyright: "Copernicus Sentinel data 2026", ...gridOptions() });
    try {
      await layer.load();
      // The layer can load yet refuse queries, for example once its monthly quota is used up.
      await layer.queryFeatureCount();
      return { layer, note };
    } catch (err) {
      console.warn(`${url} did not load.`, err);
    }
  }
  throw new Error("No source for the vegetation grid answered");
}

async function initMap() {
  const names = ["Map", "views/MapView", "layers/FeatureLayer", "layers/GeoJSONLayer", "layers/WebTileLayer", "layers/GraphicsLayer",
    "layers/support/TileInfo", "geometry/operators/projectOperator", "geometry/SpatialReference", "geometry/Extent", "Graphic", "core/reactiveUtils"];
  const [EsriMap, MapView, FeatureLayer, GeoJSONLayer, WebTileLayer, GraphicsLayer, TileInfo, projectOperator, SpatialReference, Extent, Graphic, reactiveUtils] =
    await $arcgis.import(names.map((n) => `@arcgis/core/${n}.js`));
  sdk = { FeatureLayer, GeoJSONLayer, Graphic, projectOperator, utm: new SpatialReference({ wkid: 32643 }) };

  const [summary, places, loaded] = await Promise.all([
    fetch("/data/summary.json").then((r) => r.json()),
    fetch("/data/places.json").then((r) => r.json()),
    loadGrid()
  ]);
  const [xmin, ymin, xmax, ymax] = summary.image_extent;
  const extent = new Extent({ xmin, ymin, xmax, ymax, spatialReference: { wkid: 3857 } });
  grid = loaded.layer;

  layers.grid = grid;
  layers.image = new WebTileLayer({
    title: "NDVI picture", urlTemplate: `${location.origin}/tiles/{level}/{col}/{row}.webp`,
    copyright: "Copernicus Sentinel data 2026", fullExtent: extent, tileInfo: TileInfo.create({ size: 256, numLODs: 15 })
  });
  grid.effect = GRID_FADE;
  loadHectares(summary.hectares);
  layers.boundary = new GeoJSONLayer({
    url: "/data/park_boundary.geojson", title: "Park boundary", copyright: "© OpenStreetMap contributors", popupEnabled: false,
    renderer: { type: "simple", symbol: { type: "simple-fill", color: [0, 0, 0, 0], outline: { color: "#0f6f77", width: 2 } } }
  });
  savedLayer = new GraphicsLayer({ title: "Saved squares", listMode: "hide" });
  layers.places = new GraphicsLayer({
    title: "Places",
    graphics: places.flatMap((p) => {
      const geometry = { type: "point", longitude: p.lon, latitude: p.lat };
      return [
        new Graphic({ geometry, symbol: { type: "simple-marker", size: 8, color: "#ffffff", outline: { color: "#0b3034", width: 2 } } }),
        new Graphic({ geometry, symbol: { type: "text", text: p.name, color: "#0b3034", haloColor: "#ffffff", haloSize: 1.5, yoffset: 9, font: { size: 10, weight: "bold", family: "Arial" } } })
      ];
    })
  });

  map = new EsriMap({ basemap: basemapId(), layers: [layers.image, grid, layers.boundary, savedLayer, layers.places] });
  view = new MapView({
    container: "map-canvas", map, extent: extent.clone().expand(1.06),
    constraints: { minZoom: 8, maxZoom: 17, snapToZoom: false, rotationEnabled: false },
    // The wheel and one finger scroll the page until the visitor clicks into the map.
    navigation: { mouseWheelZoomEnabled: false, browserTouchPanEnabled: false },
    ui: { components: [] },
    popupEnabled: false
  });
  view.on("click", async (event) => {
    view.navigation.mouseWheelZoomEnabled = true;
    const hit = await view.hitTest(event, { include: grid });
    if (hit.results.length) openCell(hit.results[0].graphic, event.mapPoint);
    else view.closePopup();
  });
  reactiveUtils.watch(() => Boolean(view.popup?.visible), (open) => $("#map-card").classList.toggle("has-popup", open));
  $("#map-card").addEventListener("pointerleave", () => { view.navigation.mouseWheelZoomEnabled = false; });

  const zoomBy = (step) => view.goTo({ zoom: view.zoom + step }, { animate: !reducedMotion.matches });
  $("#zoom-in").addEventListener("click", () => zoomBy(1));
  $("#zoom-out").addEventListener("click", () => zoomBy(-1));
  $("#zoom-home").addEventListener("click", () => view.goTo(extent.clone().expand(1.06), { animate: !reducedMotion.matches }));

  await view.when();
  const layerView = await view.whenLayerView(grid);
  await reactiveUtils.whenOnce(() => !layerView.updating);

  const count = await grid.queryFeatureCount();
  $("#status-text").textContent = `${count.toLocaleString("en")} squares, ${loaded.note}.`;
  $("#download").disabled = false;
  setupSearch(places);
  await drawSaved();
}

function selectCell(graphic) {
  selected = graphic.attributes;
  $(".selected-empty").hidden = true;
  $(".selected-body").hidden = false;
  $("#selected-title").textContent = `${selected.cell_id}, ${selected.cover.toLowerCase()}`;
  $("#selected-meta").textContent = `NDVI ${selected.ndvi_mean.toFixed(2)} at ${selected.elev_m.toLocaleString("en")} m`;
  syncHeart();
}

// One average for every hectare of the park: 100 for each square on the map.
let hectares;
async function loadHectares(info) {
  try {
    const [response] = await Promise.all([fetch("/data/hectares.i16"), sdk.projectOperator.projectLoad()]);
    if (!response.ok) throw new Error(`hectares.i16 answered ${response.status}`);
    const values = new DataView(await response.arrayBuffer());
    // Download managers can swallow a data file and hand the page an empty one.
    if (values.byteLength !== info.rows * info.cols * 4) throw new Error("hectares.i16 arrived incomplete");
    hectares = { ...info, view: values };
  } catch (err) {
    console.warn("Hectare values did not load.", err);
  }
}
function readHectare(point) {
  if (!hectares) return null;
  const { x, y } = sdk.projectOperator.projectExecute(point, sdk.utm);
  const col = Math.floor((x - hectares.west) / 100);
  const row = Math.floor((hectares.north - y) / 100);
  if (col < 0 || row < 0 || col >= hectares.cols || row >= hectares.rows) return null;
  const at = (block) => hectares.view.getInt16(((block * hectares.rows + row) * hectares.cols + col) * 2, true);
  return at(0) === -32768 ? null : { ndvi: at(0) / 10000, elevation: at(1) };
}

function openCell(graphic, location) {
  selectCell(graphic);
  const hectare = readHectare(location);
  $("#selected-hectare").textContent = hectare
    ? `This hectare: NDVI ${hectare.ndvi.toFixed(2)} at ${hectare.elevation.toLocaleString("en")} m`
    : "No clear reading for this hectare";
  // On a phone the pop-up sits along the bottom edge, where it cannot be cut off.
  view.openPopup({
    features: [graphic], location, dockEnabled: view.width < 600,
    dockOptions: { buttonEnabled: false, breakpoint: false, position: "bottom-center" }
  });
}

async function showCell(id) {
  const { features } = await grid.queryFeatures({ where: `cell_id = '${id.replace(/[^\w-]/g, "")}'`, outFields: ["*"], returnGeometry: true });
  if (!features.length) return;
  await view.goTo({ target: features[0], zoom: 13 }, { animate: !reducedMotion.matches }).catch(() => {});
  openCell(features[0], features[0].geometry.centroid);
}

/* Segmented control: the pill glides to the choice that was tapped */

function radioGroup(group, onPick) {
  const radios = [...group.querySelectorAll('[role="radio"]')];
  const pick = (i) => {
    radios.forEach((r, j) => { r.setAttribute("aria-checked", i === j); r.tabIndex = i === j ? 0 : -1; });
    group.style.setProperty("--index", i);
    onPick(radios[i]);
  };
  radios.forEach((r, i) => {
    r.addEventListener("click", () => pick(i));
    r.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const next = (i + step + radios.length) % radios.length;
      pick(next);
      radios[next].focus();
    });
  });
}
radioGroup($(".segment"), (radio) => {
  drawLegend(radio.dataset.mode);
  if (grid) grid.renderer = renderer(radio.dataset.mode);
});
drawLegend("ndvi");

/* Layer switches */

$$(".switch").forEach((button) => button.addEventListener("click", () => {
  const on = button.getAttribute("aria-checked") !== "true";
  button.setAttribute("aria-checked", on);
  button.classList.add("has-moved");
  if (layers[button.dataset.layer]) layers[button.dataset.layer].visible = on;
  if (button.dataset.layer === "image" && grid) grid.effect = on ? GRID_FADE : null;
}));

/* Basemap menu: grows out of the button that opened it */

const menuButton = $("#basemap-button");
const menu = $("#basemap-menu");
const menuItems = [...menu.children];
function toggleMenu(open, refocus = true) {
  menu.classList.toggle("is-open", open);
  menu.inert = !open;
  menuButton.setAttribute("aria-expanded", open);
  if (open) (menuItems.find((i) => i.getAttribute("aria-checked") === "true") || menuItems[0]).focus();
  else if (refocus) menuButton.focus();
}
menuButton.addEventListener("click", () => toggleMenu(!menu.classList.contains("is-open")));
menu.addEventListener("click", (e) => {
  const item = e.target.closest("button");
  if (!item) return;
  menuItems.forEach((i) => i.setAttribute("aria-checked", i === item));
  basemapChoice = item.dataset.basemap;
  if (map) map.basemap = basemapId();
  toggleMenu(false);
});
menu.addEventListener("keydown", (e) => {
  const i = menuItems.indexOf(document.activeElement);
  const target = { ArrowDown: (i + 1) % menuItems.length, ArrowUp: (i - 1 + menuItems.length) % menuItems.length, Home: 0, End: menuItems.length - 1 }[e.key];
  if (target !== undefined) { e.preventDefault(); menuItems[target].focus(); }
  if (e.key === "Escape") toggleMenu(false);
  if (e.key === "Tab") toggleMenu(false, false);
});

/* Search: the round button opens into a field */

const search = $("#search");
const searchInput = $("#search-input");
const searchList = $("#search-list");
let options = [];
let active = -1;
function toggleSearch(open) {
  search.classList.toggle("is-open", open);
  $("#search-field").inert = !open;
  $("#search-toggle").setAttribute("aria-expanded", open);
  $("#search-toggle").inert = open;
  if (open) searchInput.focus();
  else { searchInput.value = ""; showOptions([]); $("#search-toggle").focus(); }
}
function setActive(i) {
  active = i;
  [...searchList.children].forEach((li, j) => li.setAttribute("aria-selected", j === i));
  if (i >= 0) searchInput.setAttribute("aria-activedescendant", `option-${i}`);
  else searchInput.removeAttribute("aria-activedescendant");
}
function showOptions(found, empty) {
  options = found;
  searchList.replaceChildren(...found.map((o, i) => {
    const li = document.createElement("li");
    li.id = `option-${i}`;
    li.setAttribute("role", "option");
    const note = document.createElement("span");
    note.textContent = o.note;
    li.append(o.label, note);
    li.addEventListener("pointerdown", (e) => { e.preventDefault(); choose(o); });
    return li;
  }));
  if (empty) {
    const li = document.createElement("li");
    li.setAttribute("role", "option");
    li.setAttribute("aria-disabled", "true");
    li.textContent = empty;
    searchList.append(li);
  }
  searchList.hidden = !searchList.children.length;
  searchInput.setAttribute("aria-expanded", !searchList.hidden);
  setActive(found.length && searchInput.value ? 0 : -1);
}
function choose(option) {
  toggleSearch(false);
  option.go();
}
function setupSearch(places) {
  const placeOptions = places.map((p) => ({ label: p.name, note: p.kind, go: () => view.goTo({ center: [p.lon, p.lat], zoom: 13 }, { animate: !reducedMotion.matches }).catch(() => {}) }));
  let cells = [];
  grid.queryFeatures({ where: "1=1", outFields: ["cell_id", "cover"], returnGeometry: false }).then(({ features }) => {
    cells = features.map(({ attributes: a }) => ({ label: a.cell_id, note: a.cover, go: () => showCell(a.cell_id) }));
  });
  const update = () => {
    const q = searchInput.value.trim().toLowerCase();
    if (!q) return showOptions(placeOptions);
    const found = [...placeOptions, ...cells].filter((o) => o.label.toLowerCase().includes(q)).slice(0, 6);
    showOptions(found, found.length ? "" : "No place or square matches");
  };
  searchInput.addEventListener("input", update);
  searchInput.addEventListener("focus", update);
}
$("#search-toggle").addEventListener("click", () => toggleSearch(true));
$("#search-close").addEventListener("click", () => toggleSearch(false));
searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape") toggleSearch(false);
  // Focus moves to the round button, which would take the same key press as a click.
  if (e.key === "Enter") e.preventDefault();
  if (e.key === "Enter" && options[active]) choose(options[active]);
  if ((e.key === "ArrowDown" || e.key === "ArrowUp") && options.length) {
    e.preventDefault();
    setActive((active + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
  }
});
document.addEventListener("pointerdown", (e) => {
  if (menu.classList.contains("is-open") && !e.target.closest(".menu-anchor")) toggleMenu(false, false);
  if (search.classList.contains("is-open") && !e.target.closest("#search")) toggleSearch(false);
});

/* Saved squares: the heart fills like liquid, clearing needs a hold */

const readSaved = () => {
  try {
    const ids = JSON.parse(localStorage.getItem(SAVED_KEY));
    return Array.isArray(ids) ? ids.filter((id) => /^D\d\d-\d\d$/.test(id)) : [];
  } catch { return []; }
};
let saved = readSaved();

function syncHeart() {
  $("#heart").setAttribute("aria-pressed", Boolean(selected && saved.includes(selected.cell_id)));
}
async function drawSaved() {
  $("#saved").hidden = !saved.length;
  $("#saved-list").replaceChildren(...saved.map((id) => {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = id;
    button.addEventListener("click", () => showCell(id));
    li.append(button);
    return li;
  }));
  syncHeart();
  if (!savedLayer) return;
  const features = saved.length
    ? (await grid.queryFeatures({ where: `cell_id IN (${saved.map((id) => `'${id}'`).join(",")})`, outFields: ["cell_id"], returnGeometry: true })).features
    : [];
  savedLayer.removeAll();
  savedLayer.addMany(features.map((f) => new sdk.Graphic({
    geometry: f.geometry, symbol: { type: "simple-fill", color: [0, 0, 0, 0], outline: { color: "#0b3034", width: 3 } }
  })));
}
function setSaved(next) {
  saved = next;
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(saved)); } catch {}
  drawSaved();
}
$("#heart").addEventListener("click", () => {
  const id = selected.cell_id;
  setSaved(saved.includes(id) ? saved.filter((s) => s !== id) : [...saved, id]);
});

function holdToConfirm(button, onConfirm) {
  const HOLD_MS = 1000;
  let timer = 0;
  const start = () => {
    if (timer) return;
    button.classList.add("is-holding");
    timer = setTimeout(() => { stop(); onConfirm(); }, HOLD_MS);
  };
  const stop = () => {
    clearTimeout(timer);
    timer = 0;
    button.classList.remove("is-holding");
  };
  button.addEventListener("pointerdown", (e) => { if (e.button === 0) start(); });
  for (const type of ["pointerup", "pointerleave", "pointercancel", "blur", "keyup"]) button.addEventListener(type, stop);
  button.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    start();
  });
  button.addEventListener("contextmenu", (e) => e.preventDefault());
  // Screen readers send a click with no pointer or key behind it, and cannot hold.
  button.addEventListener("click", (e) => { if (e.detail === 0 && e.pointerType !== "touch") onConfirm(); });
}
holdToConfirm($("#clear-saved"), () => {
  setSaved([]);
  $(".selected-body").hidden ? $("#zoom-home").focus() : $("#heart").focus();
});
drawSaved();

/* Download: the button becomes its own progress bar */

const download = $("#download");
download.addEventListener("click", async () => {
  if (download.classList.contains("is-busy")) return;
  const label = $("#download-label");
  const fields = ["cell_id", "ndvi_mean", "ndvi_max", "veg_pct", "cover", "elev_m", "area_km2"];
  const PAGE = 200;
  const rows = [];
  download.classList.add("is-busy");
  try {
    const total = await grid.queryFeatureCount();
    while (rows.length < total) {
      const { features } = await grid.queryFeatures({ where: "1=1", outFields: fields, returnGeometry: false, orderByFields: ["cell_id"], start: rows.length, num: PAGE });
      if (!features.length) throw new Error("The layer stopped early");
      rows.push(...features.map((f) => fields.map((k) => {
        // The hosted layer stores 32-bit decimals, which would print as 0.25600001.
        const value = f.attributes[k];
        return typeof value === "number" ? Number(value.toFixed(3)) : value;
      }).join(",")));
      download.style.setProperty("--progress", rows.length / total);
      label.textContent = `${Math.round((rows.length / total) * 100)}%`;
      await new Promise(requestAnimationFrame);
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([[fields.join(","), ...rows].join("\n")], { type: "text/csv" }));
    link.download = "deosai_vegetation_grid.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    label.textContent = "Downloaded";
  } catch (err) {
    console.error(err);
    label.textContent = "Failed, try again";
  }
  setTimeout(() => {
    download.classList.remove("is-busy");
    download.style.setProperty("--progress", 0);
    label.textContent = "Download CSV";
  }, 1800);
});

/* Comparison slider: the handle leans with the speed of the drag */

const compare = $("#compare");
const range = $("#compare-range");
let tilt = 0, lastValue = 50, lastTime = 0, tiltFrame = 0;
function relax() {
  tilt *= 0.86;
  if (Math.abs(tilt) < 0.1) { tilt = 0; tiltFrame = 0; } else tiltFrame = requestAnimationFrame(relax);
  compare.style.setProperty("--tilt", `${tilt.toFixed(2)}deg`);
}
range.addEventListener("input", () => {
  const value = Number(range.value);
  const now = performance.now();
  compare.style.setProperty("--split", value);
  range.setAttribute("aria-valuetext", `${Math.round(value)} percent NDVI`);
  if (!reducedMotion.matches) {
    const speed = (value - lastValue) / Math.max(8, now - lastTime);
    tilt = clamp(tilt * 0.6 + speed * 60, -24, 24);
    if (!tiltFrame) tiltFrame = requestAnimationFrame(relax);
  }
  lastValue = value;
  lastTime = now;
});
range.step = "any";
for (const [type, on] of [["pointerdown", true], ["pointerup", false], ["pointercancel", false]]) {
  range.addEventListener(type, () => compare.classList.toggle("is-dragging", on));
}
range.addEventListener("keydown", (e) => {
  const step = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[e.key];
  if (!step) return;
  e.preventDefault();
  range.value = clamp(Number(range.value) + step, 0, 100);
  range.dispatchEvent(new Event("input"));
});

/* Magnetic button */

if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
  $$("[data-magnetic]").forEach((button) => {
    const REACH = 56;
    window.addEventListener("pointermove", (e) => {
      if (reducedMotion.matches) return;
      const box = button.getBoundingClientRect();
      const pull = button.classList.contains("is-pulled");
      const dx = e.clientX - (box.left + box.width / 2);
      const dy = e.clientY - (box.top + box.height / 2);
      const near = Math.abs(dx) < box.width / 2 + REACH && Math.abs(dy) < box.height / 2 + REACH;
      if (!near && !pull) return;
      button.classList.toggle("is-pulled", near);
      button.style.translate = near ? `${clamp(dx * 0.14, -12, 12)}px ${clamp(dy * 0.24, -10, 10)}px` : "";
    }, { passive: true });
  });
}

/* Page: brand link, current section and scroll effects */

$("#brand-link").addEventListener("click", (e) => {
  e.preventDefault();
  window.scrollTo({ top: 0, behavior: reducedMotion.matches ? "auto" : "smooth" });
  history.replaceState(null, "", location.pathname);
  $("#main").focus({ preventScroll: true });
});

const navLinks = $$(".globalnav-link");
const chips = $$(".section-chip");
const indicator = $(".globalnav-indicator");
let currentSection;
function updateCurrentSection() {
  const line = window.innerHeight * 0.35;
  const current = navLinks.map((a) => a.hash).filter((id) => $(id).getBoundingClientRect().top <= line).pop();
  if (current === currentSection) return;
  currentSection = current;
  for (const a of [...navLinks, ...chips]) {
    const on = a.hash === current;
    a.classList.toggle("is-current", on);
    if (on) a.setAttribute("aria-current", "location"); else a.removeAttribute("aria-current");
  }
  const link = navLinks.find((a) => a.hash === current);
  indicator.style.opacity = link ? "1" : "0";
  if (link) {
    indicator.style.width = `${link.offsetWidth - 16}px`;
    indicator.style.transform = `translateX(${link.offsetLeft + 8}px)`;
  }
  const chip = chips.find((a) => a.hash === current);
  if (chip) chip.parentElement.scrollTo({ left: chip.offsetLeft - 24 });
}

$$(".about-copy p").forEach((p) => {
  p.replaceChildren(...p.textContent.split(/(\s+)/).map((w) => {
    if (!w.trim()) return w;
    const span = document.createElement("span");
    span.dataset.word = "";
    span.textContent = w;
    return span;
  }));
});
root.classList.add("scroll-fx");
const words = $$("[data-word]");
const settling = $$("[data-settle]");
const heroContent = $(".hero-content");

let ticking = false;
function onScroll() {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => {
    ticking = false;
    const vh = window.innerHeight;
    updateCurrentSection();
    if (!reducedMotion.matches) {
      settling.forEach((el) => el.style.setProperty("--settle", clamp((vh - el.getBoundingClientRect().top) / (vh * 0.3), 0, 1).toFixed(3)));
      heroContent.style.setProperty("--recede", clamp(window.scrollY / heroContent.offsetHeight, 0, 1).toFixed(3));
    }
    words.forEach((w) => w.classList.toggle("is-lit", w.getBoundingClientRect().top < vh * 0.7));
  });
}
window.addEventListener("scroll", onScroll, { passive: true });
window.addEventListener("resize", () => { currentSection = null; onScroll(); });
onScroll();
requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add("scroll-fx-ready")));

initMap()
  .catch((err) => {
    console.error(err);
    $("#status-text").textContent = "The map could not load. Check the connection and reload the page.";
    $("#status-text").classList.add("is-error");
  })
  .finally(() => $("#map-card").classList.add("is-ready"));
