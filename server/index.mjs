// FounderReach API. One process serves the REST API and, after `npm run build`, the built web app.
//   npm run server        -> http://localhost:8787
// Persistence: SQLite (node:sqlite). Mail: SMTP if SMTP_* is set, otherwise a dry-run outbox. Never sends to founders.
import express from 'express';
import nodemailer from 'nodemailer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { openDb } from './db.mjs';
import { verifyAddress, dnsWorks } from './verify.mjs';
import { checkCareers } from './hiring.mjs';
import { aiConfig, aiParse, aiDraft, aiRank } from './ai.mjs';
import { parseCv, rankAll, makeDraft } from '../shared/engine.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATUSES = ['Draft', 'Reviewed', 'Test sent', 'Contacted (simulated)', 'Replied', 'Meeting', 'Archived'];
const CLIENT_RE = /^[a-zA-Z0-9-]{8,64}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

export function createApp({ dbFile, mail, env = process.env } = {}) {
  const db = openDb(dbFile ?? env.DB_FILE ?? 'server/data/founderreach.db');
  const founders = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/founders.json'), 'utf8'));
  const byId = new Map(founders.map((f) => [f.id, f]));
  const staticChecks = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/verification.json'), 'utf8'));
  const smtpReady = !!(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
  const transport = mail ?? (smtpReady ? nodemailer.createTransport({ host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 465), secure: Number(env.SMTP_PORT || 465) === 465, auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } }) : null);

  // Every address and domain that belongs to a founder or their company: test mail may never go there.
  const founderAddrs = new Set(), founderDomains = new Set();
  for (const f of founders) {
    [f.directEmail, f.generalEmail, ...(f.altEmails || [])].filter((x) => x && x.includes('@')).forEach((x) => { founderAddrs.add(x.toLowerCase()); founderDomains.add(x.split('@')[1].toLowerCase()); });
    String(f.domain || '').split(',').map((d) => d.replace('@', '').trim().toLowerCase()).filter(Boolean).forEach((d) => founderDomains.add(d));
  }
  const FREE = new Set(['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com', 'proton.me', 'protonmail.com']);

  const withCheck = (f) => ({ ...f, emailCheck: db.emailChecks()[f.id] || staticChecks[f.id] || null });
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use((req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer'); next(); });

  const tokenHash = (token) => createHash('sha256').update(token).digest('hex');
  const issueSession = (userId) => {
    const token = randomBytes(32).toString('base64url');
    db.createSession(tokenHash(token), userId, new Date(Date.now()+30*864e5).toISOString());
    return token;
  };
  const publicUser = (u) => ({ id: u.id, email: u.email });
  app.post('/api/auth/register', (req,res) => {
    const email = str(req.body?.email,254).trim().toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!EMAIL_RE.test(email)) return res.status(400).json({error:'Enter a valid email address.'});
    if (password.length < 8 || password.length > 200) return res.status(400).json({error:'Password must be at least 8 characters.'});
    if (db.getUserByEmail(email)) return res.status(409).json({error:'An account with this email already exists. Please log in.'});
    const salt=randomBytes(16).toString('hex');
    const hash=scryptSync(password,salt,64).toString('hex');
    const user={id:randomUUID(),email};
    db.createUser(user.id,email,`${salt}:${hash}`);
    return res.status(201).json({token:issueSession(user.id),user});
  });
  app.post('/api/auth/login', (req,res) => {
    const email = str(req.body?.email,254).trim().toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const user=db.getUserByEmail(email);
    if (!user) return res.status(401).json({error:'Incorrect email or password.'});
    const [salt,stored]=user.password_hash.split(':');
    const actual=scryptSync(password,salt,64);
    const expected=Buffer.from(stored,'hex');
    if (actual.length!==expected.length || !timingSafeEqual(actual,expected)) return res.status(401).json({error:'Incorrect email or password.'});
    return res.json({token:issueSession(user.id),user:publicUser(user)});
  });
  app.post('/api/auth/logout', (req,res) => {
    const token=(req.get('authorization')||'').replace(/^Bearer\s+/i,'');
    if(token) db.deleteSession(tokenHash(token));
    res.json({ok:true});
  });
  const client = (req, res, next) => {
    const token=(req.get('authorization')||'').replace(/^Bearer\s+/i,'');
    if(!token) return res.status(401).json({error:'Please log in to continue.'});
    const session=db.getSession(tokenHash(token));
    if(!session) return res.status(401).json({error:'Your session expired. Please log in again.'});
    req.clientId=session.id; req.user=publicUser(session); next();
  };
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  app.get('/api/auth/me', client, (req,res) => res.json({user:req.user}));
  app.get('/api/health', wrap(async (_req, res) => res.json({
    ok: true, storage: 'sqlite', founders: founders.length, mail: transport ? (mail ? 'injected' : 'smtp') : 'dry-run', dns: await dnsWorks(), node: process.version,
    ai: aiConfig(),
  })));
  app.get('/api/ai/status', (_req, res) => res.json(aiConfig()));
  app.post('/api/ai/parse', wrap(async (req, res) => {
    const text = str(req.body?.text, 200_000);
    if (!text.trim()) return res.status(400).json({ error: 'text is required' });
    res.json(await aiParse(text));
  }));
  app.post('/api/ai/draft', wrap(async (req, res) => {
    const f = byId.get(req.body?.founderId), p = req.body?.profile;
    if (!f) return res.status(404).json({ error: 'founder not found' });
    if (!p || typeof p !== 'object') return res.status(400).json({ error: 'profile object required' });
    res.json(await aiDraft(f, p));
  }));
  app.post('/api/ai/rank', wrap(async (req, res) => {
    const p = req.body?.profile;
    if (!p || typeof p !== 'object') return res.status(400).json({ error: 'profile object required' });
    res.json(await aiRank(founders, p, rankAll));
  }));

  // ---- Founder database -------------------------------------------------
  app.get('/api/founders', (req, res) => {
    const q = str(req.query.q, 100).toLowerCase(), industry = str(req.query.industry, 100);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100)), offset = Math.max(0, Number(req.query.offset) || 0);
    const rows = founders.filter((f) => (!industry || f.industry === industry) && (!q || `${f.name} ${f.company} ${f.industry} ${f.bio}`.toLowerCase().includes(q)));
    res.json({ total: rows.length, offset, limit, founders: rows.slice(offset, offset + limit).map(withCheck) });
  });
  app.get('/api/founders/:id', (req, res) => {
    const f = byId.get(req.params.id);
    return f ? res.json(withCheck(f)) : res.status(404).json({ error: 'founder not found' });
  });

  // ---- Engine: parse, rank, draft --------------------------------------
  app.post('/api/profile/parse', (req, res) => {
    const text = str(req.body?.text, 200_000);
    if (!text.trim()) return res.status(400).json({ error: 'text is required' });
    res.json(parseCv(text));
  });
  app.post('/api/rank', (req, res) => {
    const p = req.body?.profile; if (!p || typeof p !== 'object') return res.status(400).json({ error: 'profile object required' });
    const prof = { education: '', experience: '', skills: '', interests: '', targetRole: '', targetIndustries: '', location: '', about: '', cvText: '', ...p };
    const limit = Math.min(100, Math.max(1, Number(req.body.limit) || 20));
    res.json({ ranked: rankAll(founders, prof).slice(0, limit).map(({ id, name, company, role, industry, score, reasons }) => ({ id, name, company, role, industry, score, reasons })) });
  });
  app.post('/api/draft', (req, res) => {
    const f = byId.get(req.body?.founderId), p = req.body?.profile;
    if (!f) return res.status(404).json({ error: 'founder not found' });
    if (!p || typeof p !== 'object') return res.status(400).json({ error: 'profile object required' });
    res.json(makeDraft(f, { education: '', skills: '', about: '', targetRole: '', cvText: '', experience: '', interests: '', ...p }));
  });

  // ---- Per-client state: profile + outreach tracker --------------------
  app.get('/api/state', client, (req, res) => res.json({ profile: db.getProfile(req.clientId), drafts: db.listDrafts(req.clientId) }));
  app.put('/api/profile', client, (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return res.status(400).json({ error: 'profile object required' });
    if (JSON.stringify(req.body).length > 300_000) return res.status(413).json({ error: 'profile too large' });
    db.putProfile(req.clientId, req.body); res.json({ ok: true });
  });
  app.put('/api/drafts', client, (req, res) => {
    const list = req.body?.drafts;
    if (!Array.isArray(list) || list.length > 500) return res.status(400).json({ error: 'drafts array required (max 500)' });
    for (const d of list) {
      if (!byId.has(d?.founderId)) return res.status(400).json({ error: `unknown founderId ${d?.founderId}` });
      if (!STATUSES.includes(d.status)) return res.status(400).json({ error: `invalid status ${d.status}` });
    }
    res.json({ drafts: db.replaceDrafts(req.clientId, list.map((d) => ({ ...d, subject: str(d.subject, 300), body: str(d.body, 8000), note: str(d.note, 1000) }))) });
  });
  app.get('/api/events', client, (req, res) => res.json({ events: db.listEvents(req.clientId, Math.min(500, Number(req.query.limit) || 100)) }));
  app.get('/api/export.csv', client, (req, res) => {
    const esc = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const rows = db.listDrafts(req.clientId).map((d) => { const f = byId.get(d.founderId); return [f?.name, f?.company, d.status, d.followUpAt, d.note, d.subject].map(esc).join(','); });
    res.type('text/csv').send(['Founder,Company,Status,Follow-up,Note,Subject', ...rows].join('\n'));
  });

  // ---- Test send: only ever to the user's own address -------------------
  app.post('/api/test-send', client, wrap(async (req, res) => {
    const to = str(req.body?.to, 200).trim().toLowerCase(), subject = str(req.body?.subject, 200).trim(), body = str(req.body?.body, 8000).trim();
    if (!EMAIL_RE.test(to) || !subject || !body) return res.status(400).json({ error: 'to, subject and body are required' });
    const profile = db.getProfile(req.clientId);
    if (!profile || String(profile.testEmail || '').trim().toLowerCase() !== to) return res.status(403).json({ error: 'to must equal the test email saved in your profile' });
    const domain = to.split('@')[1];
    if (founderAddrs.has(to) || (founderDomains.has(domain) && !FREE.has(domain))) return res.status(403).json({ error: 'refused: that address belongs to a founder or their company. Test sends go only to you.' });
    if (db.sentSince(req.clientId, new Date(Date.now() - 3600_000).toISOString()) >= 10) return res.status(429).json({ error: 'limit of 10 test emails per hour reached' });
    const finalSubject = subject.startsWith('[TEST]') ? subject : `[TEST] ${subject}`;
    const founderId = byId.has(req.body?.founderId) ? req.body.founderId : null;
    if (!transport) {
      db.addOutbox(req.clientId, { founderId, to, subject: finalSubject, body, mode: 'dry-run', status: 'saved' });
      db.addEvent(req.clientId, founderId, 'test_email_dry_run', to);
      return res.json({ ok: true, mode: 'dry-run', note: 'No SMTP configured. The email was saved to the outbox, not delivered. See .env.example.' });
    }
    try {
      await transport.sendMail({ from: env.SMTP_USER || 'founderreach@localhost', to, subject: finalSubject, text: body });
      db.addOutbox(req.clientId, { founderId, to, subject: finalSubject, body, mode: 'smtp', status: 'sent' });
      db.addEvent(req.clientId, founderId, 'test_email_sent', to);
      res.json({ ok: true, mode: 'smtp' });
    } catch (e) {
      db.addOutbox(req.clientId, { founderId, to, subject: finalSubject, body, mode: 'smtp', status: 'failed', error: String(e.message).slice(0, 300) });
      res.status(502).json({ error: 'SMTP send failed', detail: String(e.message).slice(0, 200) });
    }
  }));
  app.get('/api/outbox', client, (req, res) => res.json({ outbox: db.listOutbox(req.clientId) }));

  // ---- On-demand checks --------------------------------------------------
  app.post('/api/verify-email', client, wrap(async (req, res) => {
    const f = byId.get(req.body?.founderId); if (!f) return res.status(404).json({ error: 'founder not found' });
    const address = f.directEmail || (f.altEmails || [])[0] || f.generalEmail;
    if (!address || !address.includes('@')) return res.status(422).json({ error: 'no email address on file for this founder' });
    const result = await verifyAddress(address, { smtp: env.ENABLE_SMTP_PROBE === '1' && req.body?.smtp === true });
    db.saveEmailCheck(f.id, result); db.addEvent(req.clientId, f.id, 'email_checked', result.status);
    res.json(result);
  }));
  app.post('/api/hiring-check', client, wrap(async (req, res) => {
    const company = str(req.body?.company, 120), f = founders.find((x) => x.company === company);
    if (!f) return res.status(404).json({ error: 'company not found' });
    const result = await checkCareers(f.company, f.domain);
    if (result.status !== 'network-unavailable') { db.saveHiring(f.company, result); db.addEvent(req.clientId, f.id, 'hiring_checked', result.status); } // a failed network is not a finding
    res.json(result);
  }));
  app.get('/api/checks', (_req, res) => res.json({ email: db.emailChecks(), hiring: db.hiringChecks() }));

  // ---- Built web app (production) ---------------------------------------
  const dist = path.join(ROOT, 'dist');
  if (fs.existsSync(dist)) { app.use(express.static(dist)); app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html'))); }

  app.use('/api', (_req, res) => res.status(404).json({ error: 'not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => { console.error(err); res.status(err.status || 500).json({ error: err.type === 'entity.parse.failed' ? 'invalid JSON' : 'server error' }); });
  app.locals.close = () => db.close();
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { process.loadEnvFile?.(path.join(ROOT, '.env')); } catch { /* no .env file */ }
  const port = Number(process.env.PORT || 8787);
  createApp().listen(port, () => console.log(`FounderReach API on http://localhost:${port} (mail: ${process.env.SMTP_HOST ? 'smtp' : 'dry-run'})`));
}
