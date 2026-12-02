import { Button, Container, Heading, Input, Label, Select, Text, toast } from "@medusajs/ui"
import {
  districtOptions,
  findDistrict,
  findProvince,
  KH_COUNTRY_CODE,
  provinceOptions,
} from "@medusa-platform/medusa-core/lib/kh-locations"
import { useState } from "react"

// Cambodian address picker for the admin (TASKS F-113, from the storefront's
// P1-15): Province / Capital → Khan / Srok (only that province's) → postal
// code filled in. Medusa's own address forms can't be changed, so this sits
// next to them as a widget and saves through Medusa's admin API.

export type KhAddress = {
  address_1: string
  address_2: string
  province: string
  city: string
  postal_code: string
  country_code: string
}

type AddressLike = {
  address_1?: string | null
  address_2?: string | null
  province?: string | null
  city?: string | null
  postal_code?: string | null
} | null | undefined

const fromAddress = (a: AddressLike): KhAddress => {
  const province = findProvince(a?.province)?.name ?? ""
  return {
    address_1: a?.address_1 ?? "",
    address_2: a?.address_2 ?? "",
    province,
    city: findDistrict(province, a?.city)?.name ?? "",
    postal_code: a?.postal_code ?? "",
    country_code: KH_COUNTRY_CODE,
  }
}

type Props = {
  title: string
  address: AddressLike
  onSave: (address: KhAddress) => Promise<unknown>
}

export const KhAddressEditor = ({ title, address, onSave }: Props) => {
  const [values, setValues] = useState<KhAddress>(() => fromAddress(address))
  const [saving, setSaving] = useState(false)
  const districts = districtOptions(values.province)

  const setProvince = (province: string) =>
    setValues((v) => ({ ...v, province, city: "", postal_code: "" }))

  const setCity = (city: string) =>
    setValues((v) => ({
      ...v,
      city,
      postal_code: findDistrict(v.province, city)?.postal_code ?? v.postal_code,
    }))

  const save = async () => {
    if (!values.address_1.trim() || !values.province || !values.city) {
      toast.error("Add the street address, province and khan/srok.")
      return
    }
    setSaving(true)
    try {
      await onSave({ ...values, address_1: values.address_1.trim(), address_2: values.address_2.trim() })
      toast.success("Address saved")
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Container className="flex flex-col gap-y-3 px-6 py-4">
      <div>
        <Heading level="h2">{title}</Heading>
        <Text size="small" className="text-ui-fg-subtle">
          Pick the province, then the khan/srok; the postal code fills in.
        </Text>
      </div>
      <div className="flex flex-col gap-y-1">
        <Label size="small">Street address</Label>
        <Input
          size="small"
          value={values.address_1}
          placeholder="#12, St 310"
          onChange={(e) => setValues((v) => ({ ...v, address_1: e.target.value }))}
        />
      </div>
      <div className="flex flex-col gap-y-1">
        <Label size="small">Sangkat, village, landmark (optional)</Label>
        <Input
          size="small"
          value={values.address_2}
          onChange={(e) => setValues((v) => ({ ...v, address_2: e.target.value }))}
        />
      </div>
      <div className="flex flex-col gap-y-1">
        <Label size="small">Province / Capital</Label>
        <Select size="small" value={values.province} onValueChange={setProvince}>
          <Select.Trigger>
            <Select.Value placeholder="Choose a province" />
          </Select.Trigger>
          <Select.Content>
            {provinceOptions.map((o) => (
              <Select.Item key={o.value} value={o.value}>
                {o.label} · {o.hint}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
      </div>
      <div className="flex flex-col gap-y-1">
        <Label size="small">Khan / Srok</Label>
        <Select
          size="small"
          value={values.city}
          onValueChange={setCity}
          disabled={!districts.length}
        >
          <Select.Trigger>
            <Select.Value placeholder={districts.length ? "Choose a khan/srok" : "Choose a province first"} />
          </Select.Trigger>
          <Select.Content>
            {districts.map((o) => (
              <Select.Item key={o.value} value={o.value}>
                {o.label} · {o.hint}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
      </div>
      <div className="flex flex-col gap-y-1">
        <Label size="small">Postal code</Label>
        <Input
          size="small"
          value={values.postal_code}
          onChange={(e) => setValues((v) => ({ ...v, postal_code: e.target.value }))}
        />
      </div>
      <div className="flex justify-end">
        <Button size="small" variant="secondary" isLoading={saving} onClick={save}>
          Save address
        </Button>
      </div>
    </Container>
  )
}
