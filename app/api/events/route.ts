import crypto from "node:crypto"
import { NextResponse } from "next/server"

const EVENTS_WEBHOOK_URL = "https://khmergigs.app.n8n.cloud/webhook/kg-events"
const ALLOWED_EVENTS = new Set([
  "new_user",
  "onboarding_done",
  "job_opened",
  "job_shared",
  "shared_job_opened",
  "new_user_from_share",
])

function verifyTelegramInitData(initData: string, botToken: string): string | null {
  if (!initData || !botToken) return null
  const params = new URLSearchParams(initData)
  const receivedHash = params.get("hash")
  if (!receivedHash) return null

  params.delete("hash")
  const dataCheckString = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => key + "=" + value)
    .join("\n")
  const secretKey = crypto.createHmac("sha256", "WebAppData").update(botToken).digest()
  const expectedHash = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest()
  const received = Buffer.from(receivedHash, "hex")
  if (received.length !== expectedHash.length || !crypto.timingSafeEqual(received, expectedHash)) {
    return null
  }

  try {
    const user = JSON.parse(params.get("user") ?? "") as { id?: number | string }
    return user.id === undefined || user.id === null ? null : String(user.id)
  } catch {
    return null
  }
}

export async function POST(req: Request) {
  // Events are enabled only in an explicitly opted-in production deployment.
  // Preview deployments and local development never forward events to n8n.
  if (
    process.env.NODE_ENV !== "production" ||
    process.env.VERCEL_ENV !== "production" ||
    process.env.NEXT_PUBLIC_ENABLE_N8N_EVENTS !== "true"
  ) {
    return new Response(null, { status: 204 })
  }

  const webhookToken = process.env.KG_EVENTS_WEBHOOK_TOKEN?.trim()
  const hashSalt = process.env.KG_EVENTS_HASH_SALT
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim()
  if (!webhookToken || !hashSalt || !botToken) {
    return NextResponse.json({ error: "Event tracking is not configured" }, { status: 503 })
  }

  try {
    const input = (await req.json()) as {
      event?: string
      job_id?: string
      source?: string
      initData?: string
    }
    const event = typeof input.event === "string" ? input.event : ""
    if (!ALLOWED_EVENTS.has(event)) {
      return NextResponse.json({ error: "Unsupported event" }, { status: 400 })
    }

    const userId = verifyTelegramInitData(
      typeof input.initData === "string" ? input.initData : "",
      botToken,
    )
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    const jobId = typeof input.job_id === "string" ? input.job_id.slice(0, 200) : ""
    const source =
      input.source === "share_button" || input.source === "not_for_you" ? input.source : ""
    if (["job_opened", "job_shared", "shared_job_opened", "new_user_from_share"].includes(event) && !jobId) {
      return NextResponse.json({ error: "Missing job_id" }, { status: 400 })
    }
    if (event === "job_shared" && !source) {
      return NextResponse.json({ error: "Missing share source" }, { status: 400 })
    }

    const hashedUser = crypto
      .createHmac("sha256", hashSalt)
      .update(userId)
      .digest("hex")
      .slice(0, 16)

    const payload = {
      token: webhookToken,
      event,
      user: hashedUser,
      job_id: jobId,
      source,
      ...(process.env.KG_APP_ENV === "test" ? { env: "test" } : {}),
    }

    const response = await fetch(EVENTS_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    })
    if (!response.ok) {
      return NextResponse.json({ error: "Event endpoint rejected the event" }, { status: 502 })
    }
    return new Response(null, { status: 202 })
  } catch {
    // Tracking is best-effort: failures are ignored by the fire-and-forget client.
    return new Response(null, { status: 202 })
  }
}
