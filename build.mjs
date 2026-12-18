// Builds the site from the Markdown files in content/ into dist/.
// Every section, article and book gets its own page (good for SEO), plus sitemap.xml, robots.txt and feed.xml.
//   node build.mjs          build once
//   node build.mjs --watch  rebuild on every change and serve on http://localhost:3000
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { marked } from "marked";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const C = (...p) => path.join(ROOT, "content", ...p);
const DIST = path.join(ROOT, "dist");

// ---------- helpers ----------
function parse(file) {
  const raw = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const data = {};
  if (m) {
    for (const line of m[1].split("\n")) {
      const i = line.indexOf(":");
      if (i < 1) continue;
      let v = line.slice(i + 1).trim().replace(/^["'](.*)["']$/, "$1");
      if (/^-?\d+(\.\d+)?$/.test(v)) v = Number(v);
      if (v === "true") v = true;
      if (v === "false") v = false;
      data[line.slice(0, i).trim()] = v;
    }
  }
  return { data, body: m ? m[2] : raw, slug: path.basename(file, ".md") };
}
function folder(name) {
  const dir = C(name);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith(".md") && !f.startsWith("_"))
    .map((f) => parse(path.join(dir, f)))
    .filter((p) => p.data.draft !== true);
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const iso = (d) => String(d || "1970-01-01").slice(0, 10);
const monthYear = (d) => new Date(iso(d) + "T12:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const dayMonthYear = (d) => new Date(iso(d) + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const plain = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const clip = (s, n = 155) => (s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…");

const PALETTE = [["#2f5d3a", "#f1e9d2"], ["#c8402e", "#fff4ea"], ["#1f3a68", "#e8eefc"], ["#f2c230", "#1b1b1f"],
  ["#6b2d5c", "#fbe9f6"], ["#e07a3a", "#fff6ee"], ["#4f8fa8", "#f3fbff"], ["#2a2a2e", "#f0f0f0"]];
const pick = (s) => PALETTE[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length];

// Empty dist/ without deleting the folder itself (Windows refuses when Explorer, VS Code,
// OneDrive or an antivirus has it open). Retries busy files; anything still locked is overwritten.
function cleanDist() {
  try { fs.mkdirSync(DIST, { recursive: true }); } catch (e) { /* exists or locked: try writing anyway */ }
  let entries = [];
  try { entries = fs.readdirSync(DIST); }
  catch (e) { console.warn(`! could not read dist/ (${e.code}). Close any window or program using it. Building anyway.`); return; }
  for (const entry of entries) {
    try {
      fs.rmSync(path.join(DIST, entry), { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    } catch (e) {
      console.warn(`! could not remove dist/${entry} (${e.code}); it will be overwritten instead`);
    }
  }
}

function build() {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "site.config.json"), "utf8"));
  const site = new URL(cfg.url || "https://example.com");
  const ORIGIN = site.origin;
  const BASE = site.pathname.replace(/\/$/, ""); // "" for a custom domain, "/my-site" for user.github.io/my-site
  const abs = (p) => ORIGIN + p;
  const asset = (p) => (!p ? "" : /^(https?:|data:|\/)/.test(p) ? p : `${BASE}/${p}`);
  const intro = { reading: "Books I've read, with short notes on what stayed with me.",
    writing: "Essays on work, learning and attention. Some live here, some elsewhere.",
    art: "Drawings, paintings and other things I make with my hands.", ...(cfg.intros || {}) };

  // Old-style #links in Markdown become real page links; relative images get the right path.
  const fixLinks = (html) => html
    .replace(/href="#([a-z0-9-]*)"/gi, (m, h) => {
      if (!h || h === "home") return `href="${BASE}/"`;
      if (h === "projects") return `href="${BASE}/#projects"`;
      if (["reading", "writing", "art", "now"].includes(h)) return `href="${BASE}/${h}/"`;
      if (h.startsWith("book-")) return `href="${BASE}/reading/${h.slice(5)}/"`;
      if (h.startsWith("essay-")) return `href="${BASE}/writing/${h.slice(6)}/"`;
      if (h.startsWith("art-")) return `href="${BASE}/art/#${h}"`;
      return m;
    })
    .replace(/src="(?!https?:|data:|\/)([^"]+)"/g, `src="${BASE}/$1"`);
  const md = (s) => fixLinks(marked.parse(s || "").replace(/\[([^\[\]<>]+)\](?![(:])/g, '<span class="aside">[$1]</span>'));

  // ---------- content ----------
  const books = folder("books").sort((a, b) => iso(b.data.date).localeCompare(iso(a.data.date)))
    .map(({ data: d, body, slug }) => { const [c, x] = pick(slug);
      return { s: slug, t: d.title || slug, a: d.author || "", date: iso(d.date), d: monthYear(d.date), r: d.rating ?? 0,
        c: d.color || c, x: d.textColor || x, cover: asset(d.cover), html: md(body) }; });
  const essays = folder("writing").sort((a, b) => iso(b.data.date).localeCompare(iso(a.data.date)))
    .map(({ data: d, body, slug }) => { const html = d.url ? "" : md(body);
      return { s: slug, t: d.title || slug, d: iso(d.date), x: d.description || clip(plain(html)), url: d.url || "",
        image: asset(d.image), html }; });
  const projects = folder("projects").sort((a, b) => (a.data.order ?? 99) - (b.data.order ?? 99))
    .map(({ data: d, body, slug }, i) => ({ s: slug, t: d.title || slug, hue: d.hue ?? (i * 77 + 200) % 360,
      accent: d.accent ?? (i * 77 + 40) % 360, image: asset(d.image), html: md(body) }));
  const art = folder("art").sort((a, b) => iso(b.data.date).localeCompare(iso(a.data.date)))
    .map(({ data: d, body, slug }) => ({ s: slug, t: d.title || slug, d: d.date ? monthYear(d.date) : "",
      medium: d.medium || "", image: asset(d.image), html: md(body) }));
  const homeFile = fs.existsSync(C("home.md")) ? parse(C("home.md")) : { data: {}, body: "" };
  const nowFile = fs.existsSync(C("now.md")) ? parse(C("now.md")) : { data: {}, body: "" };
  // Home picture is optional: no "image:" line = no picture; "image: scene" = the drawn rooftops; otherwise your file.
  const heroSetting = String(homeFile.data.image || "").trim();
  const heroIsScene = heroSetting.toLowerCase() === "scene";
  const heroImg = heroSetting && !heroIsScene && heroSetting.toLowerCase() !== "none" ? asset(heroSetting) : "";
  const ogDefault = asset(cfg.ogImage) || heroImg;

  // ---------- HTML pieces ----------
  const navItems = [["Home", "/", "home"], ["Reading", "/reading/", "reading"], ["Writing", "/writing/", "writing"], ["Art", "/art/", "art"], ["Now", "/now/", "now"]];
  const nav = (sec, only) => navItems.filter((n) => !only || only.includes(n[2]))
    .map(([l, h, k]) => { const cls = [k === sec && "on", only && k === "art" && "opt"].filter(Boolean).join(" ");
      return `<a href="${BASE}${h}"${cls ? ` class="${cls}"` : ""}${k === sec ? ' aria-current="page"' : ""}>${l}</a>`; }).join("");
  const social = (cfg.social || []).map(([n, u]) => `<a href="${esc(u)}" rel="me">${esc(n)}</a>`).join("");

  const scene = `<svg viewBox="0 0 800 400" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Rooftops at dusk"><defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#27406b"/><stop offset=".6" stop-color="#c76b5a"/><stop offset="1" stop-color="#f2c28b"/></linearGradient></defs><rect width="800" height="400" fill="url(#sky)"/><circle cx="560" cy="250" r="58" fill="#ffe2b0" opacity=".95"/><path d="M0 300 Q200 250 400 290 T800 270 V400 H0Z" fill="#7a4a5a" opacity=".55"/>${[[0,250,90],[95,215,70],[170,265,110],[285,230,80],[370,205,60],[436,255,120],[560,225,90],[655,245,145]].map(([x,y,w],i)=>`<rect x="${x}" y="${y}" width="${w-6}" height="${400-y}" fill="${i%2?"#2b2440":"#342b4d"}"/><path d="M${x-4} ${y} L${x+w/2-3} ${y-26} L${x+w-2} ${y}Z" fill="#231d36"/>${[0,1,2].map(r=>[0,1].map(c=>`<rect x="${x+12+c*(w/2-8)}" y="${y+22+r*36}" width="10" height="16" fill="${(i+r+c)%3?"#ffd58a":"#3d3458"}" opacity=".9"/>`).join("")).join("")}<rect x="${x+w*.62}" y="${y-44}" width="9" height="30" fill="#231d36"/>`).join("")}<path d="M0 360 H800 V400 H0Z" fill="#1c1730"/></svg>`;

  const card = (p, i) => {
    const bars = Array.from({ length: 14 }, (_, j) => { const v = 40 + 40 * Math.sin(j * .7 + i * 1.3) + 20 * Math.cos(j * 1.9);
      return `<rect x="${24 + j * 20}" y="${(150 - v).toFixed(1)}" width="12" height="${v.toFixed(1)}" rx="2" fill="hsl(${p.accent} 70% 92%)" opacity="${(.45 + .04 * j).toFixed(2)}"/>`; }).join("");
    const pic = p.image ? `<img src="${p.image}" alt="" loading="lazy" style="display:block;width:100%;aspect-ratio:16/9;object-fit:cover">`
      : `<svg viewBox="0 0 320 180" aria-hidden="true"><rect width="320" height="180" fill="hsl(${p.hue} 45% 30%)"/><circle cx="${240 - i * 30}" cy="58" r="34" fill="hsl(${p.accent} 85% 70%)"/>${bars}<rect y="150" width="320" height="30" fill="hsl(${p.hue} 45% 22%)"/></svg>`;
    return `<article class="card">${pic}<div><h3>${esc(p.t)}</h3><div class="pbody">${p.html}</div></div></article>`;
  };
  const artPic = (a, i) => a.image ? `<img src="${a.image}" alt="${esc(a.t)}" loading="lazy">`
    : `<svg viewBox="0 0 300 ${[380, 300, 340][i % 3]}" role="img" aria-label="${esc(a.t)}"><rect width="300" height="400" fill="hsl(${(i * 67 + 20) % 360} 35% 88%)"/><circle cx="${110 + i * 30 % 90}" cy="130" r="70" fill="hsl(${(i * 67 + 20) % 360} 55% 55%)"/><path d="M0 ${230 + i % 3 * 20} Q150 ${170 + i % 2 * 40} 300 240 V400 H0Z" fill="hsl(${(i * 67 + 200) % 360} 30% 30%)"/></svg>`;
  const stars = (r) => `<span class="stars" aria-label="${r} out of 10">${"●".repeat(Math.round(r / 2))}${"○".repeat(5 - Math.round(r / 2))}</span> ${r}/10`;
  const note = (b) => b ? `<h2 class="ntitle">${esc(b.t)}</h2><div class="meta">${esc(b.a)} · read ${esc(b.d)} · ${stars(b.r)}</div>${b.html}`
    : `<p class="meta" style="margin-top:22px">Pick a book from the shelf to read my notes on it.</p>`;
  const bookJS = books.map(({ s, t, a, d, r, c, x, cover, html }) => ({ s, t, a, d, r, c, x, cover, html }));

  // ---------- pages ----------
  const pages = [];
  // Who you are, for Google: name variants, job, topics, photo and profiles (see site.config.json)
  const altNames = Array.isArray(cfg.alternateNames) ? cfg.alternateNames : [];
  const sameAs = [...new Set([...(cfg.social || []).map((s) => s[1]), ...(cfg.sameAs || [])])].filter((u) => /^https?:/.test(u));
  const personImg = asset(cfg.photo) || heroImg;
  const person = { "@type": "Person", "@id": abs(BASE + "/#person"), name: cfg.name, url: abs(BASE + "/"),
    ...(altNames.length ? { alternateName: altNames } : {}),
    ...(cfg.jobTitle ? { jobTitle: cfg.jobTitle } : {}),
    ...(cfg.description ? { description: cfg.description } : {}),
    ...(cfg.knowsAbout?.length ? { knowsAbout: cfg.knowsAbout } : {}),
    ...(cfg.location ? { homeLocation: { "@type": "Place", name: cfg.location } } : {}),
    ...(cfg.worksFor ? { worksFor: { "@type": "Organization", name: cfg.worksFor } } : {}),
    ...(personImg ? { image: abs(personImg) } : {}),
    ...(sameAs.length ? { sameAs } : {}) };
  const homeTitle = cfg.homeTitle || (cfg.jobTitle ? `${cfg.name} · ${cfg.jobTitle}` : cfg.name);

  pages.push({ path: "/", section: "home", type: "profile", title: homeTitle, description: cfg.description,
    jsonld: { "@context": "https://schema.org", "@graph": [
      { "@type": "ProfilePage", "@id": abs(BASE + "/"), url: abs(BASE + "/"), name: homeTitle, mainEntity: { "@id": person["@id"] } },
      { "@type": "WebSite", url: abs(BASE + "/"), name: cfg.name, ...(altNames.length ? { alternateName: altNames } : {}), inLanguage: cfg.lang || "en" },
      person ] },
    main: `<section class="view"><h1>${esc(cfg.name)}</h1><p class="lede">${esc(cfg.tagline)}</p>
    ${heroImg || heroIsScene ? `<figure class="hero">${heroImg ? `<img src="${heroImg}" alt="${esc(homeFile.data.imageAlt || "")}">` : scene}</figure>${homeFile.data.imageCaption ? `<p class="hero-cap">${esc(homeFile.data.imageCaption)}</p>` : ""}` : ""}
    <div class="prose">${md(homeFile.body)}</div></section>` });

  const readingMain = (b) => `<section class="view"><h1>Reading</h1><p class="lede">${esc(intro.reading)}</p>
    <div class="shelfbox" id="readShelf"></div><p class="hint">Scroll the shelf with the arrows, your trackpad, or the ← → keys.</p>
    <div class="note prose" id="bookNote">${note(b)}</div>
    <h2>All books</h2><ul class="rows">${books.map((x) => `<li><a href="${BASE}/reading/${x.s}/">${esc(x.t)}</a><span class="d">${esc(x.a)}</span></li>`).join("")}</ul></section>`;
  pages.push({ path: "/reading/", section: "reading", title: `Reading · ${cfg.name}`, description: intro.reading, main: readingMain(null), js: { books: bookJS } });
  for (const b of books) pages.push({ path: `/reading/${b.s}/`, section: "reading", title: `${b.t} by ${b.a}: notes · ${cfg.name}`,
    description: clip(plain(b.html)) || `My notes on ${b.t} by ${b.a}.`, image: b.cover, lastmod: b.date, main: readingMain(b), js: { books: bookJS, open: b.s },
    jsonld: { "@context": "https://schema.org", "@type": "Review", author: person, datePublished: b.date,
      itemReviewed: { "@type": "Book", name: b.t, author: { "@type": "Person", name: b.a } },
      reviewRating: { "@type": "Rating", ratingValue: b.r, bestRating: 10, worstRating: 0 } } });

  const years = [...new Set(essays.map((e) => e.d.slice(0, 4)))];
  pages.push({ path: "/writing/", section: "writing", title: `Writing · ${cfg.name}`, description: intro.writing,
    main: `<section class="view"><h1>Writing</h1><p class="lede">${esc(intro.writing)}</p>${years.map((y) => `<div class="yr">${y}</div><ul class="rows">${essays.filter((e) => e.d.startsWith(y))
      .map((e) => `<li><a href="${e.url ? esc(e.url) : `${BASE}/writing/${e.s}/`}"${e.url ? ' class="ext"' : ""}>${esc(e.t)}</a><span class="d">${dayMonthYear(e.d)}</span></li>`).join("")}</ul>`).join("")}</section>` });
  for (const e of essays.filter((e) => !e.url)) pages.push({ path: `/writing/${e.s}/`, section: "writing", type: "article",
    title: `${e.t} · ${cfg.name}`, description: e.x, image: e.image, lastmod: e.d,
    jsonld: { "@context": "https://schema.org", "@type": "BlogPosting", headline: e.t, description: e.x, datePublished: e.d, author: person,
      mainEntityOfPage: abs(`${BASE}/writing/${e.s}/`), ...(e.image ? { image: abs(e.image) } : {}) },
    main: `<section class="view"><a class="back" href="${BASE}/writing/">← All writing</a><article class="prose essay"><h1>${esc(e.t)}</h1>
    <p class="meta" style="margin:10px 0 26px"><time datetime="${e.d}">${dayMonthYear(e.d)}</time></p><div class="ebody">${e.html}</div></article></section>` });

  pages.push({ path: "/art/", section: "art", title: `Art · ${cfg.name}`, description: intro.art, image: art.find((a) => a.image)?.image,
    js: { art: art.map(({ s, t, d, medium, html }) => ({ s, t, d, medium, html })) },
    main: `<section class="view"><h1>Art</h1><p class="lede">${esc(intro.art)}</p><div class="gallery" id="gallery">${art.length
      ? art.map((a, i) => `<button class="art" data-i="${i}"><div class="frame">${artPic(a, i)}</div><div class="cap">${esc(a.t)}<span>${esc(a.d)}</span></div></button>`).join("")
      : `<p class="empty">No artwork yet. Add a Markdown file to <code>content/art/</code> and an image to <code>public/art/</code>.</p>`}</div></section>` });

  pages.push({ path: "/now/", section: "now", title: `Now · ${cfg.name}`, description: clip(plain(md(nowFile.body))) || `What ${cfg.name} is doing now.`,
    main: `<section class="view"><h1>Now</h1><p class="lede meta">${esc(nowFile.data.updated || "")}</p><div class="prose">${md(nowFile.body)}</div></section>` });

  pages.push({ path: "/404.html", file: "404.html", section: "", title: `Page not found · ${cfg.name}`, description: "This page doesn't exist.", noindex: true,
    main: `<section class="view"><h1>Page not found</h1><p class="lede">This page doesn't exist, or it moved.</p><p><a href="${BASE}/">Go to the home page</a> or <a href="${BASE}/writing/">read something</a>.</p></section>` });

  // ---------- "Ask about me" bot ----------
  const bot = { endpoint: "", greeting: "", suggestions: [], ...(cfg.bot || {}) };
  const raw = (file) => (fs.existsSync(file) ? parse(file).body.trim() : "");
  const page = (p) => abs(`${BASE}${p}`);
  const briefing = [
    `# About ${cfg.name}`,
    [`Name: ${cfg.name}`, altNames.length && `Also known as: ${altNames.join(", ")}`, cfg.jobTitle && `Job: ${cfg.jobTitle}`,
      cfg.worksFor && `Works for: ${cfg.worksFor}`, cfg.location && `Based in: ${cfg.location}`, cfg.tagline && `Tagline: ${cfg.tagline}`,
      cfg.description && `Summary: ${cfg.description}`, cfg.knowsAbout?.length && `Topics: ${cfg.knowsAbout.join(", ")}`,
      `Website: ${page("/")}`].filter(Boolean).join("\n"),
    `## Contact and profiles\n${(cfg.social || []).map(([n, u]) => `- ${n}: ${u.replace(/^mailto:/, "")}`).join("\n")}`,
    `## Home page (${page("/")})\n${raw(C("home.md"))}`,
    raw(C("bot.md")) && `## Extra facts written for this assistant\n${raw(C("bot.md"))}`,
    `## Now page (${page("/now/")})\n${nowFile.data.updated ? nowFile.data.updated + "\n" : ""}${raw(C("now.md"))}`,
    essays.length && `## Writing (${page("/writing/")})\n${essays.map((e) => `- "${e.t}" (${e.d}): ${e.x} ${e.url || page(`/writing/${e.s}/`)}`).join("\n")}`,
    books.length && `## Books read (${page("/reading/")})\n${books.map((b) => `- ${b.t} by ${b.a}, read ${b.d}, rated ${b.r}/10. Notes: ${clip(plain(b.html), 400)} ${page(`/reading/${b.s}/`)}`).join("\n")}`,
    art.length && `## Art (${page("/art/")})\n${art.map((a) => `- ${a.t}${a.medium ? ` (${a.medium})` : ""}${a.d ? `, ${a.d}` : ""}${plain(a.html) ? `: ${clip(plain(a.html), 200)}` : ""}`).join("\n")}`,
  ].filter(Boolean).join("\n\n");

  // ---------- write ----------
  const template = fs.readFileSync(path.join(ROOT, "template.html"), "utf8");
  const initial = (cfg.name || "?").trim()[0];
  const favicon = asset(cfg.favicon) || "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#1b1b1f"/><text x="32" y="45" font-family="Georgia,serif" font-size="38" text-anchor="middle" fill="#fff">${esc(initial)}</text></svg>`);
  const analytics = cfg.cloudflareAnalyticsToken
    ? `<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='${JSON.stringify({ token: cfg.cloudflareAnalyticsToken })}'></script>` : "";

  cleanDist();
  const pub = path.join(ROOT, "public");
  if (fs.existsSync(pub)) fs.cpSync(pub, DIST, { recursive: true });

  for (const p of pages) {
    const url = abs(BASE + p.path);
    const img = p.image || ogDefault;
    const head = [
      `<title>${esc(p.title)}</title>`,
      `<meta name="description" content="${esc(p.description)}">`,
      p.noindex ? `<meta name="robots" content="noindex">` : `<link rel="canonical" href="${url}">`,
      `<meta name="author" content="${esc(cfg.name)}">`,
      cfg.keywords?.length ? `<meta name="keywords" content="${esc(cfg.keywords.join(", "))}">` : "",
      `<meta property="og:locale" content="${esc(cfg.locale || ({ fr: "fr_FR", en: "en_US" })[cfg.lang || "en"] || "en_US")}">`,
      `<link rel="icon" href="${favicon}">`,
      `<link rel="alternate" type="application/rss+xml" title="${esc(cfg.name)}" href="${BASE}/feed.xml">`,
      `<meta property="og:site_name" content="${esc(cfg.name)}">`,
      `<meta property="og:type" content="${p.type || "website"}">`,
      `<meta property="og:title" content="${esc(p.title)}">`,
      `<meta property="og:description" content="${esc(p.description)}">`,
      `<meta property="og:url" content="${url}">`,
      img ? `<meta property="og:image" content="${esc(/^https?:/.test(img) ? img : abs(img))}">` : "",
      `<meta name="twitter:card" content="${img ? "summary_large_image" : "summary"}">`,
      p.type === "article" && p.lastmod ? `<meta property="article:published_time" content="${p.lastmod}">` : "",
      p.type === "article" ? `<meta property="article:author" content="${esc(cfg.name)}">` : "",
      p.jsonld ? `<script type="application/ld+json">${JSON.stringify(p.jsonld).replace(/</g, "\\u003c")}</script>` : "",
    ].filter(Boolean).join("\n");
    const js = { base: BASE, name: cfg.name, lang: cfg.lang || "en", ...(bot.endpoint ? { bot } : {}), ...(p.js || {}) };
    const html = template
      .replace("{{head}}", () => head)
      .replace("{{main}}", () => p.main)
      .replace("{{site}}", () => JSON.stringify(js).replace(/</g, "\\u003c"))
      .replace("{{analytics}}", () => analytics)
      .replace("{{topnav}}", () => nav(p.section, ["home", "reading", "writing", "art"]))
      .replaceAll("{{nav}}", nav(p.section))
      .replaceAll("{{social}}", social)
      .replaceAll("{{lang}}", esc(cfg.lang || "en"))
      .replaceAll("{{base}}", BASE)
      .replaceAll("{{name}}", esc(cfg.name))
      .replaceAll("{{year}}", String(new Date().getFullYear()));
    const out = path.join(DIST, p.file || path.join(p.path, "index.html"));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, html);
  }

  // sitemap, robots, RSS
  const today = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(path.join(DIST, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.filter((p) => !p.noindex)
    .map((p) => `  <url><loc>${abs(BASE + p.path)}</loc><lastmod>${p.lastmod || today}</lastmod></url>`).join("\n")}\n</urlset>\n`);
  fs.writeFileSync(path.join(DIST, "bot.txt"), briefing + "\n");
  fs.writeFileSync(path.join(DIST, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${abs(BASE + "/sitemap.xml")}\n`);
  const cdata = (s) => `<![CDATA[${String(s).replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;
  fs.writeFileSync(path.join(DIST, "feed.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>${esc(cfg.name)}</title><link>${abs(BASE + "/")}</link><description>${esc(cfg.description)}</description><language>${esc(cfg.lang || "en")}</language>
<atom:link href="${abs(BASE + "/feed.xml")}" rel="self" type="application/rss+xml"/>
${essays.map((e) => { const link = e.url || abs(`${BASE}/writing/${e.s}/`);
    return `<item><title>${esc(e.t)}</title><link>${esc(link)}</link><guid>${esc(link)}</guid><pubDate>${new Date(e.d + "T12:00:00Z").toUTCString()}</pubDate><description>${cdata(e.html || e.x)}</description></item>`; }).join("\n")}
</channel></rss>\n`);

  if (!cfg.url || site.hostname === "example.com") console.warn('! Set "url" in site.config.json to your real address (e.g. "https://yourdomain.com") for correct SEO links.');
  console.log(`✓ built ${pages.length} pages: ${books.length} books, ${essays.length} articles, ${art.length} artworks → dist/`);
  return BASE;
}

let BASE = build();

if (process.argv.includes("--watch")) {
  let t;
  for (const p of ["content", "public", "template.html", "site.config.json"]) {
    const full = path.join(ROOT, p);
    if (fs.existsSync(full)) fs.watch(full, { recursive: true }, () => {
      clearTimeout(t);
      t = setTimeout(() => { try { BASE = build(); } catch (e) { console.error("✗", e.message);
        if (e.code === "EPERM" || e.code === "EBUSY") console.error("  Windows is blocking dist/. Close Explorer/VS Code windows showing it, or see the README tips."); } }, 100);
    });
  }
  const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".xml": "application/xml", ".txt": "text/plain",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
  const send = (res, code, file, type) => {
    const stream = fs.createReadStream(file);
    stream.on("open", () => { res.writeHead(code, { "Content-Type": type }); stream.pipe(res); });
    stream.on("error", () => { if (!res.headersSent) res.writeHead(code === 200 ? 500 : code, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(code === 404 ? "Not found" : "Could not read this file. The site may be rebuilding: refresh in a second."); });
  };
  http.createServer((req, res) => {
    try {
      let u = decodeURIComponent(req.url.split("?")[0]);
      if (BASE && u.startsWith(BASE)) u = u.slice(BASE.length) || "/";
      let p = path.join(DIST, u);
      if (p.startsWith(DIST) && fs.existsSync(p) && fs.statSync(p).isDirectory()) {
        if (!u.endsWith("/")) { res.writeHead(301, { Location: BASE + u + "/" }); return res.end(); }
        p = path.join(p, "index.html");
      }
      if (!p.startsWith(DIST) || !fs.existsSync(p)) return send(res, 404, path.join(DIST, "404.html"), types[".html"]);
      send(res, 200, p, types[path.extname(p).toLowerCase()] || "application/octet-stream");
    } catch (e) {
      if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Server error: " + e.message);
    }
  }).listen(3000, () => console.log(`→ http://localhost:3000${BASE}/  (edit files in content/, then refresh)`));
}
