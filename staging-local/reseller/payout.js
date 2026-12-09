// Runs the seller payout batch once for "this month's 1st, 02:00 UTC" (runbook Step 6, payout day). Copied into the
// backend container and started with `medusa exec` by scripts/staging-local.sh reseller extra payout-check;
// never part of the app. The job's own phase check applies (RESELLER_PAYOUT_DAY=1 is the default).
async function run({ container }) {
  const { runSellerPayoutBatch } = require("/app/src/jobs/seller-payout-batch.js")
  const now = new Date()
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 2, 0, 0))
  const phase = await runSellerPayoutBatch(container, first)
  console.log(`seller-payout-batch phase: ${phase}`)
}
module.exports = { default: run }
