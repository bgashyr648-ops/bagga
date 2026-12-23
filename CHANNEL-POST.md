# Channel post (`.chpost`)

Single-account plugin for the HT50 + BAGGA loader. It does not use or change Follow/Reject, `.status`, or the existing channel commands. The bot user sends the command in the linked account's self-chat; it uses only that socket. The target must be a WhatsApp channel where that same account can be freshly verified as OWNER or ADMIN. Missing roles, API failures, and JID mismatches fail closed.

- `.chpost <channel-link-or-jid> Your update text` — text, including links.
- `.chpost <channel-link-or-jid> --commands` — generate a list of registered command patterns using the account's configured prefix. This is bounded by the text limit and does not guarantee every listed command is enabled for every person.
- Reply to an image or MP4 video with `.chpost <channel-link-or-jid> Optional caption`.
- Reply to an audio message with `.chpost <channel-link-or-jid>`; captions are intentionally not supported for audio.

Direct image/video captions can also carry the command if HT50 dispatches them. Quoted audio is required because HT50 does not dispatch commands from audio captions. The plugin allows JPEG/PNG, MP4, and common audio MIME types, up to 32 MiB. It rejects unsupported/unknown formats and view-once media. Channel URLs may be used as ordinary text content. It does not synthesize a channel link from a JID or fetch rich link-preview metadata. Message delivery and channel audio compatibility are not guaranteed by a local test; WhatsApp/server may reject a post.

The command only reports that the send request completed; confirm the post in WhatsApp. Duplicate command events in the same process are held for 15 minutes and there is no automatic send retry. This is not persistent exactly-once protection across restarts or processes. Concurrent plugin requests are limited to two per process.

The role lookup bypasses HT50's shared channel metadata cache using the original method on the requesting socket, and checks the JID/role again after media is downloaded. However, the existing metadata wrapper elsewhere temporarily changes process-wide `JSON.parse`; concurrent interactions and live role metadata remain unverified. Do not deploy until this is reviewed and tested with a non-production channel and one authorized account.

## Local tests

Use Node 20 and an isolated install of `@whiskeysockets/baileys@7.0.0-rc14`:

```sh
node --check plugins/channel-post.js
node --test test/channel-post.test.cjs
NODE_PATH=/path/to/ht50/node_modules node test/loader-smoke.cjs
```

For the smoke test, put the HT50 `command.js` at the project root; its registry is needed by the plugin. The smoke test imports the actual package and plugin but mocks the socket; it never sends to WhatsApp. HT50 downloads BAGGA's **main** plugins ZIP at startup, so a review branch is not live and cannot be loaded by an unmodified production loader. No deployed environment, configuration, stored data or session was changed.
