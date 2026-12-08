// SQLite persistence using Node's built-in node:sqlite (Node 22.13+). No native build step.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function openDb(file = 'server/data/founderreach.db') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS profiles (client_id TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS auth_users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS drafts (
      client_id TEXT NOT NULL, founder_id TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Draft', note TEXT NOT NULL DEFAULT '', follow_up_at TEXT, updated_at TEXT NOT NULL,
      PRIMARY KEY (client_id, founder_id));
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, client_id TEXT NOT NULL, founder_id TEXT, type TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS events_client ON events (client_id, id DESC);
    CREATE TABLE IF NOT EXISTS outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT, client_id TEXT NOT NULL, founder_id TEXT, to_addr TEXT NOT NULL, subject TEXT NOT NULL,
      body TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL, error TEXT, at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS email_checks (founder_id TEXT PRIMARY KEY, json TEXT NOT NULL, checked_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS hiring_checks (company TEXT PRIMARY KEY, json TEXT NOT NULL, checked_at TEXT NOT NULL);
  `);
  const now = () => new Date().toISOString();
  const tx = (fn) => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

  const q = {
    getProfile: db.prepare('SELECT json FROM profiles WHERE client_id = ?'),
    getUserByEmail: db.prepare('SELECT id, email, password_hash FROM auth_users WHERE email = ?'),
    createUser: db.prepare('INSERT INTO auth_users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)'),
    createSession: db.prepare('INSERT INTO auth_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'),
    getSession: db.prepare('SELECT u.id, u.email FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?'),
    deleteSession: db.prepare('DELETE FROM auth_sessions WHERE token_hash=?'),
    putProfile: db.prepare('INSERT INTO profiles (client_id, json, updated_at) VALUES (?, ?, ?) ON CONFLICT(client_id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at'),
    listDrafts: db.prepare('SELECT * FROM drafts WHERE client_id = ? ORDER BY updated_at DESC'),
    getDraft: db.prepare('SELECT * FROM drafts WHERE client_id = ? AND founder_id = ?'),
    putDraft: db.prepare(`INSERT INTO drafts (client_id, founder_id, subject, body, status, note, follow_up_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(client_id, founder_id) DO UPDATE SET subject = excluded.subject, body = excluded.body, status = excluded.status, note = excluded.note, follow_up_at = excluded.follow_up_at, updated_at = excluded.updated_at`),
    delDraft: db.prepare('DELETE FROM drafts WHERE client_id = ? AND founder_id = ?'),
    addEvent: db.prepare('INSERT INTO events (client_id, founder_id, type, detail, at) VALUES (?, ?, ?, ?, ?)'),
    listEvents: db.prepare('SELECT id, founder_id, type, detail, at FROM events WHERE client_id = ? ORDER BY id DESC LIMIT ?'),
    addOutbox: db.prepare('INSERT INTO outbox (client_id, founder_id, to_addr, subject, body, mode, status, error, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    listOutbox: db.prepare('SELECT id, founder_id, to_addr, subject, mode, status, error, at FROM outbox WHERE client_id = ? ORDER BY id DESC LIMIT 50'),
    countOutbox: db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE client_id = ? AND at > ?"),
    putCheck: db.prepare('INSERT INTO email_checks (founder_id, json, checked_at) VALUES (?, ?, ?) ON CONFLICT(founder_id) DO UPDATE SET json = excluded.json, checked_at = excluded.checked_at'),
    allChecks: db.prepare('SELECT founder_id, json FROM email_checks'),
    putHiring: db.prepare('INSERT INTO hiring_checks (company, json, checked_at) VALUES (?, ?, ?) ON CONFLICT(company) DO UPDATE SET json = excluded.json, checked_at = excluded.checked_at'),
    allHiring: db.prepare('SELECT company, json FROM hiring_checks'),
  };
  const toDraft = (r) => ({ founderId: r.founder_id, subject: r.subject, body: r.body, status: r.status, note: r.note, followUpAt: r.follow_up_at || undefined, updatedAt: r.updated_at });

  return {
    raw: db, close: () => db.close(),
    getProfile: (c) => { const r = q.getProfile.get(c); return r ? JSON.parse(r.json) : null; },
    getUserByEmail: (email) => q.getUserByEmail.get(email) || null,
    createUser: (id,email,passwordHash) => q.createUser.run(id,email,passwordHash,now()),
    createSession: (tokenHash,userId,expiresAt) => q.createSession.run(tokenHash,userId,expiresAt,now()),
    getSession: (tokenHash) => q.getSession.get(tokenHash,now()) || null,
    deleteSession: (tokenHash) => q.deleteSession.run(tokenHash),
    putProfile: (c, p) => { q.putProfile.run(c, JSON.stringify(p), now()); },
    listDrafts: (c) => q.listDrafts.all(c).map(toDraft),
    // Replace the client's drafts with the given list; log a status-change event for each transition.
    replaceDrafts: (c, drafts) => tx(() => {
      const before = new Map(q.listDrafts.all(c).map((r) => [r.founder_id, r.status]));
      const keep = new Set();
      for (const d of drafts) {
        keep.add(d.founderId);
        q.putDraft.run(c, d.founderId, d.subject ?? '', d.body ?? '', d.status ?? 'Draft', d.note ?? '', d.followUpAt ?? null, d.updatedAt || now());
        if (!before.has(d.founderId)) q.addEvent.run(c, d.founderId, 'draft_created', d.subject ?? '', now());
        else if (before.get(d.founderId) !== d.status) q.addEvent.run(c, d.founderId, 'status_changed', `${before.get(d.founderId)} -> ${d.status}`, now());
      }
      for (const id of before.keys()) if (!keep.has(id)) { q.delDraft.run(c, id); q.addEvent.run(c, id, 'draft_removed', '', now()); }
      return q.listDrafts.all(c).map(toDraft);
    }),
    addEvent: (c, f, type, detail = '') => q.addEvent.run(c, f ?? null, type, detail, now()),
    listEvents: (c, limit = 100) => q.listEvents.all(c, limit),
    addOutbox: (c, o) => q.addOutbox.run(c, o.founderId ?? null, o.to, o.subject, o.body, o.mode, o.status, o.error ?? null, now()),
    listOutbox: (c) => q.listOutbox.all(c),
    sentSince: (c, iso) => q.countOutbox.get(c, iso).n,
    saveEmailCheck: (id, r) => q.putCheck.run(id, JSON.stringify(r), r.checkedAt),
    emailChecks: () => Object.fromEntries(q.allChecks.all().map((r) => [r.founder_id, JSON.parse(r.json)])),
    saveHiring: (company, r) => q.putHiring.run(company, JSON.stringify(r), r.checkedAt),
    hiringChecks: () => Object.fromEntries(q.allHiring.all().map((r) => [r.company, JSON.parse(r.json)])),
  };
}
