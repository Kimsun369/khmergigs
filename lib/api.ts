/**
 * lib/api.ts – KhmerGigs API layer (zero-n8n edition)
 *
 * Normal use:
 *  • getAllJobs()          – fetches JOBS_URL once, cached in memory for the session
 *  • getRecommendations() – fully client-side scoring, no network call
 *  • getJobDetails()      – looks up in the in-memory list, no network call
 *  • saveUserPreferences()– the ONE remaining n8n call; only when prefs change
 *
 * Legacy-migration helpers (called at most once per user, never again):
 *  • getUserProfile()  – kept for first-time migration of existing users
 *  • getSavedJobs()    – kept for first-time migration of existing users
 */

import type { FieldKey, Job, JobType, LocationKey, Preferences, RecommendedJob, UserProfile } from "./types"
import type { TelegramUser } from "./telegram"

// ─── Public jobs feed ─────────────────────────────────────────────────────────

const JOBS_URL =
  process.env.NEXT_PUBLIC_JOBS_URL ??
  "https://i4cle9opyc56xch6.public.blob.vercel-storage.com/jobs.json"

// ─── n8n / Worker endpoints (kept only for the two remaining calls) ───────────

const LIVE_WORKER_BASE_URL = "https://khmergigs-api.misty-river-049a.workers.dev"
const TEST_APP = process.env.KG_APP_ENV === "test"
const configuredWorkerBaseUrl = process.env.NEXT_PUBLIC_WORKER_BASE_URL?.trim().replace(/\/+$/, "")
const configuredWorkerIsLive = Boolean(
  configuredWorkerBaseUrl &&
  (configuredWorkerBaseUrl === LIVE_WORKER_BASE_URL || configuredWorkerBaseUrl.startsWith(LIVE_WORKER_BASE_URL + "/")),
)
// Test mode fails closed: without a test Worker, profile reads/writes stay local.
const WORKER_BASE = TEST_APP
  ? configuredWorkerIsLive ? "" : configuredWorkerBaseUrl || ""
  : configuredWorkerBaseUrl || LIVE_WORKER_BASE_URL
/** Kept exported in case other files import it. */
export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "https://khmergigs.app.n8n.cloud"
const SAVE_PREFS_WORKER_URL = WORKER_BASE ? WORKER_BASE + "/preferences/save" : ""
const PROFILE_WORKER_URL = WORKER_BASE ? WORKER_BASE + "/profile" : ""
const SAVED_WORKER_URL = WORKER_BASE ? WORKER_BASE + "/saved" : ""

// ─── Normalization lookup tables ──────────────────────────────────────────────

const fieldLabels: Record<FieldKey, string> = {
  hotel: "Hotel & Hospitality",
  tech: "Tech & IT",
  marketing: "Marketing",
  health: "Health",
  finance: "Finance",
  education: "Education",
  construction: "Construction",
  logistics: "Logistics",
  any: "General",
}

const typeLabels: Record<JobType, string> = {
  "full-time": "Full-time",
  "part-time": "Part-time",
  internship: "Internship",
  freelance: "Freelance",
}

const locationLabels: Record<LocationKey, string> = {
  "phnom-penh": "Phnom Penh",
  "siem-reap": "Siem Reap",
  provinces: "Provinces",
  remote: "Remote",
}

// ─── Normalization helpers ─────────────────────────────────────────────────────

function normalizeType(raw: string): JobType {
  const s = raw.toLowerCase()
  if (s.includes("full")) return "full-time"
  if (s.includes("part")) return "part-time"
  if (s.includes("intern")) return "internship"
  if (s.includes("freelance") || s.includes("contract")) return "freelance"
  return "full-time"
}

