/**
 * Core ATS sync logic — shared between the HTTP route and the cron job.
 *
 * Extracting this into a lib function means the cron can call it directly
 * instead of making an internal HTTP round-trip through the full network stack.
 */
import { createAdminClient } from '@/lib/supabase/admin'
import { htmlToMarkdown } from '@/lib/html-converter'
import {
  parseJobContent, parseSalaryFromText,
  mapLeverCommitment, mapAshbyEmploymentType, mapSmartRecruitersEmploymentType,
  normalizeExperienceLevel, normalizeJobType,
} from '@/lib/job-parser'
import { jobDedupeKey, stableJobId } from '@/lib/job-identity'

const ATS_APIS = {
  greenhouse:      (id: string) => `https://boards-api.greenhouse.io/v1/boards/${id}/jobs?content=true`,
  lever:           (id: string) => `https://api.lever.co/v0/postings/${id}?mode=json`,
  ashby:           (id: string) => `https://api.ashbyhq.com/posting-api/job-board/${id}`,
  smartrecruiters: (id: string) => `https://api.smartrecruiters.com/v1/companies/${id}/postings`,
}

// Gentle mode (the scheduled sync): the database is small (Supabase Micro) and
// serves live users, so writes are trickled and unchanged jobs are not rewritten.
const GENTLE_ROWS_PER_SEC = 10
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/** Characters Postgres refuses in JSON: NUL and half of a surrogate pair. */
export function cleanText(text: string): string {
  return text.replace(/\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
}

/** Did anything a user sees change? Tracking parameters on the URL don't count. */
export function hasChanges(patch: Record<string, any>, stored: Record<string, any>): boolean {
  return ['title', 'location', 'type', 'salary_range', 'description'].some(k => k in patch && patch[k] !== stored[k])
}

/** ATS request with a timeout; waits and retries when the board rate-limits. */
async function atsFetch(url: string): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (res.status !== 429 || attempt >= 3) return res
    await sleep(2000 * 2 ** attempt)
  }
}

