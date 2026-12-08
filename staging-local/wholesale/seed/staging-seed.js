// staging-local wholesale: what the runbook (wholesale/DOKPLOY_STAGING.md,
// Step 3.B) does by hand in the admin, as one script: USD and KHR currencies,
// region "Cambodia" (kh, USD, manual + PayWay payment), a Phnom Penh stock
// location with one shipping option, and a few products with USD prices.
// Mounted read-only into the backend image at /app/src/scripts/staging-seed.js
// and run with `medusa exec ./src/scripts/staging-seed.js`. Safe to re-run.
// Afterwards the runbook's seed-b2b.js (channel + key) and `demo-pricing` run.
// Workflows and module names: wholesale/backend/src/scripts/seed-initial-data.ts.
const { ContainerRegistrationKeys, Modules, ProductStatus } = require("@medusajs/framework/utils")
const {
  createDefaultsWorkflow,
  createProductCategoriesWorkflow,
  createProductsWorkflow,
  createRegionsWorkflow,
  createShippingOptionsWorkflow,
  createShippingProfilesWorkflow,
  createStockLocationsWorkflow,
  createTaxRegionsWorkflow,
  linkSalesChannelsToStockLocationWorkflow,
  updateStoresWorkflow,
} = require("@medusajs/medusa/core-flows")

Object.defineProperty(exports, "__esModule", { value: true })
exports.default = async function stagingSeed({ container }) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const link = container.resolve(ContainerRegistrationKeys.LINK)
  const fulfillment = container.resolve(Modules.FULFILLMENT)

  const { data: regions } = await query.graph({ entity: "region", fields: ["id", "name"] })
  if (regions.some((r) => r.name === "Cambodia")) {
    logger.info("[staging-seed] region Cambodia exists, nothing to do")
    return
  }

  const { result: store } = await createDefaultsWorkflow(container).run()
  await updateStoresWorkflow(container).run({
    input: {
      selector: { id: store.id },
      update: {
        supported_currencies: [
          { currency_code: "usd", is_default: true },
          { currency_code: "khr", is_default: false },
        ],
      },
    },
  })

  const providers = ["pp_system_default"]
  if (process.env.PAYWAY_MERCHANT_ID && process.env.PAYWAY_API_KEY) providers.push("pp_payway_payway")
  const {
    result: [region],
  } = await createRegionsWorkflow(container).run({
    input: { regions: [{ name: "Cambodia", currency_code: "usd", countries: ["kh"], payment_providers: providers }] },
  })
  await createTaxRegionsWorkflow(container).run({ input: [{ country_code: "kh", provider_id: "tp_system" }] })

  const {
    result: [location],
  } = await createStockLocationsWorkflow(container).run({
    input: { locations: [{ name: "Phnom Penh Warehouse", address: { city: "Phnom Penh", country_code: "KH", address_1: "" } }] },
  })
  await link.create({
    [Modules.STOCK_LOCATION]: { stock_location_id: location.id },
    [Modules.FULFILLMENT]: { fulfillment_provider_id: "manual_manual" },
  })
  const {
    result: [profile],
  } = await createShippingProfilesWorkflow(container).run({ input: { data: [{ name: "Default", type: "default" }] } })
  const set = await fulfillment.createFulfillmentSets({
    name: "Phnom Penh delivery",
    type: "shipping",
    service_zones: [{ name: "Cambodia", geo_zones: [{ country_code: "kh", type: "country" }] }],
  })
  await link.create({
    [Modules.STOCK_LOCATION]: { stock_location_id: location.id },
    [Modules.FULFILLMENT]: { fulfillment_set_id: set.id },
  })
  await createShippingOptionsWorkflow(container).run({
    input: [
      {
        name: "Standard delivery",
        price_type: "flat",
        provider_id: "manual_manual",
        service_zone_id: set.service_zones[0].id,
        shipping_profile_id: profile.id,
        type: { label: "Standard", description: "Delivery in 2-3 days.", code: "standard" },
        prices: [
          { currency_code: "usd", amount: 5 },
          { region_id: region.id, amount: 5 },
        ],
        rules: [
          { attribute: "enabled_in_store", value: "true", operator: "eq" },
          { attribute: "is_return", value: "false", operator: "eq" },
        ],
      },
    ],
  })
  await linkSalesChannelsToStockLocationWorkflow(container).run({
    input: { id: location.id, add: [store.default_sales_channel_id] },
  })

  const { result: cats } = await createProductCategoriesWorkflow(container).run({
    input: { product_categories: [{ name: "Drinks", is_active: true }, { name: "Dry goods", is_active: true }] },
  })
  const cat = (name) => cats.find((c) => c.name === name).id
  const product = (title, handle, category, sku, price) => ({
    title,
    handle,
    description: `${title}, sold by the carton.`,
    status: ProductStatus.PUBLISHED,
    category_ids: [cat(category)],
    options: [{ title: "Pack", values: ["Carton"] }],
    variants: [
      {
        title: "Carton",
        sku,
        options: { Pack: "Carton" },
        manage_inventory: false,
        prices: [{ amount: price, currency_code: "usd" }],
      },
    ],
  })
  await createProductsWorkflow(container).run({
    input: {
      products: [
        product("Coconut water 24 x 330 ml", "coconut-water", "Drinks", "DRK-COCO-24", 18),
        product("Sugar cane juice 12 x 500 ml", "cane-juice", "Drinks", "DRK-CANE-12", 15),
        product("Jasmine rice 25 kg", "jasmine-rice", "Dry goods", "DRY-RICE-25", 32),
        product("Palm sugar 10 kg", "palm-sugar", "Dry goods", "DRY-PSUG-10", 24),
        product("Dried mango 20 x 100 g", "dried-mango", "Dry goods", "DRY-MANG-20", 40),
      ],
    },
  })
  logger.info("[staging-seed] region Cambodia (kh, USD), Phnom Penh location, 1 shipping option, 5 products")
}
