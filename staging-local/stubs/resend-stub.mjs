// Local stand-in for Resend (staging-local, no dependencies). The shared
// core's Resend provider posts to the fixed URL https://api.resend.com/emails
// (packages/medusa-core/src/lib/resend/service.ts RESEND_EMAILS_URL, no base
// URL option), so the compose network gives Traefik the alias api.resend.com
// and the backend and worker trust the stack's own CA (NODE_EXTRA_CA_CERTS).
// POST /emails {from,to[],subject,html} -> SMTP to Mailpit; answers {id}.
import http from "node:http"
import net from "node:net"
import { randomUUID } from "node:crypto"

const PORT = Number(process.env.PORT ?? 8080)
const SMTP_HOST = process.env.SMTP_HOST ?? "mailpit"
const SMTP_PORT = Number(process.env.SMTP_PORT ?? 1025)

function smtp(from, to, subject, htmlBody) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(SMTP_PORT, SMTP_HOST)
    sock.setTimeout(10000, () => reject(new Error("smtp timeout")))
    const addr = (s) => (/<([^>]+)>/.exec(s)?.[1] ?? s).trim()
    const steps = [`EHLO resend-stub`, `MAIL FROM:<${addr(from)}>`, ...to.map((t) => `RCPT TO:<${addr(t)}>`), `DATA`]
    const message = [
      `From: ${from}`,
      `To: ${to.join(", ")}`,
      `Subject: =?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`,
      `Message-ID: <${randomUUID()}@resend-stub>`,
      `MIME-Version: 1.0`,
      `Content-Type: text/html; charset=utf-8`,
      `Content-Transfer-Encoding: base64`,
      ``,
      Buffer.from(htmlBody).toString("base64").replace(/(.{76})/g, "$1\r\n"),
      `.`,
    ].join("\r\n")
    let i = -1 // index of the command whose reply we are waiting for (-1 = greeting)
    let buf = ""
    sock.on("data", (d) => {
      buf += d.toString()
      if (!buf.endsWith("\n")) return
      const lines = buf.trim().split(/\r?\n/)
      const last = lines[lines.length - 1]
      buf = ""
      if (/^\d{3}-/.test(last)) return // multi-line reply continues
      const code = Number(last.slice(0, 3))
      if (code >= 400) return reject(new Error(`smtp ${last}`))
      if (i === steps.length) {
        // reply to the message body
        sock.write("QUIT\r\n")
        sock.end()
        return resolve()
      }
      if (i === steps.length - 1) {
        // reply to DATA (354): send the message
        i++
        sock.write(message + "\r\n")
        return
      }
      i++
      sock.write(steps[i] + "\r\n")
    })
    sock.on("error", reject)
  })
}

http
  .createServer(async (req, res) => {
    const send = (code, obj) => {
      res.writeHead(code, { "Content-Type": "application/json" })
      res.end(JSON.stringify(obj))
    }
    if (req.url === "/health") return send(200, { ok: true })
    if (req.method !== "POST" || req.url !== "/emails") return send(404, { message: "not found" })
    if (!/^Bearer \S+/.test(req.headers.authorization ?? "")) return send(401, { message: "API key is invalid" })
    const chunks = []
    for await (const c of req) chunks.push(c)
    try {
      const { from, to, subject, html } = JSON.parse(Buffer.concat(chunks).toString("utf8"))
      const list = Array.isArray(to) ? to : [to]
      await smtp(from, list, subject ?? "", html ?? "")
      console.log(`[resend-stub] sent "${subject}" to ${list.join(",")}`)
      send(200, { id: randomUUID() })
    } catch (e) {
      console.log(`[resend-stub] failed: ${e}`)
      send(422, { message: String(e) })
    }
  })
  .listen(PORT, () => console.log(`[resend-stub] listening on ${PORT}`))
