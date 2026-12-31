import { afterEach, beforeEach, expect, it, vi } from "vitest"

const access = (n: number) => `h.${btoa(JSON.stringify({ user_id: 1, clinic_id: 1, n, exp: 4102444800 }))}.s`
const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
const deferred = () => {
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  return { wait, release }
}

/** Like the real server: renewing ends the previous session at once, so only the newest token works. */
function server() {
  const state = { current: 1, renewals: 0 }
  const accepts = (init?: RequestInit) =>
    new Headers(init?.headers).get("Authorization") === `Bearer ${access(state.current)}`
  const renew = (init?: RequestInit) => {
    if (JSON.parse(String(init?.body)).refresh_token !== `r${state.current}`) return json(401)
    state.current += 1
    state.renewals += 1
    return json(200, { access_token: access(state.current), refresh_token: `r${state.current}` })
  }
  return { state, accepts, renew }
}

const load = async () => (await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client")).apiClient
const unauthorized = vi.fn()

beforeEach(() => {
  vi.resetModules()
  unauthorized.mockReset()
  localStorage.clear()
  localStorage.setItem("auth_token", "expired")
  localStorage.setItem("auth_refresh_token", "r1")
  window.addEventListener("auth:unauthorized", unauthorized)
})
afterEach(() => {
  window.removeEventListener("auth:unauthorized", unauthorized)
  vi.unstubAllGlobals()
  localStorage.clear()
})

it("does not renew again for a scanner request that was refused after the session was already renewed", async () => {
  const api = server()
  const scannerRefusal = deferred()
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith("/auth/refresh")) return api.renew(init)
    const ok = api.accepts(init)
    if (url.includes("/scanner/") && !ok) await scannerRefusal.wait
    return ok ? json(200, { ok: true }) : json(401)
  }))
  const apiClient = await load()

  const scanner = apiClient.scannerFetch("/devices/1/events")
  expect((await apiClient.discountRequest("/list")).data).toEqual({ ok: true })
  scannerRefusal.release()

  expect((await scanner).status).toBe(200)
  expect(api.state.renewals).toBe(1)
  expect(unauthorized).not.toHaveBeenCalled()
})

it("keeps the user signed in when the session is renewed again while a request is being repeated", async () => {
  const api = server()
  const repeat = deferred()
  const repeating = deferred()
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith("/auth/refresh")) return api.renew(init)
    if (url.endsWith("/discounts/slow") && new Headers(init?.headers).get("Authorization") === `Bearer ${access(2)}`) {
      repeating.release()
      await repeat.wait
    }
    return api.accepts(init) ? json(200, { ok: true }) : json(401)
  }))
  const apiClient = await load()

  const slow = apiClient.discountRequest("/slow")
  await repeating.wait
  // Another window of the same clinic renews in between.
  api.state.current = 3
  apiClient["storeSessionTokens"](access(3), "r3")
  repeat.release()

  expect((await slow).data).toEqual({ ok: true })
  expect(unauthorized).not.toHaveBeenCalled()
  expect(localStorage.getItem("auth_refresh_token")).toBe("r3")
})

it("still signs out when the server refuses the newest session", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => json(401)))
  const apiClient = await load()

  expect((await apiClient.discountRequest("/list")).status).toBe(401)
  expect(unauthorized).toHaveBeenCalledTimes(1)
  expect(localStorage.getItem("auth_refresh_token")).toBeNull()
})

it("signs out when renewed tokens keep being refused, without renewing forever", async () => {
  let n = 1
  const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith("/auth/refresh")
    ? json(200, { access_token: access(++n), refresh_token: `r${n}` }) : json(401))
  vi.stubGlobal("fetch", fetcher)
  const apiClient = await load()

  expect((await apiClient.discountRequest("/list")).status).toBe(401)
  expect(unauthorized).toHaveBeenCalledTimes(1)
  expect(fetcher.mock.calls.length).toBeLessThanOrEqual(4)
})

it.each(["clinicReportFetch", "tableExportFetch"] as const)(
  "never replays a refused %s request under a replacement login",
  async method => {
    const refusal = deferred()
    const fetcher = vi.fn(async () => {
      await refusal.wait
      return json(401)
    })
    vi.stubGlobal("fetch", fetcher)
    const apiClient = await load()
    const pending = apiClient[method]("/42/download")
    apiClient.setSessionTokens(access(2), "r2")
    refusal.release()
    expect((await pending).status).toBe(401)
    expect(fetcher).toHaveBeenCalledTimes(1)
  }
)
