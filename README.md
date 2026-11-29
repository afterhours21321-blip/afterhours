# Afterhours 2.1

Afterhours is a Discord community bot for sharing music, hosting temporary voice rooms, running games and organizing a server. It runs as one Node.js process with SQLite on a persistent volume. Music, chat commands, games and staff tools share the same Discord application; Groq and the Midtrans sandbox are optional.

## Run it

1. Install a supported Node.js release (22.22.2+ on 22, 24.15.0+ on 24, or 26+) and FFmpeg. Check `ffmpeg -version` in the bot’s terminal.
2. Run `npm ci`. Copy `.env.example` to `.env` and set `discord_token`. Set `dev_guild_id` for immediate test-server registration; leave it empty for global registration.
3. Invite the application with `bot` and `applications.commands`. Enable **Message Content Intent** for prefix commands, chat XP and the AI room. Grant View Channel, Send Messages and Embed Links where the bot should reply, and Connect and Speak for music. Grant other permissions only for desks you enable.
4. Run `npm start`. Open `/help`, or use `/help command:play` to see how to queue a song. The **Command directory** lists the installed actions, their options and shortcuts. `/settings server_layout` helps staff connect the server directory, announcements, music, lounges and support desk.

## What to try

**Hosting an evening?** Create `/community event_create` with `seats`, then use its RSVP card. When the room fills, the next guest joins a waitlist. Start a Connect Four or tic-tac-toe challenge from `/fun`, and use `/music party` in voice. Members can open `/profile journal` to see their own milestones and redeem earned stamps for profile titles.

**Running a server?** `/settings overview` is an interactive control room for community, desk and privacy settings. `/moderation desk` browses retained cases and searches by case reference. Kick, ban and unban each require a private, one-minute confirmation and a fresh permission check. `/settings spam_guard` enables the optional native Discord spam rule. `/ticket template` configures new-ticket guidance and `/ticket history` shows the opener’s own references.

| Desk | In Discord |
| --- | --- |
| Music | Join voice, then `/play query:Bill Evans Peace Piece`. Use `/music queue` for numbered pages, `/music queue_edit` to move or remove upcoming tracks, and `/music party` for the listeners and shared queue in your room. Now Playing has pause, previous, skip, stop, repeat, shuffle, queue and refresh controls; YouTube recordings can also be favorited. |
| Record shelf | `/music playlist_create`, `playlist_add`, `playlist_move`, `playlist_rename` and `playlist_play` maintain personal ordered sets. `/favorites` and `/playlists` are private. `/profile listening save:true` remembers up to 25 of **your requested YouTube track starts**; `save:false` erases them. It does not measure listening time. |
| Profiles and arcade | `/profile view`, `/rank`, `/rep`, badges, XP and rep boards. Play multiplayer trivia or word chain, or use `/fun daily` for a private combination puzzle. Six distinct guesses per UTC day; solve for 25 XP. Solve on three different days in one Monday–Sunday UTC week for an extra 75 XP. Seven lifetime solves unlock **Puzzle regular**. `/profile quests` shows progress. |
| Calendar and utilities | `/community event_create`, `event_edit`, `event_cancel` and `/events` share a persisted RSVP calendar. Edit by reference **in the original channel**. `/community time` converts a local date to a shareable Discord timestamp. `/reminder set`, `list` and `cancel` schedule private DMs. |
| Suggestions and social | `/suggest` posts a 48-hour native Discord poll. `/community ideas` links to tracked polls in the configured channel. Moderators there can accept or decline open ideas and mark accepted ideas implemented. Anonymous confessions use a separate moderated inbox. |
| Moderation | `/moderation warn` records a private staff warning; `history` shows cases from the last 90 days. `timeout` and `untimeout` act on Discord and supply an audit-log reason. The actor needs Moderate Members; Discord timeouts need that bot permission as well. `/settings mention_guard` configures an optional native AutoMod mention limit; `limit:0` disables the bot’s rule. Manage role/channel exemptions in Discord. |
| Server operations | `/onboarding` and `/roles` configure welcome and interest roles. `/lounge` manages join-to-create rooms. `/ticket` manages private support channels, claims, priorities and staff transcript exports. `/settings health` shows gateway latency and aggregate command counts, failures and completion time for the running process. |
| Optional integrations | `/settings ai_channel` selects the Groq room; `/afterhours ai_privacy allow:false` blocks your messages in that server and erases saved preferences. `/store` provides test checkout, reservations, deliveries, buyer history and one-use rewards. There is no real-money checkout. |

English and Bahasa Indonesia are available via `/settings language`. Slash command names and registration descriptions stay in English. For detailed permission requirements, setup flows, troubleshooting and sandbox webhook routing, see the [server guide](docs/server-guide.md).

## Music on the host

`/play` and `S!play` accept searches, YouTube videos/playlists, public Spotify tracks/albums/playlists, and Discord MP3s up to 16 MiB. Spotify provides metadata: Afterhours matches title, artist and duration to a YouTube recording. Imports preserve ordering of matches, skip duplicates and report partial results; the first 30 public entries are checked. No Spotify account or key is needed.

Requests are serialized per server, with five distinct pending requests and a 250-track queue limit. Queue controls require the current voice room; `/settings dj` optionally reserves controls for a role and server managers. Members can still add music. Active voice sessions and queues end on restart. Personal playlists and favorites persist. Lyrics are historical public-domain texts or attributed licensed results; see the guide for Jamendo coverage.

