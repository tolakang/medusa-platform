// The backend limits sign-up and sign-in per IP (owner, 2026-12-03). Suites
// that register many buyers send each call from its own test IP, read from
// this header because setup.js sets CLIENT_IP_HEADER.
let next = 0
export const testIpHeader = () => ({
  "x-test-ip": `198.18.${Math.floor(++next / 250) % 250}.${(next % 250) + 1}`,
})
