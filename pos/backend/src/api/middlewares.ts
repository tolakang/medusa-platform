import {
  configureStoreSearch,
  defineMiddlewares,
  validateAndTransformBody,
} from '@medusajs/framework/http'
import { PostAdminPosCashier } from './admin/pos/cashiers/validators'
import {
  PostAdminPosCashierUpdate,
  PostAdminPosRegister,
  PostAdminPosRegisterUpdate,
} from './admin/pos/validators'
import {
  PostPosCashierAccept,
  PostPosCheckout,
  PostPosCheckoutPreview,
  PostPosCustomer,
  PostPosShiftClose,
  PostAdminPosShiftClose,
  PostPosShiftOpen,
} from './pos/validators'
import { PostAdminUploadLimit } from '@medusa-platform/medusa-core/api/admin/upload-limit/validators'
import { PostCustomerPassword } from '@medusa-platform/medusa-core/api/store/customers/me/password/validators'
import { PostWishlistItem } from '@medusa-platform/medusa-core/api/store/customers/me/wishlists/items/validators'
import {
  requireContact,
  requireContactBeforePayment,
  validatePhoneFields,
} from '@medusa-platform/medusa-core/api/contact-validation'
import { enforceUploadLimits } from '@medusa-platform/medusa-core/api/upload-limits'
import {
  AUTH_LIMITS,
  limitPerIp,
  limitVerificationEmails,
  requireCaptcha,
  requireStrongPassword,
  lockAfterFailedSignIns,
} from '@medusa-platform/medusa-core/api/auth-guards'
import { lowercaseAuthEmail } from '@medusa-platform/medusa-core/api/auth-email'
import { posCors, requireCashier } from './pos-auth'
import { orderTransferRoutes, requireOrderAccess } from '@medusa-platform/medusa-core/api/order-access'
import { PostAdminCustomerBlock } from '@medusa-platform/medusa-core/api/admin/customers/[id]/block/validators'
import {
  refuseBlockedCheckout,
  refuseBlockedPayment,
  refuseBlockedCustomer,
  refuseBlockedSignIn,
  refuseDeletingCustomerWithOrders,
} from '@medusa-platform/medusa-core/api/customer-block-guards'

