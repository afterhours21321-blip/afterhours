const { randomInt } = require("node:crypto");
const { queries } = require("./sql");

const day_ms = 86400000;
const daily_reward = 25;
const weekly_reward = 75;
const max_guesses = 6;
const valid_guess = guess => /^[1-6]{3}$/.test(guess) && new Set(guess).size === 3;

function combination() {
  const digits = [..."123456"];
  return Array.from({ length: 3 }, () => digits.splice(randomInt(digits.length), 1)[0]).join("");
}

function feedback(code, guess) {
  const exact = [...guess].filter((digit, i) => digit === code[i]).length;
  return { exact, misplaced: [...guess].filter(digit => code.includes(digit)).length - exact };
}

function create_challenge_store(db,contribution) {
  const { stmt, transaction } = queries(db);
  function challenge(g, u, guess, now = Date.now()) {
    const day = Math.floor(now / day_ms),
      week = Math.floor((day + 3) / 7);
    const row = stmt("SELECT * FROM challenge_cards WHERE guild=? AND user=?").get(g, u);
    const guesses = row?.day === day ? JSON.parse(row.guesses) : [];
    let weekly = row?.week === week ? row.weekly : 0,
      wins = row?.wins ?? 0;
    let solved = row?.day === day && Boolean(row.solved),
      reward = 0,
      status;
    const code = row?.day === day ? row.code : guess != null ? combination() : null;
    if (guess != null) {
      if (row?.day > day || solved || guesses.length === max_guesses) status = "closed";
      else if (!valid_guess(guess)) status = "invalid";
      else if (guesses.includes(guess)) status = "duplicate";
      else {
        guesses.push(guess);
        solved = code === guess;
        if (solved) {
          contribution(g,u,now);
          weekly++;
          wins++;
          reward = daily_reward + (weekly === 3 ? weekly_reward : 0);
          stmt(`INSERT INTO member_stats(guild_id,user_id,xp) VALUES(?,?,?) ON CONFLICT(guild_id,user_id)
            DO UPDATE SET xp=xp+excluded.xp`).run(g, u, reward);
        }
        stmt(`INSERT INTO challenge_cards(guild,user,day,guesses,solved,week,weekly,wins,code) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(guild,user) DO UPDATE SET
          day=excluded.day,guesses=excluded.guesses,solved=excluded.solved,week=excluded.week,weekly=excluded.weekly,wins=excluded.wins,code=excluded.code`).run(
          g,
          u,
          day,
          JSON.stringify(guesses),
          Number(solved),
          week,
          weekly,
          wins,
          code
        );
      }
    }
    return {
      guesses: guesses.map(value => ({ value, ...feedback(code, value) })),
      solved,
      reward,
      status,
      weekly,
      wins,
      reveal: guesses.length === max_guesses || solved ? code : null,
      resets: (day + 1) * day_ms
    };
  }
  return {
    daily_challenge: (g, u, guess, now) =>
      guess == null ? challenge(g, u, null, now) : transaction(() => challenge(g, u, guess, now))
  };
}

module.exports = { create_challenge_store, feedback, max_guesses, weekly_reward, daily_reward };
