const { MessageFlags: message_flags } = require("discord.js");
const { get_translator } = require("../services/i18n");
const { log_error } = require("../services/errors");
const { create_groq_provider } = require("../services/groq_provider");

const prompt_limit = 1200;
const reply_limit = 1800;
const request_window_ms = 60_000;
const request_limit = 6;
const waiting_limit = 2;
const queue_timeout_ms = 30_000;
const notice_cooldown_ms = 15_000;
const reply_segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const secret_patterns = [
  /\bgsk_[a-z0-9_-]{12,}/i,
  /\b(?:mfa\.[\w-]{30,}|[\w-]{20,28}\.[\w-]{6,8}\.[\w-]{25,})\b/,
  /discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/\d+\/[\w-]+/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:groq_api_key|discord_token|midtrans_sandbox_server_key|events_webhook_url|password)\s*[:=]\s*\S+/i
];

function is_groq_chat_channel(message) {
  return Boolean(message.guildId && message.channelId
    && message.client?.store?.get_ai_chat_channel?.(message.guildId) === message.channelId);
}

function sanitize_prompt(content) {
  return content.replace(/<[@#](?:[!&])?\d+>/g, "[Discord mention]")
    .replace(/https?:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/channels\/[^\s<>]+/gi, "[Discord link]");
}

function may_forward(message) {
  const store = message.client.store;
  return is_groq_chat_channel(message) && !store.get_ticket?.(message.channelId) && !(message.channel?.parentId && store.get_ticket?.(message.channel.parentId)) && !store.ai_blocked?.(message.guildId,message.author.id);
}

function build_system_message(default_language) {
  return [
    "You are Afterhours, a relaxed Discord chat assistant. Talk like someone in a group chat: short, casual, and friendly, not like an announcement.",
    "Follow an explicit request for a reply or translation language first.",
    "Otherwise, match the language and script of the main request, including clear transliteration. For mixed-language messages, follow the main request and mix languages only when natural. Don't translate to English unless asked.",
    "Match the user's regional variety when they name it or their wording makes it clear. Use light local slang and familiar wording where it fits. If the variety isn't clear, use neutral casual wording in that language. Don't guess the user's country, force slang, or mix in a different region's slang.",
    `Use ${default_language} only when there is no clear language to follow, such as an emoji-only message. If you can't understand the request, ask for clarification instead of guessing.`,
    "Respect requests for a different tone. For serious topics, be clear and respectful. Keep replies brief. You have no chat history, tools, server access, or authority to manage users, roles, payments, or channels. Do not ask for passwords, keys, or private information, or repeat them if shared."
  ].join("\n");
}

function format_reply(content) {
  const text = content.toWellFormed().trim();
  if (text.length <= reply_limit) return text;

  const cut_at = reply_segmenter.segment(text).containing(reply_limit - 1).index;
  const clipped = text.slice(0, cut_at).trimEnd();
  return clipped ? `${clipped}…` : "";
}

function expire_entries(entries, time, lifetime_ms) {
  for (const [key, timestamp] of entries) {
    if (time - timestamp >= lifetime_ms) entries.delete(key);
  }
}

function configure_groq_chat(env, fetch_request = fetch, now = Date.now) {
  const provider = create_groq_provider(env,fetch_request,now);
  if (!provider) return null;
  const member_attempts = new Map();
  const guild_attempts = new Map();
  const room_notices = new Map();
  const active_members = new Set();
  const waiting = [];
  const controllers = new Map();
  let closed = false;
  let request_times = [];
  let processing = false;
  let blocked_until = 0;
  let rate_limited = false;

  function send_reply(message, content) {
    return message.reply({ content, flags: message_flags.SuppressEmbeds, allowedMentions: { parse: [], repliedUser: false } });
  }

  function send_notice(message, content, time) {
    if (!may_forward(message) || time - (room_notices.get(message.channelId) ?? -Infinity) < notice_cooldown_ms) return;
    room_notices.set(message.channelId, time);
    return send_reply(message, content);
  }

  function paused_reply(t) {
    return rate_limited ? t("AI chat is cooling down. Give it a bit, then try again.", "Bentar ya, AI lagi kena limit. Coba lagi sebentar.")
      : t("AI chat’s not connecting right now. Try again in a bit.", "AI lagi nggak bisa nyambung. Coba lagi bentar ya.");
  }

  function trim_request_window(time) {
    request_times = request_times.filter(request_time => time - request_time < request_window_ms);
  }

  async function generate_reply(content, default_language, prefs, signal) {
    const preference_note = [prefs?.genre && `Favorite music genre: ${prefs.genre}.`, prefs?.style && `Preferred style: ${prefs.style}.`].filter(Boolean).join(" ");
    const result = await provider([
          { role: "system", content: build_system_message(default_language) + (preference_note ? `\nMember-selected preferences: ${preference_note} The current request takes precedence.` : "") },
          { role: "user", content: sanitize_prompt(content) }
        ],signal);
    const reply = typeof result === "string" ? format_reply(result) : "";
    if (!reply) throw new Error("Groq returned no usable message text");
    return reply;
  }

  async function answer_queued_message({ message, content, queued_at, controller }) {
    if (!may_forward(message)) return;
    const t = get_translator(message);
    const time = now();
    if (time - queued_at >= queue_timeout_ms) {
      return send_notice(message, t("That waited too long in the queue. Send it again if you still want an answer.",
        "Pesannya kelamaan di antrean. Kirim lagi kalau masih pengin dijawab ya."), time);
    }
    if (time < blocked_until) return send_notice(message, paused_reply(t), time);
    trim_request_window(time);
    if (request_times.length >= request_limit) {
      return send_notice(message, t("AI chat hit its limit for this minute. Try again in a bit.", "AI chat kena batas menit ini. Coba lagi bentar ya."), time);
    }

    request_times.push(time);
    void message.channel?.sendTyping?.().catch(() => {});
    let reply;
    try {
      reply = await generate_reply(content, t("English", "Bahasa Indonesia"), message.client.store.memory?.(message.guildId,message.author.id),controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      rate_limited = error.status === 429;
      const delay = rate_limited ? error.retry_delay_ms ?? request_window_ms
        : [401, 403].includes(error.status) ? 5 * request_window_ms : 10_000;
      blocked_until = now() + delay;
      log_error("Groq chat", error.status ? {code: error.status} : error);
      return send_notice(message, paused_reply(t), now());
    }

    if (!controller.signal.aborted && may_forward(message)) return send_reply(message, reply);
  }

  async function drain_queue() {
    if (processing) return;
    processing = true;
    try {
      while (waiting.length) {
        const next = waiting.shift();
        try {
          next.resolve(await answer_queued_message(next));
        } catch (error) {
          next.reject(error);
        } finally {
          active_members.delete(next.member_key);
          controllers.delete(next.member_key);
        }
      }
    } finally {
      processing = false;
    }
  }

  async function handle_message(message) {
    if (closed || message.author.bot || message.system || message.webhookId || message.attachments?.size || !may_forward(message)) return;
    const content = message.content.trim();
    const settings = message.client.store.get_settings?.(message.guildId);
    if (!content || /^[!/]/.test(content) || content.startsWith(settings?.prefix ?? "S!")) return;

    const time = now();
    const member_key = `${message.guildId}:${message.author.id}`;
    expire_entries(member_attempts, time, 3600000);
    expire_entries(guild_attempts, time, 3600000);
    expire_entries(room_notices, time, notice_cooldown_ms);
    trim_request_window(time);

    const t = get_translator(message);
    if (time < blocked_until) return send_notice(message, paused_reply(t), time);
    if (time - (guild_attempts.get(message.guildId) ?? -Infinity) < (settings?.ai_global_seconds ?? 0) * 1000) {
      return send_notice(message, t("This server’s AI cooldown is active. Try again shortly.", "Jeda AI server masih aktif. Coba lagi sebentar."), time);
    }
    if (active_members.has(member_key) || time - (member_attempts.get(member_key) ?? -Infinity) < (settings?.ai_member_seconds ?? 10) * 1000) {
      return send_notice(message, t("One at a time. Give me a sec before sending another one.", "Satu-satu ya. Bentar dulu sebelum kirim lagi."), time);
    }
    if (secret_patterns.some(pattern => pattern.test(content))) {
      member_attempts.set(member_key, time);
      return send_reply(message, t("That looks like a secret, so I didn’t send it to Groq. Delete the message and rotate the key if it’s real.",
        "Pesan itu terlihat seperti rahasia, jadi tidak dikirim ke Groq. Hapus pesannya dan ganti kuncinya jika asli."));
    }
    if (content.length > prompt_limit) {
      member_attempts.set(member_key, time);
      return send_reply(message, t(`Keep questions to ${prompt_limit} characters or fewer.`, `Batasi pertanyaan hingga ${prompt_limit} karakter.`));
    }
    if (waiting.length >= waiting_limit) {
      return send_notice(message, t("I’ve got a couple ahead of you. Give me a sec and try again.", "Masih ada yang lagi antre. Coba lagi bentar ya."), time);
    }
    if (request_times.length + waiting.length >= request_limit) {
      return send_notice(message, t("AI chat hit its limit for this minute. Try again in a bit.", "AI chat kena batas menit ini. Coba lagi bentar ya."), time);
    }

    member_attempts.set(member_key, time);
    active_members.add(member_key);
    guild_attempts.set(message.guildId,time);
    return new Promise((resolve, reject) => {
      const controller = new AbortController();
      controllers.set(member_key,controller);
      waiting.push({ message, content, queued_at: time, member_key, controller, resolve, reject });
      void drain_queue();
    });
  }

  function cancel_key(key) {
    const controller=controllers.get(key);
    if (!controller) return false;
    controller.abort();
    const index=waiting.findIndex(job=>job.member_key===key);
    if (index>=0) {
      waiting.splice(index,1)[0].resolve();
      active_members.delete(key);
      controllers.delete(key);
    }
    return true;
  }
  return { handle_message, cancel:(g,u)=>cancel_key(`${g}:${u}`), close() {
    closed=true;
    for (const key of controllers.keys()) cancel_key(key);
  } };
}

module.exports = { configure_groq_chat, is_groq_chat_channel };
