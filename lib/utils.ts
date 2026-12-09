import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import type { Job } from './types'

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
export function buildJobUrl(jobId: string): string {
  const appShortName = process.env.NEXT_PUBLIC_TG_APP_SHORT_NAME?.trim()
  if (!appShortName) {
    return `https://khmergigsinterface.vercel.app?job=${encodeURIComponent(jobId)}`
  }

  const shortId = jobId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 12)
  const baseParam = `job_${shortId}`
  const userId =
    typeof window !== 'undefined'
      ? (window as any).Telegram?.WebApp?.initDataUnsafe?.user?.id
      : undefined

  let startParam = baseParam
  if (userId !== undefined && userId !== null && String(userId).trim() !== '') {
    const withRef = `${baseParam}_r_${String(userId).replace(/[^A-Za-z0-9_-]/g, '')}`
    if (withRef.length <= 64) {
      startParam = withRef
    }
  }

  return `https://t.me/khmergigbot/${appShortName}?startapp=${startParam}`
}

export const SHARE_CARD_LABELS = {
  brandHeader: '✅ KhmerGigs · ការងារនៅកម្ពុជា',
  km: {
    header: '🇰🇭 ភាសាខ្មែរ',
    location: '📍 ទីតាំង៖',
    salary: '💰 ប្រាក់ខែ៖',
    type: '🕒 ប្រភេទ៖',
    closes: '📅 ផុតកំណត់៖',
    negotiable: 'ចរចា',
  },
  en: {
    header: '🇬🇧 English',
    location: '📍 Location:',
    salary: '💰 Salary:',
    type: '🕒 Type:',
    closes: '📅 Closes:',
    negotiable: 'Negotiable',
  },
  cta: '👇 ចុចប៊ូតុងខាងក្រោម · Tap the button below',
  button: '👉 បើកការងារ · Open job',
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
  return lower !== 'not specified' && lower !== 'n/a' && lower !== 'company not listed'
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
export function buildShareCardText(job: Job, options?: { html?: boolean }): string {
  const html = options?.html ?? false
  const fmt = (s: string) => {
    const noAsterisks = s.replace(/\*/g, '').trim()
    return html ? escapeHtml(noAsterisks) : noAsterisks
  }

  const lines: string[] = [SHARE_CARD_LABELS.brandHeader, '']
  const title = fmt(job.title || 'KhmerGigs Job')
  lines.push(html ? `💼 <b>${title}</b>` : `💼 ${title}`)

  if (isRealValue(job.company)) {
    lines.push(`🏢 ${fmt(job.company)}`)
  }

  const hasLocation = isRealValue(job.locationLabel)
  const hasSalary = isRealValue(job.salary)
  const hasType = isRealValue(job.typeLabel)
  const hasClosing = isRealValue(job.closingDate)

  const kmLines: string[] = []
  if (hasLocation) kmLines.push(`${SHARE_CARD_LABELS.km.location} ${fmt(translateCityKm(job.locationLabel!))}`)
  if (hasSalary) kmLines.push(`${SHARE_CARD_LABELS.km.salary} ${fmt(formatSalary(job.salary!, 'km'))}`)
  if (hasType) kmLines.push(`${SHARE_CARD_LABELS.km.type} ${fmt(job.typeLabel!)}`)
  if (hasClosing) kmLines.push(`${SHARE_CARD_LABELS.km.closes} ${fmt(job.closingDate!)}`)

  if (kmLines.length > 0) {
    lines.push('')
    lines.push(SHARE_CARD_LABELS.km.header)
    lines.push(...kmLines)
  }

  const enLines: string[] = []
  if (hasLocation) enLines.push(`${SHARE_CARD_LABELS.en.location} ${fmt(job.locationLabel!)}`)
  if (hasSalary) enLines.push(`${SHARE_CARD_LABELS.en.salary} ${fmt(formatSalary(job.salary!, 'en'))}`)
  if (hasType) enLines.push(`${SHARE_CARD_LABELS.en.type} ${fmt(job.typeLabel!)}`)
  if (hasClosing) enLines.push(`${SHARE_CARD_LABELS.en.closes} ${fmt(job.closingDate!)}`)

  if (enLines.length > 0) {
    lines.push('')
    lines.push(SHARE_CARD_LABELS.en.header)
    lines.push(...enLines)
  }

  lines.push('')
  lines.push(SHARE_CARD_LABELS.cta)

  return lines.join('\n')
}

/**
 * Builds a clean plain-text share message for fallback channels.
 */
export function buildShareMessage(job: Job): string {
  const card = buildShareCardText(job, { html: false })
  const appUrl = buildJobUrl(job.id)
  return `${card}\n${appUrl}`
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
  const fullText = buildShareMessage(job)
  const appUrl = buildJobUrl(job.id)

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
