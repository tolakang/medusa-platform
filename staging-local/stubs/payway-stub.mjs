// Local stand-in for the ABA PayWay sandbox (staging-local, no dependencies).
// Implements exactly what packages/medusa-core/src/lib/payway/client.ts calls:
//   POST /api/payment-gateway/v1/payments/purchase            (multipart form, from the browser)
//   POST /api/payment-gateway/v1/payments/check-transaction-2 (JSON)
//   POST /api/payment-gateway/v1/payments/close-transaction   (JSON)
//   POST /api/merchant-portal/merchant-access/online-transaction/refund (JSON)
// The purchase page shows "Approve" and "Decline" buttons; the buyer's choice
// is sent to the backend's return_url as a signed callback (header
// X-PayWay-HMAC-SHA512, HMAC-SHA512 over the sorted values, same as PayWay),
// then the browser goes to continue_success_url (approve) or cancel_url.
// It does NOT check hashes or the refund's RSA payload (it has no ABA key).
import http from "node:http"
import { createHmac } from "node:crypto"

const PORT = Number(process.env.PORT ?? 8080)
const API_KEY = process.env.PAYWAY_API_KEY ?? ""
const trans = new Map() // tran_id -> { form, status, amount, currency, refunded }

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const readBody = (req) =>
  new Promise((resolve) => {
    const chunks = []
    req.on("data", (c) => chunks.push(c))
    req.on("end", () => resolve(Buffer.concat(chunks)))
  })

function parseMultipart(buf, contentType) {
  // The shop posts the signed form from the browser as a plain HTML form
  // (urlencoded); PayWay documents multipart and accepts both (staging 2026-10-03).
  if (/application\/x-www-form-urlencoded/i.test(contentType ?? "")) {
    return Object.fromEntries(new URLSearchParams(buf.toString("utf8")))
  }
  const m =/boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType ?? "")
  const fields = {}
  if (!m) return fields
  const boundary = `--${m[1] ?? m[2]}`
  for (const part of buf.toString("utf8").split(boundary)) {
    const h = /name="([^"]+)"\r\n\r\n([\s\S]*?)\r\n$/.exec(part)
    if (h) fields[h[1]] = h[2]
  }
  return fields
}

const hmac = (text) => createHmac("sha512", API_KEY).update(text).digest("base64")
function callbackSignature(body) {
  return hmac(
    Object.keys(body)
      .sort()
      .map((k) => {
        const v = body[k]
        if (v === null || v === undefined) return ""
        return typeof v === "object" ? JSON.stringify(v) : String(v)
      })
      .join("")
  )
}

async function callback(t, statusCode) {
  const returnUrl = Buffer.from(t.form.return_url ?? "", "base64").toString("utf8")
  if (!returnUrl) return
  const body = {
    tran_id: t.form.tran_id,
    apv: t.apv ?? "",
    status: statusCode === 0 ? "00" : "03",
    merchant_ref_no: "",
    return_params: t.form.return_params ?? "",
  }
  try {
    const res = await fetch(returnUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-PayWay-HMAC-SHA512": callbackSignature(body) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    })
    console.log(`[payway-stub] callback ${t.form.tran_id} -> ${returnUrl}: ${res.status}`)
  } catch (e) {
    console.log(`[payway-stub] callback failed: ${e}`)
  }
}

const json = (res, obj, code = 200) => {
  res.writeHead(code, { "Content-Type": "application/json" })
  res.end(JSON.stringify(obj))
}
const html = (res, body, code = 200) => {
  res.writeHead(code, { "Content-Type": "text/html; charset=utf-8" })
  res.end(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PayWay sandbox (local stub)</title></head><body><main>${body}</main></body></html>`
  )
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://x")
    const raw = req.method === "POST" ? await readBody(req) : Buffer.alloc(0)
    console.log(`[payway-stub] ${req.method} ${url.pathname}`)

    if (url.pathname === "/health") return json(res, { ok: true })

    if (url.pathname === "/api/payment-gateway/v1/payments/purchase" && req.method === "POST") {
      const form = parseMultipart(raw, req.headers["content-type"])
      if (!form.tran_id || !form.amount) return html(res, "<h1>6: wrong request</h1>", 400)
      trans.set(form.tran_id, { form, status: 2, amount: form.amount, currency: form.currency ?? "USD", refunded: 0 })
      return html(
        res,
        `<h1>PayWay sandbox</h1><p>Pay <strong data-testid="amount">${esc(form.amount)} ${esc(form.currency)}</strong> to merchant ${esc(form.merchant_id)}</p>
<p>Transaction <code>${esc(form.tran_id)}</code></p>
<form method="post" action="/decide"><input type="hidden" name="tran_id" value="${esc(form.tran_id)}">
<button name="choice" value="approve" type="submit">Approve payment</button>
<button name="choice" value="decline" type="submit">Decline payment</button></form>`
      )
    }

    if (url.pathname === "/decide" && req.method === "POST") {
      const q = new URLSearchParams(raw.toString("utf8"))
      const t = trans.get(q.get("tran_id") ?? "")
      if (!t) return html(res, "<h1>Unknown transaction</h1>", 404)
      const approve = q.get("choice") === "approve"
      t.status = approve ? 0 : 3
      if (approve) t.apv = String(Math.floor(100000 + Math.random() * 900000))
      await callback(t, t.status)
      const target = approve ? t.form.continue_success_url : t.form.cancel_url
      res.writeHead(303, { Location: target || "/" })
      return res.end()
    }

    if (url.pathname.endsWith("/check-transaction-2") && req.method === "POST") {
      const { tran_id } = JSON.parse(raw.toString("utf8") || "{}")
      const t = trans.get(tran_id)
      if (!t) return json(res, { status: { code: "6", message: "Transaction not found" } })
      const code = t.refunded >= Number(t.amount) ? 4 : t.status
      return json(res, {
        data: {
          payment_status_code: code,
          payment_status: ["APPROVED", "", "PENDING", "DECLINED", "REFUNDED"][code] ?? "PENDING",
          total_amount: Number(t.amount),
          payment_amount: Number(t.amount),
          payment_currency: t.currency,
          apv: t.apv ?? "",
        },
        status: { code: "00", message: "Success!" },
      })
    }

    if (url.pathname.endsWith("/close-transaction") && req.method === "POST") {
      const { tran_id } = JSON.parse(raw.toString("utf8") || "{}")
      const t = trans.get(tran_id)
      if (!t) return json(res, { status: { code: "5", message: "Transaction not found" } })
      if (t.status === 2) t.status = 7
      return json(res, { status: { code: "00", message: "Success!" } })
    }

    if (url.pathname.endsWith("/online-transaction/refund") && req.method === "POST") {
      // merchant_auth is RSA-encrypted with ABA's key; this stub cannot read
      // it, so it refunds the newest approved payment that is not yet
      // refunded, in full. Good enough for one order at a time.
      const t = [...trans.values()].reverse().find((x) => x.status === 0 && x.refunded === 0)
      if (!t) return json(res, { status: { code: "PTL37", message: "Nothing to refund" } })
      t.refunded = Number(t.amount)
      return json(res, {
        grand_total: Number(t.amount),
        total_refunded: t.refunded,
        currency: t.currency,
        status: { code: "00", message: "Success!" },
      })
    }

    json(res, { status: { code: "404", message: "not found" } }, 404)
  })
  .listen(PORT, () => console.log(`[payway-stub] listening on ${PORT}`))
