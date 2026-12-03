import { defineWidgetConfig } from "@medusajs/admin-sdk"
import type { AdminCustomer, DetailWidgetProps } from "@medusajs/framework/types"
import { Badge, Button, Container, Heading, Text, toast, usePrompt } from "@medusajs/ui"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { sdk } from "../lib/client"

// Sign-in card on the customer page (TASKS P1-26): how the customer signs in,
// whether the email is verified, and two actions for password accounts: email
// a reset link, mark the email verified. Reads /admin/customers/:id/account
// (core). Deleting a customer with orders is refused; block them instead.

type Account = {
  has_account: boolean
  sign_in: "password" | "google" | null
  login: string | null
  email_verified: boolean | null
  verification_required: boolean
}

const SIGN_IN_LABEL = { password: "Email and password", google: "Google" }

const CustomerAccountWidget = ({ data: customer }: DetailWidgetProps<AdminCustomer>) => {
  const queryClient = useQueryClient()
  const prompt = usePrompt()
  const key = ["customer-account", customer.id]
  const path = `/admin/customers/${customer.id}/account`
  const { data, isLoading } = useQuery({
    queryKey: key,
    queryFn: () => sdk.client.fetch<{ account: Account }>(path),
  })
  const account = data?.account

  const reset = useMutation({
    mutationFn: () => sdk.client.fetch(`${path}/reset-password`, { method: "POST" }),
    onSuccess: () => toast.success(`Reset link sent to ${account?.login}`),
    onError: (error: Error) => toast.error(error.message),
  })

  const verify = useMutation({
    mutationFn: () => sdk.client.fetch(`${path}/verify-email`, { method: "POST" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: key })
      toast.success("Email marked as verified")
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const confirmVerify = async () => {
    const ok = await prompt({
      title: "Mark this email as verified?",
      description: `Only if you know ${account?.login} belongs to this customer. They won't be asked to confirm it at sign-in.`,
      confirmText: "Mark verified",
      cancelText: "Cancel",
    })
    if (ok) verify.mutate()
  }

  if (isLoading || !account) return null

  return (
    <Container className="divide-y p-0">
      <div className="flex items-center justify-between px-6 py-4">
        <Heading level="h2">Sign-in</Heading>
        {account.sign_in === "password" && account.verification_required && (
          <Badge size="2xsmall" color={account.email_verified ? "green" : "orange"}>
            {account.email_verified ? "Email verified" : "Email not verified"}
          </Badge>
        )}
      </div>
      <div className="flex flex-col gap-y-3 px-6 py-4">
        <Text size="small">
          {account.sign_in
            ? `Signs in with: ${SIGN_IN_LABEL[account.sign_in]}`
            : "Guest: no account, only orders placed with this email."}
        </Text>
        {account.sign_in === "google" && (
          <Text size="small" className="text-ui-fg-subtle">
            Google checks the email and the password, so there is nothing to reset or verify here.
          </Text>
        )}
        {account.sign_in === "password" && (
          <div className="flex flex-wrap gap-2">
            <Button size="small" variant="secondary" isLoading={reset.isPending} onClick={() => reset.mutate()}>
              Send password reset
            </Button>
            {account.verification_required && !account.email_verified && (
              <Button size="small" variant="secondary" isLoading={verify.isPending} onClick={confirmVerify}>
                Mark email verified
              </Button>
            )}
          </div>
        )}
      </div>
    </Container>
  )
}

export const config = defineWidgetConfig({ zone: "customer.details.side.after" })

export default CustomerAccountWidget
