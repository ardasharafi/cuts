// The iPhone web app end to end: pair with the link from a computer, add an invoice,
// type a share, sync both ways, a second month and its payment, the PDFs, lock and unlock.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync } from 'node:fs';
import { createEngine } from '../docs/assets/js/engine.js';
import { fakeGitHub, memoryStorage } from './fake-github.mjs';
import { serveStatic } from './static-server.mjs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const SP = process.argv[2];   // a scratch folder: screenshots go to shots/, other output to out/
for (const d of ['/shots', '/out']) mkdirSync(SP + d, { recursive: true });
const sample = (name) => new URL('./sample/' + name, import.meta.url).pathname;   // made up, see make-sample-invoice.mjs
const INVOICE = sample('HaloNine_HaloNine_202607_2026-07_100231.pdf');
const AUGUST = [sample('HaloNine_HaloNine_202608_2026-08_100512.pdf'), sample('Teal_Teal_202608_2026-08_100513.pdf')];
const PORT = 8771;
const server = await serveStatic(new URL('../docs/', import.meta.url).pathname, PORT);
const gh = fakeGitHub();
const TOKEN = 'github_pat_' + 'A1b2C3d4E5'.repeat(8);
gh.add('ardasharafi/cuts-ledger', { [TOKEN]: 'rw' });

// the computer: a new ledger, connected to GitHub
const pc = createEngine({ storage: memoryStorage(), platform: 'windows', fetch: gh.fetch, version: 'test' });
await pc.call('POST', '/api/setup', { password: 'open sesame' });
await pc.call('POST', '/api/mutate', { ops: [{ op: 'put', c: 'settings', id: 'manager', b: { value: 'Morrow' } }, { op: 'put', c: 'rows', id: 'r-aster', b: { name: 'Aster', total: 20038, cur: 'EUR', period: '2026-07', invoiceNo: '100232', customerId: '', file: '', pct: '5' } }] });
await pc.call('POST', '/api/sync/connect', { key: 'ardasharafi/cuts-ledger#' + TOKEN });
const link = (await pc.call('GET', '/api/phone')).url.replace('https://ardasharafi.github.io/cuts/', 'http://127.0.0.1:' + PORT + '/');

const browser = await chromium.launch();
const context = await browser.newContext({ ...devices['iPhone 14'], acceptDownloads: true });
await context.route('https://api.github.com/**', (route) => gh.route(route));
const page = await context.newPage();
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text()); });
page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message));
const shot = (name) => page.screenshot({ path: SP + '/shots/phone-' + name + '.png' });
const text = async (sel) => (await page.innerText(sel)).replace(/\s+/g, ' ').trim();
let n = 0; const ok = (c, m) => { assert.ok(c, m); n += 1; }; const eq = (a, b, m) => { assert.deepEqual(a, b, m); n += 1; };

// 1. a visitor without a link sees only the connect screen
await page.goto('http://127.0.0.1:' + PORT + '/');
await page.waitForSelector('.lock-card h1');
eq(await text('.lock-card h1'), 'Connect this iPhone');
ok(await page.evaluate(() => document.body.classList.contains('is-phone')), 'phone layout');
await shot('01-connect');

// 2. the link from the computer
await page.goto(link);
await page.reload();
await page.waitForSelector('.lock-card h1');
eq(await text('.lock-card h1'), 'Add Cuts to your Home Screen');
await shot('02-home-screen');
await page.click('text=Use it here in Safari');
eq(await text('.lock-card h1'), 'Connect this iPhone');
await page.fill('#pr-pw', 'wrong');
await page.click('[data-act="pair"]');
await page.waitForSelector('#form-error:not([hidden])');
ok(/password isn.t right/.test(await text('#form-error')), 'wrong password is refused');
await page.fill('#pr-pw', 'open sesame');
await shot('03-password');
await page.click('[data-act="pair"]');
await page.waitForSelector('.phone-tabs');
await page.waitForSelector('tbody tr');
ok((await text('tbody tr')).includes('Aster'), 'the row from the computer is on the phone');
ok((await text('.hero-label')).includes('Morrow'), 'the manager name came along');
await page.waitForTimeout(1200);
await shot('04-shares');

// 3. add the sample invoice on the phone, type the share
await page.setInputFiles('#file-input', INVOICE);
await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 2, null, { timeout: 30000 });
const row = page.locator('tbody tr', { hasText: 'HaloNine' });
ok((await row.innerText()).includes('€822.19'), 'total earnings read from the PDF');
await row.locator('input[data-input="pct"]').fill('10');
await page.waitForTimeout(300);
ok((await row.innerText()).includes('€82.22'), 'manager amount ' + (await row.innerText()).replace(/\s+/g, ' '));
eq(await text('.hero-figure'), '€92.24');     // 82.22 + 5% of 200.38 = 10.02
await page.locator('input[data-input="pct"]').first().blur();
await shot('05-two-rows');

// 4. the phone's change reaches the computer
await page.waitForTimeout(3500);
await pc.call('POST', '/api/sync/now');
let rows = (await pc.call('GET', '/api/data')).colls.rows.map((r) => r.b);
eq(rows.map((r) => r.name + ':' + r.pct).sort(), ['Aster:5', 'HaloNine:10']);
eq(rows.find((r) => r.name === 'HaloNine').total, 82219);

