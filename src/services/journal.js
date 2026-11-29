const { queries } = require("./sql");

const day = 86400000;
const week_number = now => Math.floor((Math.floor(now / day) + 3) / 7);
const milestones = [
  { id: "guest", name: "On the guest list", metric: "events", goal: 3, unit: "check-ins", reward: 3 },
  { id: "regular", name: "Lounge regular", metric: "xp", goal: 100, unit: "XP", reward: 2 },
  { id: "neighbor", name: "Good company", metric: "rep", goal: 5, unit: "rep", reward: 3 },
  { id: "puzzler", name: "Locksmith", metric: "puzzles", goal: 3, unit: "solves", reward: 3 },
  { id: "quiz", name: "Quiz night", metric: "trivia", goal: 5, unit: "points", reward: 3 },
  { id: "table", name: "Across the table", metric: "boards", goal: 3, unit: "wins", reward: 2 },
  { id: "dj", name: "Crate digger", metric: "favorites", goal: 10, unit: "favorites", reward: 2 }
];
const titles = [
  { id: "night_owl", name: "Night Owl", price: 2 },
  { id: "resident", name: "Resident Selector", price: 5 },
  { id: "headliner", name: "Headliner", price: 8 }
];

function create_journal(db) {
  const { stmt, transaction } = queries(db);
  const balance = (g, u) =>
    stmt("SELECT COALESCE(SUM(amount),0) n FROM stamp_ledger WHERE guild=? AND user=?").get(g, u).n;
  const credit = (g, u, ref, n, now) =>
    stmt("INSERT INTO stamp_ledger VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING").run(g, u, ref, n, now).changes;
  function pages(g, u, now) {
    const week = week_number(now);
    const row = stmt(`SELECT COALESCE((SELECT xp FROM member_stats WHERE guild_id=?1 AND user_id=?2),0) xp,
      COALESCE((SELECT reputation FROM member_stats WHERE guild_id=?1 AND user_id=?2),0) rep,
      COALESCE((SELECT wins FROM challenge_cards WHERE guild=?1 AND user=?2),0) puzzles,
      COALESCE((SELECT points FROM trivia_scores WHERE guild=?1 AND user=?2),0) trivia,
      COALESCE((SELECT SUM(wins) FROM board_scores WHERE guild=?1 AND user=?2),0) boards,
      (SELECT COUNT(*) FROM event_checkins c JOIN events e ON c.event=e.id WHERE e.guild=?1 AND c.user=?2) events,
      (SELECT COUNT(*) FROM favorites WHERE guild=?1 AND user=?2) favorites`).get({ "?1": g, "?2": u });
    const entries = stmt(
      "SELECT reference,created FROM stamp_ledger WHERE guild=? AND user=? AND reference LIKE 'award:%'"
    ).all(g, u);
    const awarded = new Map(entries.map(r => [r.reference, r.created]));
    const cards = milestones.map(m => ({ ...m, value: row[m.metric], awarded: awarded.get(`award:${m.id}`) ?? null }));
    const goal =
      stmt("SELECT goal FROM quest_weeks WHERE guild=? AND week=?").get(g, week)?.goal ??
      stmt("SELECT quest_target FROM guild_settings WHERE guild_id=?").get(g)?.quest_target ??
      0;
    const count = stmt("SELECT COUNT(*) n FROM quest_contributors WHERE guild=? AND week=?").get(g, week).n;
    const joined = !!stmt("SELECT 1 FROM quest_contributors WHERE guild=? AND week=? AND user=?").get(g, week, u);
    const claimed = !!stmt("SELECT 1 FROM stamp_ledger WHERE guild=? AND user=? AND reference=?").get(
      g,
      u,
      `week:${week}`
    );
    return { cards, goal, count, joined, claimed, week, resets: ((week + 1) * 7 - 3) * day, balance: balance(g, u) };
  }
  function contribution(g, u, now) {
    const week = week_number(now);
    stmt(
      `INSERT OR IGNORE INTO quest_weeks SELECT guild_id,?,quest_target FROM guild_settings WHERE guild_id=? AND quest_target>0`
    ).run(week, g);
    stmt(`INSERT OR IGNORE INTO quest_contributors SELECT guild,week,? FROM quest_weeks WHERE guild=? AND week=?`).run(
      u,
      g,
      week
    );
  }
  function select_title(g, u, id) {
    stmt("INSERT INTO profile_titles VALUES(?,?,?) ON CONFLICT(guild,user) DO UPDATE SET title=excluded.title").run(
      g,
      u,
      id
    );
  }
  return {
    journal: (g, u, now = Date.now()) => pages(g, u, now),
    contribution,
    claim_stamps: (g, u, now = Date.now()) =>
      transaction(() => {
        const page = pages(g, u, now);
        let earned = 0;
        for (const m of page.cards)
          if (m.value >= m.goal && m.awarded == null) earned += m.reward * credit(g, u, `award:${m.id}`, m.reward, now);
        if (page.joined && page.goal && page.count >= page.goal)
          earned += 3 * credit(g, u, `week:${page.week}`, 3, now);
        return earned;
      }),
    stamp_history: (g, u) =>
      stmt(
        "SELECT reference,amount,created FROM stamp_ledger WHERE guild=? AND user=? ORDER BY created DESC,rowid DESC LIMIT 8"
      ).all(g, u),
    owned_titles: (g, u) =>
      stmt("SELECT substr(reference,7) id FROM stamp_ledger WHERE guild=? AND user=? AND reference LIKE 'title:%'")
        .all(g, u)
        .map(r => r.id),
    profile_title: (g, u) => {
      const selected = stmt("SELECT title FROM profile_titles WHERE guild=? AND user=?").get(g, u)?.title;
      return titles.find(title => title.id === selected)?.name;
    },
    equip_title: (g, u, id, now = Date.now()) =>
      transaction(() => {
        if (id === "off") {
          stmt("DELETE FROM profile_titles WHERE guild=? AND user=?").run(g, u);
          return true;
        }
        const item = titles.find(t => t.id === id);
        if (!item) return false;
        if (!stmt("SELECT 1 FROM stamp_ledger WHERE guild=? AND user=? AND reference=?").get(g, u, `title:${id}`)) {
          if (balance(g, u) < item.price) return false;
          credit(g, u, `title:${id}`, -item.price, now);
        }
        select_title(g, u, id);
        return true;
      }),
    score_board: (g, u, kind) =>
      stmt(`INSERT INTO board_scores VALUES(?,?,?,1) ON CONFLICT(guild,user,kind) DO UPDATE SET wins=wins+1`).run(
        g,
        u,
        kind
      ),
    prune_quests: now =>
      transaction(() => {
        stmt("DELETE FROM quest_contributors WHERE week<?").run(week_number(now));
        stmt("DELETE FROM quest_weeks WHERE week<?").run(week_number(now));
      })
  };
}

module.exports = { create_journal, titles, week_number };
