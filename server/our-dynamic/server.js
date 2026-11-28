// Our Dynamic - self-hosted server for couples. Only extra file needed: webpush.js (bundled library).
// Everything lives in DATA_DIR: data.json (shared data), auth.json (passwords + sign-ins), photos/,
// vapid.json + subs.json (phone notification keys). Nothing leaves your server.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const webpush = require('./webpush.js');

const PORT = process.env.PORT || 8787;
const TZ = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const APPDIR = __dirname;
const DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DIR, { recursive: true });
const DATA = path.join(DIR, 'data.json');
const PHOTOS = path.join(DIR, 'photos');
const BACKUPS = 14;
if (!fs.existsSync(PHOTOS)) fs.mkdirSync(PHOTOS);

const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch (e) { return d; } };
const writeJSON = (f, v) => { const p = path.join(DIR, f); fs.writeFileSync(p + '.tmp', JSON.stringify(v)); fs.renameSync(p + '.tmp', p); };

let store = readJSON('data.json', { version: 0, state: null });
function persist() { writeJSON('data.json', store); }

// ---------- local time helpers (container has no tz database, so use Intl) ----------
function local(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false })
    .formatToParts(d).map(x => [x.type, x.value]));
  const hh = p.hour === '24' ? '00' : p.hour;
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${hh}:${p.minute}`, dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
const yesterday = () => local(new Date(Date.now() - 24 * 3600e3));
const uid = () => crypto.randomBytes(5).toString('hex');

// ---------- push notifications ----------
let vapid = readJSON('vapid.json', null);
if (!vapid) { vapid = webpush.generateVAPIDKeys(); writeJSON('vapid.json', vapid); }
webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:our-dynamic@example.com', vapid.publicKey, vapid.privateKey);
let subs = readJSON('subs.json', []); // [{role, sub}]

function notify(role, title, body) {
  const S = store.state;
  if (S && S.discreet) { title = S.discreetName || 'Daily Habits'; body = 'You have a new update'; }
  const payload = JSON.stringify({ title, body });
  liveSend(role, title, body);
  subs.filter(s => s.role === role).forEach(s => {
    webpush.sendNotification(s.sub, payload, { TTL: 3600 }).catch(err => {
      if (err.statusCode === 404 || err.statusCode === 410) { subs = subs.filter(x => x.sub.endpoint !== s.sub.endpoint); writeJSON('subs.json', subs); }
      else console.log('push failed', err.statusCode || err.message, (s.sub.endpoint||'').slice(8,30), (err.body||'').slice(0,120));
    });
  });
}
// ---------- live alerts for the Android app ----------
// The Android app keeps one connection open to /api/events and shows each alert as a phone notification.
// Alerts from the last hour are kept, so a phone that was briefly offline gets what it missed.
const live = { dom: new Set(), sub: new Set() };
let recent = []; // [{id, role, ts, title, body}]
let lastId = Date.now();
function liveSend(role, title, body) {
  if (!live[role]) return;
  const id = lastId = Math.max(lastId + 1, Date.now());
  const ev = { id, role, ts: Date.now(), title, body };
  recent.push(ev); recent = recent.filter(e => e.ts > Date.now() - 3600e3).slice(-100);
  const msg = `id: ${id}\ndata: ${JSON.stringify({ title, body })}\n\n`;
  live[role].forEach(r => { try { r.write(msg); } catch (e) {} });
}
setInterval(() => { for (const role in live) live[role].forEach(r => { try { r.write(': ping\n\n'); } catch (e) {} }); }, 25e3);
function liveOpen(req, res, role, since) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 5000\n: connected\n\n');
  if (since > 0) recent.filter(e => e.role === role && e.id > since).forEach(e => res.write(`id: ${e.id}\ndata: ${JSON.stringify({ title: e.title, body: e.body })}\n\n`));
  live[role].add(res);
  const done = () => live[role].delete(res);
  req.on('close', done); res.on('error', done);
}
const nameOf = r => (store.state && store.state.people && store.state.people[r] && store.state.people[r].name) || (r === 'dom' ? 'Partner' : 'Partner');
const other = r => (r === 'dom' ? 'sub' : 'dom');

// Compare old vs new state after a phone saves, and tell the right person what changed
function diffNotify(oldS, newS, by) {
  if (!oldS || !newS) return;
  const ids = a => new Set((a || []).map(x => x.id));
  const oc = ids(oldS.chat); (newS.chat || []).filter(m => !oc.has(m.id)).forEach(m => notify(other(m.by), nameOf(m.by), m.text.slice(0, 120)));
  const op = ids(oldS.pending); (newS.pending || []).filter(p => !op.has(p.id)).forEach(p => notify('dom', 'Waiting for your OK', `${nameOf('sub')} finished: ${p.title}${p.photo ? ' (photo)' : ''}`));
  const opa = ids(oldS.punishActive); (newS.punishActive || []).filter(p => !opa.has(p.id)).forEach(p => notify('sub', 'Punishment assigned', `${p.title}${p.note ? ': ' + p.note : ''}`));
  const oq = ids(oldS.quick); (newS.quick || []).filter(q => !oq.has(q.id) && !q.hidden).forEach(q => notify('sub', 'New task from ' + nameOf('dom'), `${q.title} (${q.mins} min)`));
  const ol = ids(oldS.ledger); (newS.ledger || []).filter(e => !ol.has(e.id) && e.by === 'dom' && e.kind !== 'approve' && e.kind !== 'redeem' && e.kind !== 'spin').forEach(e => e.kind === 'praise' ? notify('sub', e.reason.split(' · ')[0], `+${e.delta}${e.reason.includes(' · ') ? ': ' + e.reason.split(' · ').slice(1).join(' · ') : ''}`) : notify('sub', e.delta >= 0 ? `+${e.delta} points` : `${e.delta} points`, e.reason));
  const om = new Map((oldS.picks || []).map(p => [p.id, p]));
  const PT = (newS.dailyPick && newS.dailyPick.title) || 'Daily Pick';
  (newS.picks || []).forEach(p => {
    const o = om.get(p.id);
    if (!o && p.status === 'options') notify('dom', PT, `${nameOf('sub')} asks: 1, 2 or 3?`);
    if (o && o.status === 'options' && p.status === 'picked') notify('sub', PT, `${nameOf('dom')} picked #${p.chosen}. You have ${newS.dailyPick.hours} hours to show it off.`);
    if (o && o.status !== 'sent' && p.status === 'sent') notify('dom', PT, `${nameOf('sub')} sent the photo for #${p.chosen}`);
    if (o && o.status === 'sent' && p.status === 'picked') notify('sub', PT, 'Sent back, try again before time runs out');
  });
  const og = new Map((oldS.plugs || []).map(p => [p.id, p]));
  const GT = (newS.plugCfg && newS.plugCfg.title) || 'Toy bonus';
  (newS.plugs || []).forEach(p => {
    const o = og.get(p.id);
    if (!o && p.status === 'options') notify('dom', GT, `${nameOf('sub')} asks: 1, 2 or 3? Blind pick one.`);
    if (!o && p.status === 'chosen') notify('dom', GT, `${nameOf('sub')} picked their own and sent a pic`);
    if (o && o.status === 'options' && p.status === 'chosen') notify('sub', GT, `${nameOf('dom')} picked #${p.chosen}. Send the in-place pic to start your timer.`);
    if (o && o.status === 'chosen' && p.status === 'wearing') notify('dom', GT, `${nameOf('sub')} sent the in-place pic. Timer started.`);
    if (o && o.status === 'wearing' && p.status === 'done') notify('dom', GT, `${nameOf('sub')} is done. Award the points.`);
  });
  const obm = new Map((oldS.bonusPics || []).map(b => [b.id, b])), BT = (newS.bonusCfg && newS.bonusCfg.title) || 'Bonus pic', BM = (newS.bonusCfg && newS.bonusCfg.maxPts) || 3;
