// Refreshes the fuel price board and the latest writing in README.md.
// If a source is down or has no prices yet, the last good version stays.
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const root = new URL("../", import.meta.url);
const PRICES = "https://pumply.co/api/v1/prices/";
const POSTS = "https://api.github.com/repos/CodeClif/Portfolio-website/contents/src/pages/posts";
const SITE = "https://codeclif.github.io/Portfolio-website/posts/";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const mdText = (s) => esc(s).replace(/[\\`*_[\]]/g, "\\$&");

async function get(url, type) {
  const headers = { "User-Agent": "profile-readme" };
  if (process.env.GITHUB_TOKEN && url.startsWith("https://api.github.com/")) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${res.status} from ${url}`);
  return res[type]();
}

export function windowLabel(start, end) {
  const part = (d, o) => new Intl.DateTimeFormat("en-GB", { ...o, timeZone: "UTC" }).format(new Date(d));
  const full = { day: "numeric", month: "short", year: "numeric" };
  return start.slice(0, 7) === end.slice(0, 7)
    ? `${part(start, { day: "numeric" })}–${part(end, full)}`
    : `${part(start, full)} – ${part(end, full)}`;
}

export function readPrices(json) {
  const { fuels, pricing_window: w } = json.data;
  const row = (name, f) => {
    if (typeof f?.average !== "number" || typeof f?.cheapest?.price !== "number" || !f.cheapest.brand) {
      throw new Error(`no ${name} price for this window yet`);
    }
    return { name, average: f.average.toFixed(2), low: f.cheapest.price.toFixed(2), brand: f.cheapest.brand };
  };
  return { window: windowLabel(w.start_date, w.end_date), rows: [row("Petrol", fuels.petrol), row("Diesel", fuels.diesel)] };
}

const themes = {
  light: { bg: "#f6f8fa", line: "#d1d9e0", text: "#1f2328", soft: "#59636e", Petrol: "#cf222e", Diesel: "#0969da" },
  dark: { bg: "#151b23", line: "#3d444d", text: "#f0f6fc", soft: "#9198a1", Petrol: "#ff7b72", Diesel: "#58a6ff" },
};

export function board({ window, rows }, t, font) {
  const column = (r, x) => `
  <circle cx="${x + 9}" cy="122" r="9" fill="${t[r.name]}"/>
  <text x="${x + 30}" y="132" class="m" fill="${t.text}">${r.name}</text>
  <text x="${x - 5}" y="236" class="p" fill="${t.text}">${r.average}</text>
  <text x="${x}" y="284" class="s" fill="${t.soft}">Lowest ${r.low}, ${esc(r.brand)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="880" height="320" viewBox="0 0 880 320" role="img">
  <style>
    @font-face{font-family:G;src:url(data:font/woff2;base64,${font}) format("woff2");font-weight:100 900}
    text{font-family:G,-apple-system,"Segoe UI",Roboto,sans-serif}
    .m{font-size:28px;font-weight:600}.s{font-size:24px}.p{font-size:108px;font-weight:700;letter-spacing:-4px;font-variant-numeric:tabular-nums}
  </style>
  <rect x="1" y="1" width="878" height="318" rx="20" fill="${t.bg}" stroke="${t.line}" stroke-width="2"/>
  <text x="40" y="58" class="s" fill="${t.text}" font-weight="600">Average fuel prices in Ghana, cedis per litre</text>
  <text x="840" y="58" class="s" fill="${t.soft}" text-anchor="end">${esc(window)}</text>
  <path d="M40 84H840M440 108V288" stroke="${t.line}" stroke-width="2"/>${column(rows[0], 40)}${column(rows[1], 480)}
</svg>
`;
}

export function altText({ window, rows }) {
  const each = rows.map((r) => `${r.name.toLowerCase()} GH₵${r.average} a litre (lowest ${r.low}, ${r.brand})`);
  return `Average fuel prices in Ghana, ${window}: ${each.join("; ")}.`;
}

export function parsePost(file, source) {
  const front = source.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
  const field = (k) => front.match(new RegExp(`^${k}:\\s*(.+)$`, "m"))?.[1].trim().replace(/^(["'])(.*)\1$/, "$2");
  const title = field("title");
  const date = new Date(field("date"));
  return title && !Number.isNaN(+date) ? { slug: file.replace(/\.mdx$/, ""), title, date } : null;
}

export function replaceBlock(readme, name, body) {
  const re = new RegExp(`(<!-- ${name}:start -->)[\\s\\S]*?(<!-- ${name}:end -->)`);
  if (!re.test(readme)) throw new Error(`README has no ${name} block`);
  return readme.replace(re, (_, a, b) => `${a}\n${body}\n${b}`);
}

async function main() {
  const readmeUrl = new URL("README.md", root);
  let readme = await readFile(readmeUrl, "utf8");

  try {
    const prices = readPrices(await get(PRICES, "json"));
    const font = (await readFile(new URL("scripts/geist.b64", root), "utf8")).trim();
    readme = replaceBlock(readme, "prices", `<a href="https://pumply.co">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/prices-dark.svg">
    <img src="assets/prices-light.svg" width="100%" alt="${esc(altText(prices))}">
  </picture>
</a>`);
    for (const [name, t] of Object.entries(themes)) {
      await writeFile(new URL(`assets/prices-${name}.svg`, root), board(prices, t, font));
    }
  } catch (e) {
    console.warn(`::warning::Prices not updated: ${e.message}`);
  }

  try {
    const files = (await get(POSTS, "json")).filter((f) => f.name.endsWith(".mdx"));
    const posts = (await Promise.all(files.map(async (f) => parsePost(f.name, await get(f.download_url, "text")))))
      .filter(Boolean).sort((a, b) => b.date - a.date).slice(0, 4);
    if (!posts.length) throw new Error("no posts found");
    readme = replaceBlock(readme, "writing", posts.map((p) => `- [${mdText(p.title)}](${SITE}${p.slug}/)`).join("\n"));
  } catch (e) {
    console.warn(`::warning::Writing not updated: ${e.message}`);
  }

  await writeFile(readmeUrl, readme);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
