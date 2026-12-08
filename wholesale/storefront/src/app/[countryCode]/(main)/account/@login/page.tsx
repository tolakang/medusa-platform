import { listRegions } from "@/lib/data/regions"
import { SHOP_NAME } from "@/lib/shop"
import LoginTemplate from "@/modules/account/templates/login-template"
import { Metadata } from "next"

export const metadata: Metadata = {
  title: { absolute: `Log in | ${SHOP_NAME}` },
  description: "Log in to your account.",
}

export default async function Login() {
  const regions = await listRegions()

  return <LoginTemplate regions={regions} />
}