(newS.bonusPics || []).forEach(b => { const o = obm.get(b.id);
if (!o && b.status === 'sent') notify('dom', '📸 ' + BT, `${nameOf('sub')} sent you a pic to rate${b.caption ? ': “' + b.caption.slice(0, 80) + '”' : ''}`);
if (o && o.status !== 'rated' && b.status === 'rated') notify('sub', `📸 ${nameOf('dom')} rated your pic ${b.pts}/${BM}`, b.comment ? `“${b.comment.slice(0, 140)}” (+${b.pts})` : `+${b.pts} point${b.pts === 1 ? '' : 's'}`); });
// ritual photos (like proof the bed is made)
const orit = new Map((oldS.rituals || []).map(r => [r.id, r]));
(newS.rituals || []).forEach(r => { const o = orit.get(r.id) || {}; Object.entries(r.pics || {}).forEach(([k, m]) => { const om0 = (o.pics || {})[k] || {}; Object.entries(m || {}).forEach(([iid, ph]) => { if (ph && om0[iid] !== ph) { const it = (r.items || []).find(i => i.id === iid); const who = by === 'dom' ? 'dom' : 'sub'; notify(other(who), `📷 ${nameOf(who)} sent a photo`, `${r.name}: ${it ? it.text : 'photo'}`); } }); }); });
  (newS.ledger || []).filter(e => !ol.has(e.id) && e.kind === 'approve' && e.ref !== 'bonusPic' && !/: rated \d+\/\d+$/.test(e.reason || '') && !(e.reason || '').startsWith('Forgiven: ')).forEach(e => notify('sub', 'Approved ❤', `${e.reason} (+${e.delta})`));
  try { extrasNotify(oldS, newS, by, ol); } catch (e) { console.log('extras notify error', e.message); }
try { v06Notify(oldS, newS, by, ol); } catch (e) { console.log('v06 notify error', e.message); }
try { const ohm = new Map((oldS.habits || []).map(h => [h.id, h])), today = local().date;
  (newS.habits || []).forEach(h => { if (h.mode !== 'assign') return; const o = ohm.get(h.id), oa = (o && o.assigned) || {};
    Object.keys(h.assigned || {}).filter(k => !oa[k] && k >= today).forEach(k => notify('sub', `${h.emoji || '📌'} ${h.title}`, `${nameOf('dom')} assigned this for ${k === today ? 'today' : 'tomorrow'}`)); });
} catch (e) { console.log('assign notify error', e.message); }
}

// ---------- v0.4 extras: who gets told what ----------
const byId = a => new Map((a || []).map(x => [x.id, x]));
const LIGHT = { green: '🟢 Green', yellow: '🟡 Yellow', red: '🔴 Red' };
const whenFmt = ts => new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(ts));
const lifetime = S => (S.ledger || []).reduce((a, e) => a + (e.delta > 0 ? e.delta : (/^Undone:/.test(e.reason || '') || e.kind === 'ritual') ? e.delta : 0), 0);
const levelAt = (S, p) => { let c = null; (S.levels || []).slice().sort((a, b) => a.pts - b.pts).forEach(l => { if (p >= l.pts) c = l; }); return c; };
function extrasNotify(oldS, newS, by, ol) {
  const D = nameOf('dom'), U = nameOf('sub');
  // rules
  const or = byId(oldS.rules), added = [], accepted = [];
  (newS.rules || []).forEach(r => { const o = or.get(r.id); if (!r.ack && (!o || o.text !== r.text)) added.push(r); else if (o && !o.ack && r.ack) accepted.push(r); });
  if (added.length) notify('sub', added.length > 1 ? `${added.length} new rules from ${D}` : `New rule from ${D}`, added.map(r => r.text).join(' · ').slice(0, 140));
  if (accepted.length) notify('dom', 'Rule accepted ❤', `${U} accepted ${accepted.length > 1 ? accepted.length + ' rules' : '“' + accepted[0].text.slice(0, 100) + '”'}`);
  // earn it back
  const oe = byId(oldS.earnbacks);
  (newS.earnbacks || []).forEach(e => { const o = oe.get(e.id);
    if (!o && e.status === 'open') notify('sub', 'Earn it back', `${e.task} (+${e.pts})`);
    else if (o && o.status === 'open' && e.status === 'sent') notify('dom', 'Earn it back: done', `${U} finished: ${e.task}${e.note ? ' · ' + e.note : ''}`);
    else if (o && o.status === 'sent' && e.status === 'open') notify('sub', 'Not yet', `${D} wants more on: ${e.task}`); });
  // wishlist
  const ow = byId(oldS.wishes);
  (newS.wishes || []).forEach(w => { const o = ow.get(w.id);
    if (!o) notify('dom', '💡 Wishlist', `${U} would like: ${w.title}`);
    else if (o.status === 'asked' && w.status === 'added') notify('sub', '💡 Added to rewards', `${w.title} · ${w.cost} points`);
    else if (o.status === 'asked' && w.status === 'declined') notify('sub', '💡 Wishlist', `Not this time: ${w.title}`); });
  // mystery box
  const os = byId(oldS.spins);
  (newS.spins || []).filter(x => !os.has(x.id)).forEach(x => notify('dom', '🎁 ' + ((newS.mystery && newS.mystery.title) || 'Mystery Box'), `${U} won: ${x.prize}`));
  // check-in light
  const oc = byId(oldS.checkins);
  (newS.checkins || []).filter(c => !oc.has(c.id)).forEach(c => notify('dom', `${U} checked in`, `${LIGHT[c.color] || c.color}${c.note ? ': ' + c.note : ''}`));
  // aftercare
  const oa = byId(oldS.aftercare);
  (newS.aftercare || []).forEach(a => { const o = oa.get(a.id);
    if (!o) notify('dom', `🫂 ${U} needs you`, a.note || 'Aftercare and cuddles');
    else if (o.status === 'asked' && a.status === 'coming') notify('sub', '🫂 On my way ❤', `${D} is coming`); });
  // pause / resume
  if (!oldS.pause && newS.pause && newS.pause.safeword) notify(other(newS.pause.by), '🛑 Safeword', `${nameOf(newS.pause.by)} called the safeword${newS.pause.note ? ': ' + newS.pause.note : ''}. Stop and check in. Everything is paused.`);
  else if (!oldS.pause && newS.pause) notify(other(newS.pause.by), '⏸ Paused', `${nameOf(newS.pause.by)} paused everything${newS.pause.note ? ': ' + newS.pause.note : ''}. No timers or penalties until it's resumed.`);
  if (oldS.pause && !newS.pause) notify(other(by === 'dom' ? 'dom' : 'sub'), '▶ Resumed', `${nameOf(by === 'dom' ? 'dom' : 'sub')} resumed. Timers got the paused time back.`);
  // tease countdowns
  const ot = byId(oldS.teases);
  (newS.teases || []).filter(t => !ot.has(t.id)).forEach(t => notify('sub', '😈 ' + t.label, `Countdown to ${whenFmt(t.at)}`));
  // report card note
  Object.entries(newS.reports || {}).forEach(([k, r]) => { const o = (oldS.reports || {})[k]; if (r.note && (!o || o.note !== r.note)) notify('sub', '📋 Report card', `${D} left you a note: ${r.note.slice(0, 100)}`); });
  // redemptions and finished rituals
  (newS.ledger || []).filter(e => !ol.has(e.id) && e.by === 'sub').forEach(e => {
    if (e.kind === 'redeem' || /^Redeemed/.test(e.reason || '')) notify('dom', '🎉 Reward redeemed', e.reason.replace(/^Redeemed: /, ''));
    if (e.kind === 'ritual' && e.delta > 0) notify('dom', '✓ ' + e.reason, `${U} finished it (+${e.delta})`); });
  v05Notify(oldS, newS, by, D, U);
  // level up
  const a = levelAt(newS, lifetime(oldS)), b = levelAt(newS, lifetime(newS));
  if (a && b && b.pts > a.pts) { notify('sub', `New level ${b.emoji || ''}`, `You're now ${b.name}!`); notify('dom', 'Level up', `${U} reached ${b.name} ${b.emoji || ''}`); }
}

