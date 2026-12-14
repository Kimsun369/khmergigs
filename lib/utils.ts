import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import type { Job } from './types'
import { t, translateDynamicToKhmer } from './translation'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Opens a job application URL.
 * When running inside a Telegram iframe (window.self !== window.top) it uses
 * window.open with noopener,noreferrer; otherwise it does a top-level navigation.
 */
export function openApplyUrl(url: string): void {
  if (!url) return
  if (typeof window === 'undefined') return
  if (window.self !== window.top) {
    window.open(url, '_blank', 'noopener,noreferrer')
  } else {
    window.location.href = url
  }
}

/**
 * Builds a shareable job URL that opens the job directly in the Telegram Mini App
 * (or falls back to the Vercel web URL if NEXT_PUBLIC_TG_APP_SHORT_NAME is unset).
 */
function resolveSharerUserId(sharerUserId?: string | number) {
  const userId = sharerUserId ?? (
    typeof window !== 'undefined'
      ? (window as any).Telegram?.WebApp?.initDataUnsafe?.user?.id
      : undefined
  )
  return userId === undefined || userId === null
    ? undefined
    : String(userId).replace(/[^0-9]/g, '')
}

const LIVE_TG_BOT_USERNAME = "khmergigbot"
const LIVE_SITE_URL = "https://khmergigsinterface.vercel.app"

function isTestApp(): boolean {
  return process.env.KG_APP_ENV === "test"
}

function getSiteUrl(): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim()
  if (configured) return configured
  return isTestApp() ? "" : LIVE_SITE_URL
}

function getBotUsername(): string {
  const configured = process.env.NEXT_PUBLIC_TG_BOT_USERNAME?.trim().replace(/^@/, "")
  if (configured) return configured
  return isTestApp() ? "" : LIVE_TG_BOT_USERNAME
}

/** Builds a site URL that opens a specific job in the Mini App. */
export function buildWebJobUrl(jobId: string, sharerUserId?: string | number): string {
  const siteUrl = getSiteUrl()
  if (!siteUrl) return ""
  const params = new URLSearchParams({ job: jobId })
  const cleanUserId = resolveSharerUserId(sharerUserId)
  if (cleanUserId) params.set("ref", cleanUserId)
  return siteUrl.replace(/\/+$/, "") + "?" + params.toString()
}

export function buildJobUrl(jobId: string, sharerUserId?: string | number): string {
  const appShortName = process.env.NEXT_PUBLIC_TG_APP_SHORT_NAME?.trim()
  const botUsername = getBotUsername()
  if (isTestApp()) {
    // Require all test destinations so a misconfigured test build never falls
    // back to the live bot or site.
    if (!getSiteUrl() || !appShortName || !botUsername) return ""
  } else {
    if (!appShortName) return buildWebJobUrl(jobId, sharerUserId)
    if (!botUsername) return buildWebJobUrl(jobId, sharerUserId)
  }

  const shortId = jobId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 12)
  const baseParam = "job_" + shortId
  const cleanUserId = resolveSharerUserId(sharerUserId)
  let startParam = baseParam
  if (cleanUserId) {
    const withRef = baseParam + "_r_" + cleanUserId
    if (withRef.length <= 64) {
      startParam = withRef
    }
  }

  return "https://t.me/" + botUsername + "/" + appShortName + "?startapp=" + startParam
}

