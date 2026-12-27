# NOBITA MD utility commands

Both commands use the configured bot prefix (`.` in the examples). They work in direct chats and groups allowed by the bot's existing mode and permissions. Neither takes an admin action, uses a third-party API, writes session data, or adds dependencies.

| Command | Example | Behavior |
| --- | --- | --- |
| `textcount` | `.textcount Hello from NOBITA MD` | Counts words, user-perceived characters (including emoji), and lines. You can also reply to a normal text message with `.textcount`. It ignores outer whitespace and includes internal spaces and line breaks in the character count. It reports counts without echoing the source text. |
| `timeconvert` | `.timeconvert 2026-12-27T15:00Z Asia/Karachi Europe/London` | Shows that instant in Karachi (20:00) and London (15:00), with local dates and offsets. Provide `Z` for UTC or an explicit offset such as `+05:00`, then one to five IANA zone names. Runtime timezone rules determine daylight saving offsets. |

The existing dynamic `menu` and `help` commands read the command registry and pick up both plugins under Utility. HT50 loads BAGGA's main branch at startup, so review-branch plugins will not show up on production until deliberately rolled out. For an offline check, run `node --test test/utility-commands.test.cjs` with Node 20; the tests do not contact WhatsApp.
