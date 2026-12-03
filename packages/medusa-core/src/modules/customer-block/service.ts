import { MedusaService } from "@medusajs/framework/utils"
import { CustomerBlock } from "./models/customer-block"

class CustomerBlockModuleService extends MedusaService({ CustomerBlock }) {}

export default CustomerBlockModuleService
