const ballots = new WeakMap();

function electorate(queue) {
  const room = queue.voice.channel,
    states = room?.guild?.voiceStates?.cache;
  if (states)
    return new Set(
      [...states.values()]
        .filter(s => s.channelId === room.id && s.id !== room.client?.user?.id && !s.member?.user.bot)
        .map(s => s.id)
    );
  return new Set([...(room?.members.values() ?? [])].filter(m => !m.user.bot).map(m => m.user.id));
}

async function vote_skip(queue, user, t) {
  if (queue.songs.length < 2)
    return t("Add another track before starting a skip vote.", "Tambahkan lagu berikutnya sebelum memulai voting.");
  const people = electorate(queue);
  if (!people.has(user)) return t("Join the playing voice room to vote.", "Masuk ke kanal suara aktif untuk memilih.");
  const song = queue.songs[0];
  let ballot = ballots.get(queue);
  if (!ballot || ballot.song !== song) {
    ballot = { song, votes: new Set(), skipping: false };
    ballots.set(queue, ballot);
  }
  if (ballot.skipping)
    return t("This skip vote is already passing to the next track.", "Voting ini sedang memindahkan lagu.");
  for (const voter of ballot.votes) if (!people.has(voter)) ballot.votes.delete(voter);
  ballot.votes.add(user);
  const needed = Math.floor(people.size / 2) + 1;
  if (ballot.votes.size < needed)
    return t(
      `Skip vote: **${ballot.votes.size}/${needed}** listeners needed.`,
      `Voting lewati lagu: **${ballot.votes.size}/${needed}** pendengar.`
    );
  ballot.skipping = true;
  try {
    await queue.skip();
  } catch (error) {
    ballot.skipping = false;
    throw error;
  }
  return t("Majority reached. Skipped to the next track.", "Mayoritas tercapai. Beralih ke lagu berikutnya.");
}

function reset_vote(queue) {
  ballots.delete(queue);
}
module.exports = { vote_skip, reset_vote };
