// Stack smoke for booking-services (TASKS T-04): the shared shop checks.
globalThis.SMOKE = { name: "booking-services" }
await import("./shop.mjs")
