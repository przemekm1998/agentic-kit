## Unslop

At the start of each session invoke the `unslop` skill for concise communication and writing rules.

## WebStorm MCP

Invoke the `webstorm-mcp` skill for post-edit diagnostics and formatting, symbol renames, symbol lookup and call analysis, and database schema inspection.

## Playwright CLI

Invoke the `playwright-cli` skill for browser automation: opening pages, interacting with the running app, taking snapshots or screenshots, and writing or debugging Playwright tests.

## Coding standards

Invoke the `coding-standards` skill before writing or editing TypeScript, the Drizzle schema, services and tests, routes and forms, or UI components.

## TDD

Invoke the `mattpocock-skills:tdd` skill before making code changes (features and bug fixes).

## SonarQube

Run pnpm sonar once, after all the code for the task is written, not after each edit, because the scan takes time. Then use the SonarQube MCP tools to check open issues and the quality gate for the files you touched. Fix findings in line with coding-standards before finishing.

## DRY refactoring

Invoke the `dry-refactoring` skill once all the code for the task is written, before running pnpm sonar.
