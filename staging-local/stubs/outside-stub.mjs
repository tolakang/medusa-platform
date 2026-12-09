// Local stand-in for three outside services (staging-local ecommerce, no
// dependencies). Traefik answers for their hostnames (network aliases), the
// backend, worker and storefront trust the stack's CA, and Playwright maps the
// names to Traefik. One process, routed by the Host header:
//  - api.telegram.org: POST /bot<token>/<method> -> {ok:true,...}; every
//    message is kept; GET /__telegram/messages lists them (tests read it).
//  - challenges.cloudflare.com: /turnstile/v0/api.js (a widget that solves at
//    once) and POST /turnstile/v0/siteverify (success unless the token is
//    "FAIL" or empty). Cloudflare documents always-pass test keys the same way.
//  - accounts.google.com / oauth2.googleapis.com / www.googleapis.com: Google
//    sign-in. /o/oauth2/v2/auth shows a page (email, name, "email verified"),
//    redirects back with a code; POST /token returns an RS256 id_token for it;
//    /oauth2/v3/certs serves the key.
import http from "node:http"
import crypto from "node:crypto"

const PORT = Number(process.env.PORT ?? 8080)
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID ?? ""
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET ?? ""
const TURNSTILE_SECRET = process.env.TURNSTILE_SECRET ?? ""
const messages = []
const codes = new Map() // code -> { email, name, verified, sub }
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "local-1", alg: "RS256", use: "sig" }
const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url")

function idToken(c) {
  const head = b64({ alg: "RS256", typ: "JWT", kid: "local-1" })
  const now = Math.floor(Date.now() / 1000)
  const body = b64({
    iss: "https://accounts.google.com", aud: CLIENT_ID, azp: CLIENT_ID, sub: c.sub, email: c.email,
    email_verified: c.verified, name: c.name, given_name: c.name.split(" ")[0], family_name: c.name.split(" ").slice(1).join(" ") || "-",
    picture: "", iat: now, exp: now + 3600,
  })
  const sig = crypto.sign("RSA-SHA256", Buffer.from(`${head}.${body}`), privateKey).toString("base64url")
  return `${head}.${body}.${sig}`
}

const TURNSTILE_JS = `
(function () {
  var widgets = {}; var n = 0;
  function token() { return "TS-" + Math.random().toString(36).slice(2) + Date.now().toString(36); }
  window.turnstile = {
    render: function (el, opts) {
      var id = "w" + (++n); widgets[id] = { el: el, token: token() };
      el.setAttribute("data-turnstile-stub", "solved");
      el.style.minHeight = "0";
      return id;
    },
    getResponse: function (id) { return widgets[id] ? widgets[id].token : ""; },
    reset: function (id) { if (widgets[id]) widgets[id].token = token(); },
    remove: function (id) { delete widgets[id]; },
  };
})();`

const readBody = (req) => new Promise((r) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => r(d)) })
const send = (res, code, body, type = "application/json") => {
  res.writeHead(code, { "content-type": type, "cache-control": "no-store" })
  res.end(typeof body === "string" ? body : JSON.stringify(body))
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])

