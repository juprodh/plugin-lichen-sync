# lichen

Sync [Lichen](https://lichen.wiki) wikis with a folder of markdown, from your terminal.

```
npm install -g lichen-wiki

lichen list --all moss         # find a public wiki
lichen sync @owner/wiki        # bring it into this folder
lichen login                   # to sync your edits and private wikis
lichen status                  # what a sync would do
lichen sync -m "What changed"  # sync both ways
```

It needs Node 22.13 or later.

- Public wikis need no login.
- When the same lines changed on both sides, the note takes Lichen's version and yours is kept in `Lichen conflicts/`.
- Images come into `attachments/`, and the ones you add to a note go to Lichen, without their location and other metadata, up to 2 MB each.
- Deleting a file keeps its note on Lichen. `lichen restore` brings the file back.

Run `lichen --help` for every command, and `lichen <command> --help` for its options and examples. For scripts and agents, every command takes `--json`.

No telemetry. Your session stays on your computer, and `lichen logout` ends it. It contacts lichen.wiki, your PDS, `public.api.bsky.app` and `plc.directory`.

## License

MIT
