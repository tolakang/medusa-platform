"use client"

import { currencySymbolMap } from "@/lib/constants"
import { deleteEmployee, updateEmployee } from "@/lib/data/companies"
import {
  getOrderTotalInSpendWindow,
  getSpendWindow,
} from "@/lib/util/check-spending-limit"
import { formatAmount } from "@/modules/common/components/amount-cell"
import Button from "@/modules/common/components/button"
import NativeSelect from "@/modules/common/components/native-select"
import {
  B2BCustomer,
  QueryCompany,
  QueryEmployee,
  StoreUpdateEmployee,
} from "@/types"
import { HttpTypes } from "@medusajs/types"
import { CurrencyInput, Prompt, Text, toast } from "@medusajs/ui"
import { useState } from "react"

const RemoveEmployeePrompt = ({ employee }: { employee: QueryEmployee }) => {
  const [isRemoving, setIsRemoving] = useState(false)

  const handleRemove = async () => {
    setIsRemoving(true)
    const result = await deleteEmployee(employee.company_id, employee.id).catch(
      () => ({ error: "Something went wrong. Please try again." })
    )
    setIsRemoving(false)

    if (result.error) {
      toast.error(result.error)
      return
    }
    toast.success("Employee deleted")
  }

  return (
    <Prompt variant="danger">
      <Prompt.Trigger asChild>
        <Button variant="transparent">Remove</Button>
      </Prompt.Trigger>
      <Prompt.Content>
        <Prompt.Header>
          <Prompt.Title>Remove Employee</Prompt.Title>
          <Prompt.Description>
            Are you sure you want to remove{" "}
            <strong>{employee.customer.email}</strong> from your team? They will
            no longer be able to purchase on behalf of your company.
          </Prompt.Description>
        </Prompt.Header>
        <Prompt.Footer>
          <Prompt.Cancel className="h-10 rounded-full shadow-borders-base">
            Cancel
          </Prompt.Cancel>
          <Prompt.Action
            className="h-10 px-4 rounded-full shadow-none"
            onClick={handleRemove}
          >
            Remove
          </Prompt.Action>
        </Prompt.Footer>
      </Prompt.Content>
    </Prompt>
  )
}

const Employee = ({
  employee,
  company,
  orders,
  customer,
}: {
  employee: QueryEmployee
  company: QueryCompany
  orders: HttpTypes.StoreOrder[]
  customer: B2BCustomer | null
}) => {
  const [isEditing, setIsEditing] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [employeeData, setEmployeeData] = useState({
    id: employee.id,
    company_id: employee.company_id,
    spending_limit: employee.spending_limit.toString(),
    is_admin: employee.is_admin,
  })

  const isCurrentUser = employee.customer.id === customer?.id

  const handleSubmit = async () => {
    // An empty box means no limit, which the backend stores as 0 (it refuses
    // null, and NaN became null).
    const limit = parseFloat(employeeData.spending_limit)
    const updateData = {
      ...employeeData,
      spending_limit: Number.isFinite(limit) ? limit : 0,
    }

    setIsSaving(true)
    const result = await updateEmployee(updateData as StoreUpdateEmployee).catch(
      () => ({ error: "Something went wrong. Please try again." })
    )
    setIsSaving(false)

    if (result.error) {
      // Stay in the editor so the buyer can fix the value.
      toast.error(result.error)
      return
    }
    setIsEditing(false)
    toast.success("Employee updated")
  }

  const spent = getOrderTotalInSpendWindow(orders, getSpendWindow(company)) || 0
  const amountSpent = formatAmount(spent, company.currency_code!)

  return (
    <div className="flex flex-col" data-testid="employee">
      <div className="flex flex-wrap justify-between gap-2 p-4 border-b border-neutral-200">
        <div className="flex flex-col min-w-0 break-words">
          <Text className=" text-neutral-950 font-medium">
            {employee.customer.first_name} {employee.customer.last_name}{" "}
            {isCurrentUser && "(You)"}{" "}
            {employee.is_admin && (
              <>
                {" • "}
                <span className="text-blue-700">Admin</span>
              </>
            )}
          </Text>
          <div className="flex gap-x-2 small:flex-row flex-col">
            <Text className=" text-neutral-500">{employee.customer.email}</Text>
            <Text className=" text-neutral-500 hidden small:block">
              {" • "}
            </Text>
            <Text className=" text-neutral-500">{employee.customer.phone}</Text>
            <Text className=" text-neutral-500 hidden small:block">
              {" • "}
            </Text>
            <Text className=" text-neutral-500">
              {amountSpent} /{" "}
              {employee.spending_limit > 0
                ? formatAmount(employee.spending_limit, company.currency_code!)
                : "No limit"}{" "}
              spent
            </Text>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {isEditing ? (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  // Drop what was typed, so the next Edit starts from the
                  // saved values.
                  setEmployeeData({
                    id: employee.id,
                    company_id: employee.company_id,
                    spending_limit: employee.spending_limit.toString(),
                    is_admin: employee.is_admin,
                  })
                  setIsEditing(false)
                }}
                disabled={isSaving}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={handleSubmit}
                isLoading={isSaving}
              >
                Save
              </Button>
            </>
          ) : (
            <>
              {!isCurrentUser && <RemoveEmployeePrompt employee={employee} />}
              <Button
                variant="secondary"
                onClick={() => setIsEditing((prev) => !prev)}
              >
                Edit
              </Button>
            </>
          )}
        </div>
      </div>
      {/* Only while editing: a closed form kept invisible fields in the tab
          order, and Enter in them saved (TASKS F-242). */}
      {isEditing && (
      <form
        className="bg-neutral-50 grid grid-cols-1 small:grid-cols-2 gap-4 border-b border-neutral-200 p-4"
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault()
            handleSubmit()
          }
        }}
      >
        <div className="flex flex-col gap-y-2">
          <Text className=" text-neutral-950 font-medium">Spending Limit</Text>
          <CurrencyInput
            symbol={currencySymbolMap[company.currency_code!]}
            code={company.currency_code!}
            className="bg-white rounded-full"
            name="spending_limit"
            aria-label="Spending limit"
            value={employeeData.spending_limit}
            onChange={(e) => {
              setEmployeeData({
                ...employeeData,
                spending_limit: e.target.value.replace(/[^0-9.]/g, ""),
              })
            }}
          />
        </div>
        <div className="flex flex-col gap-y-2">
          <Text className=" text-neutral-950 font-medium">Permissions</Text>
          <NativeSelect
            className="bg-white"
            name="permissions"
            aria-label="Permissions"
            value={employeeData.is_admin ? "true" : "false"}
            disabled={!customer?.employee?.is_admin}
            onChange={(e) => {
              setEmployeeData({
                ...employeeData,
                is_admin: e.target.value === "true",
              })
            }}
          >
            <option value="true">Admin</option>
            <option value="false">Employee</option>
          </NativeSelect>
        </div>
      </form>
      )}
    </div>
  )
}

export default Employee
