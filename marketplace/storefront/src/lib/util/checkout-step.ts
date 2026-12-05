import { HttpTypes } from "@medusajs/types"
import { hasRequiredContact } from "@lib/util/contact"

// The first checkout step the cart still needs. The cart summary links to it,
// and the checkout page sends a step-less visit there.
// The contact check is the same rule the order is placed with (Cambodia: the
// delivery phone, email optional; elsewhere: the email), so a phone-only Cambodian
// checkout does not fall back to the address step (TASKS F-143).
export function getCheckoutStep(cart: HttpTypes.StoreCart) {
  if (!cart?.shipping_address?.address_1 || !hasRequiredContact(cart)) {
    return "address"
  } else if (cart?.shipping_methods?.length === 0) {
    return "delivery"
  } else {
    return "payment"
  }
}
