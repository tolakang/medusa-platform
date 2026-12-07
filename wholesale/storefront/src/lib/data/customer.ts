"use server"

import { sdk } from "@/lib/config"
import medusaError from "@/lib/util/medusa-error"
import { B2BCustomer } from "@/types/global"
import { HttpTypes } from "@medusajs/types"
import { track } from "@vercel/analytics/server"
import { revalidateTag } from "next/cache"
import { redirect } from "next/navigation"
import { retrieveCart, updateCart } from "./cart"
import { createCompany, joinCompany } from "./companies"
import {
  getAuthHeaders,
  getCacheOptions,
  getCacheTag,
  getCartId,
  removeAuthToken,
  removeCartId,
  setAuthToken,
} from "./cookies"
import { clearOrderAccess } from "./order-access"

export const retrieveCustomer = async (): Promise<B2BCustomer | null> => {
  const authHeaders = await getAuthHeaders()

  if (!("authorization" in authHeaders)) return null

  const headers = {
    ...authHeaders,
  }

  const next = {
    ...(await getCacheOptions("customers")),
  }

  return await sdk.client
    .fetch<{ customer: B2BCustomer }>(`/store/customers/me`, {
      method: "GET",
      query: {
        fields: "*employee, *orders",
      },
      headers,
      next,
    })
    .then(({ customer }) => customer as B2BCustomer)
    .catch(() => null)
}

export const updateCustomer = async (body: HttpTypes.StoreUpdateCustomer) => {
  const headers = {
    ...(await getAuthHeaders()),
  }

  const updateRes = await sdk.store.customer
    .update(body, {}, headers)
    .then(({ customer }) => customer)
    .catch(medusaError)

  const cacheTag = await getCacheTag("customers")
  revalidateTag(cacheTag, { expire: 0 })

  return updateRes
}

export async function signup(_currentState: unknown, formData: FormData) {
  const password = formData.get("password") as string
  const customerForm = {
    email: formData.get("email") as string,
    first_name: formData.get("first_name") as string,
    last_name: formData.get("last_name") as string,
    phone: formData.get("phone") as string,
    company_name: formData.get("company_name") as string,
  }

  // Set once the customer exists and is signed in: a failure after that must
  // say so, because signing up again would answer "email already exists"
  // (TASKS F-241). The account page lets them join or create a company.
  let accountMade = false
  const afterAccount = (reason: string) =>
    `Your account was created, but the company step failed: ${reason.replace(/\.?$/, ".")} You are signed in: join or create your company on your account page.`

  try {
    const token = await sdk.auth.register("customer", "emailpass", {
      email: customerForm.email,
      password: password,
    })

    const customHeaders = { authorization: `Bearer ${token}` }

    const { customer: createdCustomer } = await sdk.store.customer.create(
      customerForm,
      {},
      customHeaders
    )

    const loginToken = await sdk.auth.login("customer", "emailpass", {
      email: customerForm.email,
      password,
    })


    await setAuthToken(loginToken as string)
    accountMade = true

    // A colleague's join code (REVIEW_FIXES B14): join that company instead
    // of creating one.
    const joinCode = String(formData.get("join_code") ?? "").trim()
    if (joinCode) {
      const joined = await joinCompany(joinCode)
      if (joined.error) {
        return afterAccount(joined.error)
      }
      const customerTag = await getCacheTag("customers")
      revalidateTag(customerTag, { expire: 0 })
      await transferCart()
      return { customer: createdCustomer, company: joined.company }
    }

    const companyForm = {
      name: formData.get("company_name") as string,
      email: formData.get("email") as string,
      phone: formData.get("company_phone") as string,
      address: formData.get("company_address") as string,
      city: formData.get("company_city") as string,
      state: formData.get("company_state") as string,
      zip: formData.get("company_zip") as string,
      country: formData.get("company_country") as string,
      currency_code: formData.get("currency_code") as string,
    }

    const createdCompany = await createCompany(companyForm)

    // The backend creates the company and this customer as its first
    // employee and admin in one step (TASKS P4-07), so there is no second
    // call to add the employee.
    const cacheTag = await getCacheTag("customers")
    revalidateTag(cacheTag, { expire: 0 })

    await transferCart()

    return {
      customer: createdCustomer,
      company: createdCompany,
    }
  } catch (error: any) {
    console.log("error", error)
    return accountMade
      ? afterAccount(error?.message || "please try again.")
      : error.toString()
  }
}

export async function login(_currentState: unknown, formData: FormData) {
  const email = formData.get("email") as string
  const password = formData.get("password") as string

  try {
    await sdk.auth
      .login("customer", "emailpass", { email, password })
      .then(async (token) => {
        track("customer_logged_in")
        await setAuthToken(token as string)

        const [customerCacheTag, productsCacheTag, cartsCacheTag] =
          await Promise.all([
            getCacheTag("customers"),
            getCacheTag("products"),
            getCacheTag("carts"),
          ])

        revalidateTag(customerCacheTag, { expire: 0 })

        const customer = await retrieveCustomer()
        const cart = await retrieveCart()

        // Only when there is a cart: a buyer who signs in with none (the
        // usual case here) used to get "No existing cart found" as the
        // sign-in message (TASKS F-241).
        if (cart && customer?.employee?.company_id) {
          await updateCart({
            metadata: {
              ...cart?.metadata,
              company_id: customer.employee.company_id,
            },
          })
        }

        revalidateTag(productsCacheTag, { expire: 0 })
        revalidateTag(cartsCacheTag, { expire: 0 })
      })
  } catch (error: any) {
    return error.toString()
  }

  try {
    await transferCart()
  } catch (error: any) {
    return error.toString()
  }
}