// ---------- v0.5 notifications ----------
const FEAT = { rituals: 'Rituals', streaks: 'Streaks', timed: 'Timed challenges', hidden: 'Hidden tasks', mantra: 'Daily mantra', journal: 'Journal', dailyPick: 'Daily pick', bonusPics: 'Bonus pics', plug: 'Toy bonus', showMe: '"Show me" requests', levels: 'Levels', mystery: 'Mystery Box', wishlist: 'Wishlist', praise: 'Praise button', goal: 'Monthly goal', rewardJar: 'Reward jar', punishments: 'Punishments', earnback: 'Earn it back', restrictions: 'Restrictions', punishJar: 'Punishment jar', forgive: 'Forgive a miss', permissions: 'Permission requests', proposals: 'Proposals', extensions: 'More time & skips', checkin: 'Check-in light', aftercare: 'Aftercare', teases: 'Tease countdowns', letters: 'Letters', mood: 'Mood trend', rules: 'Rules', contract: 'Contract', kinks: 'Kink match', scenes: 'Scene log', notes: 'Notes lists', report: 'Weekly report card', ideasBank: 'Task ideas' };
function v05Notify(oldS, newS, by, D, U) {
  const who = by === 'dom' ? 'dom' : 'sub', them = other(who);
  // Build our app votes
  const of = oldS.features || {}, yes = [], turnedOn = [];
  if (oldS.features) Object.entries(newS.features || {}).forEach(([k, f]) => { const o = of[k] || {};
    if (f[who] === true && o[who] !== true) { if (f[them] === true) turnedOn.push(FEAT[k] || k); else if (f[them] == null) yes.push(FEAT[k] || k); } });
  if (yes.length) notify(them, '🗳 Vote in Build our app', `${nameOf(who)} said Yes to ${yes.slice(0, 4).join(', ')}${yes.length > 4 ? '…' : ''}. Your turn!`);
  if (turnedOn.length) notify(them, '✅ Now on', `${turnedOn.join(', ')} ${turnedOn.length > 1 ? 'are' : 'is'} on. You both said Yes.`);
  // App ideas
  const oi = byId(oldS.ideas); (newS.ideas || []).filter(i => !oi.has(i.id)).forEach(i => notify(other(i.by), '💡 New app idea', `${nameOf(i.by)}: ${i.text.slice(0, 100)}`));
  // permissions
  const op = byId(oldS.perms); (newS.perms || []).forEach(p => { const o = op.get(p.id);
    if (!o) notify('dom', '🙋 Permission?', `${U}: ${p.text}`);
    else if (o.status === 'asked' && p.status !== 'asked') notify('sub', p.status === 'yes' ? '✅ Yes' : '❌ No', `${p.text}${p.reply ? ' · ' + p.reply : ''}`); });
  // proposals
  const opr = byId(oldS.proposals); (newS.proposals || []).forEach(p => { const o = opr.get(p.id);
    if (!o) notify('dom', '💭 Proposal', `${U} proposes: ${p.title}`);
    else if (o.status === 'asked' && p.status !== 'asked') notify('sub', p.status === 'yes' ? '✅ Approved' : '❌ Declined', p.title); });
  // more time / skips
  const oq = byId(oldS.quick); (newS.quick || []).forEach(q => { const o = oq.get(q.id) || {};
    if (q.ext && q.ext.status === 'asked' && !(o.ext && o.ext.status === 'asked')) notify('dom', '⏱ More time?', `${U} asks +${q.ext.mins} min on ${q.title}`);
    if (q.ext && o.ext && o.ext.status === 'asked' && q.ext.status !== 'asked') notify('sub', q.ext.status === 'yes' ? `⏱ +${q.ext.mins} minutes` : '⏱ No extra time', q.title);
    if (o.id && o.hidden && !q.hidden) {} });
  const oh = byId(oldS.habits); (newS.habits || []).forEach(h => { const o = (oh.get(h.id) || {}).skip || {};
    Object.entries(h.skip || {}).forEach(([k, v]) => { if (v === 'asked' && o[k] !== 'asked') notify('dom', '⏭ Skip?', `${U} asks to skip ${h.title}`); if (o[k] === 'asked' && v !== 'asked') notify('sub', v === 'yes' ? '⏭ Skip approved' : '⏭ Skip denied', h.title); }); });
  // gifts
  const og = byId(oldS.gifts); (newS.gifts || []).forEach(g => { const o = og.get(g.id);
    if (!o && by === 'dom') notify('sub', '🎁 A gift from ' + D, g.title);
    if (!o && by !== 'dom') notify('dom', '🏆 Goal claimed', `${U} claimed: ${g.title}`);
    if (o && !o.used && g.used) notify('dom', '🎁 Gift used', `${U} is using: ${g.title}`); });
  // show me
  const os = byId(oldS.showme); (newS.showme || []).forEach(x => { const o = os.get(x.id);
    if (!o && x.status === 'open') notify('sub', '📸 Show me', `${x.text} · ${x.mins} min`);
    if (o && o.status === 'open' && x.status === 'sent') notify('dom', '📸 The pic is in', x.text);
    if (o && o.status === 'sent' && x.status === 'approved' && !x.pts) notify('sub', '📸 Approved ❤', x.text);
    if (o && o.status === 'sent' && x.status === 'open') notify('sub', '📸 Try again', x.text); });
  // restrictions
  const orr = byId(oldS.restrictions); (newS.restrictions || []).forEach(r => { const o = orr.get(r.id), C = r.conds || [];
    if (!o) { const bits = [];
      if (r.until) bits.push('until ' + whenFmt(r.until));
      if (C.length) bits.push(C.length + (C.length === 1 ? ' condition' : ' conditions'));
      if (r.needOk) bits.push('needs ' + D + "'s OK");
      if (r.deadline && r.backup) bits.push('done by ' + whenFmt(r.deadline) + ' or: ' + r.backup.title);
      notify('sub', '🚫 New restriction', r.text + (bits.length ? ' · ' + bits.join(' · ') : '')); return; }
    const oc = byId(o.conds);
    C.forEach(c => { const p = oc.get(c.id) || {};
      if (c.done && !p.done && by !== 'dom') notify('dom', '✅ Condition done', U + ': ' + c.text + (c.photo ? ' (photo sent)' : '') + ' · ' + r.text);
      if (!c.done && p.done && by === 'dom') notify('sub', '↩ Sent back', c.text + ' · ' + r.text); });
    const ob = o.backup || {}, nb = r.backup || {};
    if (nb.applied && !ob.applied && by === 'dom') notify('sub', '⚠ Backup punishment', nb.title + ' · late on: ' + r.text);
    if (nb.skipped && !ob.skipped) notify('sub', '🚫 Late, but let go', D + ' let it go this time: ' + r.text);
    if (!o.ended && r.ended) { notify('sub', by === 'dom' ? '🚫 Restriction lifted' : '🚫 Restriction over', r.text); if (by !== 'dom') notify('dom', '🚫 Restriction over', U + ' met every condition: ' + r.text); } });
  // letters
  const ol2 = byId(oldS.letters); (newS.letters || []).filter(l => !ol2.has(l.id)).forEach(l => notify(other(l.by), '💌 A letter from ' + nameOf(l.by), 'Tap to read it'));
  // journal
  const oj = byId(oldS.journal); (newS.journal || []).forEach(j => { const o = oj.get(j.id);
    if (!o) notify('dom', '📓 ' + U + ' wrote in their journal', j.prompt);
    const oc = new Set(((o && o.comments) || []).map(c => c.id)); (j.comments || []).filter(c => !oc.has(c.id)).forEach(c => notify(other(c.by), '📓 Journal comment', `${nameOf(c.by)}: ${c.text.slice(0, 100)}`)); });
  // contract
  const c0 = oldS.contract || {}, c1 = newS.contract || {};
  if (c1.text && c1.version !== c0.version) notify('sub', '📜 Contract updated', `Version ${c1.version} is ready to sign`);
  ['dom', 'sub'].forEach(r => { if (c1.signed && c1.signed[r] && !(c0.signed && c0.signed[r])) notify(other(r), '📜 Contract signed', `${nameOf(r)} signed version ${c1.version}`); });
  // kink match: new mutual matches
  const mm = S => { const a = (S.kinkAns || {}).dom || {}, b = (S.kinkAns || {}).sub || {}; return new Set((S.kinkList || []).filter(k => a[k.id] && b[k.id] && a[k.id] !== 'no' && b[k.id] !== 'no').map(k => k.id)); };
  const m0 = mm(oldS), m1 = mm(newS), fresh = (newS.kinkList || []).filter(k => m1.has(k.id) && !m0.has(k.id));
  if (fresh.length) notify(them, '🔥 New kink match', fresh.map(k => k.text).slice(0, 3).join(', '));
  // scenes
  const osc = byId(oldS.scenes); (newS.scenes || []).forEach(x => { const o = osc.get(x.id);
    if (!o) notify(other(x.by), '🎬 Scene planned', `${x.title} · ${x.date}`);
    else ['dom', 'sub'].forEach(r => { if ((x.rating || {})[r] && !((o.rating || {})[r])) notify(other(r), '🎬 Scene rated', `${nameOf(r)} gave ${x.title} ${'★'.repeat(x.rating[r])}`); }); });
  // monthly goal
  if (newS.goal && (!oldS.goal || oldS.goal.month !== newS.goal.month || oldS.goal.reward !== newS.goal.reward || oldS.goal.pts !== newS.goal.pts)) notify('sub', '🏆 Monthly goal', `${newS.goal.pts} points this month = ${newS.goal.reward}`);
  // mantra
  Object.keys(newS.mantraLog || {}).forEach(k => { if (!(oldS.mantraLog || {})[k]) notify('dom', '✨ Mantra said', `${U} said today's mantra`); });
}

