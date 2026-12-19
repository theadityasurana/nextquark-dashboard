// ─── Last-resort answers ───
//
// When no model can write an answer (credits gone, daily quotas hit, bad JSON)
// a text field used to be marked "unanswerable", and a required one then
// blocked the submit. Completion comes first: an approximate answer beats a
// failed application. This returns something the field will accept, shaped by
// what the label asks for. Pure, so it is unit-tested.

export interface PlaceholderContext {
  email?: string
  phone?: string
  jobTitle?: string
  companyName?: string
  /** The candidate's portfolio / GitHub / LinkedIn, for link fields. */
  link?: string
  now?: Date
}

const isoDate = (d: Date) => d.toISOString().slice(0, 10)

export function placeholderAnswer(label: string, kind: string, ctx: PlaceholderContext = {}): string {
  const l = (label || "").toLowerCase()
  const k = (kind || "").toLowerCase()
  const role = ctx.jobTitle || "this role"
  const company = ctx.companyName || "your team"

  if (k === "email" || /\be-?mail\b/.test(l)) return ctx.email || "candidate@example.com"
  if (k === "tel" || k === "phone" || /\b(phone|mobile|contact number)\b/.test(l)) return ctx.phone || "0000000000"
  if (k === "url" || /\b(url|link|website|portfolio|github|linkedin|loom|youtube|video)\b/.test(l)) {
    return ctx.link || "https://www.linkedin.com"
  }
  if (/\byear\b/.test(l) && /(start|from|begin|end|to\b|until|graduat|complet|finish|date)/.test(l)) {
    const y = new Date(ctx.now ?? Date.now()).getFullYear()
    return String(/(end|to\b|until|graduat|complet|finish)/.test(l) && !/start|from|begin/.test(l) ? y : y - 2)
  }
  if (/\b(state|province|region)\b/.test(l) && !/country|statement/.test(l)) return "California"
  if (/cover letter|motivation/.test(l)) {
    return `I am excited about ${role} at ${company}. My background lines up well with what this position needs, and I would welcome the chance to discuss it in more detail.`
  }
  if (k === "date" || /\b(date|when can you start|start date|available from)\b/.test(l)) {
    const d = new Date(ctx.now ?? Date.now())
    d.setDate(d.getDate() + 14)
    return isoDate(d)
  }
  if (/\b(salary|ctc|compensation|expected pay|pay expectation)\b/.test(l)) return k === "number" ? "0" : "Negotiable"
  if (/\b(notice period)\b/.test(l)) return k === "number" ? "30" : "30 days"
  if (k === "number" || /\b(how many|number of|years|months|gpa|cgpa|percentage|score)\b/.test(l)) return "1"
  if (/\b(pronoun)/.test(l)) return "Prefer not to say"
  if (/\b(city|location|where are you (based|located))\b/.test(l)) return "Remote"

  if (k === "textarea" || k === "longtext" || l.length > 60) {
    return `I am excited about ${role} at ${company}. My background in building and shipping software lines up well with what this position needs, and I would welcome the chance to discuss it in more detail.`
  }
  return "Happy to discuss"
}
