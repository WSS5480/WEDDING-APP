// Dev-only: screenshot key pages at phone + desktop sizes into ./screens (gitignored).
// Usage: NODE_PATH=$(npm root -g) PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers node scripts/screens.js [baseUrl] [pin]
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const BASE = process.argv[2] || 'http://localhost:3000';
const PIN = process.argv[3] || process.env.ADMIN_PIN || '2026';
const OUT = path.join(__dirname, '..', 'screens');
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
  const browser = await chromium.launch({ proxy });
  const sizes = [['phone', 390, 844], ['desktop', 1280, 800]];
  const problems = [];
  for (const [name, w, h] of sizes) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: name === 'phone' ? 2 : 1, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => problems.push(`[${name}] pageerror ${page.url()}: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`[${name}] console ${page.url()}: ${m.text()}`); });
    const shot = async (file, full = true) => {
      if (full) {
        await page.evaluate(async () => {
          for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); }
          window.scrollTo(0, 0);
        });
      }
      await page.waitForTimeout(700);
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      if (sw > w) problems.push(`[${name}] horizontal overflow on ${file}: scrollWidth ${sw} > ${w}`);
      await page.screenshot({ path: path.join(OUT, `${file}-${name}.png`), fullPage: full });
    };
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(BASE + '/', { waitUntil: 'networkidle' });
    await shot('home');
    await page.goto(BASE + '/rsvp', { waitUntil: 'networkidle' });
    await page.click('[data-att="yes"]');
    await page.click('#plus');
    await shot('rsvp');
    if (process.env.FLOWS) {
      await page.fill('#name', `Screenshot Guest ${name}`);
      await page.fill('#phone', name === 'phone' ? '956-555-0404' : '956-555-0505');
      await page.check('#smsOptIn');
      await page.click('#submit');
      await page.waitForSelector('#thanks:not(.hidden)');
      await shot('rsvp-thanks', false);
    }
    await page.goto(BASE + '/photos', { waitUntil: 'networkidle' });
    await shot('photos');
    await page.click('.grid .ph');
    await shot('photos-lightbox', false);
    await page.keyboard.press('Escape');
    await page.click('#open-add');
    await shot('photos-upload', false);
    if (process.env.FLOWS) {
      await page.setInputFiles('#files', ['/tmp/imgs/p1.jpg', '/tmp/imgs/p2.jpg']);
      await page.waitForSelector('#upload:not([disabled])');
      await page.fill('#up-name', 'Browser Test');
      await shot('photos-queue', false);
      await page.click('#upload');
      await page.waitForSelector('#up-msg.ok');
      await shot('photos-uploaded', false);
    }
    await page.goto(BASE + '/admin', { waitUntil: 'networkidle' });
    await shot('admin-login', false);
    await page.fill('#pin', PIN);
    await page.click('#login-form button');
    await page.waitForSelector('.tile');
    await shot('admin-dashboard');
    await page.click('.tile:nth-child(2)');
    await page.waitForSelector('.backbar');
    await shot('admin-drill-attending');
    for (const t of ['guests', 'updates', 'content', 'party', 'registry', 'photos', 'settings']) {
      await page.click('#tab-' + t);
      await page.waitForTimeout(500);
      await shot('admin-' + t);
    }
    if (process.env.FLOWS) {
      await page.click('#tab-guests');
      await page.waitForSelector('.gcard');
      await page.click('.gcard .acts button');
      await shot('admin-guest-edit', false);
      await page.keyboard.press('Escape');
      await page.click('#tab-updates');
      await page.waitForSelector('textarea');
      await page.fill('textarea', `Browser test update from ${name}`);
      await page.check('.panel .check input');
      await page.click('.panel .btn:not(.btn-ghost)');
      await page.waitForSelector('.recips');
      await shot('admin-text-fallback');
    }
    await ctx.close();
  }
  await browser.close();
  console.log(problems.length ? problems.join('\n') : 'No console errors or overflow detected.');
})().catch((e) => { console.error(e); process.exit(1); });
