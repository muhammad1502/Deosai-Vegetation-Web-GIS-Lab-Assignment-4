// Local development server: serves public/ with the same security headers that vercel.json sets in production.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const { headers } = JSON.parse(readFileSync(new URL("./vercel.json", import.meta.url)));
const publicDir = fileURLToPath(new URL("./public/", import.meta.url));
const port = Number(process.env.PORT) || 3000;
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".json": "application/json", ".geojson": "application/geo+json", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8" };

createServer(async (req, res) => {
  for (const { key, value } of headers[0].headers) if (key !== "Strict-Transport-Security") res.setHeader(key, value.replace("; upgrade-insecure-requests", ""));
  const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  const file = normalize(join(publicDir, path.endsWith("/") ? path + "index.html" : path));
  if (!file.startsWith(normalize(publicDir))) { res.writeHead(403).end("Forbidden"); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream" }).end(body);
  } catch {
    const page = await readFile(join(publicDir, "404.html")).catch(() => "Not found");
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" }).end(page);
  }
}).listen(port, () => console.log(`Deosai vegetation map running at http://localhost:${port}`));
