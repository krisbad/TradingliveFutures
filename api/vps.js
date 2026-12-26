// Shows the last report the VPS wrote (lib/vpscheck.js, Redis vs:last). Only on the old Vercel copy and only on its *.vercel.app address, which Vercel itself keeps behind the owner's login.
// On empiremainafx.co.ke and on the VPS it doesn't exist (404). Reads one key, changes nothing, takes no parameters.
module.exports = async (req, res) => {
  if (!process.env.VERCEL || !/^[a-z0-9-]+\.vercel\.app$/.test(String(req.headers.host || '').toLowerCase()) || req.method !== 'GET') return res.status(404).json({ error: 'Not found' });
  res.setHeader('Cache-Control', 'private, no-store');
  try { const [v] = await require('./auth.js').redis([['GET', 'vs:last']]); return res.status(200).json(v ? JSON.parse(v) : { empty: 'the VPS has not written a report yet' }); }
  catch (e) { return res.status(500).json({ error: 'storage can not be read' }); }
};
