# Lichen Sync

The Obsidian plugin that syncs the notes of your Lichen wikis with a vault folder. The sync itself is `@lichen-wiki/sync`, from npm. Plugin id `lichen-sync`: it names the plugin's folder in every vault and keys its settings, so it never changes.

## Commands

```
nix develop .        # bun; `path:.` would copy node_modules into the store
bun run lint:fix && bun run typecheck && bun run knip && bun test   # CI's checks (.tangled/workflows/ci.yml)
bun run build             # main.js, minified
bun run dev               # main.js, rebuilt on change

nix develop .#obsidian -c scripts/obsidian.sh   # the plugin in a test Obsidian, headless
bun scripts/devtools.ts eval|open|screenshot|logs    # drive that Obsidian
```

`bun run lint` runs Biome, then ESLint with `eslint-plugin-obsidianmd`, the rules Obsidian's review checks a submission against. Update that plugin before a release, since the review runs its latest version. TypeScript stays on 6 until `typescript-eslint` supports 7.

To release, raise `version` in `manifest.json` (`x.y.z`, no `v`) and push `main` to tangled: CI mirrors it to GitHub, which Obsidian reads, and GitHub Actions builds, attests and releases that version there (`.github/workflows/release.yml`).

`@lichen-wiki/client` and `@lichen-wiki/sync` come from npm, published from `packages/` in lichen.wiki's repo (<https://tangled.org/juprodh.me/lichen.wiki>), whose `AGENTS.md` holds the rules of a sync. A change to how notes merge, push or carry images goes there, with its tests, and ships as a sync release before the plugin uses it. The two raise their versions together when the client's minor version changes: take both, or the bundle holds two clients.

To try an unpublished change, run `bun link` in lichen.wiki's `packages/client` and `packages/sync`, and `bun link @lichen-wiki/client @lichen-wiki/sync` here: the plugin then reads each package's `dist/`, so rerun its `bun run build` after each change, the client's first. `bun install` brings back the published ones.

`scripts/obsidian.sh` runs the Obsidian the flake pins, updates off, on a virtual display, with DevTools on `127.0.0.1:9222`. Its test vault and Obsidian profile are in `~/.local/state/lichen-sync-dev/` (`LICHEN_SYNC_DEV_DIR`), apart from your own vaults. `bun run dev` builds `main.js` into the vault's plugin folder and Hot Reload reloads it. Running it on another machine? Forward port 9222 (DevTools). To sign in there, open the URL it logs in your own browser, then hand the callback page's "Open Obsidian" link to `bun scripts/devtools.ts open`, since it has no OS to route `obsidian://`.

## Layout

```
src/main.ts       the entry: default-exports the plugin class, as Obsidian requires
src/host/         everything that touches Obsidian's API: the plugin class, the settings tab, the vault adapter
src/core/         the plugin's own logic, platform-free: its settings and data.json, the renames made during a sync, the words of its report, the profile lookup
scripts/          the test Obsidian and the tool that drives it
lint/             Biome rules for the conventions one file can break, with fixtures/ that each must catch
tests/            mirrors src/core/
```

`main.ts` < `host/` < `core/`: each imports only what is to its right, `@lichen-wiki/sync` and `@lichen-wiki/client`. `core/` never imports `obsidian` or a runtime's builtins (`node:`, `bun:`), and tests and scripts import only `core/`: the `obsidian` package ships types only, so code that loads it cannot run outside Obsidian.

Biome checks these imports (`biome.jsonc`), and the rules below that one file can break (`lint/`). Each has a fixture under `lint/fixtures/`, at the path it covers, whose `biome-ignore` comment fails the lint once the rule stops catching it.

## Rules

- Every record rule comes from `@lichen-wiki/client` and every step of a sync from `@lichen-wiki/sync`, so the plugin writes what ingest keeps. It adds no check or shape of its own, and words a refusal, derives a new wiki's address and lists languages through the client (`problems`, `check`, `languages`), as lichen.wiki does.
- The plugin gives the sync its vault (`src/host/vault.ts`) and keeps the state it returns in the plugin's data, never in a note's frontmatter.
- A renamed file stays its note: the plugin follows vault renames, those made during a sync too (`src/core/renames.ts`).
- It never retracts a revision, since a head that moved past it reads the same as one that lost.
- The plugin runs on mobile too, so it uses no Node API.
- The OAuth session lives in Obsidian's secret storage, never in `data.json`, which travels with the vault (`src/host/secrets.ts`).
