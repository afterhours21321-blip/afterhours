# Afterhours server guide

A Discord music bot and late-night hangout for listening parties, games and community events. When online, its Discord activity reads **Listening to afterhours**.

## Run it

1. Use Node.js 22.22.2+ on Node 22, 24.15.0+ on Node 24, or Node 26+. Install FFmpeg and make sure `ffmpeg -version` works in the bot's terminal.
2. Run `npm ci`. If you don't already have a `.env`, copy `.env.example` to `.env` and set `discord_token` to your bot token. Keep that file private. Set `dev_guild_id` to your test server's ID for server-only command registration, or leave it empty for global commands.
3. In the Discord Developer Portal, enable **Message Content Intent** for XP, the legacy `S!` commands, and optional AI chat. Invite the bot with the `bot` and `applications.commands` scopes.
4. Give the bot **View Channel**, **Send Messages**, **Read Message History**, and **Embed Links** where it should respond, **Send Polls** where it should post polls, and **Connect** and **Speak** in voice channels. Grant **Attach Files** for ticket transcript exports and **Send Messages in Threads** for thread activity.
5. Run `npm start`, then try `/help` in Discord.

**Railway:** A push to the connected branch builds the root `Dockerfile` using `railway.json`. The image installs FFmpeg and a checksum-pinned yt-dlp release, checks both during the build and selects `music_reader=yt-dlp`. There is no separate installation step in the running service. Keep the SQLite volume at `/app/data` and bot credentials in Railway service variables.

## Set the Afterhours icon

