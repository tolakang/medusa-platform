const { MetadataStorage } = require("@mikro-orm/core");
MetadataStorage.clear();

// The suites read the catalog as a guest in their setup. The sign-in rule
// for product routes (F-068) has its own suite, catalog-login.spec.ts.
process.env.WHOLESALE_REQUIRE_LOGIN = process.env.WHOLESALE_REQUIRE_LOGIN || "false";

// Sign-up and sign-in are limited per IP (owner, 2026-12-03); suites that
// register many buyers send a test IP in this header (utils/test-ip.ts).
process.env.CLIENT_IP_HEADER = process.env.CLIENT_IP_HEADER || "x-test-ip";
