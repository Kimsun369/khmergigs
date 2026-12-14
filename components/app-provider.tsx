"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import type { Job, Preferences, RecommendedJob } from "@/lib/types"
import type { Locale } from "@/lib/translation"
import {
  getEffectiveTelegramUser,
  getStartParam,
  initTelegram,
  parseJobStartParam,
  type TelegramUser,
} from "@/lib/telegram"
import {
  getAllJobs,
  getRecommendations,
  getSavedJobs,
  getUserProfile,
  isJobExpired,
  saveUserPreferences,
} from "@/lib/api"
import {
  hasSavedJobsInStorage,
  loadPreferences,
  loadSavedJobIds,
  savePreferencesToStorage,
  saveSavedJobIds,
} from "@/lib/storage"
import { trackEvent, trackUsageEvent } from "@/lib/utils"

export type Screen =
  | "checking"
  | "home"
  | "welcome"
  | "onboarding"
  | "loading"
  | "jobs"
  | "saved"
  | "profile"
  | "job-details"
  | "edit-preferences"
  | "employer-portal"

interface AppState {
  screen: Screen
  preferences: Preferences
  savedJobIds: string[]
  savedJobs: Job[]
  recommendedJobs: Job[]
  setRecommendedJobs: (jobs: Job[]) => void
  allJobs: Job[]
  selectedJobId: string | null
  telegramUser: TelegramUser | null
  locale: Locale
  setLocale: (l: Locale) => void
  toggleLocale: () => void
  error: string | null
  jobsError: string | null
  retryLoadJobs: () => void
  goTo: (screen: Screen) => void
  startOnboarding: () => void
  completeOnboarding: (prefs: Preferences) => Promise<void>
  editPreferences: () => void
  savePreferences: (prefs: Preferences) => Promise<void>
  finishLoading: () => void
  openJob: (id: string) => void
  closeJob: () => void
  openedFromShare: boolean
  isNewUser: boolean
  onboardingSeen: boolean
  markApplyFromShare: () => void
  seeMoreJobs: () => void
  resetProfile: () => void
  isSaved: (id: string) => boolean
  toggleSaved: (id: string, job?: Job) => void
  clearError: () => void
}

const AppContext = createContext<AppState | null>(null)

const EMPTY_PREFS: Preferences = { jobType: null, field: null, location: null }

