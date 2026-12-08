import { getBaseURL } from "@/lib/util/env"
import { Toaster } from "@medusajs/ui"
import { GeistSans } from "geist/font/sans"
import { Metadata } from "next"
import { SHOP_NAME } from "@/lib/shop"
import "@/styles/globals.css"

export const metadata: Metadata = {
  metadataBase: new URL(getBaseURL()),
  // Every page title ends with the shop name (runbook Step 5, F-249). The account's
  // sign-in and dashboard pages are parallel-route slots, which don't get this
  // template, so they name the shop in an absolute title themselves.
  title: { default: SHOP_NAME, template: `%s | ${SHOP_NAME}` },
}

export default function RootLayout(props: { children: React.ReactNode }) {
  return (
    <html lang="en" data-mode="light" className={GeistSans.variable}>
      <head>
        <link rel="ucp" href="/.well-known/ucp" />
      </head>
      <body>
        <main className="relative">{props.children}</main>
        <Toaster className="z-[99999]" position="bottom-left" />
      </body>
    </html>
  )
}
