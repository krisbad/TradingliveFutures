// REAL R (Dec 24, owner): 1R = the money the position size was made for. A stop moved past a 1h/4h CRT level (or a swing stop) sits further away than the size was
// made for, so a full stop costs more than 1R (1.28R on average on shorts) and TP1 pays the R of the OLD stop. Until Dec 24 the bot counted that stop as -1R.
// New records carry their own size distance (trade log: u, journal: u). Older ones are corrected here when they are read; what is saved is not changed.
'use strict';
const near = (a, b) => Math.abs(a - b) < 0.0015;
function fixLog(r, stopAtr, minStop) { // trade log record; f[1] = first stop in %, f[2] = ATR in %, both from the entry; sp = the final stop in %
  if (!r || r.u || !Array.isArray(r.f) || !(r.f[1] > 0) || !(r.sp > 0)) return r;
  const r0 = Math.min(r.f[1], r.sp), swing = (!r.k || r.k === 'SMA' || r.k === 'DI') && !(r.p || []).includes('sweep') && r.f[2] > 0 ? Math.max(stopAtr * r.f[2], minStop) : r0; // pattern and retest stops: the size follows the stop
  const u = swing < r0 * 0.999 ? swing : r0; if (u >= r.sp * 0.999) return Object.assign(r, { u: r.sp });
  const S = r.sp / u, T = r0 / u, same = near(r.rs, r.rh) && near(r.rh, r.rb), lost = !(r.rb > 0) || (same && !near(r.rs, 1)), k = lost ? S : T; // before TP1 everything is counted from the stop, after it from the targets
  const o = Object.assign(r, { u, rs: r.rs * k, rh: r.rh * k, rb: r.rb * k, sp: u, stp: r.sp }); if (Number.isFinite(r.x1)) o.x1 = r.x1 * k; if (Number.isFinite(r.x2)) o.x2 = lost ? r.x2 * k : T + (r.x2 - 1) * S; return o;
}
function net(t, fee = 0.14) { // journal record -> R after costs, null = still open
  const sd = Math.abs(t.entry - t.stop) / t.entry * 100; if (!(t.closed && Number.isFinite(t.r) && sd > 0)) return null;
  if (t.u > 0) return t.r - fee / t.u;
  const r0 = t.tp1 > 0 ? Math.abs(t.entry - t.tp1) / t.entry * 100 : sd; if (!(r0 > 0 && r0 < sd * 0.999)) return t.r - fee / sd;
  return (t.tp > 0 ? t.r : t.r * sd / r0) - fee / r0;
}
module.exports = { fixLog, net };
