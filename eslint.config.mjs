// ESLint "flat" config shared by every package.
// We keep the rule set small on purpose: the TypeScript compiler (strict mode)
// already catches most mistakes, ESLint only adds a few readability rules.
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["**/dist/**", "**/.next/**", "**/node_modules/**", "**/coverage/**", "**/next-env.d.ts"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // Unused variables are usually bugs. Prefix with "_" when intentional.
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      // Prefer clear, explicit code over clever one-liners.
      "no-nested-ternary": "error",
      eqeqeq: ["error", "always"],
    },
  },
);
