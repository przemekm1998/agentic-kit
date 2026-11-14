---
name: webstorm-mcp
description: Use the WebStorm MCP (mcp__webstorm__*) for IDE diagnostics after edits, import cleanup and formatting, symbol renames, symbol lookup and call analysis, and SQLite schema inspection. Use before running tsc/eslint, before find-and-replace renames, before grepping for usages, and before querying the database by hand.
---

# WebStorm MCP

Requires WebStorm open on this project. Tools are deferred: load schemas with `ToolSearch` (`select:mcp__webstorm__<name>`) before the first call.

## Diagnostics

After editing a file, run `get_file_problems` on it. It reports TS and lint errors from the IDE index, so no full `tsc` run is needed. Use `lint_files` to lint a specific set of files. Done when every edited file reports no errors.

## Formatting

On each edited file, run `optimize_imports`, then `reformat_file`. This applies the project's WebStorm code style. Done when both have run on every edited file.

## Symbols

- Rename with `rename_refactoring`, which updates every reference across the project. Done when the tool reports the rename applied.
- Find a definition with `search_symbol` and `get_symbol_info`.
- Find callers with `analyze_calls`. Prefer it over grep, which cannot tell same-named symbols apart.

## Database

Inspect the SQLite schema with `introspect_schema`, `list_schema_objects`, and `get_database_object_description`; query with `execute_sql_query`. Needs a configured database connection (`list_database_connections`).

## Everything else

Use Read, Grep, and Edit.