export async function signout(countryCode: string, customerId: string) {
  await sdk.auth.logout()
  removeAuthToken()
  await clearOrderAccess()
  track("customer_logged_out")

  // remove next line if want the cart to persist after logout
  await removeCartId()

  const [authCacheTag, customerCacheTag, productsCacheTag, cartsCacheTag] =
    await Promise.all([
      getCacheTag("auth"),
      getCacheTag("customers"),
      getCacheTag("products"),
      getCacheTag("carts"),
    ])

  revalidateTag(authCacheTag, { expire: 0 })
  revalidateTag(customerCacheTag, { expire: 0 })
  revalidateTag(productsCacheTag, { expire: 0 })
  revalidateTag(cartsCacheTag, { expire: 0 })

  redirect(`/${countryCode}/account`)
}

export async function transferCart() {
  const cartId = await getCartId()

  if (!cartId) {
    return
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  await sdk.store.cart.transferCart(cartId, {}, headers)

  const cartCacheTag = await getCacheTag("carts")

  revalidateTag(cartCacheTag, { expire: 0 })
}

export const addCustomerAddress = async (
  _currentState: unknown,
  formData: FormData
): Promise<any> => {
  const address = {
    first_name: formData.get("first_name") as string,
    last_name: formData.get("last_name") as string,
    company: formData.get("company") as string,
    address_1: formData.get("address_1") as string,
    address_2: formData.get("address_2") as string,
    city: formData.get("city") as string,
    postal_code: formData.get("postal_code") as string,
    province: formData.get("province") as string,
    country_code: formData.get("country_code") as string,
    phone: formData.get("phone") as string,
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  return sdk.store.customer
    .createAddress(address, {}, headers)
    .then(async () => {
      const cacheTag = await getCacheTag("customers")
      revalidateTag(cacheTag, { expire: 0 })
      return { success: true, error: null }
    })
    .catch((err) => {
      return { success: false, error: err.toString() }
    })
}

export const deleteCustomerAddress = async (
  addressId: string
): Promise<void> => {
  const headers = {
    ...(await getAuthHeaders()),
  }

  await sdk.store.customer
    .deleteAddress(addressId, headers)
    .then(async () => {
      const cacheTag = await getCacheTag("customers")
      revalidateTag(cacheTag, { expire: 0 })
      return { success: true, error: null }
    })
    .catch((err) => {
      return { success: false, error: err.toString() }
    })
}

export const updateCustomerAddress = async (
  currentState: Record<string, unknown>,
  formData: FormData
): Promise<any> => {
  const addressId = currentState.addressId as string

  const address = {
    first_name: formData.get("first_name") as string,
    last_name: formData.get("last_name") as string,
    company: formData.get("company") as string,
    address_1: formData.get("address_1") as string,
    address_2: formData.get("address_2") as string,
    city: formData.get("city") as string,
    postal_code: formData.get("postal_code") as string,
    province: formData.get("province") as string,
    country_code: formData.get("country_code") as string,
    phone: formData.get("phone") as string,
  }

  const headers = {
    ...(await getAuthHeaders()),
  }

  return sdk.store.customer
    .updateAddress(addressId, address, {}, headers)
    .then(async () => {
      const cacheTag = await getCacheTag("customers")
      revalidateTag(cacheTag, { expire: 0 })
      return { success: true, error: null }
    })
    .catch((err) => {
      return { success: false, error: err.toString() }
    })
}

// Password reset (TASKS F-120), docs "Reset Customer Password in Storefront".
// The backend answers the same whether or not the email has an account, so the
// page never reveals which emails are registered; the backend's
// auth.password_reset subscriber sends the email.
export type PasswordFormState =
  | { state: "error"; error: string }
  | { state: "success" }
  | null

const MIN_PASSWORD_LENGTH = 8

export async function requestPasswordReset(
  _currentState: unknown,
  formData: FormData
): Promise<PasswordFormState> {
  const email = String(formData.get("email") ?? "").trim()
  if (!email) {
    return { state: "error", error: "Enter your email address." }
  }
  try {
    await sdk.client.fetch("/auth/customer/emailpass/reset-password", {
      method: "POST",
      // 201 Created with a plain-text body, as the JS SDK's resetPassword sends.
      headers: { accept: "text/plain" },
      body: { identifier: email },
    })
    return { state: "success" }
  } catch (error: any) {
    return {
      state: "error",
      error:
        error?.status === 429
          ? "Too many attempts. Please wait a minute and try again."
          : "We couldn't send the link right now. Please try again.",
    }
  }
}

// The reset link's token goes in the Authorization header (the JS SDK's
// updateProvider does this). It works once and expires after 15 minutes.
export async function resetPassword(
  _currentState: unknown,
  formData: FormData
): Promise<PasswordFormState> {
  const token = String(formData.get("token") ?? "")
  const email = String(formData.get("email") ?? "")
  const password = String(formData.get("password") ?? "")
  const confirm = String(formData.get("confirm_password") ?? "")
  if (!token || !email) {
    return { state: "error", error: "This link is incomplete. Request a new one." }
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { state: "error", error: `Use at least ${MIN_PASSWORD_LENGTH} characters.` }
  }
  if (password !== confirm) {
    return { state: "error", error: "The two passwords don't match." }
  }
  try {
    await sdk.auth.updateProvider("customer", "emailpass", { email, password }, token)
    return { state: "success" }
  } catch {
    return { state: "error", error: "This link is invalid or has expired. Request a new one." }
  }
}
