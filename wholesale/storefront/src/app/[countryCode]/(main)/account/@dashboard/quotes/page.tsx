import type { Metadata } from "next"
import { SHOP_NAME } from "@/lib/shop"
import { fetchQuotes } from "@/lib/data/quotes"
import { Heading } from "@medusajs/ui"
import QuotesOverview from "./components/quotes-overview"

export const metadata: Metadata = {
  title: { absolute: `Quotes | ${SHOP_NAME}` },
}

export default async function Quotes() {
  const { quotes } = await fetchQuotes()

  return (
    <div className="w-full" data-testid="quotes-page-wrapper">
      <div className="mb-4">
        <Heading>Quotes</Heading>
      </div>

      <div>
        <QuotesOverview quotes={quotes!} />
      </div>
    </div>
  )
}
