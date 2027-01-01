import { useEffect, useState } from "react"

export type LiveStatus = "checking" | "live" | "offline" | "error"

export function useTwitchLiveStatus() {
  const [status, setStatus] = useState<LiveStatus>("checking")

  useEffect(() => {
    let pending: AbortController | undefined
    let timer: number | undefined

    function stop() {
      window.clearTimeout(timer)
      pending?.abort()
      pending = undefined
    }

    async function refresh() {
      stop()
      if (document.hidden) return

      const request = new AbortController()
      pending = request
      const timeout = window.setTimeout(() => request.abort(), 18_000)
      let next: LiveStatus = "error"
      try {
        const response = await fetch("/twitch-status.php", {
          cache: "no-store",
          signal: request.signal,
        })
        if (response.ok) {
          const body: unknown = await response.json()
          if (body && typeof body === "object" && "status" in body &&
              (body.status === "live" || body.status === "offline")) {
            next = body.status
          }
        }
      } catch {
        // Network failures, timeouts and invalid responses leave the status unknown.
      } finally {
        window.clearTimeout(timeout)
        if (pending === request) {
          pending = undefined
          setStatus(next)
          timer = window.setTimeout(refresh, next === "error" ? 15_000 : 30_000)
        }
      }
    }

    void refresh()
    document.addEventListener("visibilitychange", refresh)
    return () => {
      document.removeEventListener("visibilitychange", refresh)
      stop()
    }
  }, [])

  return status
}
