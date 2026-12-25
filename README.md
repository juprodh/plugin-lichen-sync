# Lichen Sync

Edit your [Lichen](https://lichen.wiki) wikis from Obsidian. Each wiki is a folder in your vault and each note a markdown file named after its title; a sync brings Lichen's changes into your files and your edits to Lichen.

## Use

Install it from Obsidian's community plugins: <https://community.obsidian.md/plugins/lichen-sync>.

1. Click the Lichen icon in the ribbon, choose **Add a wiki…**, then search for a wiki or paste its lichen.wiki link. Logged in, you can choose **New wiki** there to create one.
2. Pick a folder for it, or your whole vault. Its notes come in right away, or over a few minutes for a wiki of several hundred.
3. Click the Lichen icon again to sync, or run **Lichen Sync: Sync all wikis**.

Public wikis sync without an account. To sync your edits, or the private wikis you belong to, log in with the handle of your atmosphere account, such as Bluesky: your browser opens your account's login page, then lichen.wiki hands you back to Obsidian. The session stays on that device, in Obsidian's secret storage.

- A new markdown file in the wiki's folder becomes a new note.
- Images come into `attachments/` in the wiki's folder, and the jpg, png, gif and webp images you add to a note go to Lichen, without their location and other metadata. Your own links stay as you wrote them. One over 2 MB is shrunk first.
- A note with an image that can't be synced waits, and the sync says why.
- When the same lines changed here and on Lichen, your version is kept in `<wiki> (conflicts)/` and flagged in settings until you delete it.
- A note deleted on Lichen goes to your trash, as Obsidian's settings choose. If you had edited it, your version is kept in `<wiki> (conflicts)/` instead.
- Moving or renaming the folder takes the wiki along. Stopping a sync leaves your files as they are.

## From a terminal

[`lichen`](https://www.npmjs.com/package/lichen-wiki) syncs a folder on disk with a wiki the same way, for scripts and agents: `npm install -g lichen-wiki`.

## Network use

The plugin collects no telemetry, and contacts only:

- lichen.wiki, to read and search wikis, download their images, and to bring your login back to Obsidian
- your PDS and its login server, once you log in, to save your edits and images and to prove to lichen.wiki which account is reading
- public.api.bsky.app and cdn.bsky.app, for handles and avatars
- plc.directory, or a `did:web` account's domain, to find your PDS at login
- typeahead.waow.tech, to suggest handles as you type them

## License

MIT
