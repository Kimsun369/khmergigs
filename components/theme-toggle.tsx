"use client"

import { useEffect, useState } from "react"

/**
 * ThemeToggle — sun/moon button that toggles .dark on <html>.
 *
 * Rules:
 * - Reads saved preference from localStorage ("kg_theme").
 * - Falls back to Telegram.WebApp.colorScheme, then prefers-color-scheme.
 * - Persists choice in localStorage.
 * - Syncs Telegram native header/bg color when in dark mode.
 * - Toggle icon animates with scale+rotate on switch.
 * - Does NOT touch any other state, routes, or logic.
 */
export function ThemeToggle({ className }: { className?: string }) {
  const [isDark, setIsDark] = useState(false)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    // On mount, read the actual HTML class (set by anti-flash script)
    setIsDark(document.documentElement.classList.contains("dark"))
    setMounted(true)
  }, [])

  function toggle() {
    const html = document.documentElement
    const next = !html.classList.contains("dark")
    html.classList.toggle("dark", next)
    html.classList.toggle("light", !next)
    setIsDark(next)

    // Persist
    try {
      localStorage.setItem("kg_theme", next ? "dark" : "light")
    } catch {
      // storage unavailable
    }

    // Sync Telegram native chrome
    try {
      const twa = (window as any)?.Telegram?.WebApp
      if (twa) {
        if (typeof twa.setHeaderColor === "function") {
          twa.setHeaderColor(next ? "#060B1A" : "#ffffff")
        }
        if (typeof twa.setBackgroundColor === "function") {
          twa.setBackgroundColor(next ? "#060B1A" : "#f8fafc")
        }
      }
    } catch {
      // not in Telegram WebApp
    }

    // Haptic feedback
    try {
      const tgHaptic = (window as any)?.Telegram?.WebApp?.HapticFeedback
      tgHaptic?.impactOccurred?.("light")
    } catch {
      // not in Telegram
    }
  }

  // Don't render until mounted to avoid hydration mismatch
  if (!mounted) {
    return (
      <div
        className={`flex h-9 w-9 items-center justify-center rounded-full border border-border bg-card ${className ?? ""}`}
        aria-hidden="true"
      />
    )
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      title={isDark ? "Switch to light mode" : "Switch to dark mode"}
      className={`kg-theme-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground active:scale-90 ${className ?? ""}`}
    >
      {isDark ? (
        // Sun icon (switch to light)
        <svg
          key="sun"
          xmlns="http://www.w3.org/2000/svg"
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="kg-theme-icon"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
        </svg>
      ) : (
        // Moon icon (switch to dark)
        <svg
          key="moon"
          xmlns="http://www.w3.org/2000/svg"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="kg-theme-icon"
          aria-hidden="true"
        >
          <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
        </svg>
      )}
    </button>
  )
}
