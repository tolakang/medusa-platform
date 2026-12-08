import { expect, test } from "@playwright/test"
import { checkA11y } from "../a11y"
import { expectNoHorizontalScroll } from "../lib/layout"
import { CC, CITY, SKU, makeBuyer, signIn } from "../lib/wholesale"

// Checkout of the wholesale storefront (TASKS F-245): the starter's Stripe,
// PayPal and Adyen code is gone, so the whole checkout (address, delivery,
// payment, review) must still work with the invoice payment, on the desktop
// and the phone project alike.
test("a buyer checks out by invoice (F-245)", async ({ page, request }) => {
  const buyer = await makeBuyer(request)
  await signIn(page, buyer)

  await page.goto(`/${CC}/account/quick-order`)
  await page.getByTestId("quick-order-input").fill(`${SKU}, 1`)
  await page.getByTestId("quick-order-submit").click()
  await expect(page.getByTestId("quick-order-added")).toBeVisible()

  await page.goto(`/${CC}/cart`)
  await page.getByTestId("checkout-button").click()

  // Shipping address (the billing address is the same).
  await page.getByTestId("shipping-first-name-input").fill("E2E")
  await page.getByTestId("shipping-last-name-input").fill("Buyer")
  await page.getByTestId("shipping-phone-input").fill("+4930123456")
  await page.getByTestId("shipping-address-input").fill("1 Trade Street")
  await page.getByTestId("shipping-postal-code-input").fill("10115")
  await page.getByTestId("shipping-city-input").fill(CITY)
  await page.getByTestId("shipping-country-select").selectOption(CC)
  await expectNoHorizontalScroll(page, "checkout address")
  // Named country select, readable pending step headings (F-247).
  await checkA11y(page, "checkout address")
  await page.getByTestId("submit-address-button").click()

  // Delivery.
  await expect(page.getByTestId("delivery-option-radio").first()).toBeVisible()
  await checkA11y(page, "checkout delivery")
  await page.getByTestId("delivery-option-radio").first().click()
  await page.getByTestId("submit-delivery-option-button").click()

  // Contact details: the email is filled in already.
  await page.getByTestId("submit-address-button").click()

  // Payment: only the invoice is offered.
  await page.getByText("Pay by invoice").click()
  await expect(page.getByText("ABA PayWay")).toHaveCount(0)
  await expectNoHorizontalScroll(page, "checkout payment")
  // Enabled, and its colour transition done, before axe samples the button.
  await expect(page.getByTestId("submit-payment-button")).toBeEnabled()
  await page.waitForTimeout(500)
  await checkA11y(page, "checkout payment")
  await page.getByTestId("submit-payment-button").click()

  // Review and place the order.
  await page.getByTestId("submit-order-button").click()
  await expect(page).toHaveURL(/\/order\/confirmed\//, { timeout: 30_000 })
  await expect(page.getByTestId("order-complete-container")).toBeVisible()
  await expectNoHorizontalScroll(page, "order confirmation")
})
