const clients = new WeakMap();

function first_delivery(client, id, now = Date.now()) {
  if (!client || !id) return true;
  let receipts = clients.get(client);
  if (!receipts) clients.set(client, (receipts = new Map()));
  for (const [key, until] of receipts) {
    if (until > now) break;
    receipts.delete(key);
  }
  if (receipts.has(id)) return false;
  if (receipts.size >= 20000) receipts.delete(receipts.keys().next().value);
  receipts.set(id, now + 60000);
  return true;
}

module.exports = { first_delivery };