function normalizeField(raw: string): FieldKey {
  const s = raw.toLowerCase()
  // NOTE: "it" is a very short token that appears inside "hospitality".
  // We check hospitality/hotel/tourism first to avoid false matches.
  if (/hotel|hospitality|tourism/.test(s)) return "hotel"
  // Use word-boundary-aware check for "it" and "tech" to avoid matching
  // "it" inside words like "marketing", "hospitality", etc.
  if (/\bit\b|tech|software|developer/.test(s)) return "tech"
  if (/market/.test(s)) return "marketing"
  if (/health|medical|nurse/.test(s)) return "health"
  if (/finance|account|bank/.test(s)) return "finance"
  if (/education|teach/.test(s)) return "education"
  if (/construct|engineer/.test(s)) return "construction"
  if (/logistic|supply|driver|warehouse/.test(s)) return "logistics"
  return "any"
}

function normalizeLocation(raw: string): LocationKey {
  const s = raw.toLowerCase()
  if (s.includes("phnom penh")) return "phnom-penh"
  if (s.includes("siem reap")) return "siem-reap"
  if (/remote|online|anywhere/.test(s)) return "remote"
  if (s.trim().length > 0) return "provinces"
  return "provinces"
}

function normalizePostingTimestamp(raw: string): string {
  const value = raw.trim()
  if (!value) return ""
  if (/^\d{10}$/.test(value)) return new Date(Number(value) * 1000).toISOString()
  if (/^\d{13}$/.test(value)) return new Date(Number(value)).toISOString()
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString()
}

/** Human-readable "X days ago" derived from an ISO date string. */
function postedAgo(raw: string): string {
  if (!raw) return ""
  try {
    const ms = Date.now() - new Date(raw).getTime()
    if (isNaN(ms)) return ""
    const days = Math.floor(ms / 86_400_000)
    if (days === 0) return "Today"
    if (days === 1) return "Yesterday"
    if (days < 7) return `${days} days ago`
    const weeks = Math.floor(days / 7)
    if (weeks < 5) return `${weeks} week${weeks > 1 ? "s" : ""} ago`
    const months = Math.floor(days / 30)
    return `${months} month${months > 1 ? "s" : ""} ago`
  } catch {
    return raw
  }
}

/** Maps one raw jobs.json row to the app's Job type. Returns null if id or title is missing. */
function rawText(raw: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = raw[key]
    if (typeof value === "string" && value.trim()) return value.trim()
    if (typeof value === "number" && Number.isFinite(value)) return String(value)
    if (Array.isArray(value)) {
      const items = value.map((item) => String(item ?? "").trim()).filter(Boolean)
      if (items.length) return items.join(", ")
    }
  }
  return ""
}

function rawList(raw: Record<string, unknown>, ...keys: string[]): string[] | undefined {
  for (const key of keys) {
    const value = raw[key]
    if (Array.isArray(value)) {
      const items = value.map((item) => String(item ?? "").trim()).filter(Boolean)
      if (items.length) return items
    }
    if (typeof value === "string" && value.trim()) {
      const text = value.trim()
      try {
        const parsed: unknown = JSON.parse(text)
        if (Array.isArray(parsed)) {
          const items = parsed.map((item) => String(item ?? "").trim()).filter(Boolean)
          if (items.length) return items
        }
      } catch {
        // Treat non-JSON descriptions as plain text below.
      }
      const items = text.split(/\r?\n|\s*[•●▪]\s*/).map((item) => item.trim()).filter(Boolean)
      if (items.length) return items
    }
  }
  return undefined
}

