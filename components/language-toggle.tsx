"use client"

import React from "react"
import { useApp } from "@/components/app-provider"
import { cn } from "@/lib/utils"
import { t } from "@/lib/translation"

export function LanguageToggle({ className }: { className?: string }) {
  const { locale, setLocale } = useApp()

  function handleSelect(newLocale: "km" | "en", e: React.MouseEvent) {
    e.stopPropagation()
    if (locale === newLocale) return
    try {
      const tgHaptic = (window as any)?.Telegram?.WebApp?.HapticFeedback
      tgHaptic?.impactOccurred?.("light")
    } catch {
      // not in telegram
    }
    setLocale(newLocale)
  }

  return (
    <div
      role="group"
      aria-label={t("Language selection", locale)}
      className={cn(
        "inline-flex h-8 items-center rounded-full border border-border bg-card p-0.5 shadow-2xs select-none",
        className,
      )}
    >
      <button
        type="button"
        onClick={(e) => handleSelect("km", e)}
        aria-pressed={locale === "km"}
        aria-label="ភាសាខ្មែរ"
        className={cn(
          "flex h-7 items-center justify-center rounded-full px-2.5 text-xs font-bold transition-all",
          locale === "km"
            ? "bg-primary text-primary-foreground shadow-xs"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        ខ្មែរ
      </button>

      <button
        type="button"
        onClick={(e) => handleSelect("en", e)}
        aria-pressed={locale === "en"}
        aria-label="English"
        className={cn(
          "flex h-7 items-center justify-center rounded-full px-2 text-xs font-semibold transition-all",
          locale === "en"
            ? "bg-primary text-primary-foreground shadow-xs"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        EN
      </button>
    </div>
  )
}