The Dockerfile installs FFmpeg and a checksum-pinned yt-dlp. On a standalone host use the built-in reader, or install yt-dlp and set `music_reader=yt-dlp`. Source availability varies by host. `/music status` shows recent failures. `npm run music:check -- VIDEO_ID` and `npm run music:check -- --search "song title"` exercise the reader and decoder **on the machine that will play audio**.

## Configuration

Set host variables locally or through the hosting service. `.env` and `.env.*` are ignored; `.env.example` contains names and defaults only. Never paste credentials into Discord.

| Variable | Purpose |
| --- | --- |
| `discord_token`, `dev_guild_id` | Bot login and optional server-scoped slash registration. |
| `enable_member_onboarding` | Set `true` **and** enable Server Members Intent in the Developer Portal for automatic join roles and welcome cards. |
| `music_reader`, `yt_dlp_path`, `ffmpeg_path`, `enable_music_read_ahead` | Reader routing (`auto` or `yt-dlp`), executable paths and primary stream buffer setting. |
| `groq_api_key`, `groq_model` | Optional AI provider; default model `openai/gpt-oss-20b`. Only current text in the configured room and explicitly saved preferences are submitted. Attachments, ticket messages and conversation history are excluded. |
| `jamendo_client_id` | Optional licensed lyric lookup. |
| `store_guild_id`, `midtrans_sandbox_server_key`, `webhook_port` | Single-server sandbox store and loopback notification listener (default `8787`). |
| `events_webhook_url`, `events_webhook_guild_id` | Optional staff-channel activity notices for one server. Treat the URL as a credential. |
| `afterhours_release_id` | Optional stable release identifier; otherwise computed from the runtime files and lockfile. |

Per-server configuration is stored in SQLite. Start with `/settings overview`. `/settings xp` controls **chat** XP and level-up notices; puzzle rewards are separate. AI memory defaults off and `/afterhours memory action:disable` deletes it. Disabling memory alone does not opt out of chat; use `/afterhours ai_privacy` for that.

## Storage, privacy and recovery

- For the container, mount a persistent directory at `/app/data`. The main file is `data/afterhours.sqlite`; the process also takes a local instance lock. Use **one instance per token**. A filesystem lock does not coordinate different hosts.
- Before upgrading an existing installation, stop the bot and back up the complete `data/` directory. Startup applies legacy schema setup and numbered migrations in a single write transaction. Version 2 backfills explicit playlist positions from the old playback order. For rollback, stop the bot and restore the pre-upgrade backup with its matching code.
- Ticket transcripts, staff reasons, reminder notes and store delivery notes are private application data. Restrict filesystem and backup access. Staff can set transcript access and retention via `/ticket transcript_policy`; deleting a cached export does not delete a Discord channel or copies already downloaded. `/ticket follow_up` opens a new private conversation about the opener’s last closed ticket, preserving staff-only archive access. New ticket attempts have a two-minute cooldown. Lounge hosts can use `/lounge transfer` to hand the room to another listener.
- DM reminders are opt-in, limited to ten per member and server, and checked roughly once a minute. Allow server DMs. A reminder missed by over a day expires. Successful delivery removes the note; a failed delivery clears its text. If the process stops during delivery, it does not blindly send a second DM.
- Event reminders follow quiet hours; staff actions and member-requested DMs do not. Daily game resets use UTC independently of server timezone and do not require the process to be online at midnight.
- The scheduler claims an event reminder before posting it. If the host stops or the connection fails after that claim, a reminder can be missed; an uncertain send is not repeated on restart. Event cards and `/events` continue to show the scheduled time.

## Development and releases

2.1 applies schema revisions **7–9** at startup. They preserve existing playlist order and case IDs, add event waitlists, progression and stamp ledgers, and add board decisions, ticket templates and personal preferences. New playlist codes are off by default. Stamps are server-specific virtual rewards: they are neither money nor sandbox checkout credit. No external payment or AI credentials are needed for games, journals or titles.

Before a rollout, restore the stopped backup into a separate directory, start the store against **that copy**, and run SQLite `PRAGMA quick_check`. Use a test guild to exercise commands, voice and role hierarchy before switching the production process. After upgrading, inspect `/settings health` for schema revision, scheduler activity and gateway latency. Strict startup validation rejects invalid server IDs, boolean flags, reader names and configured payment listener ports without printing their values.

`index.js` wires the Discord client and services. `src/commands/` defines schemas and entry points, `src/events/` routes Discord and music events, `src/features/` implements workflows, and `src/services/` owns storage, domain logic, providers and views. `src/services/migrations.js` defines ordered schema upgrades. Tests use temporary or in-memory databases and isolate external services.

```sh
npm ci
npm test
npm audit --omit=dev
```

For an approved local release, update `src/services/releases.js` and run `npm run announce:update`. It publishes a **local preview** in the configured announcements channel, respecting quiet hours, without applying feature migrations. Deployment promotes the same build’s preview when found. Commits, pushes and deployments are separate operations.

If an interaction expires, reopen its slash command rather than retrying the old callback. For missing commands check registration scope and the application’s invite scopes; for music, tickets and voice rooms use `/music status`, `/ticket diagnose` and `/lounge diagnose` respectively.