http.createServer(async (req, res) => {
  const host = (req.headers.host ?? "").split(":")[0]
  const url = new URL(req.url ?? "/", "http://x")
  console.log(`[outside-stub] ${host} ${req.method} ${url.pathname}`)
  try {
    if (url.pathname === "/__telegram/messages") return send(res, 200, { messages })
    if (url.pathname === "/__telegram/reset") { messages.length = 0; return send(res, 200, {}) }
    // ---- Telegram
    if (host === "api.telegram.org") {
      const m = /^\/bot([^/]+)\/(\w+)$/.exec(url.pathname)
      if (!m) return send(res, 404, { ok: false, description: "Not Found" })
      const [, token, method] = m
      if (token !== process.env.TELEGRAM_BOT_TOKEN && token !== process.env.TELEGRAM_CUSTOMER_BOT_TOKEN)
        return send(res, 401, { ok: false, error_code: 401, description: "Unauthorized" })
      const body = JSON.parse((await readBody(req)) || "{}")
      if (method === "sendMessage") {
        messages.push({ bot: token === process.env.TELEGRAM_BOT_TOKEN ? "staff" : "customer", chat_id: body.chat_id, text: body.text })
        return send(res, 200, { ok: true, result: { message_id: messages.length } })
      }
      // One webhook per bot (Booking has two bots, each with its own webhook).
      globalThis.__webhooks ??= {}
      if (method === "getWebhookInfo") return send(res, 200, { ok: true, result: { url: globalThis.__webhooks[token] ?? "" } })
      if (method === "setWebhook") { globalThis.__webhooks[token] = body.url; return send(res, 200, { ok: true, result: true }) }
      return send(res, 200, { ok: true, result: {} })
    }
    // ---- Turnstile
    if (host === "challenges.cloudflare.com") {
      if (url.pathname === "/turnstile/v0/api.js") return send(res, 200, TURNSTILE_JS, "application/javascript")
      if (url.pathname === "/turnstile/v0/siteverify") {
        const f = new URLSearchParams(await readBody(req))
        const ok = f.get("secret") === TURNSTILE_SECRET && !!f.get("response") && f.get("response") !== "FAIL"
        return send(res, 200, ok ? { success: true, "error-codes": [] } : { success: false, "error-codes": [f.get("secret") === TURNSTILE_SECRET ? "invalid-input-response" : "invalid-input-secret"] })
      }
    }
    // ---- Google
    if (url.pathname === "/oauth2/v3/certs" || url.pathname === "/oauth2/v1/certs" || url.pathname === "/.well-known/jwks.json")
      return send(res, 200, { keys: [jwk] })
    if (host === "accounts.google.com" && url.pathname === "/o/oauth2/v2/auth") {
      const q = url.searchParams
      if (q.get("client_id") !== CLIENT_ID) return send(res, 400, "Error 401: invalid_client", "text/plain")
      const redirect = q.get("redirect_uri") ?? ""
      if (!redirect.endsWith("/api/auth/google/callback")) return send(res, 400, "Error 400: redirect_uri_mismatch", "text/plain")
      if (req.method === "POST") {
        const f = new URLSearchParams(await readBody(req))
        const state = f.get("state") ?? ""
        if (f.get("deny")) return (res.writeHead(302, { location: `${redirect}?error=access_denied&state=${encodeURIComponent(state)}` }), res.end())
        const email = (f.get("email") ?? "").trim()
        const code = crypto.randomBytes(12).toString("hex")
        codes.set(code, { email, name: f.get("name") || "Google User", verified: f.get("verified") === "on", sub: "g-" + crypto.createHash("sha1").update(email).digest("hex").slice(0, 20) })
        return (res.writeHead(302, { location: `${redirect}?code=${code}&state=${encodeURIComponent(state)}` }), res.end())
      }
      return send(res, 200, `<!doctype html><title>Google (local stand-in)</title><body><h1>Sign in with Google (local stand-in)</h1>
<form method="post" action="${esc(url.pathname + url.search)}">
<input type="hidden" name="state" value="${esc(q.get("state") ?? "")}">
<label>Email <input name="email" type="email" data-testid="google-email" required></label><br>
<label>Name <input name="name" value="Google Tester" data-testid="google-name"></label><br>
<label><input name="verified" type="checkbox" checked data-testid="google-verified"> Email verified</label><br>
<button type="submit" data-testid="google-continue">Continue</button> <button type="submit" name="deny" value="1" formnovalidate data-testid="google-deny">Cancel</button></form>`, "text/html")
    }
    if (url.pathname === "/token" && req.method === "POST") {
      // @medusajs/auth-google sends the parameters in the query string.
      const f = new URLSearchParams(await readBody(req))
      for (const [k, v] of url.searchParams) f.set(k, v)
      const c = codes.get(f.get("code") ?? "")
      if (!c || f.get("client_id") !== CLIENT_ID || f.get("client_secret") !== CLIENT_SECRET) return send(res, 400, { error: "invalid_grant" })
      codes.delete(f.get("code"))
      return send(res, 200, { access_token: "ya29.local", expires_in: 3600, token_type: "Bearer", scope: "openid email profile", id_token: idToken(c) })
    }
    return send(res, 404, { error: "not found", host, path: url.pathname })
  } catch (e) {
    console.log(`[outside-stub] error ${e}`)
    send(res, 500, { error: String(e) })
  }
}).listen(PORT, () => console.log(`[outside-stub] listening on ${PORT}`))