export function AppProvider({ children }: { children: ReactNode }) {
  const [screen, setScreen] = useState<Screen>("checking")
  const [preferences, setPreferences] = useState<Preferences>(EMPTY_PREFS)
  const [savedJobIds, setSavedJobIds] = useState<string[]>([])
  const [recommendedJobs, setRecommendedJobs] = useState<Job[]>([])
  const [allJobs, setAllJobs] = useState<Job[]>([])
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null)
  const [previousScreen, setPreviousScreen] = useState<Screen>("home")
  const [openedFromShare, setOpenedFromShare] = useState(false)
  const [prefsLoaded, setPrefsLoaded] = useState(false)
  const [onboardingSeen, setOnboardingSeen] = useState(false)
  const applyFromShareRef = useRef(false)
  const [telegramUser, setTelegramUser] = useState<TelegramUser | null>(null)
  const [locale, setLocaleState] = useState<Locale>("km") // Default to Khmer for local users
  const [error, setError] = useState<string | null>(null)
  const [jobsError, setJobsError] = useState<string | null>(null)

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale === "km" ? "km-KH" : "en"
    }
  }, [locale])

  // Initialize locale from storage if previously selected
  useEffect(() => {
    try {
      const savedLocale = localStorage.getItem("kg_locale") as Locale | null
      if (savedLocale === "en" || savedLocale === "km") {
        setLocaleState(savedLocale)
      }
    } catch {
      // ignore
    }
  }, [])

  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l)
    try {
      localStorage.setItem("kg_locale", l)
    } catch {
      // ignore
    }
  }, [])

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => {
      const next = prev === "km" ? "en" : "km"
      try {
        localStorage.setItem("kg_locale", next)
      } catch {
        // ignore
      }
      return next
    })
  }, [])

  // ── Derived: savedJobs = full Job objects for saved ids ─────────────────────
  // Computed from allJobs + savedJobIds so the Saved tab is always consistent.
  const savedJobs = useMemo<Job[]>(
    () => allJobs.filter((j) => savedJobIds.includes(j.id) && !isJobExpired(j)),
    [allJobs, savedJobIds],
  )

  // ── Dedup guard: prevent double n8n saves within 10 s ───────────────────────
  const lastSaveRef = useRef<{ key: string; at: number } | null>(null)
  const isDuplicateSave = useCallback((prefs: Preferences) => {
    const key = JSON.stringify(prefs)
    const last = lastSaveRef.current
    if (last && last.key === key && Date.now() - last.at < 10_000) return true
    lastSaveRef.current = { key, at: Date.now() }
    return false
  }, [])

  // ── Deep linking: open job directly if requested via URL or Telegram start_param ──
  const deepLinkChecked = useRef(false)
  useEffect(() => {
    if (deepLinkChecked.current || allJobs.length === 0) return
    if (typeof window === "undefined") return

    try {
      const parsedStart = parseJobStartParam(getStartParam())
      const params = new URLSearchParams(window.location.search)
      const targetId = parsedStart?.jobId ?? params.get("job")
      const sharerUserId = parsedStart?.sharerUserId ?? params.get("ref")
      const openedViaShare = Boolean(parsedStart || sharerUserId)

      // Match exact ID or short prefix (8+ chars) to stay within Telegram's 64-char startapp limit
      const matchedJob = targetId
        ? allJobs.find((j) => j.id === targetId || (targetId.length >= 8 && j.id.startsWith(targetId)))
        : undefined

      if (matchedJob) {
        deepLinkChecked.current = true
        trackEvent("job_opened", { job_id: matchedJob.id, source: openedViaShare ? "share" : "url" })
        trackUsageEvent("job_opened", { job_id: matchedJob.id })
        if (openedViaShare) {
          setOpenedFromShare(true)
          trackEvent("shared_job_opened", {
            job_id: matchedJob.id,
            ...(sharerUserId ? { sharer_user_id: sharerUserId } : {}),
          })
          trackUsageEvent("shared_job_opened", { job_id: matchedJob.id })
          try {
            if (!localStorage.getItem("kg_first_open_recorded")) {
              localStorage.setItem("kg_first_open_recorded", "1")
              trackEvent("new_user_from_share", {
                job_id: matchedJob.id,
                ...(sharerUserId ? { sharer_user_id: sharerUserId } : {}),
              })
            }
          } catch {
            // ignore storage errors
          }
        } else {
          try {
            if (!localStorage.getItem("kg_first_open_recorded")) {
              localStorage.setItem("kg_first_open_recorded", "1")
            }
          } catch {
            // ignore
          }
        }
        setSelectedJobId(matchedJob.id)
        setScreen("job-details")
      }
    } catch {
      // ignore
    }
  }, [allJobs])

  // ── Load all jobs and compute recommendations ────────────────────────────────
  const loadJobs = useCallback(async (prefs: Preferences) => {
    try {
      setJobsError(null)
      const [jobs, recs] = await Promise.all([
        getAllJobs(),
        getRecommendations(prefs),
      ])
      setAllJobs(jobs)
      setRecommendedJobs(recs)
    } catch (err) {
      console.error("[provider] loadJobs failed", err)
      setJobsError("We couldn't load recommendations right now. Please try again.")
    }
  }, [])

  const retryLoadJobs = useCallback(() => {
    loadJobs(preferences)
  }, [loadJobs, preferences])

  // ── App initialisation ───────────────────────────────────────────────────────
  // Use a ref to prevent double-execution in React StrictMode.
  const initStarted = useRef(false)

  useEffect(() => {
    if (initStarted.current) return
    initStarted.current = true

    let cancelled = false

    async function init() {
      initTelegram()
      const user = getEffectiveTelegramUser()
      if (cancelled) return
      setTelegramUser(user)

      const sharedStart = parseJobStartParam(getStartParam())
      const startupParams = typeof window !== "undefined"
        ? new URLSearchParams(window.location.search)
        : null
      const sharedJobId = sharedStart?.jobId ?? startupParams?.get("job") ?? undefined
      const arrivedFromShare = Boolean(sharedStart || startupParams?.get("ref"))
      const recordFirstUserOpen = (isBrandNew: boolean) => {
        if (!user) return
        const localKey = "kg_n8n_new_user_" + user.id
        const cloudKey = "kg_n8n_new_user_seen_v1"
        const cloud = (window as any).Telegram?.WebApp?.CloudStorage
        const markCloudSeen = () => {
          try {
            cloud?.setItem?.(cloudKey, "1", () => {})
          } catch {
            // Local per-user storage remains the fallback.
          }
        }
        const emitFirstOpen = () => {
          trackUsageEvent("new_user")
          if (arrivedFromShare && sharedJobId) {
            trackUsageEvent("new_user_from_share", { job_id: sharedJobId })
          }
        }

        let locallySeen = false
        try {
          locallySeen = Boolean(localStorage.getItem(localKey))
          localStorage.setItem(localKey, "1")
        } catch {
          // Continue best-effort if local storage is unavailable.
        }
        if (!isBrandNew || locallySeen) {
          markCloudSeen()
          return
        }

        if (typeof cloud?.getItem !== "function") {
          emitFirstOpen()
          return
        }

        let settled = false
        const finishCloudCheck = (wasSeen: boolean) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          if (wasSeen) return
          try {
            cloud.setItem(cloudKey, "1", emitFirstOpen)
          } catch {
            emitFirstOpen()
          }
        }
        const timer = setTimeout(() => finishCloudCheck(false), 1200)
        try {
          cloud.getItem(cloudKey, (_error: unknown, value?: string) => {
            finishCloudCheck(value === "1")
          })
        } catch {
          finishCloudCheck(false)
        }
      }

      // Always land on Home regardless of whether the user has preferences or not.
      // Jobs start loading immediately; the For You tab shows onboarding inline
      // if no preferences are found.

      if (!user) {
        // No Telegram user (browser preview, etc.) — still go to Home.
        setPrefsLoaded(true)
        setScreen("home")
        void loadJobs(EMPTY_PREFS)
        return
      }

      // ── Step 1: try local storage for preferences ──────────────────────────
      const storedPrefs = await loadPreferences()
      if (cancelled) return

      if (storedPrefs) {
        recordFirstUserOpen(false)
        // Fast path: we have local prefs → go straight to home, zero n8n calls.
        setPreferences(storedPrefs)
        setPrefsLoaded(true)

        // Load saved job ids from storage in parallel with jobs fetch.
        const storedIds = await loadSavedJobIds()
        if (!cancelled && storedIds !== null) setSavedJobIds(storedIds)

        setScreen("home")
        void loadJobs(storedPrefs)
        return
      }

      // ── Step 2: no local prefs → one-time migration from n8n ──────────────
      const profile = await getUserProfile(user.id)
      if (cancelled) return

      const hasSavedPrefs =
        profile && (profile.job_type || profile.field || profile.location)
      recordFirstUserOpen(!hasSavedPrefs)

      if (hasSavedPrefs && profile) {
        const prefs: Preferences = {
          jobType: profile.job_type,
          field: profile.field,
          location: profile.location,
        }
        setPreferences(prefs)
        setPrefsLoaded(true)
        // Persist for future sessions (no more n8n profile calls).
        void savePreferencesToStorage(prefs)
        setScreen("home")
        void loadJobs(prefs)
      } else {
        // New user with no preferences — land on Home; For You tab shows onboarding.
        trackEvent("onboarding_started")
        setPrefsLoaded(true)
        setScreen("home")
        void loadJobs(EMPTY_PREFS)
      }

      // ── Step 3: one-time migration of saved jobs (parallel) ───────────────
      // Only run if storage has no saved_count key yet.
      const hasSaved = await hasSavedJobsInStorage()
      if (cancelled || hasSaved) return

      const legacyJobs = await getSavedJobs(user.id)
      if (cancelled) return
      const legacyIds = legacyJobs.map((j) => j.id)
      setSavedJobIds(legacyIds)
      void saveSavedJobIds(legacyIds) // write to storage; never call getSavedJobs again
    }

    init()
    return () => {
      cancelled = true
    }
  }, [loadJobs])

  // ── Navigation helpers ───────────────────────────────────────────────────────

  const goTo = useCallback((next: Screen) => setScreen(next), [])

  const isNewUser =
    prefsLoaded && !preferences.jobType && !preferences.field && !preferences.location

  const clearApplyFromShare = useCallback(() => {
    applyFromShareRef.current = false
    try {
      sessionStorage.removeItem("kg_apply_from_share")
    } catch {
      // ignore
    }
  }, [])

  const openOnboardingCleanly = useCallback(() => {
    clearApplyFromShare()
    setOpenedFromShare(false)
    setSelectedJobId(null)
    setOnboardingSeen(true)
    setScreen("onboarding")
  }, [clearApplyFromShare])

  const markApplyFromShare = useCallback(() => {
    if (!openedFromShare || !isNewUser || onboardingSeen) return
    applyFromShareRef.current = true
    try {
      sessionStorage.setItem("kg_apply_from_share", "1")
    } catch {
      // ignore
    }
  }, [openedFromShare, isNewUser, onboardingSeen])

  useEffect(() => {
    if (screen === "onboarding") {
      setOnboardingSeen(true)
      clearApplyFromShare()
      try {
        const tg = (window as any).Telegram?.WebApp
        if (tg?.isVersionAtLeast?.("6.1") && tg?.BackButton) {
          tg.BackButton.hide()
        }
      } catch {
        // ignore
      }
    }
  }, [screen, clearApplyFromShare])

  useEffect(() => {
    if (!isNewUser || onboardingSeen) return

    const handleReturn = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return
      let flagged = applyFromShareRef.current
      if (!flagged) {
        try {
          flagged = sessionStorage.getItem("kg_apply_from_share") === "1"
        } catch {
          // ignore
        }
      }
      if (flagged) {
        openOnboardingCleanly()
      }
    }

    document.addEventListener("visibilitychange", handleReturn)
    const tg = (window as any).Telegram?.WebApp
    if (typeof tg?.onEvent === "function") {
      tg.onEvent("activated", handleReturn)
    }

    return () => {
      document.removeEventListener("visibilitychange", handleReturn)
      if (typeof tg?.offEvent === "function") {
        tg.offEvent("activated", handleReturn)
      }
    }
  }, [isNewUser, onboardingSeen, openOnboardingCleanly])

  const startOnboarding = useCallback(() => {
    setOnboardingSeen(true)
    clearApplyFromShare()
    setScreen("onboarding")
  }, [clearApplyFromShare])

  const completeOnboarding = useCallback(
    async (prefs: Preferences) => {
      trackEvent("onboarding_done")
      trackUsageEvent("onboarding_done")
      setPreferences(prefs)
      // Write to storage immediately so next open is instant.
      void savePreferencesToStorage(prefs)
      setScreen("loading")
      if (isDuplicateSave(prefs)) return
      // Fire n8n in the background; don't block the loading screen.
      try {
        await saveUserPreferences(prefs, telegramUser?.id, telegramUser ?? undefined)
      } catch (err) {
        setError(err instanceof Error ? err.message : "Couldn't save your preferences.")
      }
    },
    [telegramUser, isDuplicateSave],
  )

  const savePreferences = useCallback(
    async (prefs: Preferences) => {
      setPreferences(prefs)
      // Write to storage immediately.
      void savePreferencesToStorage(prefs)
      setScreen("loading")
      if (isDuplicateSave(prefs)) return
      // Background n8n call; don't block the UI.
      try {
        await saveUserPreferences(prefs, telegramUser?.id, telegramUser ?? undefined)
      } catch (err) {
        setError(err instanceof Error ? err.message : "Couldn't save your preferences.")
        throw err
      }
    },
    [telegramUser, isDuplicateSave],
  )

  const editPreferences = useCallback(() => setScreen("edit-preferences"), [])

  const finishLoading = useCallback(() => {
    // Recompute recommendations with the (possibly new) preferences.
    void loadJobs(preferences)
    setScreen("jobs")
  }, [loadJobs, preferences])

  const openJob = useCallback((id: string) => {
    trackEvent("job_opened", { job_id: id })
    trackUsageEvent("job_opened", { job_id: id })
    setSelectedJobId(id)
    setScreen((current) => {
      if (current !== "job-details") setPreviousScreen(current)
      return "job-details"
    })
  }, [])

  const closeJob = useCallback(() => {
    if (openedFromShare && isNewUser && !onboardingSeen) {
      openOnboardingCleanly()
      return
    }
    setOpenedFromShare(false)
    setSelectedJobId(null)
    setScreen(previousScreen)
  }, [openedFromShare, isNewUser, onboardingSeen, openOnboardingCleanly, previousScreen])

  const seeMoreJobs = useCallback(() => {
    if (isNewUser && !onboardingSeen) {
      openOnboardingCleanly()
      return
    }
    setOpenedFromShare(false)
    setSelectedJobId(null)
    setScreen("jobs")
  }, [isNewUser, onboardingSeen, openOnboardingCleanly])

  const resetProfile = useCallback(() => {
    clearApplyFromShare()
    setPreferences(EMPTY_PREFS)
    setSavedJobIds([])
    setRecommendedJobs([])
    setOpenedFromShare(false)
    setSelectedJobId(null)
    setOnboardingSeen(false)
    void saveSavedJobIds([])
    try {
      localStorage.removeItem("kg_prefs")
      localStorage.removeItem("kg_saved_jobs")
      localStorage.removeItem("kg_saved_count")
      localStorage.removeItem("kg_first_open_recorded")
      const cloud = (window as any).Telegram?.WebApp?.CloudStorage
      if (cloud?.removeItems) {
        cloud.removeItems(["kg_prefs", "kg_saved_jobs", "kg_saved_count"])
      } else if (cloud?.removeItem) {
        cloud.removeItem("kg_prefs")
        cloud.removeItem("kg_saved_jobs")
        cloud.removeItem("kg_saved_count")
      }
    } catch {
      // ignore
    }
    setScreen("home")
  }, [clearApplyFromShare])

  const clearError = useCallback(() => setError(null), [])

  const isSaved = useCallback((id: string) => savedJobIds.includes(id), [savedJobIds])

  const toggleSaved = useCallback(
    (id: string) => {
      setSavedJobIds((prev) => {
        const isSaving = !prev.includes(id)
        trackEvent(isSaving ? "job_saved" : "job_unsaved", { job_id: id })
        const next = isSaving ? [...prev, id] : prev.filter((x) => x !== id)
        // Persist outside the state updater to avoid side effects inside it.
        void saveSavedJobIds(next)
        return next
      })
    },
    [],
  )

  const value = useMemo<AppState>(
    () => ({
      screen,
      preferences,
      savedJobIds,
      savedJobs,
      recommendedJobs,
      setRecommendedJobs,
      allJobs,
      selectedJobId,
      telegramUser,
      locale,
      setLocale,
      toggleLocale,
      error,
      jobsError,
      retryLoadJobs,
      goTo,
      startOnboarding,
      completeOnboarding,
      editPreferences,
      savePreferences,
      finishLoading,
      openJob,
      closeJob,
      openedFromShare,
      isNewUser,
      onboardingSeen,
      markApplyFromShare,
      seeMoreJobs,
      resetProfile,
      isSaved,
      toggleSaved,
      clearError,
    }),
    [
      screen,
      preferences,
      savedJobIds,
      savedJobs,
      recommendedJobs,
      allJobs,
      selectedJobId,
      telegramUser,
      locale,
      setLocale,
      toggleLocale,
      error,
      jobsError,
      retryLoadJobs,
      goTo,
      startOnboarding,
      completeOnboarding,
      editPreferences,
      savePreferences,
      finishLoading,
      openJob,
      closeJob,
      openedFromShare,
      isNewUser,
      onboardingSeen,
      markApplyFromShare,
      seeMoreJobs,
      resetProfile,
      isSaved,
      toggleSaved,
      clearError,
    ],
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppState {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error("useApp must be used within AppProvider")
  return ctx
}