// ---------- v0.6: more "let the other person know" alerts ----------
function v06Notify(oldS, newS, by, ol) {
const U = nameOf('sub'), D = nameOf('dom'), who = by === 'dom' ? 'dom' : 'sub', them = other(who), W = nameOf(who);
const pts = n => `${n > 0 ? '+' : ''}${n} point${Math.abs(n) === 1 ? '' : 's'}`;
const EB = ' (early bonus)';
const fresh = e => !ol.has(e.id);
// finished habits, and points changed by the following partner
(newS.ledger || []).filter(e => fresh(e) && e.by === 'sub' && (!e.kind || e.kind === 'deduct')).forEach(e => {
const r = e.reason || '';
if (r.startsWith('Completed: ')) { const t = r.slice(11), eb = t.endsWith(EB); notify('dom', `✓ ${U} finished ${eb ? t.slice(0, -EB.length) : t}`, pts(e.delta) + (eb ? ' · early bonus' : '')); }
else if (!r.startsWith('Undone:') && !r.startsWith('Timed challenge') && !r.includes('asked 1, 2 or 3') && !r.includes(': her pi') && !r.includes(': own pick')) notify('dom', `${U} changed their points`, `${r} (${pts(e.delta)})`);
});
// timed challenges finished
const oq = byId(oldS.quick);
(newS.quick || []).forEach(q => { const o = oq.get(q.id); if (!o || o.done || !q.done) return;
const e = (newS.ledger || []).find(x => fresh(x) && (x.reason || '').startsWith('Timed challenge') && (x.reason || '').endsWith(q.title));
const late = q.late || (q.doneAt || Date.now()) > q.ts + q.mins * 60e3;
notify(them, `⏱ ${W} finished: ${q.title}`, `${late ? 'Late' : 'On time'}${e ? ' · ' + pts(e.delta) : ''}`); });
// new habits, rituals and rewards (skip ones that already got a "proposal approved" or "added to rewards" alert)
const op = byId(oldS.proposals), owi = byId(oldS.wishes), told = new Set();
(newS.proposals || []).forEach(p => { if (p.status === 'yes' && (op.get(p.id) || {}).status !== 'yes') told.add(p.title); });
(newS.wishes || []).forEach(w => { if (w.status === 'added' && (owi.get(w.id) || {}).status !== 'added') told.add(w.title); });
const added = (key, label, nk, extra) => { if (!Array.isArray(oldS[key])) return; const o = byId(oldS[key]);
(newS[key] || []).filter(x => !o.has(x.id) && !told.has(x[nk])).forEach(x => notify(them, `${label} from ${W}`, `${x[nk]}${extra(x)}`)); };
added('habits', '📋 New habit', 'title', x => x.points ? ` · ${pts(x.points)}` : '');
added('rituals', '📋 New ritual', 'name', x => (x.items || []).length ? `: ${x.items.map(i => i.text).join(', ').slice(0, 100)}` : '');
added('rewards', '🎁 New reward', 'title', x => ` · ${x.cost} points`);
// punishments finished or cancelled
const opa = byId(oldS.punishActive), npa = byId(newS.punishActive);
(newS.punishActive || []).forEach(p => { const o = opa.get(p.id); if (o && !o.done && p.done) notify(them, `✓ ${W} finished a punishment`, p.title); });
if (who === 'dom') (oldS.punishActive || []).forEach(p => { if (!npa.has(p.id) && !p.done) notify('sub', '🙏 Punishment cancelled', p.title); });
// forgiven misses
const oh = byId(oldS.habits);
(newS.habits || []).forEach(h => { const o = oh.get(h.id); if (!o) return; const fo = o.forgiven || {};
Object.keys(h.forgiven || {}).filter(k => h.forgiven[k] && !fo[k]).forEach(k => {
const e = (newS.ledger || []).find(x => fresh(x) && x.reason === `Forgiven: ${h.title} (${k})`);
notify('sub', `🙏 ${D} forgave a miss`, `${h.title} on ${k}${e && e.delta ? ' · ' + pts(e.delta) : ''}`); }); });
// earn-backs taken off
const oe = byId(oldS.earnbacks);
(newS.earnbacks || []).forEach(e => { const o = oe.get(e.id); if (o && o.status !== 'cancelled' && e.status === 'cancelled') notify('sub', 'Earn it back cancelled', e.task); });
// letters opened
const olt = byId(oldS.letters);
(newS.letters || []).forEach(l => { const o = olt.get(l.id); if (o && !o.read && l.read) notify(l.by, `💌 ${nameOf(other(l.by))} read your letter`, 'Opened just now ❤'); });
// notes lists (Kinks, Limits, Fantasies...)
const onl = byId(oldS.notes);
(newS.notes || []).forEach(n => { const o = onl.get(n.id); if (!o) return; const oi = new Set((o.items || []).map(i => i.id));
const nw = (n.items || []).filter(i => !oi.has(i.id)); if (!nw.length) return; const b = nw[0].by === 'dom' ? 'dom' : nw[0].by === 'sub' ? 'sub' : who;
notify(other(b), `📝 ${n.name}: ${nameOf(b)} added`, nw.map(i => i.text).join(' · ').slice(0, 140)); });
// "show me" pic sent back after the time was up
const osm = byId(oldS.showme);
(newS.showme || []).forEach(x => { const o = osm.get(x.id); if (o && o.status === 'sent' && x.status === 'missed') notify('sub', '📸 Sent back', x.text); });
// daily pick approved when it gives no extra points (with points, the "Approved" alert already covers it)
const opk = byId(oldS.picks), DP = newS.dailyPick || {};
if (!DP.pts) (newS.picks || []).forEach(p => { const o = opk.get(p.id); if (o && o.status === 'sent' && p.status === 'approved') notify('sub', `${DP.title || 'Daily Pick'}: approved ❤`, `${D} approved your photo for #${p.chosen}`); });
}