function decodeAndSanitize(content: string): string {
  // First decode any double-encoded HTML entities (e.g. &amp;lt; → &lt; → <)
  let decoded = content
  for (let i = 0; i < 5; i++) {
    const temp = decoded
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
      .replace(/&#x27;/g, "'").replace(/&#x2F;/g, '/')
    if (temp === decoded) break
    decoded = temp
  }
  return decoded
    .replace(/<script[^>]*>.*?<\/script>/gi, '')
    .replace(/<style[^>]*>.*?<\/style>/gi, '')
    .replace(/<iframe[^>]*>.*?<\/iframe>/gi, '')
    .replace(/on\w+="[^"]*"/gi, '')
    .replace(/on\w+='[^']*'/gi, '')
    .trim()
}

function formatSalary(min: string, max: string): string {
  if (min && max) return `$${Number(min).toLocaleString()} - $${Number(max).toLocaleString()}`
  if (min) return `$${Number(min).toLocaleString()}+`
  return 'Competitive salary'
}

/** Strip all HTML tags and decode entities to produce a clean plain-text description snippet. */
function htmlToDescription(html: string, maxLen = 500): string {
  let text = html
  // Iteratively decode and strip — handles content where encoded HTML is nested
  // inside real HTML (e.g. Lark documents served via Greenhouse)
  for (let i = 0; i < 8; i++) {
    const prev = text
    // Decode entities first
    text = text
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
      .replace(/&#x27;/g, "'").replace(/&#x2F;/g, '/')
    // Then strip any tags that became visible after decoding
    text = text.replace(/<[^>]*>/g, ' ')
    if (text === prev) break
  }
  return text.replace(/\s+/g, ' ').trim().substring(0, maxLen)
}

export async function fetchJobsFromAts(atsType: string, atsCompanyId: string): Promise<any[]> {
  if (atsType === 'greenhouse') return fetchGreenhouseJobs(atsCompanyId)
  if (atsType === 'lever')      return fetchLeverJobs(atsCompanyId)
  if (atsType === 'ashby')      return fetchAshbyJobs(atsCompanyId)
  if (atsType === 'smartrecruiters') return fetchSmartRecruitersJobs(atsCompanyId)
  throw new Error(`Unknown ATS type: ${atsType}`)
}

export interface SyncResult {
  addedCount: number
  updatedCount: number
  deletedCount: number
  totalLive: number
  /** Gentle mode ran out of time; run this company again to finish. */
  partial?: boolean
}

/**
 * Sync one company's jobs from its ATS into the database.
 * Returns counts of added/updated/deleted rows.
 */
export async function syncCompanyJobs(companyId: string, atsType: string, atsCompanyId: string, gentle?: { deadline: number }): Promise<SyncResult> {
  const pace = async (rows: number) => { if (gentle) await sleep((rows / GENTLE_ROWS_PER_SEC) * 1000) }
  const outOfTime = () => !!gentle && Date.now() > gentle.deadline
  let partial = false
  const supabase = createAdminClient()
  const tag = `[ats-sync:${atsType}:${atsCompanyId}]`

  console.log(`${tag} fetching jobs from ATS API`)
  const jobs = await fetchJobsFromAts(atsType, atsCompanyId)
  console.log(`${tag} fetched ${jobs.length} live jobs from ATS`)

  const liveJobUrls = jobs.map((j: any) => j.jobUrl).filter(Boolean)
  const liveUrlSet  = new Set(liveJobUrls.map(jobDedupeKey))

  console.log(`${tag} loading company record from DB`)
  const { data: company } = await supabase
    .from('companies')
    .select('name, logo_initial, website, linkedin_url')
    .eq('id', companyId)
    .single()

  if (!company) throw new Error(`Company ${companyId} not found`)
  console.log(`${tag} company="${company.name}"`)

  console.log(`${tag} loading existing jobs from DB`)
  const existingJobs = await loadCompanyJobs(supabase, companyId,
    gentle ? 'id, job_url, experience, title, location, type, salary_range, description' : undefined)
  const existingById = new Map(existingJobs.map(j => [j.id, j]))
  console.log(`${tag} found ${existingJobs.length} existing jobs in DB`)

  // One row per posting: extra rows for the same dedupe key (left over from
  // the old random-id era) are retired below along with expired postings.
  const preferredIds = new Set(jobs.filter((j: any) => j.jobUrl).map((j: any) => stableJobId(company.logo_initial, j.jobUrl, j.title)))
  const { keepByKey, staleIds } = pickStaleJobs(existingJobs, liveUrlSet, preferredIds)
  const existingUrlMap = keepByKey
  const existingExperience = new Map(existingJobs.map(j => [j.id, j.experience as string | null]))

  const today = new Date().toISOString().split('T')[0]
  const toInsert: any[] = []
  const toUpdate: Array<{ id: string; data: any }> = []

  for (const job of jobs) {
    if (!job.jobUrl) continue
    const raw = {
      company_id: companyId,
      company_name: company.name || 'Unknown',
      company_initial: company.logo_initial || '?',
      title: job.title || 'Untitled Position',
      location: job.location || 'Remote',
      type: normalizeJobType(job.type),
      salary_range: job.salaryRange || 'Competitive salary',
      experience: normalizeExperienceLevel(job.experience) || null,
      portal_url: job.jobUrl || '',
      job_url: job.jobUrl || '',
      company_website: company.website || null,
      company_linkedin: company.linkedin_url || null,
      description: job.description || '',
      requirements: job.requirements || [],
      skills: job.skills || [],
      benefits: job.benefits || [],
      detailed_requirements: job.detailedRequirements || job.departments || '',
      education_level: job.educationLevel || null,
      work_authorization: job.workAuthorization || null,
    }
    const jobData: typeof raw = JSON.parse(JSON.stringify(raw, (_k, v) => typeof v === 'string' ? cleanText(v) : v))

    const dedupeKey  = jobDedupeKey(job.jobUrl)
    const existingId = existingUrlMap.get(dedupeKey)

    if (existingId) {
      const patch = updatePatch(jobData)
      if (!gentle || hasChanges(patch, existingById.get(existingId)!)) toUpdate.push({ id: existingId, data: patch })
    } else {
      toInsert.push({
        id: stableJobId(company.logo_initial, job.jobUrl, job.title),
        ...jobData,
        status: 'queued', total_apps: 0, right_swipes: 0, success_rate: 0, avg_time: '-',
        posted_at: today,
      })
    }
  }

  console.log(`${tag} classified: ${toInsert.length} to insert, ${toUpdate.length} to update`)

  let addedCount = 0
  let insertsTried = 0
  if (toInsert.length > 0) {
    console.log(`${tag} inserting ${toInsert.length} new jobs`)
    const CHUNK = 50
    for (let i = 0; i < toInsert.length; i += CHUNK) {
      if (outOfTime()) { partial = true; break }
      insertsTried = i + CHUNK
      const { error, data } = await supabase
        .from('jobs')
        .upsert(toInsert.slice(i, i + CHUNK), { onConflict: 'id', ignoreDuplicates: true })
        .select('id')
      if (!error) {
        const n = data?.length ?? Math.min(CHUNK, toInsert.length - i)
        addedCount += n
        console.log(`${tag} inserted chunk ${Math.floor(i / CHUNK) + 1}: ${n} rows`)
      } else {
        console.error(`${tag} upsert error (chunk ${i}):`, error.message)
      }
      await pace(Math.min(CHUNK, toInsert.length - i))
    }
  }

  let updatedCount = 0
  let updatesTried = 0
  if (toUpdate.length > 0) {
    console.log(`${tag} updating ${toUpdate.length} existing jobs`)
    const CHUNK = gentle ? 1 : 10
    for (let i = 0; i < toUpdate.length; i += CHUNK) {
      if (outOfTime()) { partial = true; break }
      updatesTried = i + CHUNK
      const chunk = toUpdate.slice(i, i + CHUNK)
      const results = await Promise.allSettled(
        chunk.map(({ id, data }) => supabase.from('jobs').update(data).eq('id', id))
      )
      const n = results.filter(r => r.status === 'fulfilled' && !r.value.error).length
      updatedCount += n
      console.log(`${tag} updated chunk ${Math.floor(i / CHUNK) + 1}: ${n}/${chunk.length} rows`)
      await pace(chunk.length)
    }
  }

  let deletedCount = 0
  // An empty feed is more often an ATS hiccup than a company closing every
  // role, so nothing is retired unless the feed returned something.
  if (liveUrlSet.size > 0) {
    if (staleIds.length > 0) {
      const STEP = gentle ? 50 : staleIds.length
      for (let i = 0; i < staleIds.length; i += STEP) {
        if (outOfTime()) { partial = true; break }
        const slice = staleIds.slice(i, i + STEP)
        deletedCount += await retireStaleJobs(supabase, slice, tag)
        await pace(slice.length)
      }
    } else {
      console.log(`${tag} no stale jobs to delete`)
    }
  }

  console.log(`${tag} sync complete — added=${addedCount} updated=${updatedCount} deleted=${deletedCount} live=${liveJobUrls.length}`)

  // Queue jobs with no experience for async LLM enrichment — only those still
  // without one (an enriched level is kept across syncs now).
  const toEnrich = [
    ...toInsert.slice(0, insertsTried).filter(j => !j.experience).map(j => ({ job_id: j.id, job_title: j.title, company_name: j.company_name })),
    ...toUpdate.slice(0, updatesTried).filter(j => !j.data.experience && !existingExperience.get(j.id)).map(j => ({ job_id: j.id, job_title: j.data.title, company_name: j.data.company_name })),
  ]
  if (toEnrich.length > 0) {
    console.log(`${tag} queuing ${toEnrich.length} jobs for LLM experience enrichment`)
    await supabase.from('experience_enrichment_queue')
      .upsert(toEnrich.map(j => ({ job_id: j.job_id, job_title: j.job_title, company_name: j.company_name, status: 'pending' })), { onConflict: 'job_id', ignoreDuplicates: true })
  }

  return { addedCount, updatedCount, deletedCount, totalLive: liveJobUrls.length, ...(partial && { partial }) }
}

/**
 * Fields for re-syncing an existing job. An ATS that leaves a field blank
 * must not wipe what enrichment filled in: every sync used to write
 * experience = null (undoing the LLM level, then re-queuing it),
 * empty skills / requirements / benefits and the "Competitive salary"
 * placeholder over real values.
 */
export function updatePatch<T extends Record<string, any>>(data: T): Partial<T> {
  const out: Record<string, any> = {}
  for (const [k, v] of Object.entries(data)) {
    if (v === null || v === undefined || v === '') continue
    if (Array.isArray(v) && v.length === 0) continue
    if (k === 'salary_range' && v === 'Competitive salary') continue
    out[k] = v
  }
  return out as Partial<T>
}

type ExistingJob = { id: string; job_url: string | null; experience: string | null }

/**
 * Every job row for a company. A bare select is capped at 1,000 rows by
 * PostgREST, which left most of a large board (SpaceX, OpenAI, Anduril)
 * invisible to the sync: never updated, never retired.
 */
export async function loadCompanyJobs(supabase: ReturnType<typeof createAdminClient>, companyId: string, columns = 'id, job_url, experience'): Promise<ExistingJob[]> {
  // Unordered pages: any ORDER BY on this filter makes the planner walk a
  // whole-table index and hit the statement timeout on 30k-row boards.
  // Without an order a page could in theory repeat or skip a row; repeats
  // are dropped by id, and a skipped row is only retired on a later sync.
  const byId = new Map<string, ExistingJob>()
  const PAGE = 1000
  for (let from = 0; ; from += PAGE) {
    let data: ExistingJob[] | null = null
    let error: { message: string } | null = null
    for (let attempt = 0; attempt < 3; attempt++) {
      ;({ data, error } = await supabase
        .from('jobs')
        .select(columns)
        .eq('company_id', companyId)
        .range(from, from + PAGE - 1) as unknown as { data: ExistingJob[] | null; error: { message: string } | null })
      if (!error) break
      await new Promise(r => setTimeout(r, 2000 * (attempt + 1)))
    }
    if (error) throw new Error(`loading existing jobs: ${error.message}`)
    for (const j of data || []) byId.set(j.id, j)
    if (!data || data.length < PAGE) break
  }
  return [...byId.values()]
}

/**
 * Split a company's rows into the one kept per live posting and the rest.
 * Stale = posting no longer in the feed, or a duplicate row for a posting
 * that is (the row whose id matches the current stable id wins).
 */
export function pickStaleJobs(existing: ExistingJob[], liveKeys: Set<string>, preferredIds: Set<string>) {
  const byKey = new Map<string, ExistingJob[]>()
  for (const j of existing) {
    if (!j.job_url) continue
    const k = jobDedupeKey(j.job_url)
    const list = byKey.get(k)
    if (list) list.push(j)
    else byKey.set(k, [j])
  }
  const keepByKey = new Map<string, string>()
  const staleIds: string[] = []
  for (const [k, rows] of byKey) {
    if (!liveKeys.has(k)) { staleIds.push(...rows.map(r => r.id)); continue }
    const keep = rows.find(r => preferredIds.has(r.id)) ?? rows[0]
    keepByKey.set(k, keep.id)
    for (const r of rows) if (r.id !== keep.id) staleIds.push(r.id)
  }
  return { keepByKey, staleIds }
}

/**
 * Remove jobs that left the ATS. A job someone applied to stays (marked
 * closed, hidden from the feed by search_jobs) — deleting it used to delete
 * the user's application rows first, emptying their Applications list.
 * Chunked: thousands of ids in one .in() overflow the request URL.
 */
export async function retireStaleJobs(supabase: ReturnType<typeof createAdminClient>, staleIds: string[], tag: string): Promise<number> {
  const CHUNK = 200
  let retired = 0
  for (let i = 0; i < staleIds.length; i += CHUNK) {
    const ids = staleIds.slice(i, i + CHUNK)
    const { data: applied, error: qErr } = await supabase.from('live_application_queue').select('job_id').in('job_id', ids)
    if (qErr) { console.error(`${tag} application lookup error:`, qErr.message); continue }
    const keep = new Set((applied || []).map((r: any) => r.job_id))
    const toDelete = ids.filter(id => !keep.has(id))
    const toClose = ids.filter(id => keep.has(id))
    if (toClose.length) {
      const { error } = await supabase.from('jobs').update({ status: 'closed' }).in('id', toClose)
      if (error) console.error(`${tag} close error:`, error.message)
      else retired += toClose.length
    }
    if (toDelete.length) {
      const { error } = await supabase.from('jobs').delete().in('id', toDelete)
      if (error) console.error(`${tag} stale job delete error:`, error.message)
      else retired += toDelete.length
    }
  }
  console.log(`${tag} retired ${retired}/${staleIds.length} stale jobs`)
  return retired
}

// ── ATS fetchers (unchanged logic, just moved here) ──────────────────────────

async function fetchGreenhouseJobs(companyId: string) {
  console.log(`[greenhouse:${companyId}] calling API`)
  const response = await atsFetch(ATS_APIS.greenhouse(companyId))
  if (!response.ok) throw new Error(`Greenhouse API returned ${response.status}`)
  const data = await response.json()
  console.log(`[greenhouse:${companyId}] API returned ${data.jobs?.length ?? 0} jobs, parsing`)
  return (data.jobs || []).map((job: any) => {
    let location = 'Remote'
    if (job.location?.name) location = job.location.name
    else if (job.offices?.length) location = job.offices.map((o: any) => o.name).join(', ')
    let description = '', detailedRequirements = '', requirements: string[] = [], skills: string[] = [], benefits: string[] = []
    let jobType = '', experienceLevel = '', salaryMin = '', salaryMax = '', educationLevel = null, workAuthorization = null
    if (job.content) {
      const html = decodeAndSanitize(job.content)
      const parsed = parseJobContent(html, job.title)
      ;({ requirements, skills, benefits, educationLevel, workAuthorization } = parsed)
      jobType = parsed.jobType || ''; experienceLevel = parsed.experienceLevel || ''
      salaryMin = parsed.salaryMin || ''; salaryMax = parsed.salaryMax || ''
      description = htmlToDescription(html)
      detailedRequirements = htmlToMarkdown(html)
    }
    for (const meta of (job.metadata || [])) {
      if (!salaryMin && meta.value_type === 'currency_range' && meta.value) {
        salaryMin = meta.value.min_value?.toString() || ''; salaryMax = meta.value.max_value?.toString() || ''
      }
    }
    return { title: job.title || 'Untitled Position', location, jobUrl: job.absolute_url || '', description, detailedRequirements, type: jobType || 'Full-time', experience: experienceLevel, salaryRange: formatSalary(salaryMin, salaryMax), requirements, skills, benefits, departments: job.departments?.map((d: any) => d.name).join(', ') || '', educationLevel, workAuthorization }
  })
}

async function fetchLeverJobs(companyId: string) {
  console.log(`[lever:${companyId}] calling API`)
  const response = await atsFetch(ATS_APIS.lever(companyId))
  if (!response.ok) throw new Error(`Lever API returned ${response.status}`)
  const data = await response.json()
  console.log(`[lever:${companyId}] API returned ${data?.length ?? 0} jobs, parsing`)
  return (data || []).map((job: any) => {
    const categories = job.categories || {}
    let fullHtml = (job.description || '') + ' ' + (job.additional || '')
    if (Array.isArray(job.lists)) {
      for (const list of job.lists) {
        fullHtml += `<h3>${list.text || ''}</h3><ul>`
        if (typeof list.content === 'string') fullHtml += list.content
        else if (Array.isArray(list.content)) fullHtml += list.content.map((i: any) => `<li>${typeof i === 'string' ? i : i?.content || ''}</li>`).join('')
        fullHtml += '</ul>'
      }
    }
    let description = '', detailedRequirements = '', requirements: string[] = [], skills: string[] = [], benefits: string[] = []
    let jobType = '', experienceLevel = '', salaryMin = '', salaryMax = '', educationLevel = null, workAuthorization = null
    if (fullHtml.trim()) {
      const html = decodeAndSanitize(fullHtml)
      const parsed = parseJobContent(html, job.text)
      ;({ requirements, skills, benefits, educationLevel, workAuthorization } = parsed)
      jobType = parsed.jobType || ''; experienceLevel = parsed.experienceLevel || ''
      salaryMin = parsed.salaryMin || ''; salaryMax = parsed.salaryMax || ''
      description = htmlToDescription(html)
      detailedRequirements = htmlToMarkdown(html)
    }
    const leverType = mapLeverCommitment(categories.commitment || '')
    if (leverType) jobType = leverType
    if (!salaryMin && job.additional) {
      const s = parseSalaryFromText(job.additional)
      if (s) { salaryMin = s.min; salaryMax = s.max }
    }
    return { title: job.text || 'Untitled Position', location: categories.location || 'Remote', jobUrl: job.hostedUrl, description, detailedRequirements, type: jobType || 'Full-time', experience: experienceLevel, salaryRange: formatSalary(salaryMin, salaryMax), requirements, skills, benefits, departments: categories.team || '', educationLevel, workAuthorization }
  })
}

async function fetchAshbyJobs(companyId: string) {
  console.log(`[ashby:${companyId}] calling API`)
  const response = await atsFetch(ATS_APIS.ashby(companyId))
  if (!response.ok) throw new Error(`Ashby API returned ${response.status}`)
  const data = await response.json()
  const jobs = data.jobs || data.postings || data.results || []
  console.log(`[ashby:${companyId}] API returned ${jobs.length} jobs, parsing`)
  return jobs.map((job: any) => {
    const title = job.title || job.name || job.position || 'Untitled Position'
    const jobUrl = job.jobUrl || job.applyUrl || job.url || job.link || ''
    const descContent = job.descriptionHtml || job.description || job.descriptionPlain || job.info?.description || ''
    let description = '', detailedRequirements = '', requirements: string[] = [], skills: string[] = [], benefits: string[] = []
    let jobType = '', experienceLevel = '', salaryMin = '', salaryMax = '', educationLevel = null, workAuthorization = null
    if (descContent) {
      const html = decodeAndSanitize(descContent)
      const parsed = parseJobContent(html, title)
      ;({ requirements, skills, benefits, educationLevel, workAuthorization } = parsed)
      jobType = parsed.jobType || ''; experienceLevel = parsed.experienceLevel || ''
      salaryMin = parsed.salaryMin || ''; salaryMax = parsed.salaryMax || ''
      description = htmlToDescription(html)
      detailedRequirements = htmlToMarkdown(html)
    }
    const ashbyType = mapAshbyEmploymentType(job.employmentType || '')
    if (ashbyType) jobType = ashbyType
    let location = job.location || job.locationName || job.office || 'Remote'
    if (job.isRemote) location = location ? `${location} (${job.workplaceType === 'hybrid' ? 'Hybrid' : 'Remote'})` : 'Remote'
    if (!salaryMin && job.compensation) {
      const comp = job.compensation
      if (comp.min && comp.max) { salaryMin = comp.min.toString(); salaryMax = comp.max.toString() }
      else if (comp.range) { const s = parseSalaryFromText(comp.range); if (s) { salaryMin = s.min; salaryMax = s.max } }
    }
    return { title, location, jobUrl, description, detailedRequirements, type: jobType || 'Full-time', experience: experienceLevel, salaryRange: formatSalary(salaryMin, salaryMax), requirements, skills, benefits, departments: job.department || job.team || '', educationLevel, workAuthorization }
  })
}

async function fetchSmartRecruitersJobs(companyId: string) {
  console.log(`[smartrecruiters:${companyId}] calling API`)
  const baseUrl = ATS_APIS.smartrecruiters(companyId)
  const jobsList: any[] = []
  let offset = 0
  while (true) {
    const response = await atsFetch(`${baseUrl}?offset=${offset}&limit=100`)
    if (!response.ok) throw new Error(`SmartRecruiters API returned ${response.status}`)
    const data = await response.json()
    const page = data.content || data.postings || []
    jobsList.push(...page)
    console.log(`[smartrecruiters:${companyId}] page offset=${offset}: ${page.length} jobs (total so far: ${jobsList.length})`)
    offset += page.length
    if (page.length === 0 || offset >= (data.totalFound ?? 0)) break
  }
  console.log(`[smartrecruiters:${companyId}] fetched ${jobsList.length} jobs total, fetching details + parsing`)
  const results: any[] = []
  for (let i = 0; i < jobsList.length; i += 10) {
    const batch = await Promise.all(jobsList.slice(i, i + 10).map(async (job: any) => {
      const title = job.name || job.title || 'Untitled Position'
      const jobUrl = job.ref || job.applyUrl || ''
      let location = 'Remote'
      if (job.location) {
        const loc = job.location
        const parts = [loc.city, loc.region, loc.country].filter(Boolean)
        if (parts.length) location = parts.join(', ')
        if (loc.remote) location = location !== 'Remote' ? `${location} (Remote)` : 'Remote'
      }
      let jobDetail = job
      if (job.id) {
        try {
          const r = await atsFetch(`https://api.smartrecruiters.com/v1/companies/${companyId}/postings/${job.id}`)
          if (r.ok) jobDetail = await r.json()
        } catch {}
      }
      let fullHtml = ''
      if (jobDetail.jobAd?.sections) {
        for (const section of Object.values(jobDetail.jobAd.sections) as any[]) {
          if (section?.text) fullHtml += section.text + ' '
        }
      }
      let description = '', detailedRequirements = '', requirements: string[] = [], skills: string[] = [], benefits: string[] = []
      let jobType = '', experienceLevel = '', salaryMin = '', salaryMax = '', educationLevel = null, workAuthorization = null
      if (fullHtml) {
        const html = decodeAndSanitize(fullHtml)
        const parsed = parseJobContent(html, title)
        ;({ requirements, skills, benefits, educationLevel, workAuthorization } = parsed)
        jobType = parsed.jobType || ''; experienceLevel = parsed.experienceLevel || ''
        salaryMin = parsed.salaryMin || ''; salaryMax = parsed.salaryMax || ''
        description = htmlToDescription(html)
        detailedRequirements = htmlToMarkdown(html)
      }
      const srType = jobDetail.typeOfEmployment?.label || jobDetail.typeOfEmployment
      if (typeof srType === 'string' && srType) jobType = mapSmartRecruitersEmploymentType(srType)
      if (jobDetail.experienceLevel?.label) experienceLevel = jobDetail.experienceLevel.label
      if (!salaryMin && jobDetail.compensation) {
        salaryMin = jobDetail.compensation.min?.value?.toString() || ''
        salaryMax = jobDetail.compensation.max?.value?.toString() || ''
      }
      return { title, location, jobUrl, description, detailedRequirements, type: jobType || 'Full-time', experience: experienceLevel, salaryRange: formatSalary(salaryMin, salaryMax), requirements, skills, benefits, departments: jobDetail.department?.label || '', educationLevel, workAuthorization }
    }))
    results.push(...batch)
  }
  return results
}
