#!/usr/bin/env node
// @ts-check
/**
 * Checks that every quote in js/sources.js still appears on the page it links to,
 * and that every #anchor exists. Run with: node tools/verify-sources.mjs
 * Needs network access. Exit code 1 when any quote or anchor is missing.
 */
import { SOURCES } from '../js/sources.js';

/** @param {string} text */
const collapse = (text) => text.replace(/\s+/g, ' ').trim();

/** @param {string} html */
function htmlToText(html) {
  const entities = /** @type {Record<string, string>} */ ({
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&nbsp;': ' ',
  });
  return collapse(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, '')
      .replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (m) => entities[m] ?? m),
  );
}

/** @param {string} url */
function fetchUrlFor(url) {
  let page = url.split('#')[0];
  // Google's documentation site now and then answers with a machine translation. Ask for English.
  if (page.startsWith('https://docs.cloud.google.com/')) page += '?hl=en';
  const blob = page.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/(.+)$/);
  return blob ? `https://raw.githubusercontent.com/${blob[1]}/${blob[2]}` : page;
}

/** @type {Map<string, Promise<string>>} */
const pages = new Map();

/**
 * @param {string} url
 * @param {boolean} [fresh]  fetch again even if the page was fetched before
 */
function load(url, fresh = false) {
  let page = fresh ? undefined : pages.get(url);
  if (!page) {
    page = fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (verify-sources)', 'accept-language': 'en' } }).then((res) => {
      if (!res.ok) throw new Error(`${res.status} for ${url}`);
      return res.text();
    });
    pages.set(url, page);
  }
  return page;
}

let failures = 0;
let checked = 0;
for (const [id, source] of Object.entries(SOURCES)) {
  if (source.kind === 'none') continue;
  checked++;
  try {
    /** @param {string} body */
    const toText = (body) => (/<html[\s>]/i.test(body.slice(0, 4000)) ? htmlToText(body) : collapse(body));
    let raw = await load(fetchUrlFor(source.url));
    let text = toText(raw);
    // A site can answer with a different page now and then. One more try before calling a quote missing.
    if (!text.includes(collapse(source.quote))) {
      raw = await load(fetchUrlFor(source.url), true);
      text = toText(raw);
    }
    if (!text.includes(collapse(source.quote))) {
      failures++;
      console.error(`MISSING QUOTE  ${id}\n  ${source.url}\n  "${source.quote}"`);
    }
    const anchor = source.url.split('#')[1];
    if (anchor && !raw.includes(`id="${anchor}"`)) {
      failures++;
      console.error(`MISSING ANCHOR ${id}: #${anchor} in ${source.url}`);
    }
  } catch (error) {
    failures++;
    console.error(`FETCH FAILED   ${id}: ${error instanceof Error ? error.message : error}`);
  }
}

console.log(`${checked} sources checked, ${failures} problem(s).`);
process.exit(failures ? 1 : 0);
