import { createSelectParams } from "@medusajs/medusa/api/utils/validators";
import { z } from "@medusajs/framework/zod";
import {
  companyCurrency,
  companyEmail,
  companyLogoUrl,
  companyName,
} from "../../store/companies/validators";

/* Company Validators */
export type AdminGetCompanyParamsType = z.infer<typeof AdminGetCompanyParams>;
// `?status=pending` is the sign-up approval queue (gap review 2026-11-24).
export const AdminGetCompanyParams = createSelectParams().merge(
  z.object({ status: z.enum(["pending", "approved", "suspended"]).optional() })
);

export type AdminCreateCompanyType = z.infer<typeof AdminCreateCompany>;
export const AdminCreateCompany = z
  .object({
    name: companyName,
    email: companyEmail,
    currency_code: companyCurrency,
    phone: z.string().optional(),
    address: z.string().optional(),
    city: z.string().optional(),
    state: z.string().optional(),
    zip: z.string().optional(),
    country: z.string().optional(),
    logo_url: companyLogoUrl.optional(),
    // P4-02: terms, credit and status are admin-only.
    payment_terms: z.enum(["prepaid", "net_15", "net_30", "net_60"]).optional(),
    credit_limit: z.number().nonnegative().optional().nullable(),
    tax_id: z.string().optional().nullable(),
    status: z.enum(["pending", "approved", "suspended"]).optional(),
    // How often employees' spending limits start again (gap review 2026-11-24).
    spending_limit_reset_frequency: z.enum(["never", "daily", "weekly", "monthly", "yearly"]).optional(),
  })
  .strict();

export type AdminUpdateCompanyType = z.infer<typeof AdminUpdateCompany>;
export const AdminUpdateCompany = z
  .object({
    name: companyName.optional(),
    email: companyEmail.optional(),
    currency_code: companyCurrency.optional(),
    // The columns are nullable and the dashboard's Edit form sends the stored
    // null back for a field nobody filled in (a sign-up without a phone), so
    // null must pass or no company without a phone can be approved (F-249).
    phone: z.string().optional().nullable(),
    address: z.string().optional().nullable(),
    city: z.string().optional().nullable(),
    state: z.string().optional().nullable(),
    zip: z.string().optional().nullable(),
    country: z.string().optional().nullable(),
    logo_url: companyLogoUrl.optional().nullable(),
    payment_terms: z.enum(["prepaid", "net_15", "net_30", "net_60"]).optional(),
    credit_limit: z.number().nonnegative().optional().nullable(),
    tax_id: z.string().optional().nullable(),
    status: z.enum(["pending", "approved", "suspended"]).optional(),
    // How often employees' spending limits start again (gap review 2026-11-24).
    spending_limit_reset_frequency: z.enum(["never", "daily", "weekly", "monthly", "yearly"]).optional(),
  })
  .strict();

export type AdminGetCustomerGroupParamsType = z.infer<
  typeof AdminGetCustomerGroupParams
>;
export const AdminGetCustomerGroupParams = createSelectParams();

export type AdminAddCompanyToCustomerGroupType = z.infer<
  typeof AdminAddCompanyToCustomerGroup
>;
export const AdminAddCompanyToCustomerGroup = z.object({
  group_id: z.string(),
});

export type AdminRemoveCompanyFromCustomerGroupType = z.infer<
  typeof AdminRemoveCompanyFromCustomerGroup
>;
export const AdminRemoveCompanyFromCustomerGroup = z.object({
  group_id: z.string(),
});

/* Employee Validators */

export type AdminGetEmployeeParamsType = z.infer<typeof AdminGetEmployeeParams>;
export const AdminGetEmployeeParams = createSelectParams();

export type AdminCreateEmployeeType = z.infer<typeof AdminCreateEmployee>;
export const AdminCreateEmployee = z
  .object({
    spending_limit: z.number().nonnegative().optional(),
    raw_spending_limit: z
      .object({
        value: z.number().nonnegative().optional(),
        precision: z.number().optional(),
      })
      .optional(),
    is_admin: z.boolean().optional(),
    customer_id: z.string(),
  })
  .strict();

export type AdminUpdateEmployeeType = z.infer<typeof AdminUpdateEmployee>;
export const AdminUpdateEmployee = z
  .object({
    id: z.string(),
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
export type AdminGetApprovalSettingsParamsType = z.infer<
  typeof AdminGetApprovalSettingsParams
>;
export const AdminGetApprovalSettingsParams = createSelectParams();

export type AdminCreateApprovalSettingsType = z.infer<
  typeof AdminCreateApprovalSettings
>;
export const AdminCreateApprovalSettings = z
  .object({
    company_id: z.string(),
    requires_admin_approval: z.boolean(),
    requires_sales_manager_approval: z.boolean(),
    // P4-05: carts above this total need the approvals; null = every cart.
    approval_threshold: z.number().nonnegative().optional().nullable(),
  })
  .strict();

export type AdminUpdateApprovalSettingsType = z.infer<
  typeof AdminUpdateApprovalSettings
>;
export const AdminUpdateApprovalSettings = z
  .object({
    id: z.string(),
    requires_admin_approval: z.boolean(),
    requires_sales_manager_approval: z.boolean(),
    // P4-05: carts above this total need the approvals; null = every cart.
    approval_threshold: z.number().nonnegative().optional().nullable(),
  })
  .strict();

export type AdminDeleteApprovalSettingsType = z.infer<
  typeof AdminDeleteApprovalSettings
>;
export const AdminDeleteApprovalSettings = z.object({
  ids: z.array(z.string()),
});