In the [Discord Developer Portal](https://discord.com/developers/applications), select your Afterhours app and upload a square image under **General Information → App Icon**. This is the app icon used in places like the slash-command picker. For the same picture on the bot's profile and messages, also set its avatar on the **Bot** page. Save, reload Discord if it still shows the old icon, and restart Afterhours so its new cards pick up the change.

## Commands

`/help` is the in-Discord field guide. Choose **Command directory** to browse every registered action, or type `/help command` to search. `/trivia`, for example, is the same game as `/fun trivia` and shares its scoreboard. The profile card and XP board are `/profile view` and `/leaderboard xp`.

| Feature | Commands |
| --- | --- |
| Music | `/play` accepts a song search, a YouTube video or playlist, a Spotify track, album or playlist, or an MP3 attachment. `/skip` advances to the next track. `/music queue` can show a specific page; `/music jump` selects an upcoming track number, `/music seek` selects a time in the current track, and `/music status` shows playback diagnostics. `S!play` and `S!skip` still work. |
| Levels | `/rank`, `/leaderboard xp` and `/leaderboard rep`. Ordinary chat earns 20 XP up to once a minute per member per server. Staff can hide the rep board with `/settings rep_leaderboard`. |
| Profiles | `/profile view`, `/profile badges`, `/profile customization`, `/avatar`, `/compliment`, and `/rep`. Choose an accent and short public bio. Each member can give one reputation point every 24 hours per server. |
| Polls | `/poll question:Movie night? choices:Friday \| Saturday \| Sunday`. Set `hours` or `allow_multiple` if needed. Members who start polls need **Send Polls**. |
| Entertainment | `/fun trivia`, `/fun trivia_leaderboard`, `/fun wordchain`, `/fun would_you_rather`, `/fun eight_ball`, `/fun choose`, `/fun roll`. |
| Social | `/social icebreaker`, `/social nickname`, `/social ship`, `/social ship_opt`, `/social confession`, `/social confession_channel`, `/social confession_review`. |
| Calendar & badges | `/community event_create`, `event_list`, `birthday`, `announcements`, `timezone`, `quiet_hours`, `give`, `badge_types`, and `milestones`. |
| Community | `/community info`, `/roles`, and `/suggest`. `/onboarding` configures the welcome card, automatic join role, and self-serve roles. `/community set_suggestions` sets where ideas get voted on. |
| Afterhours Originals | `/afterhours prompt` drops a **Nightcap** conversation starter. `/afterhours check_in` opens a one-hour mood poll. `/afterhours radio` queues a **Night Shift Radio** mix (lo-fi, jazz, ambient, or rainy window). |
| Music library | `/music favorite`, `favorites`, `playlist_create`, `playlist_add`, `playlist_remove`, `playlist_delete`, `playlists`, `playlist_play`, and `lyrics`. The Now Playing panel also has a **Favorite** button. |
| Lounge | `/lounge setup`, `disable`, `diagnose`, `room`, `rename`, `limit`, `stats`, `lock`, `unlock`, and `claim` for temporary voice rooms. |
| Support | `/ticket setup`, `disable`, `diagnose`, `panel`, `open`, `status`, `claim`, `priority`, `close`, `transcript`, and `transcript_policy`. |
| Store | `/store product_set`, `catalog`, `checkout`, `orders`, `order`, `inventory`, `stock_set`, `deliver`, `reward_code`, `redeem`, and `history` for the configured sandbox store. |
| Settings & AI | `/settings overview`, `server_layout`, `update_channel`, `language`, `banner`, `prefix`, `ai_channel`, `ai_cooldown`, `rep_leaderboard`; `/afterhours memory` controls personal preferences. |

## Community setup

**Set up the server channels:** Staff with Manage Server and Manage Channels can run `/settings server_layout` to connect the guide, music channel, join-to-create hub, announcements and support desk. It recognizes decorated names such as `＋・join to create`, preserves existing topics and updates the bot’s directory and ticket panel in place. If a public channel is missing it creates one in **Afterhours · Station**. New tickets use a private category; administrators are the default support team until staff select another role. On the host, `npm run server:setup -- GUILD_ID` applies the same layout to one server and delivers the current release note using the bot, without starting a second gateway client.

**Release announcements:** On startup and during scheduled checks the bot posts once per release, after quiet hours, in the configured updates channel. Automatic routing recognizes a uniquely named `announcements`, `announcement` or `pengumuman` text/news channel, including decorated names. Use `/settings update_channel mode:set channel:#announcements` to choose it explicitly, or `mode:off` to disable. The SQLite delivery record survives restarts. The bot can also recognize its own recent release note after a host migration. Give it View Channel, Send Messages, Embed Links and Read Message History there. Runtime code and lockfile changes automatically identify a new build, including when the package version stays the same. For a named release, bump the package version and update `src/services/releases.js`. To use a deployment-provided build ID instead, set `afterhours_release_id` to a stable value for that build.

- For automatic roles and welcome cards, turn on **Server Members Intent** under **Bot → Privileged Gateway Intents** in the Developer Portal. Add `enable_member_onboarding=true` to `.env` and restart. Leave it off if you don't want to enable the intent. Staff can still configure and use the `/roles` menu without it.
- Staff with **Manage Server** can use `/onboarding welcome` to select a channel and optional rules link or message. `/onboarding preview` shows the card privately. Omit the channel in `/onboarding welcome` to turn cards off.
- Staff also need **Manage Roles** to set `/onboarding auto_role` or `/onboarding self_roles`. Give Afterhours **Manage Roles** and place its highest role above the roles it should assign. Use regular member or interest roles, not staff roles. Join roles aren't retroactive; they apply to new human members after any Discord membership screening.
- `/onboarding self_roles` replaces the list of up to five roles members can pick in `/roles`. Omit the roles to turn the menu off. Removing a role from the menu doesn't take it away from existing members. `/onboarding status` shows what's configured.
- The bot discovers a unique **Join to Create** voice channel or uses the one selected with `/lounge setup hub:…`. `/lounge setup` reconnects the hub and picks up members already waiting; `/lounge disable` explicitly stops new rooms. `/lounge diagnose` shows permission or capacity issues. The bot needs View Channel, Connect and Move Members in the hub and destination, plus Manage Channels to create and clean up rooms. Category-synced rooms inherit their access rules; custom hub overwrites are copied. Only tracked, empty temporary rooms are cleaned up.
- Run `/ticket setup` to create a private category or supply an existing category and `staff_role`. Run `/ticket panel` in the public desk channel; running it again reuses the button. `/ticket diagnose` checks the saved role, category capacity and effective permissions. Give the bot Manage Channels and Manage Roles on its server role and View Channel, Read Message History, Send Messages and Embed Links in the category. Only the opener, configured support role, bot and administrators can see a new ticket. Closing archives it for staff. `/ticket disable` stops new tickets without preventing people from locating their existing one.

### Calendar, games and moderation

- Set `/community timezone zone:Asia/Jakarta` (default: UTC). `/community event_create` takes `YYYY-MM-DD HH:mm` in that zone; its card displays the time in each viewer’s Discord locale. Nonexistent or ambiguous daylight-saving times are rejected. Members can RSVP or withdraw until the event starts. `/events` lists upcoming cards they can access. The bot posts a reminder in the original channel during the last 30 minutes before the event.
- Choose a birthday channel with `/community announcements`. `/birthday date:06-14` stores **only month and day** privately in this server; `share:true` permits an announcement, `share:false` stops sharing, and `delete:true` removes the record. Shared birthdays are posted once on the local date, from 09:00 onward while the bot is online. February 29 birthdays are announced on leap days.
- `/community quiet_hours start:23:00 end:08:00` spans midnight. Omit both times to disable. Birthday and event reminders wait for a non-quiet opportunity while still relevant. Welcome cards, level-up notices and optional activity-webhook posts are skipped during quiet hours; roles, XP, orders and member-initiated commands still work.
- Trivia has music, science and geography decks; each player gets one guess and the first correct answer wins a point. Word chain is a two-player challenge with an offline English dictionary, alternating turns, no repeats and 30 seconds per turn. Reach 20 accepted words for a shared win. Live game rounds end on restart; trivia scores persist. Would-you-rather uses Discord’s native one-hour polls and results.
- Enable custom awards with `/community badge_types action:enable badge:Night Owl`; members can give one per day with `/community give`. Built-in badges recognize an RSVP held through an event’s start, the current trivia leader, and five received reputation points. Milestones show totals rather than names or private settings.
- Set `/social confession_channel` to enable anonymous notes. The bot accepts one note per member per hour, filters links/invites/mentions, and queues it privately for up to seven days. Manage Server or **Manage Messages in the destination** can use `/social confession_review` to list and approve or reject by reference. Public posts and review records omit the author; rate limits are stored separately. Changing the destination clears pending notes. `/social ship` has a one-minute cooldown and respects both members’ `/social ship_opt` settings.
- Room stats show duration, current participants, arrivals, peak listeners and recent activity. Locking needs **Manage Roles** in the room; unlocking restores the original Connect rules, including private hubs. An occupant who doesn’t already host a room can claim one after the host leaves. A successful claim restores the room’s original access rules.
- Support staff use `/ticket claim`, `/ticket priority` and `/ticket status` in the ticket. `/ticket transcript` privately exports the closed conversation through closure (newest 2,000 messages or 2 MB; attachments are named, not downloaded). The first export is cached in SQLite. Staff can set `/ticket transcript_policy days:30 access:staff` or restrict to `managers`; `days:0` disables exports and clears cached copies. Retention runs from closure, and cached files are pruned while the bot is online. The policy governs bot copies and exports, not the Discord archive channel or files already downloaded.

## Language and music banner

Staff with **Manage Server** can use `/settings language` and select **Bahasa Indonesia** (`id`) or **English** (`en`). It changes new bot replies and cards in that server; built-in Discord UI, slash command names, and custom text such as welcome messages do not change. Refresh any active music panel after switching.

Use `/settings banner` with a stable, public HTTPS image URL to set a wide banner (16:9 is a good starting point). Leave the URL blank to use the current YouTube track artwork instead. Use **Refresh** on the Now Playing panel to see the change right away.

## Talk to Afterhours

The AI room is optional. To enable the provider, add `groq_api_key=...` to your local `.env` and restart Afterhours. Then use `/settings ai_channel channel:#talk-to-afterhours` to set or switch the room; omit `channel` to disable it immediately for that server. Never paste the key into Discord. The default [Groq model](https://console.groq.com/docs/models) is `openai/gpt-oss-20b`; use `groq_model` in `.env` to change it.

Type in your language, or ask for a different reply language in the message (for example, "Reply in Brazilian Portuguese"). Afterhours uses casual wording and light local slang when the language variety is clear. You can also ask it to keep things formal. The English or Bahasa Indonesia server setting is only a fallback when the message has no clear language. Language and dialect accuracy still depend on the selected Groq model. Other bot replies and menus follow the server setting.

Only ordinary text in the configured channel and **explicitly selected preferences** are sent to Groq. `/afterhours memory action:enable` opts in per member and server; use `save` to pick a genre or style, `view` to inspect, `forget_genre` / `forget_style` / `clear` to erase preferences, or `disable` to delete the record and opt out. Chats are not saved or mined for memories. Attachments, author metadata and chat history are not sent. AI replies do not ping users. `/settings ai_cooldown` sets a member or server-wide (`global`) interval from 0 to 3,600 seconds. The separate provider limits still apply: one active request, up to two waiting, six requests per minute per running bot. `/settings prefix` updates legacy `play`/`skip` and command filtering for this server.

## Midtrans sandbox store and QRIS

[Midtrans](https://midtrans.com/pricing) is an Indonesian gateway with no setup fee and a free test environment. Successful **live** payments have fees; the published regular QRIS rate is **0.7%**. This bot only uses the sandbox and does not accept real money or automatically deliver products.

1. Use your Midtrans **Sandbox Server Key** and set `midtrans_sandbox_server_key` and `store_guild_id` in `.env`. Keep the key private. Afterhours enables the store only in that Discord server. [Midtrans Other QRIS](https://docs.midtrans.com/reference/other-qris) requires GoPay QRIS or ShopeePay QRIS to be active on the merchant account. Confirm test availability in your sandbox Snap settings.
2. Restart Afterhours. Staff can create an item with `/store product_set product_id:lounge_pass name:Lounge Pass amount:10000`. Prices are whole Indonesian rupiah (IDR). Select **QRIS** in `/store checkout` to open a QRIS-only test payment. The default shows all methods enabled in your Snap account. Use the [Midtrans QRIS sandbox simulator](https://simulator.sandbox.midtrans.com/v2/qris/index), not a real wallet or bank app, to complete the test payment.
3. For automatic updates, put an HTTPS reverse proxy or development tunnel in front of the bot's local HTTP listener at `127.0.0.1:8787`. Forward **only** `POST /webhooks/midtrans`, and set `https://your-host/webhooks/midtrans` as the **Payment Notification URL** in the **sandbox** dashboard. Change the local port with `webhook_port` if necessary. A Discord webhook URL cannot serve as the Midtrans notification endpoint.
4. `/store orders` and `/store order` show orders privately to the buyer or authorized staff. Use `refresh:true` on `/store order` to check Midtrans directly if the webhook isn't reachable. The bot verifies webhook signatures, then asks Midtrans for the order's current status and checks its amount before changing the saved state. `payment_ref` is the verified transaction reference; `paid_at` records when Afterhours first confirmed payment. Partial refunds do not mark the whole order refunded.

For optional Discord notifications, create a webhook in a **staff-only** log channel and set `events_webhook_url` and `events_webhook_guild_id` in `.env`. This sends status changes for sandbox orders, ticket open/close events, and lounge activity for that server only. It does not send payment details or ticket messages. The webhook URL contains a token; treat it as a secret.

Use `/store stock_set` to cap a product’s total units; omit `units` for unlimited stock. A pending checkout reserves a unit before the payment link is created. Verified failed, cancelled, expired or fully refunded orders release it. Old limited-stock reservations are checked against Midtrans. `/store inventory` shows paid sales, reservations and available units separately. Use `/store deliver` to record a paid order’s delivery once; buyers see it privately in `/store history`. `/store reward_code` issues a single-use reward; only its hash is stored. Redemption delivers the reward privately and appears in the redeemer’s history.

If the sandbox connection drops before a checkout link is confirmed, Afterhours keeps the pending reservation rather than creating a second checkout. Use `/store order` with the saved reference. The scheduler checks uncertain reservations after their expiry window.

## Music playback

### Spotify links

Join voice and paste a full `open.spotify.com` track, album, or playlist URL into `S!play` or `/play query:…`. No Spotify account, API key, or developer credentials are used. Afterhours reads public Spotify metadata, searches YouTube Music by song title and artist, and falls back to ordinary YouTube search when it can't find a suitable Music match. It plays the matched recording through the existing YouTube reader, not audio from Spotify.

Albums and playlists check the first 30 entries exposed by Spotify, with up to three searches in flight across the bot. Results keep their Spotify order. The reply counts unmatched tracks and duplicates skipped, including matches already in the current queue. Private items and short share links aren't supported; copy the full public link. Spotify's public embed may show only part of a collection. Playback still depends on what YouTube makes available to the bot host, including Railway.

**Playing full songs from Discord:** Attach an MP3 you have permission to share (up to 16 MiB) to `S!play` or use `/play file:…`. Staff with **Manage Messages** can attach an MP3 to `S!save Mimpi Yang Sempurna` in the music text channel. After that, `S!play mimpi yang sempurna` in that channel uses the uploaded recording before searching YouTube. `S!unsave Mimpi Yang Sempurna` removes the title. Use the server’s configured prefix if it differs from `S!`. The shelf stores the original message and attachment IDs, not audio or signed links. Keep the original message and grant the bot Read Message History. Members need access to that channel and its history to replay a saved title.

When YouTube declines the host’s request, the command offers the official **Watch Together** Discord activity and a video/search link. Launch the activity in voice and add the video to its shared player. Afterhours does not queue a different recording or a preview as the requested song. The 1.1.3 release can attach a short original MP3 soundcheck and report whether Railway fetched and decoded that Discord attachment.

Join the bot's voice channel to control playback. The Now Playing panel shows artwork, queue information, and a playhead snapshot. Use **Refresh** for the current position, **Queue** for the upcoming tracks, and **Open on YouTube** for the source. Afterhours leaves when the queue ends or the last human leaves voice.

Favorites and playlists are private to the member and server. Save the current track or supply a YouTube video URL. Each member can keep 100 favorites and 20 playlists of up to 25 tracks each. `/music playlists name:…` shows tracks in order. `/music playlist_play` uses the same voice permissions and queue as `/play`.

`/music lyrics` includes attributed historical public-domain texts for *Twinkle, Twinkle, Little Star* and *Auld Lang Syne* out of the box. For a broader catalog, set `jamendo_client_id` to your [Jamendo API](https://developer.jamendo.com/v3.0/tracks) client ID and restart. Afterhours requests provider-supplied lyrics, matches both title and artist, and displays only supported CC BY / BY-SA results with artist, source and license. A recording without a match gets an unavailable message. Use `page` for long lyrics.

For `/play` and the legacy prefix, a title search checks up to four distinct YouTube results. On Railway both title discovery and ordinary recording playback use the installed yt-dlp reader directly, so they don’t depend on ytdl-core preparing YouTube’s player. Exact links keep their video ID. Each server can have five distinct requests loading or waiting. If a member repeats a request from the same voice room while it is still pending, it shares the first request. Other requests run in order and recheck the member’s voice room. `enable_music_read_ahead=false` reduces the primary streaming reader’s buffer size. Set `ffmpeg_path` if FFmpeg is not on PATH.

The voice encoder prefers native `@discordjs/opus`; `opusscript` provides a portable fallback on hosts where that native module cannot load.

### When the YouTube player changes

`PLAYER_SOLVE_FAILED` means the installed reader could not prepare YouTube’s current player. It does not mean the song is silent or that FFmpeg or Discord voice failed. `/music status` shows this code and the player revision when known, for up to an hour. On the **bot host**, run `npm run music:check -- VIDEO_ID` (or pass a YouTube video URL) to resolve the exact recording and decode a short audio sample without joining Discord.

Outside Railway, `music_reader=auto` keeps the streaming reader first and can recover exact links with an installed [yt-dlp release](https://github.com/yt-dlp/yt-dlp#installation). Set `music_reader=yt-dlp` to use the same routing as the production image. On Windows: `winget install --id yt-dlp.yt-dlp --exact`, or set `yt_dlp_path` to the executable. Public on-demand audio uses a maximum of 24 MiB per native download and three concurrent buffers. Live and larger sources use the streaming reader. Restrictions and rate limits from the source are reported rather than retried with another reader.

`npm run music:check -- --search "mimpi yang sempurna"` uses the same title search, track selection and FFmpeg audio path as the bot, without joining Discord. It fails if it receives only silence. For the 1.1.2 rollout, Railway runs this check once before posting the release announcement and includes the actual host result in the card. A failed check does not stop the other bot features.

## Troubleshooting Discord interactions

`10062: Unknown interaction` means Discord no longer accepts a click or command response. The initial acknowledgement has a three-second deadline. `/help` now acknowledges the command or menu click before rendering the page. If a menu fails, run `/help` again, or select `topic` in the command to skip the menu click. The bot does not retry expired callbacks or print the callback URLs.

Run only one copy of Afterhours for the bot token. New starts refuse to open a second copy from the same folder. The guard cannot stop an older running copy or detect a copy elsewhere, so stop any old copies before restarting. If `UND_ERR_CONNECT_TIMEOUT` keeps appearing, use `Test-NetConnection discord.com -Port 443` on the bot host and check its network, VPN, proxy, or firewall.

Community records, personal collections, consent settings and orders are stored in `data/afterhours.sqlite`. Existing installations are upgraded on startup. Back up the `data/` directory with the bot stopped if you move it to another host. Discord manages native poll votes; Afterhours stores event RSVPs and trivia scores.

`npm run announce:update` posts this build's notes to the configured Discord announcements channel as **not yet deployed**, without committing, pushing, or changing the server layout. When the same build is deployed, Afterhours updates the preview in place if it finds the original announcement.

Run `npm test` to check command registration, storage, and playback controls without logging into Discord.