// ---------- streaks (same rules as the app) ----------
const prevDay = k => { const d = new Date(k + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
// ---------- v1.1: when a habit is due (set days, only when assigned, or on a repeating schedule) ----------
const dayNum = k => Math.round(new Date(k + 'T12:00:00Z').getTime() / 864e5);
function cycPos(S, k) { const C = S.cycle || {}; if (!C.first) return null; const ev = C.every || 14; return (((dayNum(k) - dayNum(C.first)) % ev) + ev) % ev; }
function inCycle(S, k) { const C = S.cycle || {}, m = cycPos(S, k); if (m == null) return false; const ev = C.every || 14, len = C.len || 1; return m < len + (C.after || 0) || m >= ev - (C.before || 0); }
function isCycleDay(S, k) { const m = cycPos(S, k); return m != null && m < ((S.cycle || {}).len || 1); }
function isDue(S, h, k) {
  if (h.mode === 'assign') return !!(h.assigned && h.assigned[k]);
  if (h.mode === 'cycle') return inCycle(S, k);
  return (h.days || []).includes(new Date(k + 'T12:00:00Z').getUTCDay());
}
function dayDone(S, k) {
  if ((S.pausedDays || []).includes(k)) return null;
  const hs = (S.habits || []).filter(h => h.daily !== false && isDue(S, h, k) && (!h.created || k >= h.created) && !(h.skip && h.skip[k] === 'yes'));
  const rs = (S.rituals || []).filter(r => r.on !== false && (r.items || []).length && (!r.created || k >= r.created));
  if (!hs.length && !rs.length) return null;
  return hs.every(h => ((h.log || {})[k] || 0) >= h.target) && rs.every(r => { const l = (r.log || {})[k] || []; return r.items.every(i => l.includes(i.id)); });
}
function streakAt(S, k) {
  const first = [...(S.habits || []), ...(S.rituals || [])].map(x => x.created).filter(Boolean).sort()[0] || k;
  let n = 0; for (let i = 0; i < 800 && k >= first; i++) { const r = dayDone(S, k); if (r === false) break; if (r) n++; k = prevDay(k); }
  return { n, start: k };
}

// ---------- one-time setup for v0.4: starter rituals + Date Night Pick reward ----------
function upgrade() {
  const S = store.state; if (!S || S.m04) return;
  const t = local().date;
  S.rituals = S.rituals || [];
  S.rituals.push(
    { id: uid(), name: 'Morning', emoji: '☀️', items: [{ id: uid(), text: `Good morning message to ${nameOf('dom')}` }, { id: uid(), text: 'Photo check-in' }], pts: 2, remind: '08:30', on: true, created: t, log: {}, awarded: {} },
    { id: uid(), name: 'Night', emoji: '🌙', items: [{ id: uid(), text: `Goodnight message to ${nameOf('dom')}` }], pts: 1, remind: '21:30', on: true, created: t, log: {}, awarded: {} });
  S.rewards = S.rewards || [];
  S.rewards.push({ id: uid(), title: 'Date Night Pick', desc: `${nameOf('sub')} picks the next date night: where we go and what we do.`, cost: 150, redeemed: 0, ask: 'What do you pick for date night?' });
  S.m04 = true; store.version++; persist(); console.log('upgraded data to v0.4');
}
upgrade();
// v0.6: ritual items about proof/photos need a real photo
function upgrade06() { const S = store.state; if (!S || S.m06) return; (S.rituals || []).forEach(r => (r.items || []).forEach(i => { if (i.photo == null && /\b(proof|photo|pic|picture)\b/i.test(i.text || '')) i.photo = true; })); S.m06 = true; store.version++; persist(); console.log('upgraded data to v0.6 (photo ritual items)'); }
upgrade06();

// ---------- shared rules used by the server's own changes ----------
function approve(S, p, by) {
  const h = (S.habits || []).find(x => x.id === p.habitId);
  let pts = h ? (h.points || 0) : 0;
  if (h && p.bonus) pts += (h.bonusPts || 0);
  S.ledger.push({ id: uid(), ts: Date.now(), delta: pts, reason: `Approved: ${p.title}${p.bonus ? ' (early bonus)' : ''}`, by, kind: 'approve' });
  if (h) { h.awarded = h.awarded || {}; h.awarded[p.date] = pts; }
  S.pending = S.pending.filter(x => x.id !== p.id);
  S.photoLog = S.photoLog || [];
  if (p.photo) S.photoLog.push({ id: uid(), photo: p.photo, title: p.title, date: p.date, ts: p.ts, status: 'approved' });
}
// A restriction's backup punishment joins the assigned punishments.
function resBackupStart(S, r) { const b = r.backup;
  S.punishActive = S.punishActive || [];
  S.punishActive.push({ id: uid(), libId: b.libId || null, title: b.title, emoji: b.emoji || '', note: 'Late on: ' + r.text, assigned: Date.now(), done: false });
  b.applied = true; b.appliedAt = Date.now(); b.asked = false; }
function serverChange(fn) {
  if (!store.state) return;
  const before = JSON.stringify(store.state);
  fn(store.state);
  if (JSON.stringify(store.state) !== before) { store.version++; persist(); }
}

let lastTick = '';
function tick() {
  const now = local(); const key = now.date + ' ' + now.time;
  if (key === lastTick || !store.state) return; lastTick = key;
  const S = store.state;
  const paused = !!S.pause;
  if (paused) serverChange(S => { S.pausedDays = S.pausedDays || []; if (!S.pausedDays.includes(now.date)) S.pausedDays.push(now.date); if (S.pausedDays.length > 400) S.pausedDays.splice(0, S.pausedDays.length - 400); });
  // ritual reminders
  if (!paused) (S.rituals || []).forEach(r => {
    if (r.on === false || !r.remind || r.remind !== now.time || !(r.items || []).length) return;
    const l = (r.log || {})[now.date] || [];
    if (!r.items.every(i => l.includes(i.id))) notify('sub', `${r.name} ritual ${r.emoji || ''}`, r.items.filter(i => !l.includes(i.id)).map(i => i.text).join(' · '));
  });
  // tease countdowns that just hit zero
  serverChange(S => { (S.teases || []).forEach(t => { if (!t.notified && Date.now() >= t.at) { t.notified = true; notify('sub', "😈 It's time", t.label); notify('dom', "😈 It's time", `${t.label}${t.secret ? ' · ' + t.secret : ''}`); } }); });
  // Sunday evening: report card
  if (now.dow === 0 && now.time === '19:00') { notify('sub', '📋 Weekly report card', 'Your report card for this week is ready'); notify('dom', '📋 Weekly report card', `${nameOf('sub')}'s week is in. Add a note if you like.`); }
  // nightly backup at 3 AM
  if (now.time === '03:00') {
    for (let i = BACKUPS - 1; i >= 1; i--) { const a = path.join(DIR, `data-backup-${i}.json`); if (fs.existsSync(a)) fs.renameSync(a, path.join(DIR, `data-backup-${i + 1}.json`)); }
    writeJSON('data-backup-1.json', store);
  }
  if (paused) return; // nothing below runs while paused: no reminders, timers, or penalties
  serverChange(S => {
    // hidden timed challenges appear
    (S.quick || []).forEach(q => { if (q.hidden && Date.now() >= q.revealAt) { q.hidden = false; q.ts = Date.now(); notify('sub', 'New task from ' + nameOf('dom'), `${q.title} (${q.mins} min)`); } });
    // "show me": random ones arrive, late ones are missed
    (S.showme || []).forEach(x => {
      if (x.status === 'scheduled' && Date.now() >= x.revealAt) { x.status = 'open'; x.ts = Date.now(); x.deadline = Date.now() + x.mins * 60e3; notify('sub', '📸 Show me', `${x.text} · ${x.mins} min`); }
      else if (x.status === 'open' && Date.now() > x.deadline) { x.status = 'missed'; if (x.penalty) S.ledger.push({ id: uid(), ts: Date.now(), delta: -x.penalty, reason: 'Show me missed: ' + x.text, by: 'system' }); notify('sub', '📸 Time ran out', x.text); notify('dom', '📸 Missed', `${nameOf('sub')} didn't send: ${x.text}`); }
    });
    // restrictions: late conditions start the backup punishment (or ask), finished ones end
    (S.restrictions || []).forEach(r => { if (r.ended) return;
      const C = r.conds || [], allDone = C.every(c => c.done), timeUp = !r.until || Date.now() >= r.until, b = r.backup;
      if (r.deadline && b && !b.applied && !b.asked && !b.skipped && !allDone && Date.now() >= r.deadline) {
        if (b.auto) { resBackupStart(S, r); notify('sub', '⚠ Backup punishment', b.title + ' · late on: ' + r.text); notify('dom', '⚠ Backup punishment started', nameOf('sub') + ' was late on: ' + r.text + ' · ' + b.title); }
        else { b.asked = true; b.askedAt = Date.now(); notify('dom', '⚠ Late: your call', nameOf('sub') + ' was late on: ' + r.text + '. Open it to start "' + b.title + '" or let it go.'); notify('sub', '⚠ Late', r.text + ' · ' + nameOf('dom') + ' is deciding'); } }
      if (!(r.until || C.length)) return; // no time limit and no conditions: stays until lifted
      if (timeUp && allDone) {
        if (!r.needOk) { r.ended = true; r.endedAt = Date.now(); notify('sub', '🚫 Restriction over', r.text); notify('dom', '🚫 Restriction over', r.text); }
        else if (!r.okAsked) { r.okAsked = true; notify('dom', '🚫 Ready for your OK', r.text + ' · everything is done'); }
      } else { if (r.okAsked) r.okAsked = false;
        if (r.until && timeUp && !r.timeNoted) { r.timeNoted = true; const left = C.filter(c => !c.done).length; notify('sub', '🚫 Time limit is up', r.text + ' · still on: ' + left + (left === 1 ? ' condition' : ' conditions') + ' left'); } } });
  });
  // contract review day
  const ct = S.contract; if (ct && ct.text && ct.reviewOn === now.date && now.time === '09:00') { notify('sub', '📜 Contract review', 'Time to review your contract together'); notify('dom', '📜 Contract review', 'Time to review your contract together'); }
  // repeating schedule: extra reminders until the target is reached, plus a morning heads-up on the schedule's own days
  const CYC = S.cycle || {};
  if (!paused && CYC.first) (S.habits || []).filter(h => h.mode === 'cycle' && inCycle(S, now.date) && (!h.created || h.created <= now.date)).forEach(h => {
    const c = (h.log || {})[now.date] || 0, nm = CYC.name || 'Scheduled';
    if (isCycleDay(S, now.date) && CYC.morning && CYC.morning === now.time) notify('sub', `🔁 ${nm} today`, `${h.emoji || ''} ${h.title} (${c}/${h.target})`.trim());
    else if ((CYC.times || []).includes(now.time) && c < h.target) notify('sub', `🔔 ${h.title}`, `${nm}: ${c}/${h.target} so far`);
  });
  // reminders
  (S.habits || []).forEach(h => {
    if (!h.remind || !isDue(S, h, now.date) || (h.created && h.created > now.date)) return;
    if (h.remind.split(',').map(s => s.trim()).includes(now.time) && ((h.log || {})[now.date] || 0) < h.target)
      notify('sub', 'Reminder', `${h.title} ${h.emoji || ''} (${(h.log || {})[now.date] || 0}/${h.target})`);
  });
  // quick tasks that ran out of time
  serverChange(S => {
    (S.quick || []).forEach(q => {
      if (!q.done && !q.expired && !q.late && Date.now() > q.ts + q.mins * 60e3) {
        if (q.halfLate) { q.late = true; notify('sub', 'Time is up', `${q.title}: finish now for half points`); notify('dom', 'Running late', `${nameOf('sub')} is late on: ${q.title}`); return; }
        q.expired = true;
        if (q.penalty) S.ledger.push({ id: uid(), ts: Date.now(), delta: -q.penalty, reason: 'Too late: ' + q.title, by: 'system' });
        notify('sub', 'Time is up', q.title); notify('dom', 'Time ran out', `${nameOf('sub')} didn't finish: ${q.title}`);
      }
    });
  });
  // Daily Pick: morning nudge, 1-hour warning, and missed deadline
  const D = S.dailyPick;
  if (D && D.enabled) {
    const p = (S.picks || []).find(x => x.date === now.date);
    if (D.remind && now.time === D.remind && !p) notify('sub', D.title, `Ask ${nameOf('dom')}: 1, 2 or 3?`);
    serverChange(S => {
      (S.picks || []).forEach(p => {
        if (p.date < now.date && p.status === 'options') { p.status = 'expired'; return; }
        if (p.date < now.date && p.status === 'picked') p.deadline = Math.min(p.deadline, Date.now());
        if (p.status !== 'picked') return;
        const left = p.deadline - Date.now();
        if (left <= 3600e3 && left > 0 && !p.warned) { p.warned = true; notify('sub', D.title, `1 hour left to send #${p.chosen}`); }
        if (left <= 0) {
          p.status = 'missed';
          if (D.penalty) S.ledger.push({ id: uid(), ts: Date.now(), delta: -D.penalty, reason: `${D.title} missed: #${p.chosen}`, by: 'system' });
          notify('sub', D.title, `Time ran out on #${p.chosen}${D.penalty ? ` (−${D.penalty})` : ''}`); notify('dom', D.title, `${nameOf('sub')} missed the photo for #${p.chosen}`);
        }
      });
    });
  }
  // Toy bonus: say when the time is up
  const G = S.plugCfg;
  if (G && G.enabled) serverChange(S => {
    (S.plugs || []).forEach(p => {
      if (p.status === 'wearing' && !p.upNotified && Date.now() >= p.startAt + G.hours * 3600e3) { p.upNotified = true; notify('sub', G.title, `${G.hours} hours done! Tap Done in the app.`); }
    });
  });
  // auto-approve after the waiting period
  const hrs = S.autoApproveHrs || 0;
  if (hrs > 0) serverChange(S => {
    (S.pending || []).slice().forEach(p => { if (Date.now() - p.ts > hrs * 3600e3) { approve(S, p, 'system'); notify('sub', 'Auto-approved ❤', p.title); } });
  });
  // missed habits: just after midnight, take points for yesterday's misses
  if (now.time >= '00:05' && S.lastPenaltyRun !== now.date) serverChange(S => {
    const y = yesterday();
    S.lastPenaltyRun = now.date;
    (S.habits || []).forEach(h => {
      if ((S.pausedDays || []).includes(y.date) || (h.skip && h.skip[y.date] === 'yes') || (h.forgiven && h.forgiven[y.date])) return;
      if (!h.missPenalty || !isDue(S, h, y.date) || (h.created && h.created > y.date)) return;
      h.penalized = h.penalized || {};
      if (h.penalized[y.date] || ((h.log || {})[y.date] || 0) >= h.target) return;
      h.penalized[y.date] = true;
      S.ledger.push({ id: uid(), ts: Date.now(), delta: -h.missPenalty, reason: 'Missed: ' + h.title, by: 'system' });
      notify('sub', 'Missed habit', `${h.title}: -${h.missPenalty}`);
    });
    const C = S.streakCfg;
    if (C && C.enabled) {
      const { n, start } = streakAt(S, y.date); S.streakAwards = S.streakAwards || [];
      (C.milestones || []).slice().sort((a, b) => a.days - b.days).forEach(m => {
        const key = start + ':' + m.days;
        if (n >= m.days && !S.streakAwards.includes(key)) {
          S.streakAwards.push(key);
          S.ledger.push({ id: uid(), ts: Date.now(), delta: m.pts, reason: `🔥 ${m.days}-day streak`, by: 'system', kind: 'approve' });
          notify('sub', `🔥 ${m.days}-day streak!`, `+${m.pts} points. Keep it going!`); notify('dom', `🔥 ${m.days}-day streak`, `${nameOf('sub')} hit ${m.days} days in a row (+${m.pts})`);
        }
      });
    }
  });
}
setInterval(tick, 20e3);

// ---------- web server ----------
const STATIC = {
  '/sw.js': ['sw.js', 'text/javascript'],
  '/icon.png': ['icon.png', 'image/png'],
  '/icon-discreet.png': ['icon-discreet.png', 'image/png'],
};
function send(res, code, body, type = 'application/json', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(body);
}
function readBody(req, max, cb) {
  const chunks = []; let n = 0;
  req.on('data', c => { n += c.length; if (n > max) { req.destroy(); return; } chunks.push(c); });
  req.on('end', () => cb(Buffer.concat(chunks)));
}
function appName() { const S = store.state; return S && S.discreet ? (S.discreetName || 'Daily Habits') : (S && S.appName) || 'Our Dynamic'; }
function appIcon() { const S = store.state; return S && S.discreet ? 'icon-discreet.png' : 'icon.png'; }


// ---------- sign-in: one account per partner ----------
// auth.json: { accounts: { dom: {salt, hash}, sub: {salt, hash} }, sessions: { token: {role, at} }, ageOk: true }
let auth = readJSON('auth.json', { accounts: {}, sessions: {} });
const saveAuth = () => writeJSON('auth.json', auth);
const SESSION_DAYS = Number(process.env.SESSION_DAYS || 365);
const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 64).toString('hex');
const isSetUp = () => !!(auth.accounts.dom && auth.accounts.sub && store.state);
function setPw(role, pw) { const salt = crypto.randomBytes(16).toString('hex'); auth.accounts[role] = { salt, hash: hashPw(pw, salt) }; }
function checkPw(role, pw) { const a = auth.accounts[role]; return !!a && crypto.timingSafeEqual(Buffer.from(hashPw(pw || '', a.salt), 'hex'), Buffer.from(a.hash, 'hex')); }
function cookieOf(req, k) { for (const c of String(req.headers.cookie || '').split(';')) { const i = c.indexOf('='); if (i > 0 && c.slice(0, i).trim() === k) return decodeURIComponent(c.slice(i + 1).trim()); } return ''; }
function sessionRole(req) {
  const q = new URLSearchParams(req.url.split('?')[1] || '');
  const t = cookieOf(req, 'od_session') || String(req.headers.authorization || '').replace(/^Bearer\s+/i, '') || q.get('token') || '';
  const s = t && auth.sessions[t];
  if (!s) return null;
  if (Date.now() - s.at > SESSION_DAYS * 864e5) { delete auth.sessions[t]; saveAuth(); return null; }
  return { role: s.role, token: t };
}
function newSession(role, app) { const t = crypto.randomBytes(32).toString('hex'); auth.sessions[t] = { role, at: Date.now(), app: !!app }; saveAuth(); return t; }
function setCookie(res, req, t) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted ? '; Secure' : '';
  res.setHeader('Set-Cookie', `od_session=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`);
}
const fails = new Map();
const tooMany = req => { const f = fails.get(req.socket.remoteAddress); if (!f) return false; if (Date.now() - f[1] > 15 * 60e3) { fails.delete(req.socket.remoteAddress); return false; } return f[0] >= 8; };
const failed = req => { const f = fails.get(req.socket.remoteAddress) || [0, Date.now()]; f[0]++; fails.set(req.socket.remoteAddress, f); };
const jsonBody = (req, max, cb, res) => readBody(req, max, buf => { let b; try { b = JSON.parse(buf.toString('utf8') || '{}'); } catch (e) { return send(res, 400, '{"error":"bad json"}'); } cb(b); });
const err = (res, code, msg) => send(res, code, JSON.stringify({ error: msg }));