export const SHARE_CARD_LABELS = {
  km: {
    title: 'មុខតំណែង៖',
    company: 'ក្រុមហ៊ុន៖',
    location: '📍 ទីតាំង៖',
    salary: '💰 ប្រាក់ខែ៖',
    closes: '📅 ផុតកំណត់៖',
    negotiable: 'ចរចា',
  },
  en: {
    title: 'Title:',
    company: 'Company:',
    location: '📍 Location:',
    salary: '💰 Salary:',
    closes: '📅 Closes:',
    negotiable: 'Negotiable',
  },
  button: '🚀 LAUNCH',
  citiesKm: {
    'phnom penh': 'ភ្នំពេញ',
    'siem reap': 'សៀមរាប',
    battambang: 'បាត់ដំបង',
    sihanoukville: 'ព្រះសីហនុ',
    kampot: 'កំពត់',
  } as Record<string, string>,
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function isRealValue(val?: string | null): val is string {
  if (!val) return false
  const trimmed = val.trim()
  if (!trimmed) return false
  const lower = trimmed.toLowerCase()
  return !['not specified', 'not provided', 'not listed', 'n/a', 'unknown', 'tbd', 'company not listed'].includes(lower)
}

function translateCityKm(location: string): string {
  const lower = location.toLowerCase()
  for (const [enCity, kmCity] of Object.entries(SHARE_CARD_LABELS.citiesKm)) {
    if (lower.includes(enCity)) {
      return kmCity
    }
  }
  return location
}

function formatSalary(salary: string, lang: 'km' | 'en'): string {
  const lower = salary.trim().toLowerCase()
  if (lower === 'negotiable' || lower === 'salary negotiable') {
    return SHARE_CARD_LABELS[lang].negotiable
  }
  return salary.trim()
}

/**
 * Builds the clean bilingual job card text for both Telegram HTML cards and plain-text fallback.
 */
export async function buildShareCardText(job: Job, options?: { html?: boolean }): Promise<string> {
  const html = options?.html ?? false
  const fmt = (s: string) => {
    const noAsterisks = s.replace(/\*/g, '').trim()
    return html ? escapeHtml(noAsterisks) : noAsterisks
  }

  const translateValue = async (value: string) => {
    const known = t(value, 'km')
    return known !== value ? known : translateDynamicToKhmer(value)
  }
  const fields = [
    { km: SHARE_CARD_LABELS.km.title, en: SHARE_CARD_LABELS.en.title, value: job.title },
    { km: SHARE_CARD_LABELS.km.company, en: SHARE_CARD_LABELS.en.company, value: job.company },
    { km: SHARE_CARD_LABELS.km.location, en: SHARE_CARD_LABELS.en.location, value: job.locationLabel, formatKm: translateCityKm },
    { km: SHARE_CARD_LABELS.km.salary, en: SHARE_CARD_LABELS.en.salary, value: job.salary, formatEn: (value: string) => formatSalary(value, 'en'), formatKm: (value: string) => formatSalary(value, 'km') },
    { km: SHARE_CARD_LABELS.km.closes, en: SHARE_CARD_LABELS.en.closes, value: job.closingDate },
  ]
  const lines = await Promise.all(fields.map(async ({ km, en, value, formatEn, formatKm }) => {
    if (!isRealValue(value)) return null
    const raw = value.trim()
    const english = formatEn ? formatEn(raw) : raw
    const translated = await translateValue(raw)
    const khmer = formatKm ? formatKm(translated) : translated
    const englishLine = en + " " + fmt(english)
    const khmerLine = km + " " + fmt(khmer)
    return html ? "<b>" + khmerLine + "</b>\n" + englishLine : khmerLine + "\n" + englishLine
  }))
  return lines.filter((line): line is string => line !== null).join('\n')
}

/**
 * Builds a clean plain-text share message for fallback channels.
 */
export async function buildShareMessage(job: Job): Promise<string> {
  return buildShareCardText(job, { html: false })
}

/**
 * Shares a job with 1 tap:
 * 1. Telegram native chat share via openTelegramLink (opens Telegram's forward/chat picker)
 * 2. Mobile Web Share API (native share sheet on iOS/Android)
 * 3. Clipboard copy fallback with confirmation
 *
 * Returns: 'telegram' | 'native' | 'clipboard' | 'failed'
 */
export async function shareJob(job: Job): Promise<'telegram' | 'native' | 'clipboard' | 'failed'> {
  const appUrl = buildJobUrl(job.id)
  if (!appUrl) return 'failed'
  const fullText = await buildShareMessage(job)

  // 1. Telegram WebApp: prepared inline message card via @khmergigbot (Bot API 8.0+)
  try {
    const tg = (window as any).Telegram?.WebApp
    if (typeof tg?.shareMessage === 'function' && tg?.initData) {
      const res = await fetch('/api/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId: job.id, initData: tg.initData }),
      })
      if (res.ok) {
        const data = (await res.json()) as { preparedMessageId?: string }
        if (data?.preparedMessageId) {
          const sent = await new Promise<boolean>((resolve) => {
            tg.shareMessage(data.preparedMessageId, (ok: boolean) => resolve(Boolean(ok)))
          })
          if (sent) return 'telegram'
        }
      }
    }
  } catch {
    // fall through to legacy share flow
  }

  // 2. Telegram WebApp: open Telegram's native share-to-chat dialog
  try {
    const tg = (window as any).Telegram?.WebApp
    if (tg?.openTelegramLink) {
      const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(appUrl)}&text=${encodeURIComponent(fullText)}`
      tg.openTelegramLink(shareUrl)
      return 'telegram'
    }
    if (tg?.switchInlineQuery) {
      tg.switchInlineQuery(job.title, ['users', 'groups', 'channels'])
      return 'telegram'
    }
  } catch {
    // fall through
  }

  // 2. Web Share API (mobile devices)
  try {
    if (typeof navigator !== 'undefined' && navigator.share) {
      await navigator.share({
        title: `${job.title} — KhmerGigs`,
        text: fullText,
        url: appUrl,
      })
      return 'native'
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') return 'failed'
  }

  // 3. Fallback: Copy to clipboard
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(fullText)
      return 'clipboard'
    }
  } catch {
    // clipboard blocked
  }

  return 'failed'
}

/**
 * Lightweight analytics event tracker.
 */
export function trackEvent(
  event: string,
  properties?: Record<string, string | number | boolean>,
): void {
  try {
    const va = (window as any).va
    if (typeof va === 'function') {
      va('event', { name: event, ...properties })
    }
  } catch {
    // ignore tracking failures
  }
}

const USAGE_EVENTS = new Set([
  "new_user",
  "onboarding_done",
  "job_opened",
  "job_shared",
  "shared_job_opened",
  "new_user_from_share",
])

/**
 * Sends the approved usage events through the same-origin API route.
 * Telegram initData is verified server-side; the raw Telegram ID is never
 * included in the event forwarded to n8n.
 */
export function trackUsageEvent(
  event: string,
  properties?: { job_id?: string; source?: "share_button" | "not_for_you" },
): void {
  if (!USAGE_EVENTS.has(event)) return
  if (process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_ENABLE_N8N_EVENTS !== "true") return

  try {
    const initData = (window as any).Telegram?.WebApp?.initData
    if (typeof initData !== "string" || !initData) return

    void fetch("/api/events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event,
        ...(properties?.job_id ? { job_id: properties.job_id } : {}),
        ...(properties?.source ? { source: properties.source } : {}),
        initData,
      }),
      keepalive: true,
    }).catch(() => {
      // Usage tracking must never block the app or trigger a retry.
    })
  } catch {
    // Ignore unavailable browser or Telegram APIs.
  }
}

/**
 * Returns initials from a company name (up to 2 characters).
 */
export function getCompanyInitials(company: string): string {
  if (!company || company === 'N/A' || company === 'Company not listed') return 'KG'
  const words = company.trim().split(/\s+/)
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[1][0]).toUpperCase()
}

/**
 * Returns a consistent color index (0-7) for a company name.
 */
export function getCompanyColorIndex(company: string): number {
  if (!company) return 0
  let h = 0
  for (let i = 0; i < company.length; i++) {
    h = (Math.imul(31, h) + company.charCodeAt(i)) | 0
  }
  return Math.abs(h) % 8
}
