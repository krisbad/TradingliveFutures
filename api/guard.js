// GET /api/guard?key=CRON_SECRET  (or Authorization: Bearer CRON_SECRET)
// Runs the stop guard for every user who switched it on (see api/_guard.js). Point a 1-minute scheduler here for the
// fastest stop moves; without it the guard still runs after every scheduled scan and while the chart page is open.
const G = require('./_guard.js');
module.exports = async (req, res) => {
  const q = req.query || {}, secret = process.env.CRON_SECRET;
  if (!secret || !(req.headers.authorization === 'Bearer ' + secret || q.key === secret)) return res.status(401).json({ error: 'unauthorized' });
  try { return res.status(200).json(await G.runAll(45000)); } catch (e) { return res.status(500).json({ error: e.message }); }
};
