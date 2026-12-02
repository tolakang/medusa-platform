// Unit tests of the client-safe package (BUILD_PLAN.md §4.6).
module.exports = {
  transform: {
    "^.+\\.ts$": ["@swc/jest", { jsc: { parser: { syntax: "typescript" } } }],
  },
  testEnvironment: "node",
  moduleFileExtensions: ["js", "ts", "json"],
  modulePathIgnorePatterns: ["<rootDir>/dist/"],
  // Sources import "./data.js" (valid ES module output); jest reads the .ts.
  moduleNameMapper: { "^(\\.{1,2}/.*)\\.js$": "$1" },
  testMatch: ["**/src/**/__tests__/**/*.unit.spec.ts"],
}