// Old photos can be removed automatically (Settings → Privacy). 0 = keep forever.
function prunePhotos() {
  const days = Number((store.state && store.state.photoKeepDays) || 0);
  if (!days) return;
  const cutoff = Date.now() - days * 864e5;
  try { for (const f of fs.readdirSync(PHOTOS)) { const p = path.join(PHOTOS, f); if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p); } } catch (e) { console.log('photo cleanup', e.message); }
}
setInterval(prunePhotos, 6 * 3600e3); setTimeout(prunePhotos, 30e3);

function authRoutes(req, res, url) {
  if (url === '/api/me' && req.method === 'GET') {
    const me = sessionRole(req);
    const S = store.state;
    return send(res, 200, JSON.stringify({ needsSetup: !isSetUp(), role: me && me.role, names: S ? { dom: S.people.dom.name, sub: S.people.sub.name } : null, appName: appName() })), true;
  }
  if (url === '/api/setup' && req.method === 'POST') {
    if (isSetUp()) return err(res, 400, 'Already set up'), true;
    jsonBody(req, 2e5, b => {
      if (b.adult !== true) return err(res, 400, 'Both of you must be 18 or older to use this app.');
      if (!['dom', 'sub'].includes(b.myRole)) return err(res, 400, 'Pick which one you are');
      const pw = { [b.myRole]: b.myPassword, [b.myRole === 'dom' ? 'sub' : 'dom']: b.partnerPassword };
      if (String(pw.dom || '').length < 6 || String(pw.sub || '').length < 6) return err(res, 400, 'Both passwords need at least 6 characters');
      const keep = !!(store.state && store.state.people); // passwords were reset: keep everything else
      if (!keep && (!b.state || !b.state.people)) return err(res, 400, 'Missing setup details');
      setPw('dom', pw.dom); setPw('sub', pw.sub); auth.ageOk = true; auth.sessions = {};
      if (!keep) { store = { version: 1, state: b.state }; persist(); }
      const t = newSession(b.myRole); setCookie(res, req, t);
      send(res, 200, JSON.stringify({ ok: true, role: b.myRole }));
    }, res);
    return true;
  }
  if (url === '/api/login' && req.method === 'POST') {
    if (tooMany(req)) return err(res, 429, 'Too many tries. Wait 15 minutes and try again.'), true;
    jsonBody(req, 1e4, b => {
      const S = store.state; const who = String(b.name || '').trim().toLowerCase();
      const role = ['dom', 'sub'].find(r => r === b.role || (S && S.people[r].name.toLowerCase() === who));
      if (!role || !checkPw(role, b.password)) { failed(req); return err(res, 401, 'Wrong name or password'); }
      fails.delete(req.socket.remoteAddress); const t = newSession(role, b.app); setCookie(res, req, t);
      send(res, 200, JSON.stringify({ ok: true, role, token: b.app ? t : undefined }));
    }, res);
    return true;
  }
  return false;
}
function signedInRoutes(req, res, url, me) {
  if (url === '/api/logout' && req.method === 'POST') { delete auth.sessions[me.token]; saveAuth(); res.setHeader('Set-Cookie', 'od_session=; Path=/; Max-Age=0'); send(res, 200, '{"ok":true}'); return true; }
  if (url === '/api/password' && req.method === 'POST') {
    jsonBody(req, 1e4, b => {
      if (!checkPw(me.role, b.current)) return err(res, 400, 'Current password is wrong');
      if (String(b.password || '').length < 6) return err(res, 400, 'Use at least 6 characters');
      setPw(me.role, b.password); for (const [t, s] of Object.entries(auth.sessions)) if (s.role === me.role && t !== me.token) delete auth.sessions[t]; saveAuth();
      send(res, 200, '{"ok":true}');
    }, res);
    return true;
  }
  if (url === '/api/app-token' && req.method === 'POST') { send(res, 200, JSON.stringify({ token: newSession(me.role, true) })); return true; }
  if (url === '/api/export' && req.method === 'GET') {
    const photos = fs.existsSync(PHOTOS) ? fs.readdirSync(PHOTOS) : [];
    send(res, 200, JSON.stringify({ exported: new Date().toISOString(), app: 'Our Dynamic', note: 'Photos are files in the photos folder on the server.', photos, data: store }, null, 1), 'application/json', { 'Content-Disposition': `attachment; filename="our-dynamic-${local().date}.json"` });
    return true;
  }
  if (url === '/api/wipe' && req.method === 'POST') {
    jsonBody(req, 1e4, b => {
      if (b.confirm !== 'DELETE EVERYTHING') return err(res, 400, 'Type DELETE EVERYTHING to confirm');
      if (!checkPw(me.role, b.password)) return err(res, 400, 'Password is wrong');
      try { for (const f of fs.readdirSync(PHOTOS)) fs.unlinkSync(path.join(PHOTOS, f)); } catch (e) {}
      for (const f of fs.readdirSync(DIR)) if (/^data(-backup-\d+)?\.json$|^subs\.json$/.test(f)) { try { fs.unlinkSync(path.join(DIR, f)); } catch (e) {} }
      for (const role in live) live[role].forEach(r => { try { r.end(); } catch (e) {} });
      store = { version: 0, state: null }; subs = []; auth = { accounts: {}, sessions: {} }; saveAuth(); recent = [];
      res.setHeader('Set-Cookie', 'od_session=; Path=/; Max-Age=0');
      send(res, 200, '{"ok":true}');
    }, res);
    return true;
  }
  return false;
}

