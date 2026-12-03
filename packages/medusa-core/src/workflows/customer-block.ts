import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"
import {
  createStep,
  createWorkflow,
  StepResponse,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import { CUSTOMER_BLOCK_MODULE } from "../modules/customer-block"
import type CustomerBlockModuleService from "../modules/customer-block/service"

// Block and unblock a customer from the admin (TASKS P1-24). Blocking a
// customer who is already blocked replaces the reason and end date.

export type BlockCustomerInput = {
  customer_id: string
  reason?: string | null
  blocked_until?: string | null
  blocked_by?: string | null
}

type BlockUndo = {
  createdId?: string
  previous?: { id: string; email: string; reason: string | null; blocked_until: Date | null; blocked_by: string | null }
}

const blockCustomerStep = createStep(
  "block-customer",
  async (input: BlockCustomerInput, { container }) => {
    const query = container.resolve(ContainerRegistrationKeys.QUERY)
    const { data } = await query.graph({
      entity: "customer",
      fields: ["id", "email"],
      filters: { id: input.customer_id },
    })
    const customer = data[0]
    if (!customer) {
      throw new MedusaError(MedusaError.Types.NOT_FOUND, `Customer ${input.customer_id} was not found`)
    }
    if (input.blocked_until && new Date(input.blocked_until) <= new Date()) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "The end date must be in the future.")
    }
    const service = container.resolve<CustomerBlockModuleService>(CUSTOMER_BLOCK_MODULE)
    const fields = {
      email: String(customer.email ?? "").toLowerCase(),
      reason: input.reason?.trim() || null,
      blocked_until: input.blocked_until ? new Date(input.blocked_until) : null,
      blocked_by: input.blocked_by ?? null,
    }
    const [existing] = await service.listCustomerBlocks({ customer_id: input.customer_id })
    if (existing) {
      const updated = await service.updateCustomerBlocks({ id: existing.id, ...fields })
      return new StepResponse(updated, { previous: existing } as BlockUndo)
    }
    const created = await service.createCustomerBlocks({ customer_id: input.customer_id, ...fields })
    return new StepResponse(created, { createdId: created.id } as BlockUndo)
  },
  async (undo, { container }) => {
    if (!undo) return
    const service = container.resolve<CustomerBlockModuleService>(CUSTOMER_BLOCK_MODULE)
    if (undo.createdId) {
      await service.deleteCustomerBlocks(undo.createdId)
    } else if (undo.previous) {
      const { id, email, reason, blocked_until, blocked_by } = undo.previous
      await service.updateCustomerBlocks({ id, email, reason, blocked_until, blocked_by })
    }
  }
)

export const blockCustomerWorkflow = createWorkflow(
  "block-customer",
  (input: BlockCustomerInput) => new WorkflowResponse(blockCustomerStep(input))
)

const unblockCustomerStep = createStep(
  "unblock-customer",
  async (input: { customer_id: string }, { container }) => {
    const service = container.resolve<CustomerBlockModuleService>(CUSTOMER_BLOCK_MODULE)
    const blocks = await service.listCustomerBlocks({ customer_id: input.customer_id })
    const ids = blocks.map((b) => b.id)
    if (ids.length) await service.softDeleteCustomerBlocks(ids)
    return new StepResponse({ unblocked: ids.length > 0 }, ids)
  },
  async (ids, { container }) => {
    if (!ids?.length) return
    const service = container.resolve<CustomerBlockModuleService>(CUSTOMER_BLOCK_MODULE)
    await service.restoreCustomerBlocks(ids)
  }
)

export const unblockCustomerWorkflow = createWorkflow(
  "unblock-customer",
  (input: { customer_id: string }) => new WorkflowResponse(unblockCustomerStep(input))
)
