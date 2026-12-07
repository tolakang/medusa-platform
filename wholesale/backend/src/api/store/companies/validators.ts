import { createSelectParams } from "@medusajs/medusa/api/utils/validators";
import { z } from "@medusajs/framework/zod";
import { ApprovalStatusType } from "../../../types/approval";

/* Company Validators */
// F-232 (audit WA11): plain, bounded values. A currency is a 3-letter code in
// lower case (the shop's regions decide which ones are sold, checked in the
// route), a logo is an http(s) link.
const text = (max: number) => z.string().trim().max(max);
export const companyName = z.string().trim().min(1).max(200);
export const companyEmail = z.string().trim().toLowerCase().email().max(254);
export const companyCurrency = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z]{3}$/, "Use a 3-letter currency code, e.g. usd");
export const companyLogoUrl = z
  .string()
  .trim()
  .max(500)
  .refine((value) => /^https?:\/\//i.test(value), "Use an http(s) link");
export type StoreGetCompanyParamsType = z.infer<typeof StoreGetCompanyParams>;
export const StoreGetCompanyParams = createSelectParams();

export type StoreCreateCompanyType = z.infer<typeof StoreCreateCompany>;
export const StoreCreateCompany = z
  .object({
    name: companyName,
    email: companyEmail,
    currency_code: companyCurrency,
    phone: text(200).optional().nullable(),
    address: text(200).optional().nullable(),
    city: text(200).optional().nullable(),
    state: text(200).optional().nullable(),
    zip: text(200).optional().nullable(),
    country: text(200).optional().nullable(),
    logo_url: companyLogoUrl.optional().nullable(),
    spending_limit_reset_frequency: z
      .enum(["never", "daily", "weekly", "monthly", "yearly"])
      .optional()
      .nullable(),
    // P4-02: buyers may give their tax ID; payment_terms, credit_limit and
    // status are admin-only, so `.strict()` rejects them here.
    tax_id: text(200).optional().nullable(),
  })
  .strict();

export type StoreUpdateCompanyType = z.infer<typeof StoreUpdateCompany>;
export const StoreUpdateCompany = z
  .object({
    name: companyName.optional(),
    email: companyEmail.optional(),
    currency_code: companyCurrency.optional(),
    phone: text(200).optional().nullable(),
    address: text(200).optional().nullable(),
    city: text(200).optional().nullable(),
    state: text(200).optional().nullable(),
    zip: text(200).optional().nullable(),
    country: text(200).optional().nullable(),
    logo_url: companyLogoUrl.optional().nullable(),
    spending_limit_reset_frequency: z
      .enum(["never", "daily", "weekly", "monthly", "yearly"])
      .optional()
      .nullable(),
    // P4-02: buyers may give their tax ID; payment_terms, credit_limit and
    // status are admin-only, so `.strict()` rejects them here.
    tax_id: text(200).optional().nullable(),
  })
  .strict();

/* Employee Validators */
export type StoreGetEmployeeParamsType = z.infer<typeof StoreGetEmployeeParams>;
export const StoreGetEmployeeParams = createSelectParams();

export type StoreCreateEmployeeType = z.infer<typeof StoreCreateEmployee>;
// REVIEW_FIXES B14: an invitation by email; the colleague joins with the code.
export const StoreCreateEmployee = z
  .object({
    email: z.string().trim().email(),
  })
  .strict();

export type StoreJoinCompanyType = z.infer<typeof StoreJoinCompany>;
export const StoreJoinCompany = z
  .object({
    join_code: z.string().trim().min(1).max(80),
  })
  .strict();

export type StoreUpdateEmployeeType = z.infer<typeof StoreUpdateEmployee>;
export const StoreUpdateEmployee = z
  .object({
    spending_limit: z.number().nonnegative().optional(),
    raw_spending_limit: z
      .object({
        value: z.number().nonnegative().optional(),
        precision: z.number().optional(),
      })
      .optional(),
    is_admin: z.boolean().optional(),
  })
  .strict();

/* Approval Settings Validators */
export type StoreGetApprovalSettingsParamsType = z.infer<
  typeof StoreGetApprovalSettingsParams
>;
export const StoreGetApprovalSettingsParams = createSelectParams();

export type StoreUpdateApprovalSettingsType = z.infer<
  typeof StoreUpdateApprovalSettings
>;
export const StoreUpdateApprovalSettings = z
  .object({
    requires_admin_approval: z.boolean(),
  })
  .strict();

/* Approval Validators */
export type StoreGetApprovalParamsType = z.infer<typeof StoreGetApprovalParams>;
export const StoreGetApprovalParams = createSelectParams();

export type StoreUpdateApprovalType = z.infer<typeof StoreUpdateApproval>;
export const StoreUpdateApproval = z.object({
  status: z.nativeEnum(ApprovalStatusType),
  handled_by: z.string(),
});

export type StoreDeleteApprovalType = z.infer<typeof StoreDeleteApproval>;
export const StoreDeleteApproval = z.object({
  id: z.string(),
});
``;
