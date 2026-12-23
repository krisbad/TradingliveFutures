// Dec 23 (owner): a scan link OPENED IN A BROWSER only shows the report. It used to run a real scan with that link's own settings: it could
// send alerts and auto-trade by old rules, and it overwrote the saved live settings. Jobs (VPS job runner, cron-job.org, curl) are not browsers.
// The view gets dry=1, and like=live so settings missing from the link come from the real bot. test=1 and purge= work as before.
'use strict';
const isBrowser = (h) => {
  h = h || {};
  if (/cron-job\.org/i.test(String(h['user-agent'] || ''))) return false;
  return h['sec-fetch-mode'] === 'navigate' || h['sec-fetch-dest'] === 'document' || /text\/html/i.test(String(h.accept || ''));
};
function viewOnly(req) { // changes req.query in place; true = this is a forced view
  if (req.viewOnly) return true;
  const q = req.query;
  if (!q || !isBrowser(req.headers) || q.dry === '1' || q.test === '1' || q.purge !== undefined) return false;
  q.dry = '1'; if (q.like === undefined) q.like = 'live'; delete q.bg;
  return (req.viewOnly = true);
}
module.exports = { viewOnly, isBrowser };
