"use client"

import { MagnifyingGlass } from "@medusajs/icons"
import { useCallback, useEffect, useRef, useState } from "react"
import type { SearchClient } from "instantsearch.js"
import {
  Configure,
  InstantSearch,
  useHits,
  useInstantSearch,
  useSearchBox,
} from "react-instantsearch"

import useSearchSettled from "@lib/hooks/use-search-settled"
import useToggleState from "@lib/hooks/use-toggle-state"
import { PRODUCT_INDEX_NAME, searchClient } from "@lib/search-client"
import { HttpTypes } from "@medusajs/types"
import LocalizedClientLink from "@modules/common/components/localized-client-link"
import { Text } from "@modules/common/components/ui"
import { useParams } from "next/navigation"
import SearchDrawer from "./drawer"
import SearchHit, { ProductHit } from "./hit"
import useTranslatedTitles from "@lib/hooks/use-translated-titles"

const HITS_PER_PAGE = 12
const DEBOUNCE_MS = 250

const SearchPanel = ({
  onNavigate,
  currencyCode,
}: {
  onNavigate: () => void
  currencyCode?: string
}) => {
  const timer = useRef<number | undefined>(undefined)

  const queryHook = useCallback(
    (nextQuery: string, search: (value: string) => void) => {
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => search(nextQuery), DEBOUNCE_MS)
    },
    []
  )

  const { query, refine } = useSearchBox({ queryHook })
  const { items } = useHits<ProductHit>()
  const translatedTitles = useTranslatedTitles(items.map((hit) => hit.objectID))
  const { status, error } = useInstantSearch()
  const { isSettled } = useSearchSettled()

  const [inputValue, setInputValue] = useState(query)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const hasInput = Boolean(inputValue.trim())
  const isPending = inputValue.trim() !== query.trim()
  const hasResults = Boolean(query.trim()) && items.length > 0

  return (
    <>
      <div className="flex items-center gap-x-3 border-b border-ui-border-base px-4">
        <MagnifyingGlass className="shrink-0 text-ui-fg-muted" />
        <input
          type="search"
          value={inputValue}
          onChange={(event) => {
            setInputValue(event.target.value)
            refine(event.target.value)
          }}
          placeholder="Search products"
          aria-label="Search products"
          autoFocus
          className="txt-medium w-full bg-transparent py-4 text-ui-fg-base outline-none placeholder:text-ui-fg-muted"
          data-testid="search-input"
        />
      </div>

      <div className="flex-1 overflow-y-auto">
        {!hasInput ? (
          <Text
            className="px-4 py-6 text-center text-ui-fg-muted"
            data-testid="search-empty"
          >
            Start typing to search for products.
          </Text>
        ) : status === "error" ? (
          <Text
            className="px-4 py-6 text-center text-ui-fg-error"
            data-testid="search-error"
          >
            Couldn&apos;t search products
            {error?.message ? `: ${error.message}` : "."}
          </Text>
        ) : !isSettled ? (
          <Text
            className="px-4 py-6 text-center text-ui-fg-muted"
            data-testid="search-loading"
          >
            Searching&hellip;
          </Text>
        ) : hasResults ? (
          <>
            <ul className="py-2" data-testid="search-results">
              {items.map((hit) => (
                <SearchHit
                  key={hit.objectID}
                  hit={{ ...hit, title: translatedTitles[hit.objectID] ?? hit.title }}
                  onNavigate={onNavigate}
                  currencyCode={currencyCode}
                />
              ))}
            </ul>
            {/* The store page reads this query through its URL routing. */}
            <LocalizedClientLink
              href={`/store?${new URLSearchParams({
                [`${PRODUCT_INDEX_NAME}[query]`]: query,
              }).toString()}`}
              onClick={onNavigate}
              className="block px-4 pb-4 txt-compact-small-plus underline"
              data-testid="search-see-all"
            >
              See all results
            </LocalizedClientLink>
          </>
        ) : isPending || !query.trim() ? (
          <Text
            className="px-4 py-6 text-center text-ui-fg-muted"
            data-testid="search-loading"
          >
            Searching&hellip;
          </Text>
        ) : (
          <Text
            className="px-4 py-6 text-center text-ui-fg-subtle"
            data-testid="search-no-results"
          >
            No products found for &quot;{query}&quot;
          </Text>
        )}
      </div>
    </>
  )
}

const Search = ({ regions }: { regions?: HttpTypes.StoreRegion[] }) => {
  const { state: isOpen, open, close } = useToggleState()
  // Prices in the current country's region currency, as on the store page.
  const { countryCode } = useParams<{ countryCode?: string }>()
  const currencyCode = regions?.find((r) =>
    r.countries?.some((c) => c.iso_2 === countryCode)
  )?.currency_code

  return (
    <>
      <button
        type="button"
        onClick={open}
        aria-label="Search products"
        className="flex items-center hover:text-ui-fg-base"
        data-testid="nav-search-button"
      >
        <MagnifyingGlass />
      </button>

      <SearchDrawer isOpen={isOpen} close={close}>
        <InstantSearch
          indexName={PRODUCT_INDEX_NAME}
          searchClient={searchClient as unknown as SearchClient}
          future={{ preserveSharedStateOnUnmount: true }}
        >
          <Configure hitsPerPage={HITS_PER_PAGE} />
          <SearchPanel onNavigate={close} currencyCode={currencyCode} />
        </InstantSearch>
      </SearchDrawer>
    </>
  )
}

export default Search
