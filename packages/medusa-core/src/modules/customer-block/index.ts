import { Module } from "@medusajs/framework/utils"
import CustomerBlockModuleService from "./service"

export const CUSTOMER_BLOCK_MODULE = "customer_block"

export default Module(CUSTOMER_BLOCK_MODULE, {
  service: CustomerBlockModuleService,
})
