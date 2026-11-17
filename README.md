# agentic-kit

Installs an agentic coding setup (Claude Code skills, an explorer agent, `CLAUDE.md` instructions, OpenSpec rules and opt-in tooling) into any repository, then keeps it upgradable. The CLI copies files into the repo and you commit them, because Claude Code only loads skills that exist in the repo.

```sh
npx github:przemekm1998/agentic-kit init -m lint-format,jscpd
```

Requires Node 22.18 or newer. No npm registry: every version is a git tag.

### Install globally from a local clone

Simplest for personal use:

```sh
git clone git@github.com:przemekm1998/agentic-kit.git ~/agentic-kit
cd ~/agentic-kit && pnpm install && pnpm link --global
```

After that, `agentic-kit init` works in any repo. The `pnpm install` step also builds `dist/` through `prepare`. To update, run `git pull && pnpm build`.

## Commands

| Command | What it does |
| --- | --- |
| `init [-m mod,...]` | Sets up an empty repo: writes `agentic.config.json` and `.agentic.lock`, copies the core and chosen modules, runs `openspec init`, prints the plugin reminder. Refuses if managed files already exist. |
| `adopt [-m mod,...]` | Starts managing an existing repo. Runs migrations, detects modules and values from existing files, records files identical to the library, and shows a diff for each differing one: take the library version, keep yours (marks it unmanaged), or, for a skill's `SKILL.md`, move yours to `local.md`. `--take`, `--keep` or `--local` answers every question the same way. |
| `upgrade [--to <tag>] [--force]` | Runs pending migrations, overwrites managed items the repo never touched, flags edited ones and leaves them alone, then runs `openspec update`. `--to` reruns the command from that tag. `--force` takes the library version over local edits. |
| `add <module\|item>` | Enables a module, or hands an unmanaged item back to the library. |
| `remove <module\|item>` | Disables a module, deleting its untouched files and keys. Given an item (a skill name such as `coding-standards`, `explorer`, `claude-md`, or a path), marks it unmanaged so the repo owns it. |
| `status` | Shows versions, pending migrations, drift, local edits and missing referenced skills. Writes nothing. |
| `link <path>` / `unlink` | Runs every command in this repo from a local agentic-kit checkout's `src/`, so library edits apply without a build or a tag. Stored in `.agentic.local.json` (gitignored). |

`--no-external` skips `openspec` and the `skills` CLI, for offline runs.

## Modules

| Module | Adds |
| --- | --- |
| core (always) | `.claude/agents/explorer.md`; skills `coding-standards` (an empty shell), `implement-task` (the coding workflow: understand, implement, validate, commit, with the lint, DRY, SonarQube and WebStorm steps of enabled modules), `playwright-cli`, `show-me`, and `unslop`; the `CLAUDE.md` block; `schema`, `rules` and `operations` in `openspec/config.yaml`; the glossary template; `enabledPlugins` for `mattpocock-skills@claude-plugins-official`; `.gitignore` lines for `.claude/settings.local.json` and `.agentic.local.json`. |
| `lint-format` | `oxlint.config.ts`, `.oxfmtrc.json`, scripts `lint`, `lint:fix`, `format`, `format:check`, devDependencies `oxlint`, `oxfmt`, `eslint-plugin-sonarjs`, and a PostToolUse hook that fixes and formats each edited file (needs `jq`). |
| `jscpd` | `.jscpd.json`, script `dup`, devDependency `jscpd`, and the `dry-refactoring` and `jscpd` skills by reference from `kucherenko/jscpd`. |
| `sonar` | `sonar-project.properties`, the read-only `sonarqube` MCP server in `.mcp.json`, allowlist entries `mcp__sonarqube__*` and `Bash(<pm> sonar)`, script `sonar`, devDependency `@sonar/scan`, `.gitignore` line `.scannerwork/`. Needs a server (see below) and `SONAR_TOKEN`. |
| `webstorm-mcp` | WebStorm MCP guidance in `CLAUDE.md`, and WebStorm search tools in the explorer agent's tool list. |

The CLI adds devDependencies but never runs the package manager. It tells you when to run `install`.

## SonarQube server

The `sonar` module configures a repo to talk to a server; it does not run one. This package bundles a SonarQube Community Build and Postgres in Docker, shared by every repo on your machine:

