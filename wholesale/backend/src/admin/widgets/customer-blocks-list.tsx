import { defineWidgetConfig } from "@medusajs/admin-sdk"
import { Container, Heading, Table, Text } from "@medusajs/ui"
import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router-dom"
import { sdk } from "../lib/client"

// Blocked customers, above the customer list (TASKS P1-24). Hidden when
// nobody is blocked. Reads GET /admin/customer-blocks (core).

type Block = {
  id: string
  customer_id: string
  email: string
  reason: string | null
  blocked_until: string | null
  created_at: string
}

const CustomerBlocksListWidget = () => {
  const { data } = useQuery({
    queryKey: ["customer-blocks"],
    queryFn: () => sdk.client.fetch<{ customer_blocks: Block[] }>("/admin/customer-blocks"),
  })
  const blocks = data?.customer_blocks ?? []
  if (!blocks.length) return null

  return (
    <Container className="divide-y p-0">
      <div className="px-6 py-4">
        <Heading level="h2">Blocked customers ({blocks.length})</Heading>
      </div>
      <Table>
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell>Email</Table.HeaderCell>
            <Table.HeaderCell>Reason</Table.HeaderCell>
            <Table.HeaderCell>Blocked</Table.HeaderCell>
            <Table.HeaderCell>Until</Table.HeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {blocks.map((b) => (
            <Table.Row key={b.id}>
              <Table.Cell>
                <Link to={`/customers/${b.customer_id}`} className="text-ui-fg-interactive">
                  {b.email}
                </Link>
              </Table.Cell>
              <Table.Cell>
                <Text size="small">{b.reason || "-"}</Text>
              </Table.Cell>
              <Table.Cell>{new Date(b.created_at).toLocaleDateString()}</Table.Cell>
              <Table.Cell>{b.blocked_until ? new Date(b.blocked_until).toLocaleDateString() : "Until unblocked"}</Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table>
    </Container>
  )
}

export const config = defineWidgetConfig({ zone: "customer.list.before" })

export default CustomerBlocksListWidget
