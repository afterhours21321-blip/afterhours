const assert = require("node:assert/strict");
const test = require("node:test");
const { MessageFlags: message_flags } = require("discord.js");
const { configure_groq_chat } = require("../src/handlers/groq_chat_handler");
const { execute: on_message } = require("../src/events/message_create");
const { create_store } = require("../src/services/store");
const { create_help_view } = require("../src/services/help_view");

function create_fixture(context) {
  const store = create_store(":memory:");
  context.after(() => store.close());
  store.set_ai_chat_channel("guild", "ai_room");
  const replies = [];
  let typed = 0;
  const client = { store };
  const message = {
    client, guildId: "guild", channelId: "ai_room", author: { id: "user", username: "not_sent" },
    content: "Can you suggest a good study playlist?", inGuild: () => true,
    channel: { async sendTyping() { typed++; } },
    async reply(payload) { replies.push(payload); }
  };
  return { store, client, message, replies, typing_count: () => typed };
}

function provider_reply(content) {
  return Response.json({ choices: [{ message: { content, reasoning: "not part of the answer" } }] });
}

test("cancelling active and queued AI requests releases the queue without provider backoff or reply",async t=>{
  const {client,message,replies,store}=create_fixture(t);store.set_settings('guild',{ai_member_seconds:0});
  let calls=0;const chat=client.groq_chat=configure_groq_chat({groq_api_key:'test'},async (_url,{signal})=>{
    if(++calls===1)return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));return provider_reply('Ready');
  });
  const first=chat.handle_message(message),next=chat.handle_message({...message,author:{id:'two'}});
  assert.equal(chat.cancel('guild','two'),true);assert.equal(chat.cancel('other','user'),false);assert.equal(chat.cancel('guild','user'),true);await Promise.all([first,next]);
  assert.equal(calls,1);assert.deepEqual(replies,[]);await chat.handle_message(message);assert.equal(replies[0].content,'Ready');
});

test("Groq chat stays disabled with no key and doesn't award XP in the AI room", async context => {
  const { client, message, replies, store } = create_fixture(context);
  client.groq_chat = configure_groq_chat({}, () => assert.fail("no key should mean no requests"));
  assert.equal(client.groq_chat, null);
  await on_message(message);
  assert.equal(replies.length, 0);
  assert.equal(store.get_member_stats(message.guildId, message.author.id).xp, 0);
});

