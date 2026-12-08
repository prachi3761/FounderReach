// API tests: node scripts/test-api.mjs   (in-memory SQLite, random port, mock mail transport)
import assert from 'node:assert/strict';
import { createApp } from '../server/index.mjs';

const sent = [];
const app = createApp({ dbFile: ':memory:', mail: { sendMail: async (m) => { sent.push(m); } }, env: { SMTP_USER: 'me@test.local' } });
const server = app.listen(0); const base = `http://localhost:${server.address().port}`;
let AUTH = null;
const call = async (method, url, body, token = AUTH) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; } return { status: r.status, json };
};
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.equal(a, b, m); n++; };

// health + founders
let r = await call('GET', '/api/health', null, null);
eq(r.status, 200); eq(r.json.storage, 'sqlite'); ok(r.json.founders >= 90, 'founder count');
r = await call('GET', '/api/founders?limit=5', null, null); eq(r.json.founders.length, 5); ok(r.json.total >= 90);
r = await call('GET', '/api/founders?q=agnikul', null, null); ok(r.json.total >= 1 && r.json.founders.every((f) => /agnikul/i.test(f.company + f.name + f.bio)));
eq((await call('GET', '/api/founders/nope', null, null)).status, 404);

// engine
const cv = 'Riya Nair\nB.Tech, IIT Madras 2027\nIntern, Flipkart\nSkills: Python, SQL';
r = await call('POST', '/api/profile/parse', { text: cv }, null); eq(r.status, 200); ok(r.json.schools.includes('IIT Madras')); ok(r.json.skills.includes('Python'));
eq((await call('POST', '/api/profile/parse', { text: '  ' }, null)).status, 400);
const profile = { name: 'Riya Nair', education: 'IIT Madras', skills: 'Python, SQL', targetRole: 'Backend intern', cvText: cv, testEmail: 'riya@gmail.com' };
r = await call('POST', '/api/rank', { profile, limit: 3 }, null); eq(r.status, 200); eq(r.json.ranked.length, 3);
ok(r.json.ranked[0].reasons.some((x) => /IIT Madras/.test(x)), 'shared-college reason ranks first');
const top = r.json.ranked[0].id;
r = await call('POST', '/api/draft', { founderId: top, profile }, null); eq(r.status, 200); ok(/Hi /.test(r.json.body) && /IIT Madras/.test(r.json.body));
eq((await call('POST', '/api/rank', {}, null)).status, 400);

// email/password registration + per-account state isolation
r = await call('POST','/api/auth/register',{email:'riya@example.com',password:'password123'},null); eq(r.status,201); AUTH=r.json.token; ok(!!AUTH && r.json.user.email==='riya@example.com');
eq((await call('GET', '/api/state', null, null)).status, 401, 'login required');
eq((await call('PUT', '/api/profile', profile)).status, 200);
r = await call('GET', '/api/state'); eq(r.json.profile.name, 'Riya Nair'); eq(r.json.drafts.length, 0);
const d = { founderId: top, subject: 'Hello', body: 'Body', status: 'Draft', note: '' };
r = await call('PUT', '/api/drafts', { drafts: [d] }); eq(r.status, 200); eq(r.json.drafts.length, 1);
r = await call('PUT', '/api/drafts', { drafts: [{ ...d, status: 'Replied', note: 'They answered' }] }); eq(r.json.drafts[0].status, 'Replied');
eq((await call('PUT', '/api/drafts', { drafts: [{ ...d, status: 'Hired!' }] })).status, 400, 'bad status rejected');
eq((await call('PUT', '/api/drafts', { drafts: [{ ...d, founderId: 'ghost' }] })).status, 400, 'unknown founder rejected');
r = await call('GET', '/api/events'); const types = r.json.events.map((e) => e.type);
ok(types.includes('draft_created') && types.includes('status_changed'), 'events logged');
const other = await call('POST','/api/auth/register',{email:'other@example.com',password:'password456'},null); eq(other.status,201); eq((await call('GET', '/api/state', null, other.json.token)).json.drafts.length, 0, 'accounts are isolated');
r = await call('GET', '/api/export.csv'); ok(typeof r.json === 'string' && /Replied/.test(r.json));

// test-send safety
const body = { to: 'riya@gmail.com', subject: 'Hello', body: 'Body text', founderId: top };
r = await call('POST', '/api/test-send', body); eq(r.status, 200); eq(r.json.mode, 'smtp'); eq(sent.length, 1);
eq(sent[0].to, 'riya@gmail.com'); ok(sent[0].subject.startsWith('[TEST]'));
eq((await call('POST', '/api/test-send', { ...body, to: 'someone@else.com' })).status, 403, 'only the saved test email');
const fe = (await call('GET', '/api/founders?limit=200', null, null)).json.founders.find((f) => f.directEmail && !/gmail|yahoo|outlook/.test(f.directEmail));
await call('PUT', '/api/profile', { ...profile, testEmail: fe.directEmail });
eq((await call('POST', '/api/test-send', { ...body, to: fe.directEmail })).status, 403, 'founder address refused even if saved');
await call('PUT', '/api/profile', { ...profile, testEmail: 'riya@' + fe.directEmail.split('@')[1] });
eq((await call('POST', '/api/test-send', { ...body, to: 'riya@' + fe.directEmail.split('@')[1] })).status, 403, 'founder company domain refused');
eq(sent.length, 1, 'nothing extra was sent');
await call('PUT', '/api/profile', profile);
eq((await call('POST', '/api/test-send', { ...body, to: 'bad' })).status, 400);
r = await call('GET', '/api/outbox'); eq(r.json.outbox.length, 1); eq(r.json.outbox[0].status, 'sent');

// rate limit: 10 per hour
for (let i = 0; i < 9; i++) await call('POST', '/api/test-send', body);
eq((await call('POST', '/api/test-send', body)).status, 429, 'rate limit');

// checks
const withMail = (await call('GET', '/api/founders?limit=200', null, null)).json.founders.find((f) => f.directEmail);
r = await call('POST', '/api/verify-email', { founderId: withMail.id }); eq(r.status, 200); ok(r.json.checks.syntax === true);
ok(['unchecked', 'mx-ok', 'free-mail', 'role-account', 'no-mx', 'catch-all', 'smtp-valid', 'smtp-invalid'].includes(r.json.status));
eq((await call('POST', '/api/verify-email', { founderId: 'self-6' })).status, 422, 'no address on file');
r = await call('POST', '/api/hiring-check', { company: withMail.company }); eq(r.status, 200); ok(typeof r.json.status === 'string');
eq((await call('GET', '/api/checks', null, null)).json.email[withMail.id].address, withMail.directEmail);
eq((await call('GET', '/api/nope', null, null)).status, 404);

server.close(); app.locals.close();
console.log(`API tests passed (${n} assertions)`);
