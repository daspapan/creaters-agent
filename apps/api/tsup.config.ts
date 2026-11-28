import { defineConfig } from "tsup";

// Bundle this app into dist/. Our own @kids/* packages are TypeScript source,
// so they are bundled in; everything from npm stays in node_modules.
export default defineConfig({
  entry: ["src/index.ts", "src/scripts/create-user.ts"],
  format: ["esm"],
  target: "node22",
  platform: "node",
  clean: true,
  splitting: false,
  sourcemap: true,
  noExternal: [/^@kids\//],
  // Some bundled npm packages are CommonJS and call require(). ES modules have no
  // require(), so we create one at the top of the bundle.
  banner: {
    js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
  },
  shims: true,
});
