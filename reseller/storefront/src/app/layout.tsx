import { SELLER_KEY_META } from "@lib/config"
import { getSellerPublishableKey } from "@lib/data/seller"
import { getLocale } from "@lib/data/locale-actions"
import { getBaseURL } from "@lib/util/env"
import { htmlLang } from "@lib/util/html-lang"
import { Metadata } from "next"
import "styles/globals.css"

export const metadata: Metadata = {
  metadataBase: new URL(getBaseURL()),
}

// TASKS P5-07: the seller's publishable key for browser-side calls (search),
// read by lib/config.ts. A publishable key is public.
export default async function RootLayout(props: { children: React.ReactNode }) {
  const sellerKey = await getSellerPublishableKey()
  const lang = htmlLang(await getLocale())
  return (
    <html lang={lang} data-mode="light">
      <head>
        {sellerKey && <meta name={SELLER_KEY_META} content={sellerKey} />}
      </head>
      <body>
        <main className="relative">{props.children}</main>
      </body>
    </html>
  )
}
