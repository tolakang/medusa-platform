// Marks each build output with its module type, so Node and bundlers read
// dist/esm as ES modules and dist/cjs as CommonJS (package.json has no "type").
import { writeFileSync } from "node:fs"

writeFileSync(new URL("../dist/esm/package.json", import.meta.url), '{ "type": "module" }\n')
writeFileSync(new URL("../dist/cjs/package.json", import.meta.url), '{ "type": "commonjs" }\n')
