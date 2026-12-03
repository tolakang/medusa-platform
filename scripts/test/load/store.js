// Light load on the Store API (TASKS T-09, scripts/test/load.sh).
// Browsing only: product list, one product, a cart (regions instead of
// products where guests cannot list them). Thresholds
// are the pass mark: under 1% failed requests, p95 under 1 s.
import http from "k6/http"
import { check, sleep } from "k6"

const BASE = __ENV.BASE_URL
const params = { headers: { "x-publishable-api-key": __ENV.PUBLISHABLE_KEY, "content-type": "application/json" } }

export const options = {
  vus: Number(__ENV.VUS || 10),
  duration: __ENV.DURATION || "60s",
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<1000"],
    checks: ["rate>0.99"],
  },
}

export function setup() {
  const regions = http.get(`${BASE}/store/regions`, params).json("regions")
  if (!regions || !regions.length) throw new Error("no regions: seed failed?")
  // Wholesale lists products only to signed-in companies: browse regions
  // there instead (the status is printed).
  const probe = http.get(`${BASE}/store/products?limit=1`, params)
  if (probe.status !== 200) console.log(`/store/products is ${probe.status} for guests: load on regions and carts only`)
  return { region: regions[0].id, products: probe.status === 200 }
}

export default function (data) {
  if (data.products) {
    const list = http.get(`${BASE}/store/products?limit=12&region_id=${data.region}`, params)
    check(list, { "products 200": (r) => r.status === 200 })
    const products = list.status === 200 ? list.json("products") : []
    if (products.length) {
      const p = products[Math.floor(Math.random() * products.length)]
      const one = http.get(`${BASE}/store/products/${p.id}?region_id=${data.region}`, params)
      check(one, { "product 200": (r) => r.status === 200 })
    }
  } else {
    check(http.get(`${BASE}/store/regions`, params), { "regions 200": (r) => r.status === 200 })
  }
  const cart = http.post(`${BASE}/store/carts`, JSON.stringify({ region_id: data.region }), params)
  check(cart, { "cart 200": (r) => r.status === 200 })
  sleep(1)
}
