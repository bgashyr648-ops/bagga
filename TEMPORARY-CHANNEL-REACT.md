# Temporary channel reaction (BAGGA plugin)

Feature code lives only in `plugins/temporary-channel-react.js`. The paired HT50 branch `review/bagga-plugin-hooks` adds generic loader hooks to `index.js`; do **not** merge the earlier standalone HT50 review branch alongside this version. No new skill, dependency, manual plugin installation, or environment variable is needed. For rollout, land the BAGGA plugin first (inert under the old HT50 loader), then the paired HT50 hook change and restart/redeploy boards. HT50 continues to use the existing BAGGA main ZIP. Before production, validate both revisions together on a test board.

From the linked account's **Message yourself** chat, with the board's configured prefix, run `.react https://whatsapp.com/channel/<invite> ❤️`. Without an emoji the default is 👍. The linked account must be confirmed as an owner/admin in fresh channel metadata. For another 12 hours after expiry, run the same command again. An active lock cannot be extended by repeating the command. Existing post-link/forwarded-post behavior is unchanged.

All participating boards must deploy this revision and point at the same trusted MongoDB database and `temporary_channel_react_locks` collection. The DB credentials must allow a TTL index on `expiresAt`. The old per-user settings, BAGGA archives, Follow, and permanent Auto React are not migrations or cleanup targets. The HT50 adapter checks whether a channel is already handled by permanent Auto React solely to prevent competing reactions; temporary activation is rejected for those channels. The expiry logic never disables permanent Auto React.

MongoDB `_id` is the normalized channel JID. The acquisition is a single atomic conditional update against the server clock, and `expiresAt` never changes on duplicate commands. A new activation can take over an expired row before TTL physically removes it. Each authenticated account/post attempt is claimed once per activation in the same row, capped at 4,096 distinct posts, and is not replayed on network ambiguity. Only live Baileys `notify` events with a server post ID and recognized post content are handled; history/append, unavailable events or missing post IDs are skipped. A send already submitted before expiry cannot be recalled. Keep server clocks synchronized; server time governs the MongoDB lock. No dependencies or Baileys versions changed.

## Tests

With normal HT50 dependencies already available and an isolated disposable local MongoDB:

```sh
node --check /path/to/HT50/index.js
node --check plugins/temporary-channel-react.js
node --check test/temporary-channel-react.test.js
NODE_PATH=/path/to/HT50/node_modules HT50_INDEX_PATH=/path/to/HT50/index.js TEMP_REACT_TEST_MONGO_URI=mongodb://127.0.0.1:27853 node --test test/temporary-channel-react.test.js
```

The test suite imports the plugin through the paired HT50 loader, checks routing to the untouched one-time handler, and uses two independent database clients, races 30 command requests and opens a fresh client/controller to simulate a restart. It covers duplicate claims, role and self-chat authorization, expiry without waiting for TTL, existing permanent-channel isolation, and unchanged command routing for post links. Separately, a disposable MongoDB 8.0.15 TTL monitor physically removed an expired record in a local test. Live WhatsApp metadata, event delivery and reactions were not tested. Before production, validate those with an owned test channel and one linked account. No main branch or production changes are needed to review this branch.
