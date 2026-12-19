/**
 * A one-or-more page text PDF with no dependencies, for the files a portal insists
 * on that the candidate never gave us (a cover letter). Helvetica, 11pt, wrapped at
 * 90 characters. Not pretty, but it is a real PDF every ATS accepts and parses.
 */
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")

function wrap(text: string, width = 90): string[] {
  const out: string[] = []
  for (const para of text.replace(/[^\x20-\x7E\n]/g, " ").split("\n")) {
    let line = ""
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if ((line + " " + word).trim().length > width) { out.push(line); line = word } else line = (line + " " + word).trim()
    }
    out.push(line)
  }
  return out
}

export function makeTextPdf(text: string): Buffer {
  const lines = wrap(text)
  const perPage = 50
  const pages: string[][] = []
  for (let i = 0; i < lines.length; i += perPage) pages.push(lines.slice(i, i + perPage))
  if (!pages.length) pages.push([""])

  const objs: string[] = []
  const pageIds = pages.map((_, i) => 4 + i * 2)
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>"
  objs[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
  pages.forEach((p, i) => {
    const stream = "BT /F1 11 Tf 14 TL 56 780 Td " + p.map((l) => `(${esc(l)}) Tj T*`).join(" ") + " ET"
    objs[4 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`
    objs[5 + i * 2] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`
  })

  let pdf = "%PDF-1.4\n"
  const offsets: number[] = []
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = Buffer.byteLength(pdf)
    pdf += `${i} 0 obj\n${objs[i]}\nendobj\n`
  }
  const xref = Buffer.byteLength(pdf)
  pdf += `xref\n0 ${objs.length}\n0000000000 65535 f \n`
  for (let i = 1; i < objs.length; i++) pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`
  pdf += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, "binary")
}
