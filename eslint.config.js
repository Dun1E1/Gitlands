import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "node_modules", "src-tauri", "fixtures", "test-results", "playwright-report", "src/bindings", "vscode/out", "vscode/web", "vscode/bin"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-non-null-assertion": "off",
    },
  },
  {
    // Tests and E2E poke at the untyped debug hook on window.
    files: ["e2e/**/*.ts", "**/*.test.ts"],
    rules: { "@typescript-eslint/no-explicit-any": "off" },
  },
  {
    files: ["scripts/**/*.{js,mjs}", "vscode/scripts/**/*.{js,mjs}"],
    languageOptions: { globals: { process: "readonly", console: "readonly", window: "readonly", document: "readonly", performance: "readonly", setTimeout: "readonly", requestAnimationFrame: "readonly" } },
  },
);
