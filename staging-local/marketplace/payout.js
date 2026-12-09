// Runs the vendor payout job once for "this month's 1st, 02:00 UTC" (runbook Step 6.F). Copied into the
// backend container and started with `medusa exec` by scripts/staging-local.sh marketplace extra payout-check;
// never part of the app. The job's own phase check applies (MARKETPLACE_PAYOUT_DAY=1 is the default).
async function run({ container }) {
  const { runVendorPayouts } = require("/app/src/jobs/vendor-payouts.js")
  const now = new Date()
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 2, 0, 0))
  const phase = await runVendorPayouts(container, first)
  console.log(`vendor-payouts phase: ${phase}`)
}
module.exports = { default: run }