function mapRawJob(raw: Record<string, unknown>): Job | null {
  const id = rawText(raw, "id")
  const title = rawText(raw, "title")
  if (!id || !title) return null

  const company = rawText(raw, "company", "organisation", "organization")
  const companyDisplay =
    !company || company === "N/A" ? "Company not listed" : company

  const rawLocation = rawText(raw, "location")
  const locationKey = normalizeLocation(rawLocation)
  // Use the raw text if it's more specific than the generic label.
  const locationLabel =
    rawLocation.trim().length > 0 ? rawLocation.trim() : locationLabels[locationKey]

  const jobTypeRaw = rawText(raw, "jobType", "job_type", "type")
  const typeKey = normalizeType(jobTypeRaw)
  const hasKnownJobType = /full|part|intern|freelance|contract/i.test(jobTypeRaw)
  const typeLabel = hasKnownJobType
    ? typeLabels[typeKey]
    : /^(unknown|n\/a|na|none|null|undefined|-)$/i.test(jobTypeRaw.trim())
      ? ""
      : jobTypeRaw.trim()

  const sectorRaw = rawText(raw, "sector", "field")
  const fieldKey = normalizeField(sectorRaw)

  // Prefer the publisher's original timestamp over any time the feed importer
  // refreshed the row. Telegram scraper feeds should populate one of these
  // source-date fields when available.
  const rawPostedAt =
    rawText(raw, "telegramPostedAt", "telegramMessageDate", "telegramDate", "messageDate",
      "sourcePostedAt", "sourceDate", "publishedAt", "published_at", "publishedDate",
      "postedDate", "datePosted", "posted_at", "postDate", "post_date", "date", "postedAt") ||
    ""
  const normalizedPostedAt = normalizePostingTimestamp(rawPostedAt)

  return {
    id,
    title,
    company: companyDisplay,
    locationKey,
    locationLabel,
    type: hasKnownJobType ? typeKey : null,
    typeLabel,
    fieldKey,
    fieldLabel: sectorRaw.trim() || fieldLabels[fieldKey],
    salary: rawText(raw, "salary"),
    applyUrl: rawText(raw, "applyUrl", "apply_url", "link", "url"),
    summary: rawText(raw, "summary", "description", "jobDescription", "job_description") || undefined,
    responsibilities: rawList(raw, "responsibilities", "duties"),
    requirements: rawList(raw, "requirements", "qualifications"),
    benefits: rawList(raw, "benefits", "perks"),
    postedAgo: postedAgo(normalizedPostedAt),
    postedAt: normalizedPostedAt,
    fetchedAt: normalizePostingTimestamp(rawText(raw, "dateFetched", "date_fetched", "fetchedAt")),
    seniority: rawText(raw, "seniority") || undefined,
    skills: rawText(raw, "skills") || undefined,
    language: rawText(raw, "language", "languages") || undefined,
    source: rawText(raw, "source", "source_name") || undefined,
    closingDate: rawText(raw, "closingDate", "closing_date", "deadline") || undefined,
  }
}

// ─── In-memory cache ──────────────────────────────────────────────────────────

let _cachedJobs: Job[] | null = null
let _fetchPromise: Promise<Job[]> | null = null

/**
 * Fetches and returns all jobs from JOBS_URL.
 * The result is cached in memory for the lifetime of the session;
 * repeated calls are free.
 */
export async function getAllJobs(): Promise<Job[]> {
  if (_cachedJobs !== null) return _cachedJobs

  // Deduplicate concurrent calls: reuse the same promise if one is in-flight.
  if (_fetchPromise) return _fetchPromise

  _fetchPromise = (async () => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10_000)
    try {
      // Fetch the public feed and direct listings together to reduce startup latency.
      const directRequest = typeof window !== "undefined"
        ? fetch("/api/jobs/direct", { cache: "no-store" }).catch(() => null)
        : Promise.resolve(null)
      const [res, directRes] = await Promise.all([
        fetch(JOBS_URL, { signal: controller.signal }),
        directRequest,
      ])
      if (!res.ok) throw new Error(`jobs.json fetch failed: ${res.status}`)
      const data = (await res.json()) as { jobs: Record<string, unknown>[] }
      const externalJobs = (data.jobs ?? []).reduce<Job[]>((acc, raw) => {
        const j = mapRawJob(raw)
        if (j) acc.push(j)
        return acc
      }, [])

      let directJobs: Job[] = []
      if (directRes) {
        try {
          if (directRes.ok) {
            const directData = await directRes.json()
            if (Array.isArray(directData.jobs)) directJobs = directData.jobs
          }
        } catch {
          // Graceful degradation if direct endpoint fails
        }
      }

      // Sort direct jobs: featured first, then newest
      const sortedDirect = directJobs.sort((a, b) => {
        if (a.isFeatured && !b.isFeatured) return -1
        if (!a.isFeatured && b.isFeatured) return 1
        return new Date(b.postedAt || 0).getTime() - new Date(a.postedAt || 0).getTime()
      })

      const combined = [...sortedDirect, ...externalJobs]
      _cachedJobs = combined
      return combined
    } finally {
      clearTimeout(timer)
      _fetchPromise = null
    }
  })()

  return _fetchPromise
}

