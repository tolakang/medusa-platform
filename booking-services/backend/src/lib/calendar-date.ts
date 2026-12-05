import { z } from "@medusajs/framework/zod"

// A real calendar date "YYYY-MM-DD" (F-168): the old pattern alone let
// "2026-13-45" through, and `zonedTimeToUtc` rolled it into a later month, so
// slots, days off and waitlist rows were made for a day that doesn't exist.
export const CALENDAR_DATE_MESSAGE = "must be a real date, YYYY-MM-DD"

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false
  }
  const at = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value
}

export const calendarDate = z.string().refine(isCalendarDate, CALENDAR_DATE_MESSAGE)
