import { defineWidgetConfig } from "@medusajs/admin-sdk"
import type { AdminCustomer, DetailWidgetProps } from "@medusajs/framework/types"
import { Badge, Button, Container, Heading, Input, Label, Text, Textarea, toast, usePrompt } from "@medusajs/ui"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { sdk } from "../lib/client"

// Block or unblock a customer (TASKS P1-24). A blocked customer can't sign in,
// use their account or check out, also as a guest with the same email.
// Reads and saves through /admin/customers/:id/block (core).

type Block = {
  id: string
  reason: string | null
  blocked_until: string | null
  created_at?: string
}

const CustomerBlockWidget = ({ data: customer }: DetailWidgetProps<AdminCustomer>) => {
  const queryClient = useQueryClient()
  const prompt = usePrompt()
  const key = ["customer-block", customer.id]
  const path = `/admin/customers/${customer.id}/block`
  const { data, isLoading } = useQuery({
    queryKey: key,
    queryFn: () => sdk.client.fetch<{ block: Block | null }>(path),
  })
  const block = data?.block ?? null
  const [reason, setReason] = useState("")
  const [until, setUntil] = useState("")

  const done = (message: string) => {
    queryClient.invalidateQueries({ queryKey: key })
    queryClient.invalidateQueries({ queryKey: ["customer-blocks"] })
    toast.success(message)
  }

  const blockIt = useMutation({
    mutationFn: () =>
      sdk.client.fetch(path, {
        method: "POST",
        body: {
          reason: reason.trim() || null,
          blocked_until: until ? new Date(`${until}T23:59:59`).toISOString() : null,
        },
      }),
    onSuccess: () => {
      setReason("")
      setUntil("")
      done("Customer blocked")
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const unblock = useMutation({
    mutationFn: () => sdk.client.fetch(path, { method: "DELETE" }),
    onSuccess: () => done("Customer unblocked"),
    onError: (error: Error) => toast.error(error.message),
  })

  const confirmBlock = async () => {
    const ok = await prompt({
      title: "Block this customer?",
      description: `${customer.email} won't be able to sign in, use their account or check out, also as a guest with this email.`,
      confirmText: "Block",
      cancelText: "Cancel",
    })
    if (ok) blockIt.mutate()
  }

  return (
    <Container className="divide-y p-0">
      <div className="flex items-center justify-between px-6 py-4">
        <Heading level="h2">Access</Heading>
        {!isLoading && (
          <Badge size="2xsmall" color={block ? "red" : "green"}>
            {block ? "Blocked" : "Active"}
          </Badge>
        )}
      </div>
      {block ? (
        <div className="flex flex-col gap-y-3 px-6 py-4">
          <Text size="small">
            {block.blocked_until
              ? `Blocked until ${new Date(block.blocked_until).toLocaleDateString()}.`
              : "Blocked until you unblock them."}
          </Text>
          {block.reason && (
            <Text size="small" className="text-ui-fg-subtle">
              Reason: {block.reason}
            </Text>
          )}
          <Button size="small" variant="secondary" isLoading={unblock.isPending} onClick={() => unblock.mutate()}>
            Unblock
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-y-3 px-6 py-4">
          <div className="flex flex-col gap-y-1">
            <Label size="small" htmlFor="block-reason">Reason (staff only)</Label>
            <Textarea id="block-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </div>
          <div className="flex flex-col gap-y-1">
            <Label size="small" htmlFor="block-until">Until (optional, empty = until unblocked)</Label>
            <Input
              id="block-until"
              type="date"
              value={until}
              min={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setUntil(e.target.value)}
            />
          </div>
          <Button size="small" variant="danger" isLoading={blockIt.isPending} onClick={confirmBlock}>
            Block customer
          </Button>
        </div>
      )}
    </Container>
  )
}

export const config = defineWidgetConfig({ zone: "customer.details.side.after" })

export default CustomerBlockWidget