// 5. the computer's change reaches the phone
await pc.call('POST', '/api/mutate', { ops: [{ op: 'put', c: 'rows', id: 'r-teal', b: { name: 'Teal', total: 266284, cur: 'EUR', period: '2026-07', invoiceNo: '100233', customerId: '', file: '', pct: '12.5' } }] });
await pc.call('POST', '/api/sync/now');
await page.click('.phone-tabs [data-page="settings"]');
await page.waitForSelector('[data-act="sync-now"]');
await shot('06-settings');
await page.click('[data-act="sync-now"]');
await page.waitForTimeout(1500);
await page.click('.phone-tabs [data-page="shares"]');
await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 3);
eq(await text('.hero-figure'), '€425.10');    // 10.02 + 82.22 + 332.86
ok((await text('tfoot')).includes('€3,685.41'), 'total earnings ' + await text('tfoot'));

// 6. August: its invoices go to their own month, July's shares fill in
await page.setInputFiles('#file-input', AUGUST);
await page.waitForFunction(() => /August 2026/.test((document.querySelector('.period-btn') || {}).textContent || ''), null, { timeout: 30000 });
eq(await page.locator('tbody tr').count(), 2);
eq(await text('.page-sub'), '2 artists in August 2026 (08/2026), 2 without a share');
ok((await text('.notice')).includes('They all had a share in an earlier month'), 'notice: ' + await text('.notice'));
await page.click('[data-act="fill-shares"]');
await page.waitForFunction(() => document.querySelector('.hero-figure').textContent.trim() === '€304.10');   // 64.05 + 240.05
await page.waitForTimeout(1200);
await shot('06-august');
await page.click('[data-act="month-menu"]');
await page.waitForSelector('.month-pop');
await shot('07-month-menu');
await page.click('.month-pop [data-month="2026-07"]');
eq(await text('.hero-figure'), '€425.10');
eq(await page.locator('tbody tr').count(), 3);

// 7. Months: what is still to pay; July is paid
await page.click('.phone-tabs [data-page="months"]');
await page.waitForSelector('.months-tbl');
eq(await text('.hero-figure'), '€729.20');
eq(await text('.phone-tabs [data-page="months"] .tab-count'), '2');
await page.waitForTimeout(1200);
await shot('08-months');
await page.click('.months-tbl tr[data-month="2026-07"] .status');
await page.waitForSelector('.modal #m-paid-on');
await shot('09-mark-paid');
await page.click('.modal .btn-primary');
await page.waitForSelector('.modal', { state: 'detached' });
eq(await text('.hero-figure'), '€304.10');
ok((await text('.months-tbl tr[data-month="2026-07"]')).includes('Paid'), 'July is paid');
await page.waitForTimeout(3500);
await pc.call('POST', '/api/sync/now');
eq((await pc.call('GET', '/api/data')).colls.months.map((m) => [m.id, m.b.paid, m.b.amounts]), [['2026-07', true, { EUR: 42510 }]]);
// a paid month is closed: no share fields until Make changes
await page.click('.months-tbl tr[data-month="2026-07"]');
await page.waitForSelector('.notice.good');
eq(await page.locator('tbody input[data-input="pct"]').count(), 0);
await page.waitForTimeout(1200);
await shot('10-july-paid');

// 8. the statement of July and its PDF, then the summary of all months
await page.click('.phone-tabs [data-page="statement"]');
await page.waitForSelector('#sheet-scale .st-sheet');
ok((await text('.st-name')) === 'Morrow', 'statement name');
ok((await text('#sheet-scale .st-status.paid')).includes('Paid on '), 'the paid line is on the statement');
await page.waitForTimeout(500);
await shot('11-statement');
await page.click('[data-act="save-pdf"]');
await page.waitForSelector('.modal .modal-title', { timeout: 60000 });
ok((await text('.modal .modal-title')) === 'Manager Morrow - July 2026.pdf', 'pdf name: ' + await text('.modal .modal-title'));
await shot('12-pdf-ready');
const [download] = await Promise.all([page.waitForEvent('download'), page.click('.modal .btn-primary')]);
await download.saveAs(SP + '/out/phone-statement.pdf');
ok(true, 'the PDF was handed over');
await page.keyboard.press('Escape');
await page.click('[data-act="sheet"][data-sheet="summary"]');
await page.waitForSelector('#sheet-scale .st-kpis');
ok((await text('#sheet-scale')).includes('Still to pay'), 'summary sheet');
await page.waitForTimeout(500);
await shot('13-summary');
await page.click('[data-act="save-pdf"]');
await page.waitForSelector('.modal .modal-title', { timeout: 60000 });
eq(await text('.modal .modal-title'), 'Manager Morrow - Summary Jul to Aug 2026.pdf');

// 9. lock and unlock
await page.keyboard.press('Escape');
await page.click('.phone-lock');
await page.waitForSelector('#unlock-pw');
await shot('14-locked');
ok(!(await page.content()).includes('HaloNine'), 'nothing is shown while locked');
await page.fill('#unlock-pw', 'open sesame');
await page.click('[data-act="unlock"]');
await page.waitForSelector('tbody tr');

// 10. what the phone keeps is locked
const stored = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage))));
ok(!stored.includes('HaloNine') && !stored.includes('github_pat_'), 'the phone stores only locked data');
ok(Object.keys(JSON.parse(stored)).every((k) => k.startsWith('cuts.')), 'storage keys: ' + Object.keys(JSON.parse(stored)).join(', '));

writeFileSync(SP + '/out/phone-log.txt', logs.join('\n'));
console.log('phone: all', n, 'checks passed' + (logs.length ? '; console: ' + logs.slice(0, 6).join(' | ') : '; clean console'));
await browser.close();
pc.stop();
server.close();