// The product index declares filterable `status` and `sales_channel_ids`, so
// the route narrows it to published products in the key's sales channels.
export default defineMiddlewares({
  routes: [
    // Blocked customers (TASKS P1-24): admin block/unblock, and refusals for
    // a blocked customer's token, sign-in, new account and checkout (core).
    {
      method: ['POST'],
      matcher: '/admin/customers/:id/block',
      middlewares: [validateAndTransformBody(PostAdminCustomerBlock)],
    },
    // Customers with orders are blocked, not deleted (TASKS P1-26).
    { method: ['DELETE'], matcher: '/admin/customers/:id', middlewares: [refuseDeletingCustomerWithOrders] },
    { matcher: '/store/customers/me*', middlewares: [refuseBlockedCustomer] },
    { matcher: '/store/carts*', middlewares: [refuseBlockedCustomer] },
    { matcher: '/store/orders*', middlewares: [refuseBlockedCustomer] },
    { method: ['POST'], matcher: '/store/carts/:id/complete', middlewares: [refuseBlockedCheckout] },
    { method: ['POST'], matcher: '/store/customers', middlewares: [refuseBlockedSignIn] },
    {
      // Order details only for the customer who owns the order or the
      // browser that placed it (signed x-order-access proof); 404 otherwise.
      method: ['GET'],
      matcher: '/store/orders/:id',
      middlewares: [requireOrderAccess],
    },
    // Medusa's order transfer routes answer any signed-in customer with the whole order (F-134).
    ...orderTransferRoutes(),
    {
      method: ['GET'],
      matcher: '/store/orders/:id/telegram-link',
      middlewares: [requireOrderAccess],
    },
    {
      method: ['POST'],
      matcher: '/store/search',
      middlewares: [
        configureStoreSearch({
          allowed_indexes: {
            product: true,
          },
        }),
      ],
    },
    {
      // Size and type limits for admin uploads (TASKS P1-11).
      method: ['POST'],
      matcher: '/admin/uploads',
      middlewares: [enforceUploadLimits],
    },
    {
      // Admin setting for the upload limit (TASKS P1-12).
      method: ['POST'],
      matcher: '/admin/upload-limit',
      middlewares: [validateAndTransformBody(PostAdminUploadLimit)],
    },
    {
      // Phone numbers: digits only (spaces, +, -, parentheses allowed).
      method: ['POST'],
      matcher: '/store/carts/:id',
      middlewares: [validatePhoneFields],
    },
    {
      // The same rules when the cart is created: POST /store/carts takes the
      // addresses, phone and metadata too (F-136).
      method: ['POST'],
      matcher: '/store/carts',
      middlewares: [validatePhoneFields],
    },
    {
      // Required contact before the order is placed: the delivery phone in
      // Cambodia, the email elsewhere.
      method: ['POST'],
      matcher: '/store/carts/:id/complete',
      middlewares: [requireContact],
    },
    {
      // The same check before a payment starts (PayWay can complete the
      // cart from its callback).
      method: ['POST'],
      matcher: '/store/payment-collections/:id/payment-sessions',
      middlewares: [refuseBlockedPayment, requireContactBeforePayment],
    },
    {
      // "Email me a reset link" while signed in: without a limit one session
      // could send reset emails without end (the public reset route is limited).
      method: ['POST'],
      matcher: '/store/customers/me/password-reset',
      middlewares: [limitPerIp('password_reset', AUTH_LIMITS.password_reset, 60)],
    },
    {
      // Change password while signed in (current + new, at least 8).
      method: ['POST'],
      matcher: '/store/customers/me/password',
      middlewares: [
        limitPerIp('password_change', AUTH_LIMITS.password_change, 60),
        validateAndTransformBody(PostCustomerPassword),
      ],
    },
    {
      // Wishlist item body (TASKS P1-19).
      method: ['POST'],
      matcher: '/store/customers/me/wishlists/items',
      middlewares: [validateAndTransformBody(PostWishlistItem)],
    },
    {
      // Customer passwords: at least 8 characters at sign-up and reset.
      method: ['POST'],
      matcher: '/auth/customer/emailpass/register',
      middlewares: [limitPerIp('signup', AUTH_LIMITS.signup, 60), requireCaptcha('signup'), requireStrongPassword],
    },
    {
      method: ['POST'],
      matcher: '/auth/customer/emailpass/update',
      middlewares: [requireStrongPassword],
    },
    {
      // REVIEW_FIXES B17: the same password rule when an admin sets a new one.
      method: ['POST'],
      matcher: '/auth/user/emailpass/update',
      middlewares: [requireStrongPassword],
    },
    {
      // REVIEW_FIXES B17: the same password rule when a cashier sets a new one.
      method: ['POST'],
      matcher: '/auth/cashier/emailpass/update',
      middlewares: [requireStrongPassword],
    },
    {
      // Admin sign-in and forgot password (pre-deploy audit E-A1): the same
      // per-IP limits as the customer routes. The admin dashboard calls the
      // backend from the browser, so req.ip is the admin's address.
      method: ['POST'],
      matcher: '/auth/user/emailpass',
      middlewares: [limitPerIp('admin_login', AUTH_LIMITS.login, 60), lockAfterFailedSignIns('user')],
    },
    {
      method: ['POST'],
      matcher: '/auth/user/emailpass/reset-password',
      middlewares: [limitPerIp('admin_password_reset', AUTH_LIMITS.password_reset, 60)],
    },
    {
      // CAPTCHA on customer sign-in and forgot password (sign-up above).
      method: ['POST'],
      matcher: '/auth/customer/emailpass',
      middlewares: [limitPerIp('login', AUTH_LIMITS.login, 60), requireCaptcha('login'), lockAfterFailedSignIns('customer'), refuseBlockedSignIn],
    },
    {
      method: ['POST'],
      matcher: '/auth/customer/emailpass/reset-password',
      middlewares: [
        limitPerIp('password_reset', AUTH_LIMITS.password_reset, 60),
        requireCaptcha('password_reset'),
      ],
    },
    {
      // One verification email per address every 2 minutes.
      method: ['POST'],
      matcher: '/auth/verification/request',
      middlewares: [limitPerIp('verification', AUTH_LIMITS.verification, 60), limitVerificationEmails],
    },
    {
      method: ['POST'],
      matcher: '/store/customers',
      middlewares: [validatePhoneFields],
    },
    {
      method: ['POST'],
      matcher: '/store/customers/me',
      middlewares: [validatePhoneFields],
    },
    {
      method: ['POST'],
      matcher: '/store/customers/me/addresses',
      middlewares: [validatePhoneFields],
    },
    {
      method: ['POST'],
      matcher: '/store/customers/me/addresses/:address_id',
      middlewares: [validatePhoneFields],
    },
    {
      // POS app routes (TASKS P2-03): POS_CORS, then a signed-in, active
      // cashier on every /pos route (pos-auth.ts).
      matcher: '/pos*',
      middlewares: [posCors, requireCashier],
    },
    {
      // Cashier sign-up and sign-in: same per-IP limits and password rule as
      // customers; no CAPTCHA (shop tablets). Sign-up only becomes a cashier
      // with an admin's invitation (/pos/cashiers/accept).
      method: ['POST'],
      matcher: '/auth/cashier/emailpass/register',
      middlewares: [lowercaseAuthEmail, limitPerIp('cashier_signup', AUTH_LIMITS.signup, 60), requireStrongPassword],
    },
    {
      method: ['POST'],
      matcher: '/auth/cashier/emailpass',
      middlewares: [lowercaseAuthEmail, limitPerIp('cashier_login', AUTH_LIMITS.login, 60), lockAfterFailedSignIns('cashier')],
    },
    {
      // REVIEW_FIXES B17: the same limit as the seller and customer resets.
      method: ['POST'],
      matcher: '/auth/cashier/emailpass/reset-password',
      middlewares: [lowercaseAuthEmail, limitPerIp('cashier_password_reset', AUTH_LIMITS.password_reset, 60)],
    },
    {
      method: ['POST'],
      matcher: '/pos/cashiers/accept',
      middlewares: [
        limitPerIp('cashier_accept', AUTH_LIMITS.login, 60),
        validateAndTransformBody(PostPosCashierAccept),
      ],
    },
    {
      method: ['POST'],
      matcher: '/admin/pos/cashiers',
      middlewares: [validateAndTransformBody(PostAdminPosCashier)],
    },
    // POS setup and cashier routes (TASKS P2-06); /pos* auth runs first
    // (wildcard matchers before static ones).
    {
      method: ['POST'],
      matcher: '/admin/pos/cashiers/:id',
      middlewares: [validateAndTransformBody(PostAdminPosCashierUpdate)],
    },
    {
      method: ['POST'],
      matcher: '/admin/pos/registers',
      middlewares: [validateAndTransformBody(PostAdminPosRegister)],
    },
    {
      method: ['POST'],
      matcher: '/admin/pos/registers/:id',
      middlewares: [validateAndTransformBody(PostAdminPosRegisterUpdate)],
    },
    {
      method: ['POST'],
      matcher: '/pos/shifts/open',
      middlewares: [validateAndTransformBody(PostPosShiftOpen)],
    },
    {
      method: ['POST'],
      matcher: '/pos/shifts/close',
      middlewares: [validateAndTransformBody(PostPosShiftClose)],
    },
    {
      method: ['POST'],
      matcher: '/admin/pos/shifts/:id/close',
      middlewares: [validateAndTransformBody(PostAdminPosShiftClose)],
    },
    {
      method: ['POST'],
      matcher: '/pos/checkout',
      middlewares: [validateAndTransformBody(PostPosCheckout)],
    },
    {
      method: ['POST'],
      matcher: '/pos/checkout/preview',
      middlewares: [validateAndTransformBody(PostPosCheckoutPreview)],
    },
    {
      method: ['POST'],
      matcher: '/pos/customers',
      middlewares: [validateAndTransformBody(PostPosCustomer)],
    },
  ],
})
