import crypto from "node:crypto"
import { NextResponse } from "next/server"
import { getAllJobs } from "@/lib/api"
import { buildJobUrl, buildWebJobUrl, buildShareCardText, SHARE_CARD_LABELS } from "@/lib/utils"

function verifyTelegramInitData(initData: string, botToken: string): number | null {
  if (!initData || !botToken) return null

  const params = new URLSearchParams(initData)
  const hash = params.get("hash")
  if (!hash) return null

  params.delete("hash")
  const dataCheckString = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n")

  const secretKey = crypto.createHmac("sha256", "WebAppData").update(botToken).digest()
  const calculatedHash = crypto
    .createHmac("sha256", secretKey)
    .update(dataCheckString)
    .digest("hex")

  const hashBuf = Buffer.from(hash, "hex")
  const calcBuf = Buffer.from(calculatedHash, "hex")
  if (hashBuf.length !== calcBuf.length || !crypto.timingSafeEqual(hashBuf, calcBuf)) {
    return null
  }

  const userRaw = params.get("user")
  if (!userRaw) return null

  try {
    const user = JSON.parse(userRaw) as { id?: number }
    return typeof user.id === "number" ? user.id : null
  } catch {
    return null
  }
}

export async function POST(req: Request) {
  try {
    const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim()
    if (!botToken) {
      return NextResponse.json({ error: "Server not configured" }, { status: 500 })
    }

    const body = (await req.json()) as { jobId?: string; initData?: string }
    const jobId = typeof body?.jobId === "string" ? body.jobId.trim() : ""
    const initData = typeof body?.initData === "string" ? body.initData : ""

    if (!jobId) {
      return NextResponse.json({ error: "Missing jobId" }, { status: 400 })
    }

    const userId = verifyTelegramInitData(initData, botToken)
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const jobs = await getAllJobs()
    const job = jobs.find(
      (j) => j.id === jobId || (jobId.length >= 8 && j.id.startsWith(jobId)),
    )
    if (!job) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 })
    }

    // Preserve the existing live launch target. Test mode requires test bot/site
    // configuration and never falls back to a live destination.
    const deepLink = process.env.KG_APP_ENV === "test"
      ? buildJobUrl(job.id, userId)
      : buildWebJobUrl(job.id, userId)
    if (!deepLink) {
      return NextResponse.json({ error: "Missing test Mini App URL configuration" }, { status: 503 })
    }
    const shortId = job.id.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 12)

    const messageText = await buildShareCardText(job, { html: true })
    const title = (job.title ?? "").replace(/\*/g, "").trim()

    const tgRes = await fetch(
      `https://api.telegram.org/bot${botToken}/savePreparedInlineMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user_id: userId,
          allow_user_chats: true,
          allow_group_chats: true,
          allow_channel_chats: true,
          result: {
            type: "article",
            id: shortId || "job",
            title: title || "KhmerGigs Job",
            input_message_content: {
              message_text: messageText,
              parse_mode: "HTML",
            },
            reply_markup: {
              inline_keyboard: [[{ text: SHARE_CARD_LABELS.button, url: deepLink }]],
            },
          },
        }),
      },
    )

    const tgData = (await tgRes.json()) as {
      ok?: boolean
      result?: { id?: string }
      description?: string
    }

    if (!tgRes.ok || !tgData.ok || !tgData.result?.id) {
      return NextResponse.json(
        { error: tgData.description || "Failed to prepare message" },
        { status: 502 },
      )
    }

    return NextResponse.json({ preparedMessageId: tgData.result.id })
  } catch {
    return NextResponse.json({ error: "Internal error" }, { status: 500 })
  }
}
