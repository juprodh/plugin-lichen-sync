# lichen

Sync and explore [Lichen](https://lichen.wiki) wikis from your terminal. A wiki is a folder of markdown, each note a file named after its title; a sync brings Lichen's changes into the folder, then yours to Lichen.

Node 22.13 or later. Run it with `npx @lichen-wiki/cli`, or install `lichen` with `npm install -g @lichen-wiki/cli`.

## Use

```
lichen login alice.bsky.social        # log in with your browser
lichen list                           # your wikis, as the @owner/wiki sync takes
cd garden && lichen sync @alice.bsky.social/garden   # link this folder and bring the notes in
lichen sync -n                        # later: preview
lichen sync -m "Planting notes"       # sync, with an edit summary
```

| Command | Does |
|---|---|
| `lichen login [handle]` | Logs in with your atmosphere account, such as Bluesky. Over SSH, paste the address your browser ends on in the terminal. |
| `lichen logout` | Logs out, ending the session on your account's server too. |
| `lichen list [@owner \| --bookmarks \| --all [words]]` | Lists your wikis, an owner's, the ones you bookmarked, or every wiki you can read (newest first, or matching words). |
| `lichen new [name]` | Creates a wiki, empty. Anyone can read it, or only its members with `--private`, which needs an account whose server supports private wikis. `--address`, `--description` and `--language` set the rest; in a terminal it asks. |
| `lichen sync [<wiki>] [-m message] [-n]` | Syncs both ways: Lichen's changes into the folder, then yours to Lichen. The first sync in a folder links it to `<wiki>`: `@owner/wiki` or its lichen.wiki link. `-n` (`--dry-run`) shows what a sync would do, changing nothing; `-m` is the edit summary. |
| `lichen restore [file]` | Brings back files you deleted from the folder, as they were at the last sync. It never touches a file you still have. |

`lichen <command> --help` lists a command's options, with examples.

Public wikis sync without an account. Private wikis need you logged in to an account that may read them, and syncing your edits to one that may edit the wiki.

- Every markdown file in the folder and its subfolders is a note, and a new one becomes a new note. Hidden files and folders, as `.git`, are left out.
- When the same lines changed locally and on Lichen, the note takes Lichen's version and yours is kept in `Lichen conflicts/`. Fold it in, delete the copy, and sync again.
- Deleting a file keeps its note on Lichen: delete it there too, or bring the file back with `lichen restore`.
- A note deleted on Lichen is removed from the folder; Lichen keeps its history. If you had edited it, your version is kept in `Lichen conflicts/`.
- In a terminal, `sync` lists what it will sync to Lichen and asks for an edit summary; Ctrl-C there leaves Lichen as it is. With no summary, the note's history shows its own label for each change.
- Lichen limits reads by the minute, so a first sync of a large wiki pauses now and then, says for how long, and goes on.
- The folder's link and sync state are in `.lichen/state.json`. Deleting it unlinks the folder.

## In scripts and agents

- Results go to stdout and everything else to stderr. Every command takes `--json`, for its result as one JSON document on stdout.
- With no one to ask, `sync` goes ahead right away: preview with `-n`.
- A question appears only when stdin is a terminal and no agent is detected. Pass `-m` or `--no-input` to never be asked.
- Colors and progress show in a terminal only. They follow `NO_COLOR` and `FORCE_COLOR`, and `--no-color` turns them off.

| Exit code | Means |
|---|---|
| `0` | Done. After a `sync`, the folder and the wiki match. |
| `1` | The sync ran, and the folder and the wiki differ: the output says where. After `sync -n`, there is something to sync. |
| `2` | The command could not run. |

Under `--json`, an exit code of `2` comes with `{ "error": { "code", "message" } }`:

| `code` | When |
|---|---|
| `usage` | The command, an option or a value is wrong. |
| `not-logged-in`, `session-ended` | `lichen login` is needed. |
| `account-not-found` | No account has that handle. |
| `wiki-not-found` | The wiki does not exist, or is private to the account reading. |
| `unreachable`, `rate-limited` | Try again later. |
| `failed` | Anything else. |

A sync that brings notes in but may not sync yours to Lichen exits `1`, with `blocked.code` as `not-logged-in` or `cannot-edit`.

## Login and network use

The session is kept in `~/.config/lichen/session.json` (or `$XDG_CONFIG_HOME/lichen/`), readable by you alone; `lichen logout` removes it. lichen collects no telemetry, and contacts only:

- lichen.wiki, to read and search wikis
- your PDS and its login server, to log in, to sync your edits and to prove to lichen.wiki which account is reading
- public.api.bsky.app, to find an account from its handle
- plc.directory, or a `did:web` account's domain, to find your PDS at login

## License

MIT
