import type { ElementDescriptor, FieldHandler, HandlerContext } from "./base"

/**
 * Plain text inputs and textareas — the catch-all, so it runs LAST.
 *
 * Uses the native value setter plus explicit input/change events: React's
 * synthetic event system ignores a direct `.value` assignment, which is why
 * values appeared to be set but vanished on blur.
 */
export const textHandler: FieldHandler = {
  name: "text",
  priority: 90,

  canHandle(d: ElementDescriptor): boolean {
    if (d.tag === "textarea") return true
    if (d.tag !== "input") return false
    const t = (d.type || "text").toLowerCase()
    return ["text", "email", "tel", "url", "number", "search", ""].includes(t)
  },

  vmCode(ctx: HandlerContext): string {
    return `
const el = nqDeepOne('[${ctx.targetAttr}="1"]');
if (!el) return { handled: true, filled: false, reason: 'element-vanished' };

const IS_NUMBER = (el.type || '').toLowerCase() === 'number';
let WANT = ${JSON.stringify(ctx.value)};
// ─── Number inputs accept digits only ───
//
// A type=number box silently drops "I have approximately 4 months of ..." —
// the browser rejects non-numeric text — so the field stayed empty, the picker
// recovery below then read some OTHER widget's options ("Yes / No / Before
// October 2024") and the run looped on CGPA and months-of-experience until it
// gave up. Reduce the answer to its first number; with none, use the field's
// minimum or 0. An approximate number beats an empty required field.
if (IS_NUMBER) {
  const m = String(WANT).replace(/,/g, '').match(/-?\\d+(?:\\.\\d+)?/);
  const step = parseFloat(el.step || '');
  let n = m ? m[0] : (el.min || '0');
  if (Number.isInteger(step) && n.includes('.')) n = String(Math.round(parseFloat(n)));
  if (el.max !== '' && el.max != null && parseFloat(n) > parseFloat(el.max)) n = el.max;
  if (el.min !== '' && el.min != null && parseFloat(n) < parseFloat(el.min)) n = el.min;
  WANT = n;
}
// ─── URL inputs need a URL ───
// Ashby's "Video (link via Loom, YouTube…)" is type=url and got a prose answer,
// which the form rejects on submit. Use a link from the answer; else the
// candidate's portfolio/GitHub/LinkedIn (ctx.fallbackUrl); else a LinkedIn
// URL, so the required field is at least valid.
if ((el.type || '').toLowerCase() === 'url' && !/^https?:\\/\\/\\S+$/i.test(String(WANT).trim())) {
  const m = String(WANT).match(/https?:\\/\\/\\S+/i) || String(WANT).match(/\\b(?:www\\.)?[a-z0-9-]+\\.[a-z]{2,}(?:\\/\\S*)?/i);
  WANT = m ? (m[0].startsWith('http') ? m[0] : 'https://' + m[0]) : ${JSON.stringify(ctx.fallbackUrl || "https://www.linkedin.com")};
}
if ((el.value || '').trim() === WANT.trim() && WANT.trim()) {
  // ─── Already showing is not the same as already committed ───
  // A web component (SmartRecruiters' <spl-input>) keeps its own copy of the
  // value. A value written earlier without composed events, or pre-filled by
  // the portal's résumé parser and then overwritten, shows in the inner box
  // while the component still holds the old one, and the form then rejects
  // it ("Provided emails do not match"). Re-announce the value so the host
  // syncs; it is a no-op for a plain input.
  if (el.getRootNode() !== document) {
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    el.dispatchEvent(new FocusEvent('blur', { composed: true }));
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
  }
  return { handled: true, filled: true, reason: 'already-correct' };
}

const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;

el.scrollIntoView({ block: 'center' });
el.focus();
await sleep(rnd(120, 320));

// ─── Typed, not pasted ───
//
// Setting .value assigns the whole string in a single tick with no keydown,
// keypress or keyup at all. Kernel's bot-detection guide names uniform typing
// speed as a giveaway; an entire field appearing instantly, with no key events
// behind it, is a stronger one. A real Lever submission came back "flagged as
// possible spam", and this is the most visible bot signal we control.
//
// Phase 1 already types character by character. This brings the handler that
// fills everything else into line: per-character events, a jittered delay, and
// an occasional longer pause of the kind a person makes without meaning to.
//
// Long values are still assigned outright — nobody hand-types a 400-character
// cover letter into a single-line box, and pretending otherwise costs seconds
// per field for no gain.
if (WANT.length > 120) {
  if (setter) setter.call(el, WANT); else el.value = WANT;
  el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
} else {
  if (setter) setter.call(el, ''); else el.value = '';
  el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  for (let i = 0; i < WANT.length; i++) {
    const ch = WANT[i];
    el.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true, composed: true }));
    if (setter) setter.call(el, el.value + ch); else el.value += ch;
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true, composed: true }));
    // Roughly 45-110ms between keys, with the odd hesitation.
    await sleep(Math.random() < 0.07 ? rnd(180, 420) : rnd(45, 110));
  }
}
el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
await sleep(rnd(100, 250));
el.blur();
el.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
el.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
await sleep(180);

let got = (el.value || '').trim();

// ─── A box that empties itself is a picker in disguise ───
//
// Lever's "Current location" looks like a plain text input — no role, no
// aria-controls, nothing typeahead recognises — so it lands here. Typing into it
// appears to work and then Lever CLEARS it on blur, because the real value lives
// in a hidden #selected-location that only a suggestion click sets. This handler
// reported value-did-not-stick three times in one run and the field stayed
// empty, which blocked the submit.
//
// Rather than reroute the field (HackerRank's location genuinely is free text and
// must keep working), recover only in the case that actually failed: the value
// vanished, so retype it and take the suggestion the widget offered.
// Never for number inputs: they have no suggestions, and the global option
// selector would pick up an unrelated widget's choices.
if (!got && !IS_NUMBER) {
  el.focus();
  if (setter) setter.call(el, WANT); else el.value = WANT;
  el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  await waitForMutation(3000, 250);

  const opts = Array.from(document.querySelectorAll(${JSON.stringify(ctx.optionSelector)}))
    .filter((n) => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
  const texts = opts.map((n) => (n.innerText || n.textContent || '').replace(/\\s+/g, ' ').trim());
  const idx = bestIndex(WANT, texts);
  if (idx >= 0) {
    const n = opts[idx];
    n.scrollIntoView({ block: 'nearest' });
    ['mousedown', 'mouseup', 'click'].forEach((t) => {
      try { n.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, composed: true, view: window, button: 0 })); } catch {}
    });
    await waitForMutation(1500, 200);
    got = (el.value || '').trim();
    if (got) {
      return { handled: true, filled: true, reason: 'picked-suggestion', picked: texts[idx], options: texts };
    }
  }
  if (texts.length) {
    return { handled: true, filled: false, reason: 'no-matching-option', options: texts, needsModelChoice: true };
  }
}

const ok = got.length > 0;
return { handled: true, filled: ok, reason: ok ? 'typed' : 'value-did-not-stick', picked: got };
`
  },
}
