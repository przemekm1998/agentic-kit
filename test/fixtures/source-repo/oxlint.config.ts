import { defineConfig } from "oxlint";
import sonarjs from "eslint-plugin-sonarjs";

const recommended = [sonarjs.configs?.recommended ?? []].flat();
const sonarRules = Object.fromEntries(
    recommended.flatMap((config) => Object.keys(config.rules ?? {})).map((name) => [name, "warn"])
);

export default defineConfig({
    plugins: ["typescript", "unicorn", "oxc", "react", "import", "vitest"],
    jsPlugins: ["eslint-plugin-sonarjs"],
    categories: {
        correctness: "error",
        suspicious: "warn",
        perf: "warn",
    },
    rules: {
        ...sonarRules,
        // React 19 automatic JSX runtime, no React import needed.
        "react/react-in-jsx-scope": "off",
        "sonarjs/no-reference-error": "off",
        // Noisy for this repo.
        "sonarjs/file-header": "off",
        "sonarjs/elseif-without-else": "off",
        "import/no-unassigned-import": "off",
        // Cannot resolve the "~/" path alias.
        "sonarjs/no-implicit-dependencies": "off",
        // Duplicates native oxlint rules.
        "sonarjs/no-unused-vars": "off",
        "sonarjs/unused-import": "off",
        "sonarjs/no-unused-function-argument": "off",
        // Pure style preferences.
        "sonarjs/arrow-function-convention": "off",
        "sonarjs/shorthand-property-grouping": "off",
        "sonarjs/variable-name": "off",
        "sonarjs/no-wildcard-import": "off",
    },
    ignorePatterns: ["build", ".react-router", "drizzle", "node_modules"],
});
