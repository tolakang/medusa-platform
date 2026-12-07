import { SELLER_KEY_META } from "@lib/config"
import { getSellerPublishableKey } from "@lib/data/seller"
import { getLocale } from "@lib/data/locale-actions"
import { getMetadataBase } from "@lib/data/shop-origin"
import { htmlLang } from "@lib/util/html-lang"
import { Metadata } from "next"
import "styles/globals.css"

// Per host (F-220): a seller's domain names itself in canonical and share
// links, not the shop's build-time NEXT_PUBLIC_BASE_URL. "./" = this page's
// own path under that host.
export async function generateMetadata(): Promise<Metadata> {
  return {
    metadataBase: await getMetadataBase(),
    alternates: { canonical: "./" },
  }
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
