#!/usr/bin/env node
/**
 * READ-ONLY survey of SmartRecruiters application forms.
 *
 * For each posting: open the posting page in a Kernel stealth browser, open the
 * application, and record (a) every JSON the form loads from oneclick-ui/api
 * (the form's own question config) and (b) every visible control on the page,
 * with its label, kind, required flag and options. Nothing is typed, no Next or
 * Submit is clicked, nothing is sent.
 *
 * Paced: one posting at a time, unhurried waits between steps. A bot check is
 * recorded as "blocked" and left alone — never solved.
 *
 *   node scripts/e2e/sr-survey.mjs <out-dir> <api-url> [<api-url> ...]
 */
import fs from "node:fs"
import path from "node:path"
import Kernel from "@onkernel/sdk"

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")] })
)
const [outDir, ...urls] = process.argv.slice(2)
fs.mkdirSync(outDir, { recursive: true })
const kernel = new Kernel({ apiKey: process.env.KERNEL_API_KEY || env.KERNEL_API_KEY })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const jitter = (base) => base

const OPEN_AND_CAPTURE = (publicationUrl) => `
const captured = [];
page.on('response', async (res) => {
  const u = res.url();
  if (!/oneclick-ui\\/api\\//.test(u) || /autocomplete|i18n|feature-access|winston/.test(u)) return;
  try { const t = await res.text(); captured.push({ url: u.split('?')[0], status: res.status(), body: t.slice(0, 200000) }) } catch {}
});
await page.waitForTimeout(${jitter(4000)});
await page.goto(${JSON.stringify(publicationUrl)}, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(${jitter(10000)});
return { url: page.url(), title: await page.title(), captured };
`

const DUMP = `
return await page.evaluate(() => {
  const clean = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const out = [];
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 };
  const labelOf = (c) => {
    const r = c.getRootNode();
    if (c.id && r.querySelector) { const l = r.querySelector('label[for="' + c.id + '"]'); if (l) return clean(l.textContent) }
    let n = c;
    for (let i = 0; i < 8 && n; i++) {
      n = n.parentElement || (n.parentNode && n.parentNode.host) || null;
      if (!n || !n.querySelector) continue;
      const l = n.querySelector('label,legend,[class*="label"]');
      if (l && clean(l.textContent)) return clean(l.textContent);
      if (n.getAttribute && n.getAttribute('label')) return clean(n.getAttribute('label'));
    }
    return clean(c.getAttribute('aria-label') || c.getAttribute('placeholder') || c.name || c.id);
  };
  const hostOf = (c) => { const h = c.getRootNode().host; return h ? h.tagName.toLowerCase() : '' };
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.matches('input:not([type=hidden]),select,textarea,[role=combobox],[role=radio],[role=checkbox],[role=listbox]') && vis(el)) {
        out.push({
          tag: el.tagName.toLowerCase(), type: el.type || el.getAttribute('role') || '', id: el.id,
          host: hostOf(el), label: labelOf(el).slice(0, 160),
          required: !!(el.required || el.getAttribute('aria-required') === 'true'),
          value: (el.type === 'checkbox' || el.type === 'radio') ? String(el.checked) : clean(el.value).slice(0, 60),
          options: el.tagName === 'SELECT' ? [...el.options].map((o) => clean(o.textContent)).slice(0, 40) : undefined,
        });
      }
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(document);
  const headings = [];
  const hw = (root) => { for (const el of root.querySelectorAll('h1,h2,h3,h4,legend')) if (vis(el)) headings.push(clean(el.textContent).slice(0, 100)); for (const el of root.querySelectorAll('*')) if (el.shadowRoot) hw(el.shadowRoot) };
  hw(document);
  const buttons = [];
  const bw = (root) => { for (const el of root.querySelectorAll('button,spl-button,a[role=button]')) if (vis(el)) buttons.push(clean(el.textContent).slice(0, 50)); for (const el of root.querySelectorAll('*')) if (el.shadowRoot) bw(el.shadowRoot) };
  bw(document);
  const bodyText = clean(document.body.innerText).slice(0, 6000);
  return { controls: out, headings: [...new Set(headings)], buttons: [...new Set(buttons)].filter(Boolean), bodyText };
});
`

for (const raw of urls) {
  const m = raw.match(/companies\/([^/]+)\/postings\/(\d+)/)
  const slug = m ? `${m[1]}-${m[2]}` : raw.replace(/\W+/g, "_").slice(-40)
  const file = path.join(outDir, `${slug}.json`)
  if (fs.existsSync(file)) { console.log("skip (done)", slug); continue }
  const meta = await fetch(raw).then((r) => r.json()).catch(() => null)
  if (!meta?.uuid) { console.log("no posting", slug); fs.writeFileSync(file, JSON.stringify({ raw, error: "posting API returned nothing" })); continue }
  const publicationUrl = `https://jobs.smartrecruiters.com/oneclick-ui/company/${meta.company.identifier}/publication/${meta.uuid}?dcr_ci=${meta.company.identifier}`
  console.log("→", slug, meta.name)
  let b
  try {
    b = await kernel.browsers.create({ stealth: true, timeout_seconds: 300, start_url: meta.postingUrl })
    await sleep(jitter(6000))
    const opened = await kernel.browsers.playwright.execute(b.session_id, { code: OPEN_AND_CAPTURE(publicationUrl), timeout_sec: 90 })
    const dump = await kernel.browsers.playwright.execute(b.session_id, { code: DUMP, timeout_sec: 60 })
    const blocked = /captcha-delivery|Verification Required|Slide right/i.test(JSON.stringify(dump.result || {}).slice(0, 20000)) ||
      /captcha-delivery/.test(String(opened.result?.url || "")) ||
      // DataDome's interstitial: the bare host as the title, an empty body (the
      // challenge sits in a cross-origin iframe the DOM dump cannot see).
      (opened.result?.title === "smartrecruiters.com" && !(dump.result?.bodyText || "").trim())
    const rec = { raw, slug, name: meta.name, company: meta.company?.name, publicationUrl, blocked, opened: opened.result, error: opened.error || dump.error, dom: dump.result }
    fs.writeFileSync(file, JSON.stringify(rec, null, 1))
    console.log(`   ${blocked ? "BLOCKED by bot check — left alone" : "ok"} · ${dump.result?.controls?.length ?? 0} controls · ${opened.result?.captured?.length ?? 0} api responses`)
  } catch (e) {
    console.log("   error", String(e?.message || e).slice(0, 200))
    fs.writeFileSync(file + ".err", String(e?.stack || e))
  } finally {
    if (b) await kernel.browsers.deleteByID(b.session_id).catch(() => {})
  }
  await sleep(jitter(20000))
}
