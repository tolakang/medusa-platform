"use client"

import { B2BCart } from "@/types"
import React from "react"

type WrapperProps = {
  cart: B2BCart
  children: React.ReactNode
}

// The starter loaded Stripe.js and PayPal around the checkout here. Wholesale
// pays by invoice or on ABA PayWay's own page, so nothing is loaded
// (TASKS F-245).
const Wrapper: React.FC<WrapperProps> = ({ children }) => {
  return <div>{children}</div>
}

export default Wrapper
