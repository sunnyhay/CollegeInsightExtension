/**
 * Zero-dependency ESLint v9 flat configuration for CollegeInsight Autofill (MV3).
 *
 * Keeps runtime `src/` scripts (`sourceType: "script"`) validated in CI without
 * pulling transitive `@eslint/js` or `globals` packages not declared in
 * `package.json`.
 */
const READONLY_GLOBALS = Object.fromEntries(
  [
    "chrome",
    "window",
    "document",
    "self",
    "navigator",
    "location",
    "history",
    "fetch",
    "Headers",
    "Request",
    "Response",
    "URL",
    "URLSearchParams",
    "AbortController",
    "crypto",
    "localStorage",
    "sessionStorage",
    "atob",
    "btoa",
    "CSS",
    "Node",
    "Element",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "HTMLSelectElement",
    "MutationObserver",
    "Event",
    "CustomEvent",
    "KeyboardEvent",
    "MouseEvent",
    "FocusEvent",
    "InputEvent",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "getComputedStyle",
    "setTimeout",
    "clearTimeout",
    "setInterval",
    "clearInterval",
    "console",
    "module",
    "exports",
    "require",
  ].map((name) => [name, "readonly"]),
);

export default [
  {
    files: ["src/**/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "script",
      globals: READONLY_GLOBALS,
    },
    rules: {
      "no-undef": "error",
      "no-dupe-keys": "error",
      "no-duplicate-case": "error",
      "no-unreachable": "error",
      "no-redeclare": "error",
      "use-isnan": "error",
      "valid-typeof": "error",
      "no-unused-vars": ["warn", { caughtErrors: "none" }],
    },
  },
];
