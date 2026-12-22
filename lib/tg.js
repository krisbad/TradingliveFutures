// Dec 22 (owner): Telegram sends that could not even CONNECT are tried again (after 1 s, then 3 s).
// Only connection-stage failures are repeated: nothing reached Telegram, so no message can arrive twice.
// A timeout while waiting for the reply is NOT repeated (the message may already have been delivered).
const NEVER_SENT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);
function notConnected(e) {
  const c = e && e.cause;
  if (!c) return false;
  if (NEVER_SENT.has(c.code)) return true;
  if (c.code !== 'ETIMEDOUT') return false;
  if (c.syscall === 'connect') return true;
  // Node tried several addresses and none connected (AggregateError from internalConnectMultiple)
  return c.name === 'AggregateError' && Array.isArray(c.errors) && c.errors.length > 0;
}
async function tgRetry(send, waits = [1000, 3000]) { // send: () => fetch(...), called again for each try
  for (let i = 0; ; i++) {
    try { return await send(); }
    catch (e) {
      if (i >= waits.length || !notConnected(e)) throw e;
      console.log(`[telegram] no connection, trying again (${i + 1}/${waits.length})`);
      await new Promise(r => setTimeout(r, waits[i]));
    }
  }
}
module.exports = { tgRetry, notConnected };
