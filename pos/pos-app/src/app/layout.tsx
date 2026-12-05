import type { Metadata, Viewport } from "next"
import { ServiceWorker } from "@/components/service-worker"
import "./globals.css"

export const metadata: Metadata = {
  title: "POS",
  description: "Shop counter: scan, sell, take payment, print the receipt.",
  applicationName: "POS",
  appleWebApp: { capable: true, title: "POS", statusBarStyle: "default" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/icon-192.png" },
}

export const viewport: Viewport = {
  themeColor: "#18181b",
  width: "device-width",
  initialScale: 1,
  // Pinch zoom stays on (WCAG 1.4.4, F-164); double-tap zoom is turned off
  // on the controls in globals.css.
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        {children}
        <ServiceWorker />
      </body>
    </html>
  )
}
