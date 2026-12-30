#!/usr/bin/env node
// Saves a post as a self-contained PDF, e.g. for uploading a draft to NotebookLM.
//
//     npm run pdf -- tims-1985                                # slug, filename, or path
//     npm run pdf -- tims-1985 --out C:/somewhere/draft.pdf   # default: _exports/<slug>.pdf
//     npm run pdf -- tims-1985 --url http://127.0.0.1:8080    # default: tries ports 4000 and 8080, then `start:lan`
//     npm run pdf -- tims-1985 --endnotes                     # footnotes in a list at the end
//
// To save somewhere else by default, set the PDF_EXPORT_DIR environment variable to a folder.
// If that folder can't be reached (say, a cloud drive that isn't running), the PDF goes to
// _exports/ with a warning. --out always wins.
//
// By default each footnote is printed in small text right under the paragraph, list item, or
// table that cites it, so a reader (or NotebookLM) sees it next to its context.
//
// It prints the page from the running dev server rather than converting the .md, because
// citations, footnotes, the glossary, and notebook embeds only exist once Jekyll and the
// page's own JavaScript have rendered them. A slug is looked up as a scratch draft first,
// then a preview, then a published post.
//
// Links to other pages of the site are changed from the dev server's address to the published
// one (`url` in _config.yml), so a link to a post that isn't out yet works once it is.

const fs = require("fs");
const path = require("path");
const { parseArgs } = require("util");
const { chromium } = require("@playwright/test");
const { findLanIp } = require("./lan-ip");

const repoRoot = path.resolve(__dirname, "..");
const SECTIONS = ["scratch", "preview", "blog"];
const lanIp = findLanIp();
// The last one is `npm run start:lan`, which does not listen on 127.0.0.1.
const DEFAULT_SERVERS = ["http://127.0.0.1:4000", "http://127.0.0.1:8080", ...(lanIp ? [`http://${lanIp}:4000`] : [])];
const WAIT = { timeout: 15000 };

const PRINT_CSS = `
  header, footer, #live-update-banner { display: none !important; }
  body { padding: 0 !important; }
  /* Move a table or figure to the next page instead of splitting it. One that is
     taller than a whole page still has to split. */
  table, figure, img, svg, iframe, .pswp-gallery { break-inside: avoid !important; }
  tr { break-inside: avoid !important; }
  thead { display: table-header-group; }
  h1, h2, h3, h4, h5, h6 { break-after: avoid !important; }
  .table-responsive { overflow: visible !important; }
`;

const INLINE_NOTES_CSS = `
  .inline-notes {
    margin: -0.4em 0 1.1em 1.2em;
    padding: 0.15em 0 0.15em 0.8em;
    border-left: 2px solid #c9c9c9;
    font-size: 0.8em;
    line-height: 1.45;
    color: #444;
    break-inside: avoid;
  }
  .inline-notes p { margin: 0.25em 0 !important; }
  .inline-notes .number { font-weight: 600; margin-right: 0.35em; }
  li > .inline-notes { margin: 0.3em 0 0.5em 0; }
  d-footnote-list { display: none !important; }
`;

function fail(message) {
  console.error(message);
  process.exit(1);
}

// The published site's address. Read from _config.yml because the dev server swaps in its own.
function siteUrl() {
  const config = fs.readFileSync(path.join(repoRoot, "_config.yml"), "utf8");
  const read = (key) => config.match(new RegExp(`^${key}:[ \\t]*["']?([^\\s"'#]*)`, "m"))?.[1] ?? "";
  const url = read("url");
  if (!url) fail("No `url` in _config.yml, so links to other posts can't point at the published site.");
  return (url + read("baseurl")).replace(/\/+$/, "");
}

