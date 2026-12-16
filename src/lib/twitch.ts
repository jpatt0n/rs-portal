import { useEffect, useState } from "react"

export type LiveStatus = "disabled" | "checking" | "live" | "offline" | "error"

const ENABLED = import.meta.env.VITE_TWITCH_STATUS === "true"
const OVERRIDE = import.meta.env.VITE_TWITCH_LIVE_OVERRIDE as
  | "live"
  | "offline"
  | "disabled"
  | undefined

const clientId = import.meta.env.VITE_TWITCH_CLIENT_ID
const accessToken = import.meta.env.VITE_TWITCH_ACCESS_TOKEN

function initialStatus(): LiveStatus {
  if (!ENABLED) return "disabled"
  if (OVERRIDE === "live" || OVERRIDE === "offline") return OVERRIDE
  return clientId && accessToken ? "checking" : "disabled"
}

export function useTwitchLiveStatus(channel: string) {
  const [status, setStatus] = useState<LiveStatus>(initialStatus)

  useEffect(() => {
    if (initialStatus() !== "checking") return

    let cancelled = false

    async function loadStatus() {
      try {
        const response = await fetch(
          `https://api.twitch.tv/helix/streams?user_login=${channel}`,
          {
            headers: {
              "Client-ID": clientId,
              Authorization: `Bearer ${accessToken}`,
            },
          }
        )

        if (!response.ok) {
          throw new Error("Twitch status request failed")
        }

        const data = (await response.json()) as { data?: unknown[] }
        if (!cancelled) {
          setStatus(data?.data?.length ? "live" : "offline")
        }
      } catch {
        if (!cancelled) {
          setStatus("error")
        }
      }
    }

    loadStatus()

    return () => {
      cancelled = true
    }
  }, [channel])

  return status
}
