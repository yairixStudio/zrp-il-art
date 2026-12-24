#!/usr/bin/env node
/**
 * figma_compare.mjs — Figma frame vs. live site, side by side + overlay (designer-round, Phase 5).
 *
 * For each job: screenshot the page (http://localhost:3000) at the frame's width, optionally only one
 * element (selector), then compose with ImageMagick:
 *   <out>/<name>.png  =  [ FIGMA | SITE | OVERLAY 50% ]   (same scale, top-aligned, labelled)
 *
 * Usage:
 *   node tools/qa/figma_compare.mjs jobs.json [--out DIR] [--scale 0.5]
 * jobs.json = [{ "name": "walla-1440", "url": "/press/obsessed-walla/", "width": 1440,
 *                "figma": "/abs/path/figma-3225-121.png",      // PNG at 1x of the frame (get_screenshot, maxDimension = frame height)
 *                "selector": ".press",                          // optional: crop the site to this element
 *                "clip": [0, 0, 1440, 2400] }]                  // optional: crop both images to x,y,w,h (in frame px) after capture
 *
 * Needs the static server on :3000 (CLAUDE.md TL;DR 14) and ImageMagick 7 (`magick`).
 * The newsletter popup is suppressed (localStorage zr-nl-popup) and animations are disabled.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.SITE_BASE || 'http://localhost:3000';
const args = process.argv.slice(2);
const jobsFile = args.find(a => !a.startsWith('--'));
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const OUT = opt('out', path.join(os.tmpdir(), 'zrp-figma-compare'));
const SCALE = parseFloat(opt('scale', '0.5'));
if (!jobsFile) { console.error('usage: node tools/qa/figma_compare.mjs jobs.json [--out DIR] [--scale 0.5]'); process.exit(2); }
const jobs = JSON.parse(fs.readFileSync(jobsFile, 'utf8'));
fs.mkdirSync(OUT, { recursive: true });

const mk = (...a) => execFileSync('magick', a, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const size = f => mk('identify', '-format', '%w %h', f).split(' ').map(Number);

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 180000,
  args: ['--font-render-hinting=none', '--hide-scrollbars', '--force-device-scale-factor=1'] });
for (const j of jobs) {
  const page = await browser.newPage();
  await page.setViewport({ width: j.width, height: 900, deviceScaleFactor: 1, isMobile: j.width < 769, hasTouch: j.width < 769 });
  await page.evaluateOnNewDocument(() => {
    try { localStorage.setItem('zr-nl-popup', JSON.stringify({ closedAt: Date.now() })); } catch (e) {}
  });
  await page.goto(BASE + j.url, { waitUntil: 'networkidle0', timeout: 60000 });
  await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important}' });
  await page.evaluate(async () => {
    await document.fonts.ready;
    document.querySelectorAll('img[loading="lazy"]').forEach(i => { i.loading = 'eager'; });
    // load lazy images: scroll through the page
    for (let y = 0; y < document.documentElement.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 60)); }
    window.scrollTo(0, 0);
    const imgs = Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.addEventListener('load', r); i.addEventListener('error', r); })));
    await Promise.race([imgs, new Promise(r => setTimeout(r, 15000))]);
  });
  await new Promise(r => setTimeout(r, 600));
  const siteRaw = path.join(OUT, j.name + '.site.png');
  if (j.selector) {
    // the sticky header would be painted over a section taller than the viewport
    await page.addStyleTag({ content: 'site-header{visibility:hidden!important}' });
    const el = await page.$(j.selector);
    if (!el) throw new Error(j.name + ': selector not found ' + j.selector);
    await el.screenshot({ path: siteRaw });
  } else {
    await page.screenshot({ path: siteRaw, fullPage: true });
  }
  await page.close();

  let fig = j.figma, site = siteRaw;
  if (j.clip) {
    const [x, y, w, h] = j.clip, g = `${w}x${h}+${x}+${y}`;
    fig = path.join(OUT, j.name + '.figma.clip.png'); mk(j.figma, '-crop', g, '+repage', fig);
    site = path.join(OUT, j.name + '.site.clip.png'); mk(siteRaw, '-crop', g, '+repage', site);
  }
  const [fw, fh] = size(fig), [sw, sh] = size(site);
  const W = Math.max(fw, sw), H = Math.max(fh, sh);
  // pad both to the same canvas (top-left aligned) so the overlay lines up pixel for pixel
  const pf = path.join(OUT, j.name + '.f.png'), ps = path.join(OUT, j.name + '.s.png'), po = path.join(OUT, j.name + '.o.png');
  mk(fig, '-background', 'white', '-gravity', 'NorthWest', '-extent', `${W}x${H}`, pf);
  mk(site, '-background', 'white', '-gravity', 'NorthWest', '-extent', `${W}x${H}`, ps);
  mk(pf, ps, '-compose', 'dissolve', '-define', 'compose:args=50', '-composite', po);
  const lab = (f, t) => ['(', f, '-resize', `${Math.round(SCALE * 100)}%`, '-gravity', 'North', '-background', '#fff176',
    '-splice', '0x36', '-font', 'Helvetica', '-pointsize', '22', '-fill', '#1b1b1b', '-annotate', '+0+6', t, ')'];
  const out = path.join(OUT, j.name + '.png');
  mk(...lab(pf, `FIGMA ${fw}x${fh}`), ...lab(ps, `SITE ${sw}x${sh}`), ...lab(po, 'OVERLAY 50%'),
    '-background', '#9e9e9e', '+smush', '12', out);
  for (const f of [pf, ps, po]) fs.rmSync(f);
  console.log(`${j.name}: figma ${fw}x${fh} · site ${sw}x${sh} → ${out}`);
}
await browser.close();