// ─── Client-side scoring / recommendations ────────────────────────────────────

const MAX_JOB_AGE_MS = 30 * 24 * 60 * 60 * 1000
export const MATCH_MIN = 0

function parseJobDate(value?: string): number | undefined {
  if (!value) return undefined
  // Keep date-only closing dates active through the end of that local day.
  const dateOnly = value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  const date = dateOnly
    ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]), 23, 59, 59, 999)
    : new Date(value)
  const timestamp = date.getTime()
  return Number.isFinite(timestamp) ? timestamp : undefined
}

/**
 * Exclude listings past their stated closing date. For listings without one,
 * use publisher posting date, then first fetched date, as a 30-day stale cutoff.
 */
export function isJobExpired(job: Pick<Job, "closingDate" | "postedAt" | "fetchedAt">, now = Date.now()): boolean {
  const closingTimestamp = parseJobDate(job.closingDate)
  if (closingTimestamp !== undefined) return closingTimestamp < now

  const referenceTimestamp = parseJobDate(job.postedAt) ?? parseJobDate(job.fetchedAt)
  return referenceTimestamp !== undefined && now - referenceTimestamp > MAX_JOB_AGE_MS
}

/**
 * Client-side recommendation engine.
 * Scores all jobs, filters expired ones, sorts by score then recency, returns top 10.
 */
export async function getRecommendations(
  prefs: Preferences,
  // kept for API compatibility with existing call-sites
  _telegramUserId?: number,
): Promise<RecommendedJob[]> {
  const jobs = await getAllJobs()

  type Scored = { job: Job; matchedPreferenceCount: number; preferenceCount: number }
  const scored: Scored[] = []

  for (const job of jobs) {
    if (isJobExpired(job)) continue

    const preferenceCount = [prefs.jobType, prefs.field, prefs.location].filter(Boolean).length
    let matchedPreferenceCount = 0

    if (prefs.jobType && job.type === prefs.jobType) matchedPreferenceCount += 1
    if (prefs.field && (job.fieldKey === prefs.field || job.fieldKey === "any")) matchedPreferenceCount += 1
    if (prefs.location && (job.locationKey === prefs.location || job.locationKey === "remote")) matchedPreferenceCount += 1

    if (preferenceCount > 0 && matchedPreferenceCount / preferenceCount > MATCH_MIN) {
      scored.push({ job, matchedPreferenceCount, preferenceCount })
    }
  }

  // Sort equal scores by publisher date, newest first.
  scored.sort((a, b) => {
    const aMatch = a.preferenceCount ? a.matchedPreferenceCount / a.preferenceCount : 0
    const bMatch = b.preferenceCount ? b.matchedPreferenceCount / b.preferenceCount : 0
    if (bMatch !== aMatch) return bMatch - aMatch
    const aDate = parseJobDate(a.job.postedAt) ?? parseJobDate(a.job.fetchedAt) ?? 0
    const bDate = parseJobDate(b.job.postedAt) ?? parseJobDate(b.job.fetchedAt) ?? 0
    return bDate - aDate
  })

  const top10 = scored.slice(0, 10)

  return top10.map(({ job, matchedPreferenceCount, preferenceCount }): RecommendedJob => {
    const match = preferenceCount > 0 ? Math.round((matchedPreferenceCount / preferenceCount) * 100) : 0

    // Build a human-friendly match reason.
    const reasons: string[] = []
    if (prefs.field && job.fieldKey === prefs.field) {
      reasons.push(fieldLabels[job.fieldKey])
    }
    if (prefs.location && job.locationKey === prefs.location) {
      reasons.push(locationLabels[job.locationKey])
    } else if (job.locationKey === "remote") {
      reasons.push("Remote")
    }
    if (prefs.jobType && job.type === prefs.jobType) {
      reasons.push(typeLabels[job.type])
    }

    const matchReason = `Matches ${matchedPreferenceCount} of ${preferenceCount} selected preferences${reasons.length ? ` (${reasons.join(", ")})` : ""}`

    return { ...job, match, matchReason, matchedPreferenceCount, preferenceCount }
  })
}