```sh
agentic-kit sonar-server up       # also: down, status, logs
```

One-time setup:

1. Open http://localhost:9000 and log in as `admin` / `admin`. SonarQube asks for a new password.
2. Create a token under My Account > Security (a user token with permission to analyze projects) and add `export SONAR_TOKEN=<token>` to your shell profile.
3. In a repo with the module enabled, run `pnpm sonar`. The first analysis creates the project from `sonar.projectKey`. The scanner and the MCP server both read `SONAR_TOKEN`.

Data lives in Docker volumes, so `down` keeps your projects. On Linux, SonarQube's Elasticsearch needs `sysctl -w vm.max_map_count=524288` on the host. Quality gates are managed in the SonarQube UI (Quality Gates); the agent only reads the result. `.scannerwork/` is added to `.gitignore`.

## Configuration

`agentic.config.json` is hand-edited and committed:

```json
{
  "version": "0.1.0",
  "modules": ["sonar", "jscpd"],
  "values": {
    "sourceDir": "app",
    "testGlob": "**/*.test.ts",
    "glossaryPath": "openspec/GLOSSARY.md",
    "sonar": { "projectKey": "my-project", "hostUrl": "http://localhost:9000", "exclusions": ["**/node_modules/**", "build/**"] }
  },
  "unmanaged": [".claude/skills/coding-standards"]
}
```

Other values and their defaults: `packageManager` (`pnpm`), `ignore` (`node_modules`, `build`, `dist`, `coverage`), `lint.plugins`, `jscpd.formats`, `sonar.mcpUrl` (defaults to `hostUrl` with `localhost` replaced by `host.docker.internal`), and `skillRefs`, the pinned commits for skills installed by reference. Run `upgrade` after changing values to re-render untouched files.

## Who owns what

`.agentic.lock` records a hash for every managed item: whole files, the block between `<!-- agentic-kit:start -->` and `<!-- agentic-kit:end -->` in `.claude/CLAUDE.md`, and individual keys in `.claude/settings.json`, `.mcp.json`, `package.json` and `openspec/config.yaml` (as JSON Pointers, with `[]<id>` for array members). On every write the CLI compares disk with the lock:

- Unchanged since the CLI wrote it: replaced with the new version.
- Changed by the repo: flagged and left alone, until `--force` or `remove <item>`.
- No longer wanted (a module was removed): deleted if untouched, otherwise left and released.

Everything else belongs to the repo and is never touched: keys outside the managed ones, `CLAUDE.md` outside the markers, `openspec/config.yaml`'s `context` (seeded once), the glossary (seeded once), and every skill's `local.md`. Each managed `SKILL.md` ends with an instruction to read `local.md`, so that is where repo-specific additions go. For `coding-standards`, `local.md` is where the real standards live.

## The mattpocock-skills plugin

The CLI enables the plugin in `.claude/settings.json` but cannot install it. Once per machine:

```sh
claude plugin marketplace add anthropics/claude-plugins-official   # only if `claude plugin marketplace list` lacks it
claude plugin install mattpocock-skills@claude-plugins-official
```

## Developing the library

```sh
pnpm install
pnpm test        # Vitest, fixture repos in temp dirs; the OpenSpec test runs when `openspec` is on PATH
pnpm typecheck
```

To try changes in a real repo, run `npx github:przemekm1998/agentic-kit link ~/path/to/agentic-kit` there. From then on, commands in that repo run the checkout's TypeScript directly through Node's type stripping, with no build step.

Templates live in `templates/<module>/files/`, mirroring paths in the consumer repo. Files ending in `.tmpl` are rendered with `{{values.x}}`, `{{json x}}`, `{{join x ","}}` and `{{#if module}}...{{/if}}`. Other files are copied verbatim. Modules are defined in `src/modules.ts`.

### Releasing

1. Bump `version` in `package.json` and add a `CHANGELOG.md` entry.
2. If files move or config keys change, add a migration to `src/migrations.ts` for the new version.
3. Tag `vX.Y.Z` and push the tag. Consumers run `npx github:przemekm1998/agentic-kit#vX.Y.Z upgrade`.

`npx github:` installs from git, which runs `prepare` to compile `dist/`.

Third-party content and licenses are listed in `NOTICE`.
