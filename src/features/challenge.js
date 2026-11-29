const { card, send_card, stamp } = require("../services/command_tools");
const { get_translator } = require("../services/i18n");
const { create_progress_bar } = require("../services/theme");
const { max_guesses, daily_reward, weekly_reward } = require("../services/daily_challenge");

function show_challenge(i, guess) {
  const t = get_translator(i);
  const r = i.client.store.daily_challenge(i.guildId, i.user.id, guess);
  const guidance = t(
    "Crack your three-digit code. Use three different digits from 1–6 in `/fun daily guess`. Exact means the right digit in the right spot; misplaced means the right digit elsewhere.",
    "Tebak kode tiga digitmu. Gunakan tiga angka berbeda dari 1–6 di `/fun daily guess`. Tepat berarti angka dan posisinya benar; salah posisi berarti angkanya ada di tempat lain."
  );
  const result = r.reward
    ? t(`Solved! **+${r.reward} XP**.`, `Berhasil! **+${r.reward} XP**.`)
    : r.reveal
      ? t(`Round complete. Your code: **${r.reveal}**.`, `Ronde selesai. Kodemu: **${r.reveal}**.`)
      : r.status === "invalid"
        ? t("Use three different digits from 1–6.", "Pilih tiga angka berbeda dari 1–6.")
        : r.status === "duplicate"
          ? t("Already tried; no attempt used.", "Sudah dicoba; kesempatan tidak terpakai.")
          : guidance;
  const embed = card(
    i,
    t("Daily arcade", "Arkade harian"),
    t("The combination lock", "Kunci kombinasi"),
    result,
    r.solved ? "mint" : "gold"
  ).addFields(
    {
      name: t(`Attempts · ${r.guesses.length}/${max_guesses}`, `Percobaan · ${r.guesses.length}/${max_guesses}`),
      value:
        r.guesses
          .map(
            a => `\`${a.value}\` · ${a.exact} ${t("exact", "tepat")} · ${a.misplaced} ${t("misplaced", "salah posisi")}`
          )
          .join("\n") || t(`Solve for ${daily_reward} XP.`, `Pecahkan untuk ${daily_reward} XP.`)
    },
    {
      name: t("Weekly quest · Solve on three days", "Misi mingguan · Pecahkan selama tiga hari"),
      value: `${create_progress_bar(r.weekly, 3, 6)}  ${Math.min(3, r.weekly)}/3 · ${weekly_reward} XP`
    },
    { name: t("Next lock", "Kode berikutnya"), value: stamp(r.resets), inline: true },
    { name: t("Lifetime solves", "Total terpecahkan"), value: String(r.wins), inline: true }
  );
  return send_card(i, embed, true);
}

module.exports = { show_challenge };
