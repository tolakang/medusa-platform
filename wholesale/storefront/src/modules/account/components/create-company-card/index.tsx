"use client"

import { currencySymbolMap } from "@/lib/constants"
import { createMyCompany } from "@/lib/data/companies"
import Button from "@/modules/common/components/button"
import Input from "@/modules/common/components/input"
import NativeSelect from "@/modules/common/components/native-select"
import { HttpTypes } from "@medusajs/types"
import { Container, Text } from "@medusajs/ui"
import { useRouter } from "next/navigation"
import { FormEvent, useState } from "react"

// For a signed-in customer without a company: create it here. Sign-up makes
// the customer first and the company second, so when the company step failed
// (a network error, a refused value) the buyer had no way to try again, and
// signing up again said the email is taken (TASKS F-241).
const CreateCompanyCard = ({
  email,
  regions,
}: {
  email: string
  regions: HttpTypes.StoreRegion[]
}) => {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const countries = Array.from(
    new Map(
      regions
        .flatMap((region) => region.countries ?? [])
        .filter((country) => !!country?.iso_2)
        .map((country) => [
          country!.iso_2 as string,
          (country!.display_name || country!.name || country!.iso_2) as string,
        ])
    )
  )
  const currencies = [...new Set(regions.map((region) => region.currency_code))]

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = (name: string) => String(form.get(name) ?? "").trim()
    setBusy(true)
    setError(null)
    const result = await createMyCompany({
      name: value("company_name"),
      email,
      address: value("company_address"),
      city: value("company_city"),
      state: value("company_state"),
      zip: value("company_zip"),
      country: value("company_country"),
      currency_code: value("currency_code"),
    } as Parameters<typeof createMyCompany>[0]).catch(() => ({
      error: "Something went wrong. Please try again.",
    }))
    setBusy(false)
    if (result.error) {
      setError(result.error)
      return
    }
    router.refresh()
  }

  return (
    <Container className="mb-6" data-testid="create-company-card">
      <form className="flex flex-col gap-y-3" onSubmit={submit}>
        <Text className="font-medium text-neutral-950">
          Or create your company.
        </Text>
        <Text className="text-sm text-neutral-700">
          You become its first admin. A new company may need our approval
          before you can order.
        </Text>
        <Input label="Company name" name="company_name" required autoComplete="organization" data-testid="create-company-name" />
        <Input label="Company address" name="company_address" required autoComplete="street-address" />
        <Input label="Company city" name="company_city" required autoComplete="address-level2" />
        <Input label="Company state" name="company_state" autoComplete="address-level1" />
        <Input label="Company zip" name="company_zip" required autoComplete="postal-code" />
        <NativeSelect name="company_country" required defaultValue="" placeholder="Select a country" aria-label="Company country" data-testid="create-company-country">
          {countries.map(([iso, name]) => (
            <option key={iso} value={iso}>
              {name}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect name="currency_code" required defaultValue="" placeholder="Select a currency" aria-label="Company currency" data-testid="create-company-currency">
          {currencies.map((currency) => (
            <option key={currency} value={currency}>
              {currency.toUpperCase()} ({currencySymbolMap[currency]})
            </option>
          ))}
        </NativeSelect>
        {error && (
          <Text role="alert" className="text-sm text-red-700" data-testid="create-company-error">
            {error}
          </Text>
        )}
        <div>
          <Button type="submit" disabled={busy} data-testid="create-company-button">
            {busy ? "Creating…" : "Create company"}
          </Button>
        </div>
      </form>
    </Container>
  )
}

export default CreateCompanyCard