http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/healthz') return send(res, 200, '{"ok":true}');
  if (url.startsWith('/api/') && authRoutes(req, res, url)) return;
  const me = (url.startsWith('/api/') || url.startsWith('/photos/')) ? sessionRole(req) : null;
  if ((url.startsWith('/api/') || url.startsWith('/photos/')) && !me) return send(res, 401, '{"error":"Please sign in"}');
  if (me && signedInRoutes(req, res, url, me)) return;
  if (url === '/' || url === '/index.html') {
    return fs.readFile(path.join(APPDIR, 'index.html'), 'utf8', (e, html) => {
      if (e) return send(res, 500, 'missing index.html', 'text/plain');
      send(res, 200, html.replace(/__APPNAME__/g, appName()).replace(/__APPICON__/g, appIcon()), 'text/html; charset=utf-8');
    });
  }
  if (url === '/manifest.json') {
    return send(res, 200, JSON.stringify({ name: appName(), short_name: appName(), start_url: './', display: 'standalone', background_color: '#242424', theme_color: '#A0D4B4',
      icons: [{ src: appIcon(), sizes: '512x512', type: 'image/png', purpose: 'any maskable' }] }), 'application/manifest+json');
  }
  if (url === '/api/state' && req.method === 'GET') return send(res, 200, JSON.stringify(store));
  if (url === '/api/version' && req.method === 'GET') { let build = ''; try { build = String(fs.statSync(path.join(APPDIR, 'index.html')).mtimeMs); } catch (e) {} return send(res, 200, JSON.stringify({ version: store.version, build })); }
  if (url === '/api/state' && req.method === 'PUT') {
    return readBody(req, 20e6, buf => {
      try {
        const msg = JSON.parse(buf.toString('utf8'));
        if (typeof msg.base !== 'number' || !msg.state || !msg.state.people) return send(res, 400, '{"error":"bad data"}');
        msg.by = me.role;
        if (msg.base !== store.version) return send(res, 409, JSON.stringify(store));
        const old = store.state;
        store = { version: store.version + 1, state: msg.state };
        persist();
        send(res, 200, JSON.stringify({ version: store.version }));
        try { diffNotify(old, msg.state, msg.by); } catch (e) { console.log('notify error', e.message); }
      } catch (e) { send(res, 400, '{"error":"bad json"}'); }
    });
  }
  if (url === '/api/photo' && req.method === 'POST') {
    return readBody(req, 8e6, buf => {
      if (buf.length < 100 || buf[0] !== 0xFF || buf[1] !== 0xD8) return send(res, 400, '{"error":"not a jpeg"}');
      const name = `${local().date}_${uid()}.jpg`;
      fs.writeFile(path.join(PHOTOS, name), buf, e => e ? send(res, 500, '{"error":"save failed"}') : send(res, 200, JSON.stringify({ photo: name })));
    });
  }
  const pm = url.match(/^\/photos\/([\w-]+\.jpg)$/);
  if (pm && req.method === 'GET') {
    return fs.readFile(path.join(PHOTOS, pm[1]), (e, b) => e ? send(res, 404, 'Not found', 'text/plain') : send(res, 200, b, 'image/jpeg', { 'Cache-Control': 'private, max-age=86400' }));
  }
  if (url === '/api/events' && req.method === 'GET') {
    const q = new URLSearchParams(req.url.split('?')[1] || '');
    const role = me.role;
    return liveOpen(req, res, role, Number(req.headers['last-event-id'] || q.get('since') || 0));
  }
  if (url === '/api/push/key') return send(res, 200, JSON.stringify({ key: vapid.publicKey }));
  if (url === '/api/push/subscribe' && req.method === 'POST') {
    return readBody(req, 1e5, buf => {
      try {
        const { sub } = JSON.parse(buf.toString('utf8')); const role = me.role;
        if (!sub || !sub.endpoint) return send(res, 400, '{"error":"bad"}');
        subs = subs.filter(s => s.sub.endpoint !== sub.endpoint); subs.push({ role, sub }); writeJSON('subs.json', subs);
        send(res, 200, '{"ok":true}');
      } catch (e) { send(res, 400, '{"error":"bad json"}'); }
    });
  }
  if (url === '/api/push/test' && req.method === 'POST') {
    return readBody(req, 1e4, buf => { try { const role = me.role; notify(role, 'Notifications are on', 'You will get reminders and updates here.'); } catch (e) {} send(res, 200, '{"ok":true}'); });
  }
  const f = STATIC[url];
  if (f && req.method === 'GET') return fs.readFile(path.join(APPDIR, f[0]), (e, b) => e ? send(res, 404, 'Not found', 'text/plain') : send(res, 200, b, f[1]));
  send(res, 404, 'Not found', 'text/plain');
}).listen(PORT, () => console.log('Our Dynamic v1.2.0 listening on ' + PORT + ' (' + TZ + ')'));
