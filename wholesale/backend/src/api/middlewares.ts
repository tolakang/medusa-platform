import { allowFields, validateAndTransformBody } from "@medusajs/framework/http";
import { defineMiddlewares } from "@medusajs/medusa";
import {
  AUTH_LIMITS,
  limitPerIp,
  lockAfterFailedSignIns,
  requireStrongPassword,
} from "@medusa-platform/medusa-core/api/auth-guards";
import { signUpApprovalWarning } from "../utils/b2b-access";
import { adminMiddlewares } from "./admin/middlewares";
import { storeMiddlewares } from "./store/middlewares";
import { PostAdminCustomerBlock } from "@medusa-platform/medusa-core/api/admin/customers/[id]/block/validators";
import {
  refuseBlockedCheckout,
  refuseBlockedCustomer,
  refuseBlockedSignIn,
  refuseDeletingCustomerWithOrders,
} from "@medusa-platform/medusa-core/api/customer-block-guards";

// F-232 (audit WA11): sign-ups are approved at once when the variable is
// unset; say so in the log of a production server.
const approvalWarning = signUpApprovalWarning();
if (approvalWarning && process.env.NODE_ENV === "production") {
  console.warn(`[wholesale] ${approvalWarning}`);
}

export default defineMiddlewares({
  routes: [
    // Blocked customers (TASKS P1-24): admin block/unblock, and refusals for
    // a blocked customer's token, sign-in, new account and checkout (core).
    {
      method: ["POST"],
      matcher: "/admin/customers/:id/block",
      middlewares: [validateAndTransformBody(PostAdminCustomerBlock)],
    },
    // Customers with orders are blocked, not deleted (TASKS P1-26).
    { method: ["DELETE"], matcher: "/admin/customers/:id", middlewares: [refuseDeletingCustomerWithOrders] },
    { matcher: "/store/customers/me*", middlewares: [refuseBlockedCustomer] },
    { matcher: "/store/carts*", middlewares: [refuseBlockedCustomer] },
    { matcher: "/store/orders*", middlewares: [refuseBlockedCustomer] },
    { method: ["POST"], matcher: "/store/carts/:id/complete", middlewares: [refuseBlockedCheckout] },
    { method: ["POST"], matcher: "/store/customers", middlewares: [refuseBlockedSignIn] },
    ...adminMiddlewares,
    ...storeMiddlewares,
    // Sign-in protection (owner, 2026-12-03), as in the other five apps but
    // without CAPTCHA (this storefront has no widget). Buyers' IPs come from
    // the storefront with SHOPPER_IP_SECRET.
    {
      method: ["POST"],
      matcher: "/auth/customer/emailpass/register",
      middlewares: [limitPerIp("signup", AUTH_LIMITS.signup, 60), requireStrongPassword],
    },
    {
      method: ["POST"],
      matcher: "/auth/customer/emailpass",
      middlewares: [limitPerIp("login", AUTH_LIMITS.login, 60), lockAfterFailedSignIns("customer"), refuseBlockedSignIn],
    },
    {
      method: ["POST"],
      matcher: "/auth/customer/emailpass/reset-password",
      middlewares: [limitPerIp("password_reset", AUTH_LIMITS.password_reset, 60)],
    },
    {
      method: ["POST"],
      matcher: "/auth/customer/emailpass/update",
      middlewares: [requireStrongPassword],
    },
    {
      method: ["POST"],
      matcher: "/auth/user/emailpass",
      middlewares: [limitPerIp("admin_login", AUTH_LIMITS.login, 60), lockAfterFailedSignIns("user")],
    },
    {
      method: ["POST"],
      matcher: "/auth/user/emailpass/reset-password",
      middlewares: [limitPerIp("admin_password_reset", AUTH_LIMITS.password_reset, 60)],
    },
    {
      matcher: "/store/customers/me",
      middlewares: [allowFields("employee")],
    },
    {
      matcher: "/store/carts",
      middlewares: [
        allowFields(
          "company",
          "company.approval_settings",
          "approvals",
          "approval_status"
        ),
      ],
    },
  ],
});
