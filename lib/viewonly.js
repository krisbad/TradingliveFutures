// Dec 23 (owner): a scan link OPENED IN A BROWSER only shows the report. It used to run a real scan with that link's own settings: it could
// send alerts and auto-trade by old rules, and it overwrote the saved live settings. Jobs (VPS job runner, cron-job.org, curl) are not browsers.
// The view gets dry=1, and like=live so settings missing from the link come from the real bot. test=1 and purge= work as before.
'use strict';
const isBrowser = (h) => {
  h = h || {};
  if (/cron-job\.org/i.test(String(h['user-agent'] || ''))) return false;
  return h['sec-fetch-mode'] === 'navigate' || h['sec-fetch-dest'] === 'document' || /text\/html/i.test(String(h.accept || ''));
};
// Dec 23, second hole: a program that is not a browser (link preview, page fetcher) opened a scan link on the OLD VERCEL COPY, which shares Redis and Telegram.
// It ran a real scan with that link's settings: TIME STOP cards after 3 h, and liveq overwritten. So only the bot's own job runner may run a real scan:
// on Vercel every scan is a view, and server.js marks req.outside when the call did not come from its jobs. Env SCAN_OUTSIDE=1 = old way.
const notOurs = (req) => process.env.SCAN_OUTSIDE !== '1' && (!!process.env.VERCEL || req.outside === true);
function viewOnly(req) { // changes req.query in place; true = this is a forced view
  if (req.viewOnly) return true;
  const q = req.query;
  if (!q || !(notOurs(req) || isBrowser(req.headers)) || q.dry === '1' || q.test === '1' || q.purge !== undefined) return false;
  q.dry = '1'; if (q.like === undefined) q.like = 'live'; delete q.bg;
  return (req.viewOnly = true);
}
module.exports = { viewOnly, isBrowser };
