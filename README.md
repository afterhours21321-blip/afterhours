# Afterhours

A Discord music bot and late-night hangout, with YouTube playback, server levels, and native Discord polls.

## Run it

1. Use Node.js 22.22.2+ on Node 22, 24.15.0+ on Node 24, or Node 26+. Install FFmpeg and make sure `ffmpeg -version` works in the bot's terminal.
2. Run `npm ci`. If you don't already have a `.env`, copy `.env.example` to `.env` and set `discord_token` to your bot token. Keep that file private. Set `dev_guild_id` to your test server's ID for server-only command registration, or leave it empty for global commands.
3. In the Discord Developer Portal, enable **Message Content Intent** for XP, the legacy `S!` commands, and optional AI chat. Invite the bot with the `bot` and `applications.commands` scopes.
4. Give the bot **View Channel**, **Send Messages**, **Read Message History**, and **Embed Links** where it should respond, **Send Polls** where it should post polls, and **Connect** and **Speak** in voice channels. For threads, also grant **Send Messages in Threads**.
5. Run `npm start`, then try `/help` in Discord.

## Set the Afterhours icon

In the [Discord Developer Portal](https://discord.com/developers/applications), select your Afterhours app and upload a square image under **General Information → App Icon**. This is the app icon used in places like the slash-command picker. For the same picture on the bot's profile and messages, also set its avatar on the **Bot** page. Save, reload Discord if it still shows the old icon, and restart Afterhours so its new cards pick up the change.

## Commands

| Feature | Commands |
| --- | --- |
| Music | `/play` accepts a song search or YouTube video or playlist link. `/skip` advances to the next track. `/music queue` can show a specific page; `/music jump` selects an upcoming track number, `/music seek` selects a time in the current track, and `/music status` shows playback diagnostics. `S!play` and `S!skip` still work. |
| Levels | `/rank` and `/leaderboard`. Normal text messages earn 20 XP up to once a minute per member per server. |
| Social | `/profile`, `/avatar`, `/compliment`, and `/rep`. Each member can give one reputation point every 24 hours per server. |
| Polls | `/poll question:Movie night? choices:Friday \| Saturday \| Sunday`. Set `hours` or `allow_multiple` if needed. Members who start polls need **Send Polls**. |
| Entertainment | `/fun eight_ball`, `/fun choose`, and `/fun roll`. |
| Community | `/community info`, `/roles`, and `/suggest`. `/onboarding` configures the welcome card, automatic join role, and self-serve roles. `/community set_suggestions` sets where ideas get voted on. |
| Afterhours Originals | `/afterhours prompt` drops a **Nightcap** conversation starter. `/afterhours check_in` opens a one-hour mood poll. `/afterhours radio` queues a **Night Shift Radio** mix (lo-fi, jazz, ambient, or rainy window). |
| Lounge | `/lounge setup`, `/lounge room`, `/lounge rename`, `/lounge limit` for temporary voice rooms. |
| Support | `/ticket setup`, `/ticket panel`, `/ticket open`, and `/ticket close` for private help. |
| Store | `/store product_set`, `/store catalog`, `/store checkout`, `/store orders`, and `/store order` for sandbox IDR payments, including QRIS. |
| Settings | `/settings language` switches English or Bahasa Indonesia. `/settings banner` sets or resets the music-panel banner. |

## Community setup

- For automatic roles and welcome cards, turn on **Server Members Intent** under **Bot → Privileged Gateway Intents** in the Developer Portal. Add `enable_member_onboarding=true` to `.env` and restart. Leave it off if you don't want to enable the intent. Staff can still configure and use the `/roles` menu without it.
- Staff with **Manage Server** can use `/onboarding welcome` to select a channel and optional rules link or message. `/onboarding preview` shows the card privately. Omit the channel in `/onboarding welcome` to turn cards off.
- Staff also need **Manage Roles** to set `/onboarding auto_role` or `/onboarding self_roles`. Give Afterhours **Manage Roles** and place its highest role above the roles it should assign. Use regular member or interest roles, not staff roles. Join roles aren't retroactive; they apply to new human members after any Discord membership screening.
- `/onboarding self_roles` replaces the list of up to five roles members can pick in `/roles`. Omit the roles to turn the menu off. Removing a role from the menu doesn't take it away from existing members. `/onboarding status` shows what's configured.
- For temporary voice rooms, create a permanent voice channel such as **Join to Create** and choose it with `/lounge setup`. Afterhours needs **View Channel**, **Connect**, **Move Members**, and **Manage Channels** there, plus **Manage Channels** in its category. A new room copies access rules from the hub. Hosts can rename it or set a capacity; Afterhours removes only its own temporary rooms after they stay empty for about eight seconds.
- For support, create a ticket category and a dedicated support role, then run `/ticket setup` and `/ticket panel`. The bot needs **Manage Channels**, **Manage Roles**, **View Channel**, **Read Message History**, **Send Messages**, and **Embed Links** in the category. Only the opener, the configured support role, Afterhours, and administrators can see a new ticket. Closing hides it from the opener and keeps the channel for staff; it does not delete chat history. `/ticket disable` stops new tickets.

## Language and music banner

Staff with **Manage Server** can use `/settings language` and select **Bahasa Indonesia** (`id`) or **English** (`en`). It changes new bot replies and cards in that server; built-in Discord UI, slash command names, and custom text such as welcome messages do not change. Refresh any active music panel after switching.

Use `/settings banner` with a stable, public HTTPS image URL to set a wide banner (16:9 is a good starting point). Leave the URL blank to use the current YouTube track artwork instead. Use **Refresh** on the Now Playing panel to see the change right away.

## Talk to Afterhours

The AI room is optional. For the configured `#talk-to-afterhours` channel, add `groq_api_key=...` to your local `.env` and restart Afterhours. Never paste the key into Discord. Leave it blank or remove it and restart to disable replies. The default [Groq model](https://console.groq.com/docs/models) is `openai/gpt-oss-20b`; use `groq_model` in `.env` to change it.

Type in your language, or ask for a different reply language in the message (for example, "Reply in Brazilian Portuguese"). Afterhours uses casual wording and light local slang when the language variety is clear. You can also ask it to keep things formal. The English or Bahasa Indonesia server setting is only a fallback when the message has no clear language. Language and dialect accuracy still depend on the selected Groq model. Other bot replies and menus follow the server setting.

Only ordinary text in the configured channel is sent to Groq. The bot doesn't send attachments, author metadata, or conversation history, and it doesn't save the conversation. Members should not share private information even though the bot filters some common secrets. AI replies do not ping users. Afterhours answers one request at a time, with up to two waiting and a six-request-per-minute cap per running bot. Messages only wait briefly; if chat is busy or Groq asks the bot to wait, the bot can post a short, throttled notice.

## Midtrans sandbox store and QRIS

[Midtrans](https://midtrans.com/pricing) is an Indonesian gateway with no setup fee and a free test environment. Successful **live** payments have fees; the published regular QRIS rate is **0.7%**. This bot only uses the sandbox and does not accept real money or automatically deliver products.

1. Use your Midtrans **Sandbox Server Key** and set `midtrans_sandbox_server_key` and `store_guild_id` in `.env`. Keep the key private. Afterhours enables the store only in that Discord server. [Midtrans Other QRIS](https://docs.midtrans.com/reference/other-qris) requires GoPay QRIS or ShopeePay QRIS to be active on the merchant account. Confirm test availability in your sandbox Snap settings.
2. Restart Afterhours. Staff can create an item with `/store product_set product_id:lounge_pass name:Lounge Pass amount:10000`. Prices are whole Indonesian rupiah (IDR). Select **QRIS** in `/store checkout` to open a QRIS-only test payment. The default shows all methods enabled in your Snap account. Use the [Midtrans QRIS sandbox simulator](https://simulator.sandbox.midtrans.com/v2/qris/index), not a real wallet or bank app, to complete the test payment.
3. For automatic updates, put an HTTPS reverse proxy or development tunnel in front of the bot's local HTTP listener at `127.0.0.1:8787`. Forward **only** `POST /webhooks/midtrans`, and set `https://your-host/webhooks/midtrans` as the **Payment Notification URL** in the **sandbox** dashboard. Change the local port with `webhook_port` if necessary. A Discord webhook URL cannot serve as the Midtrans notification endpoint.
4. `/store orders` and `/store order` show orders privately to the buyer or authorized staff. Use `refresh:true` on `/store order` to check Midtrans directly if the webhook isn't reachable. The bot verifies webhook signatures, then asks Midtrans for the order's current status and checks its amount before changing the saved state. `payment_ref` is the verified transaction reference; `paid_at` records when Afterhours first confirmed payment. Partial refunds do not mark the whole order refunded.

For optional Discord notifications, create a webhook in a **staff-only** log channel and set `events_webhook_url` and `events_webhook_guild_id` in `.env`. This sends status changes for sandbox orders, ticket open/close events, and lounge activity for that server only. It does not send payment details or ticket messages. The webhook URL contains a token; treat it as a secret.

## Music playback

Join the bot's voice channel to control playback. The Now Playing panel shows artwork, queue information, and a playhead snapshot. Use **Refresh** for the current position, **Queue** for the upcoming tracks, and **Open on YouTube** for the source. Afterhours leaves when the queue ends or the last human leaves voice.

Recorded YouTube tracks use FFmpeg read-ahead, and FFmpeg retries temporary connection and server errors. This can help with short interruptions, but it can't guarantee uninterrupted playback. If stuttering persists, try a short, non-live track and use `/music status` while it happens. That command shows Discord voice latency and the player state, not YouTube's latency. If your FFmpeg build lacks the `async` input protocol, install a full build or set `enable_music_read_ahead=false` in `.env` and restart.

## Troubleshooting Discord interactions

`10062: Unknown interaction` means Discord no longer accepts a click or command response. The initial acknowledgement has a three-second deadline. `/help` now acknowledges the command or menu click before rendering the page. If a menu fails, run `/help` again, or select `topic` in the command to skip the menu click. The bot does not retry expired callbacks or print the callback URLs.

Run only one copy of Afterhours for the bot token. New starts refuse to open a second copy from the same folder. The guard cannot stop an older running copy or detect a copy elsewhere, so stop any old copies before restarting. If `UND_ERR_CONNECT_TIMEOUT` keeps appearing, use `Test-NetConnection discord.com -Port 443` on the bot host and check its network, VPN, proxy, or firewall.

XP, reputation, community settings, and order records are stored in `data/afterhours.sqlite`. Back up the `data/` directory with the bot stopped if you move it to another host. Votes are managed by Discord, so they don't depend on the bot staying online.

Run `npm test` to check command registration, storage, and playback controls without logging into Discord.