// Runs in the page. Points links at the published site instead of the dev server. Links within
// the page (footnotes, citations, headings) stay as they are, and become jumps within the PDF.
function publishLinks(site) {
  const isDevServer = (url) =>
    url.origin === location.origin || (["localhost", "127.0.0.1", "0.0.0.0"].includes(url.hostname) && url.port === location.port);
  for (const link of document.querySelectorAll("a[href]")) {
    let url;
    try {
      url = new URL(link.getAttribute("href"), document.baseURI);
    } catch {
      continue;
    }
    if (!isDevServer(url)) continue;
    if (url.pathname === location.pathname && url.hash) {
      link.setAttribute("href", url.hash);
    } else if (link.querySelector("img") && /\.(png|jpe?g|gif|svg|webp|avif)$/i.test(url.pathname)) {
      // Click-to-zoom link around an image that is already in the PDF. A draft's image
      // may not exist on the published site.
      link.removeAttribute("href");
    } else {
      // Scratch drafts are never published at /scratch/, only at /blog/ once they're posts.
      link.setAttribute("href", site + url.pathname.replace(/^\/scratch\//, "/blog/") + url.search + url.hash);
    }
  }
}

// Creates and returns the folder for PDFs saved without --out.
function defaultOutDir() {
  const fallback = path.join(repoRoot, "_exports");
  const preferred = process.env.PDF_EXPORT_DIR;
  if (preferred) {
    try {
      fs.mkdirSync(preferred, { recursive: true });
      return path.resolve(preferred);
    } catch (error) {
      console.warn(`Warning: can't use PDF_EXPORT_DIR (${error.message}), so saving to ${fallback} instead.`);
    }
  }
  return fallback;
}

async function findPage(servers, slug) {
  let reachable = false;
  for (const server of servers) {
    for (const section of SECTIONS) {
      const url = `${server.replace(/\/$/, "")}/${section}/${slug}/`;
      let response;
      try {
        response = await fetch(url, { signal: AbortSignal.timeout(10000) });
      } catch {
        break; // nothing listening here, so try the next server
      }
      reachable = true;
      if (response.ok) return url;
    }
  }
  if (!reachable) fail(`No dev server found at ${servers.join(" or ")}. Start it with \`npm start\` first.`);
  fail(`The dev server has no page for "${slug}" under ${SECTIONS.map((s) => `/${s}/`).join(", ")}.`);
}

async function waitOrWarn(what, wait) {
  try {
    await wait();
  } catch {
    console.warn(`Warning: gave up waiting for ${what}, so check that part of the PDF.`);
  }
}

// Copies each footnote's text under the paragraph, list item, or table that cites it.
function inlineFootnotes() {
  const notesByAnchor = new Map();
  document.querySelectorAll("d-article d-footnote").forEach((footnote, index) => {
    const anchor = footnote.closest("table") || footnote.closest("li, p, blockquote, h1, h2, h3, h4, h5, h6") || footnote;
    if (!notesByAnchor.has(anchor)) notesByAnchor.set(anchor, []);
    notesByAnchor.get(anchor).push(`<p><span class="number">${index + 1}.</span>${footnote.innerHTML}</p>`);
  });
  for (const [anchor, notes] of notesByAnchor) {
    const box = document.createElement("div");
    box.className = "inline-notes";
    box.innerHTML = notes.join("");
    if (anchor.tagName === "LI") anchor.append(box);
    // Notebook tables sit in a scroll wrapper. Match it by tag, because <d-article> has the class too.
    else if (anchor.tagName === "TABLE" && anchor.parentElement.matches("div.table-responsive")) anchor.parentElement.after(box);
    else anchor.after(box);
  }
}

async function preparePage(page, { endnotes }) {
  await page.addStyleTag({ content: endnotes ? PRINT_CSS : PRINT_CSS + INLINE_NOTES_CSS });
  await page.evaluate(() => {
    document.querySelectorAll("details").forEach((details) => (details.open = true));
    document.querySelectorAll("img, iframe").forEach((element) => (element.loading = "eager"));
  });
  // Distill fills in the reference list from the .bib file after the page loads.
  await waitOrWarn("the reference list", () =>
    page.waitForFunction(() => !document.querySelector("d-article d-cite") || document.querySelector("d-citation-list li"), null, WAIT)
  );
  await waitOrWarn("every image", () => page.waitForFunction(() => [...document.images].every((image) => image.complete), null, WAIT));
  await waitOrWarn("every embedded frame", () => Promise.all(page.frames().map((frame) => frame.waitForLoadState("load", WAIT))));
  await page.evaluate(async () => {
    if (window.MathJax?.startup?.promise) {
      await window.MathJax.startup.promise;
      await window.MathJax.typesetPromise?.();
    }
    await document.fonts.ready;
  });
  if (!endnotes) await page.evaluate(inlineFootnotes);
  await page.evaluate(publishLinks, siteUrl());
  return page.evaluate(() => [...document.images].filter((image) => image.src && !image.naturalWidth).map((image) => image.src));
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: "string" }, url: { type: "string" }, endnotes: { type: "boolean" } },
  });
  if (positionals.length !== 1) fail("Usage: npm run pdf -- <slug, filename, or path> [--out FILE] [--url SERVER] [--endnotes]");

  const slug = path.basename(positionals[0], ".md").replace(/^\d{4}-\d{2}-\d{2}-/, "");
  const url = await findPage(values.url ? [values.url] : DEFAULT_SERVERS, slug);
  const out = values.out ? path.resolve(values.out) : path.join(defaultOutDir(), `${slug}.pdf`);
  console.log(`Printing ${url}`);

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ colorScheme: "light" });
    await page.goto(url, { waitUntil: "load" });
    const broken = await preparePage(page, { endnotes: values.endnotes });
    broken.forEach((src) => console.warn(`Warning: image did not load: ${src}`));
    const margin = "0.6in";
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await page.pdf({
      path: out,
      format: "Letter",
      printBackground: true,
      margin: { top: margin, bottom: margin, left: margin, right: margin },
    });
  } finally {
    await browser.close();
  }
  console.log(`Saved ${out}`);
}

main().catch((error) => fail(error.message));
