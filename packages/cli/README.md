# lichen

Sync [Lichen](https://lichen.wiki) wikis with a folder of markdown, from your terminal.

```
npx @lichen-wiki/cli list --all moss         # find a public wiki
npx @lichen-wiki/cli sync @owner/wiki        # bring it into this folder
npx @lichen-wiki/cli login                   # to sync your edits and private wikis
npx @lichen-wiki/cli sync -m "What changed"  # sync both ways
```

It needs Node 22.13 or later. To install it as `lichen`, run `npm install -g @lichen-wiki/cli`.

- Public wikis need no login.
- `lichen sync -n` previews a sync without changing anything.
- When the same lines changed on both sides, the note takes Lichen's version and yours is kept in `Lichen conflicts/`.
- Deleting a file keeps its note on Lichen. `lichen restore` brings the file back.

Run `lichen --help` for every command, and `lichen <command> --help` for its options and examples. For scripts and agents, every command takes `--json`.

No telemetry. Your session stays on your computer, and `lichen logout` ends it. It contacts lichen.wiki, your PDS, `public.api.bsky.app` and `plc.directory`.

## License

MIT