/**
 * Returns the full Job object for a given id, looked up in the in-memory list.
 * Zero network calls — always uses the cached jobs list.
 */
export async function getJobDetails(id: string): Promise<Job | null> {
  try {
    const jobs = await getAllJobs()
    return jobs.find((j) => j.id === id) ?? null
  } catch (err) {
    console.error("[api] getJobDetails failed", err)
    throw new Error("We couldn't load this job right now. Please try again.")
  }
}

// ─── Preferences → n8n (the ONE remaining write) ──────────────────────────────

/** POSTs JSON with a timeout. */
async function postJson<T>(url: string, body: unknown, timeoutMs = 10000): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    if (!res.ok) {
      throw new Error(`Request to ${url} failed with status ${res.status}`)
    }
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

/** Telegram's signed launch data. Empty outside Telegram. */
function getInitData(): string {
  if (typeof window === "undefined") return ""
  return (window as any).Telegram?.WebApp?.initData ?? ""
}

export interface SavePreferencesResult {
  success: boolean
  userId: string
}

/**
 * Persists the user's preferences to the Google Sheet via n8n.
 * Must only be called when the user completes/saves onboarding — never on app open.
 */
export async function saveUserPreferences(
  preferences: Preferences,
  telegramUserId?: number,
  _telegramUser?: Pick<TelegramUser, "first_name" | "username">,
): Promise<SavePreferencesResult> {
  if (!SAVE_PREFS_WORKER_URL) {
    return { success: true, userId: telegramUserId ? String(telegramUserId) : "" }
  }

  try {
    await postJson(SAVE_PREFS_WORKER_URL, {
      initData: getInitData(),
      job_type: preferences.jobType,
      field: preferences.field,
      location: preferences.location,
    })
    return {
      success: true,
      userId: telegramUserId ? String(telegramUserId) : "",
    }
  } catch (err) {
    console.error("[api] saveUserPreferences failed", err)
    throw new Error("Couldn't save your preferences. Please try again.")
  }
}

// ─── Legacy migration helpers (called at most once per user) ──────────────────

/**
 * Loads a saved profile from n8n.
 * Only called once for existing users who have no local "prefs" storage yet.
 * After the first successful load the result is written to storage and this
 * function is never called again for that user.
 */
export async function getUserProfile(telegramUserId: number): Promise<UserProfile | null> {
  if (!PROFILE_WORKER_URL) return null
  try {
    const data = await postJson<{ success: boolean; user: any | null }>(
      PROFILE_WORKER_URL,
      { initData: getInitData() },
    )
    const u = data.user
    if (!u) return null
    return {
      telegram_user_id: String(u.telegramUserId ?? telegramUserId),
      first_name: u.firstName ?? u.first_name,
      username: u.username,
      job_type: u.jobType ?? u.job_type ?? null,
      field: u.field ?? null,
      location: u.location ?? null,
    }
  } catch (err) {
    console.error("[api] getUserProfile failed", err)
    return null
  }
}

/**
 * Fetches the user's saved jobs from n8n.
 * Only called once for existing users who have no "saved_count" key in storage yet.
 */
export async function getSavedJobs(telegramUserId?: number): Promise<Job[]> {
  if (!telegramUserId || !SAVED_WORKER_URL) return []
  try {
    const data = await postJson<{ success: boolean; jobs: Job[] }>(SAVED_WORKER_URL, {
      initData: getInitData(),
    })
    return data.jobs ?? []
  } catch (err) {
    console.error("[api] getSavedJobs failed", err)
    return []
  }
}