test("only the accepted message is sent, without Discord IDs, reasoning or reply pings", async context => {
  const { store, client, message, replies, typing_count } = create_fixture(context);
  store.set_settings("guild", { language: "id" });
  const requests = [];
  client.groq_chat = configure_groq_chat({ groq_api_key: "test_key" }, async (url, options) => {
    requests.push({ url, options });
    return provider_reply("Try a mellow jazz mix. <@123456789012345678>");
  });
  const content = "What could I recommend to <@123456789012345678> in <#123456789012345679>?";
  await on_message({ ...message, content });

  assert.equal(requests.length, 1);
  assert.equal(typing_count(), 1);
  const { url, options } = requests[0];
  assert.equal(url, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(options.headers.Authorization, "Bearer test_key");
  assert.equal(options.redirect, "error");
  const body = JSON.parse(options.body);
  assert.equal(body.model, "openai/gpt-oss-20b");
  assert.equal(body.messages.length, 2);
  assert.match(body.messages[0].content, /Bahasa Indonesia/);
  assert.deepEqual(body.messages[1], { role: "user", content: "What could I recommend to [Discord mention] in [Discord mention]?" });
  assert.equal(body.tools, undefined);
  assert.doesNotMatch(options.body, /not_sent|test_key|123456789012345678/);
  assert.match(replies[0].content, /jazz mix/);
  assert.doesNotMatch(replies[0].content, /not part/);
  assert.deepEqual(replies[0].allowedMentions, { parse: [], repliedUser: false });
  assert.equal(replies[0].flags, message_flags.SuppressEmbeds);
});

test("AI chat passes multilingual text unchanged and asks for the main or explicitly requested language", async context => {
  const { store, client, message, replies } = create_fixture(context);
  store.set_settings("guild", { language: "id" });
  const inputs = ["雨の日に聴く音楽を教えて。", "ما الموسيقى المناسبة للدراسة؟", "Ada rekomendasi playlist for studying? Reply in Korean."];
  const outputs = ["静かなピアノ曲がおすすめです。", "جرّب موسيقى هادئة بلا كلمات.", "집중할 때는 잔잔한 피아노곡을 추천해요."];
  const requests = [];
  client.groq_chat = configure_groq_chat({ groq_api_key: "test_key" }, async (_url, options) => {
    requests.push(JSON.parse(options.body).messages);
    return provider_reply(outputs[requests.length - 1]);
  });

  for (const [index, content] of inputs.entries()) {
    await on_message({ ...message, author: { id: `user_${index}` }, content });
  }

  assert.deepEqual(requests.map(messages => messages[1].content), inputs);
  assert.deepEqual(replies.map(reply => reply.content), outputs);
  assert.match(requests[0][0].content, /explicit request for a reply or translation language first/);
  assert.match(requests[0][0].content, /language and script of the main request/);
  assert.match(requests[0][0].content, /regional variety/);
  assert.match(requests[0][0].content, /light local slang/);
  assert.match(requests[0][0].content, /Don't guess the user's country/);
  assert.match(requests[0][0].content, /Bahasa Indonesia only when there is no clear language/);
});

test("long AI replies are clipped without splitting a written character or emoji", async context => {
  const { client, message, replies } = create_fixture(context);
  const prefix = "雨".repeat(1798);
  const samples = [`${prefix}🧑🏽‍💻続き`, `${prefix}क़लम`];
  let request_count = 0;
  client.groq_chat = configure_groq_chat({ groq_api_key: "test_key" }, async () => provider_reply(samples[request_count++]));

  await on_message(message);
  await on_message({ ...message, author: { id: "second" } });
  assert.deepEqual(replies.map(reply => reply.content), [`${prefix}…`, `${prefix}…`]);
  assert.ok(replies.every(reply => reply.content.length <= 1800 && reply.content.isWellFormed()));
});

test("messages outside the configured room, command text and attachments are not forwarded", async context => {
  const { client, message } = create_fixture(context);
  client.groq_chat = configure_groq_chat({ groq_api_key: "test_key" }, () => assert.fail("ignored input was forwarded"));
  await on_message({ ...message, channelId: "other_room" });
  await on_message({ ...message, guildId: "other_guild" });
  await on_message({ ...message, guildId: null, inGuild: () => false });
  await on_message({ ...message, author: { bot: true } });
  await on_message({ ...message, webhookId: "webhook" });
  await on_message({ ...message, content: "/some_command" });
  await on_message({ ...message, attachments: { size: 1 } });
});

test("likely credentials and oversized posts are blocked before using the provider", async context => {
  const { client, message, replies } = create_fixture(context);
  client.groq_chat = configure_groq_chat({ groq_api_key: "test_key" }, () => assert.fail("blocked input was forwarded"));
  const secret = "gsk_not_a_real_key_123456789";
  await on_message({ ...message, content: `my key is ${secret}` });
  await on_message({ ...message, author: { id: "second" }, content: "x".repeat(1201) });
  assert.equal(replies.length, 2);
  assert.match(replies[0].content, /didn’t send/);
  assert.doesNotMatch(replies[0].content, new RegExp(secret));
  assert.match(replies[1].content, /1200/);
});

test("the handler queues two people in order and keeps its per-user and total usage limits", async context => {
  const { client, message, replies } = create_fixture(context);
  let clock = 0;
  const requests = [];
  let resolve_first;
  client.groq_chat = configure_groq_chat({ groq_api_key: "test_key" }, (_url, options) => {
    requests.push(JSON.parse(options.body).messages[1].content);
    if (requests.length === 1) return new Promise(resolve => { resolve_first = resolve; });
    return provider_reply("A reply");
  }, () => clock);

  const first = on_message({ ...message, content: "First" });
  const second = on_message({ ...message, author: { id: "second" }, content: "Second" });
  const third = on_message({ ...message, author: { id: "third" }, content: "Third" });
  await on_message({ ...message, author: { id: "fourth" }, content: "Not accepted" });
  await on_message({ ...message, author: { id: "fifth" }, content: "Also not accepted" });
  assert.deepEqual(requests, ["First"]);
  assert.equal(replies.length, 1);
  assert.match(replies[0].content, /a couple ahead/);
  resolve_first(provider_reply("A reply"));
  await Promise.all([first, second, third]);
  assert.deepEqual(requests, ["First", "Second", "Third"]);
  await on_message(message);
  assert.equal(requests.length, 3);

  for (let index = 0; index < 7; index++) await on_message({ ...message, author: { id: `user_${index}` } });
  assert.equal(requests.length, 6);
  clock = 60_000;
  await on_message(message);
  assert.equal(requests.length, 7);
});

test("a message that waited too long is not sent to Groq", async context => {
  const { client, message, replies } = create_fixture(context);
  let clock = 0;
  let request_count = 0;
  let resolve_first;
  client.groq_chat = configure_groq_chat({ groq_api_key: "test_key" }, () => {
    request_count++;
    if (request_count === 1) return new Promise(resolve => { resolve_first = resolve; });
    return provider_reply("This should not be sent");
  }, () => clock);

  const first = on_message(message);
  const waiting = on_message({ ...message, author: { id: "second" } });
  clock = 30_001;
  resolve_first(provider_reply("All done"));
  await Promise.all([first, waiting]);
  assert.equal(request_count, 1);
  assert.match(replies.at(-1).content, /waited too long/);
});

test("Groq's Retry-After pauses requests and provider error bodies aren't logged", async context => {
  const { client, message, replies } = create_fixture(context);
  const logs = [];
  context.mock.method(console, "warn", output => logs.push(output));
  let clock = 1000;
  let request_count = 0;
  client.groq_chat = configure_groq_chat({ groq_api_key: "test_key" }, () => {
    request_count++;
    if (request_count === 1) return Response.json({ error: { message: "untrusted private provider details" } }, {
      status: 429, headers: { "Retry-After": "90" }
    });
    return provider_reply("Back online");
  }, () => clock);

  await on_message(message);
  clock = 61_000;
  await on_message({ ...message, author: { id: "second" } });
  assert.equal(request_count, 1);
  assert.match(replies[0].content, /cooling down/);
  assert.doesNotMatch(logs.join(" "), /private provider details|test_key|playlist/);
  clock = 91_000;
  await on_message(message);
  assert.equal(request_count, 2);
});

test("a configured AI room is visible in help and only its deletion clears the setting", context => {
  const { store, client } = create_fixture(context);
  const fields = create_help_view(client, "community", "guild").embeds[0].toJSON().fields;
  assert.match(fields.find(field => field.name === "Talk to Afterhours").value, /aren’t enabled/);
  store.clear_ai_chat_channel("guild", "different");
  assert.equal(store.get_ai_chat_channel("guild"), "ai_room");
  store.clear_ai_chat_channel("guild", "ai_room");
  assert.equal(store.get_ai_chat_channel("guild"), null);
});

test("opting out while queued deletes preferences and blocks forwarding; ticket text stays local", async context => {
  const {store,client,message,replies} = create_fixture(context);
  const requests = [];
  let finish;
  client.groq_chat = configure_groq_chat({groq_api_key:"test"}, async (_url,r) => {
    requests.push(JSON.parse(r.body).messages[1].content);
    await new Promise(resolve=>{finish=resolve;});
    return provider_reply("ok");
  });
  const first = on_message(message);
  const queued = on_message({...message,author:{id:"second"},content:"second request"});
  store.enable_memory("guild","second");
  store.set_ai_blocked("guild","second",true);
  store.set_ai_blocked("guild","user",true);
  finish();
  await Promise.all([first,queued]);
  assert.deepEqual(requests,[message.content]);
  assert.deepEqual(replies,[]);
  assert.equal(store.memory("guild","second"),undefined);
  store.set_ai_blocked("guild","user",false);
  store.add_ticket("ai_room","guild","user","staff");
  await on_message(message);
  assert.equal(requests.length,1);
});
