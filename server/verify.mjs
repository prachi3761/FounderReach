// Email checks shared by the API and scripts/verify-emails.mjs. Never sends a message: the SMTP probe stops at RCPT TO.
import { promises as dns } from 'node:dns';
import net from 'node:net';

const FREE = new Set(['gmail.com', 'yahoo.com', 'yahoo.in', 'outlook.com', 'hotmail.com', 'icloud.com', 'proton.me', 'protonmail.com', 'rediffmail.com']);
const ROLE = /^(info|contact|hello|hi|team|support|careers|jobs|hr|admin|sales|press|office|help|founders?)$/i;
const SYNTAX = /^[^\s@]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

let dnsUp;
export async function dnsWorks() { if (dnsUp === undefined) dnsUp = await dns.resolveMx('google.com').then(() => true, () => false); return dnsUp; }
const mxCache = new Map();
export async function mx(domain) {
  if (!(await dnsWorks())) return null; // null = unknown, never "no mail server"
  if (!mxCache.has(domain)) mxCache.set(domain, dns.resolveMx(domain).then((r) => r.sort((a, b) => a.priority - b.priority)).catch((e) => (e.code === 'ENODATA' || e.code === 'ENOTFOUND' ? [] : null)));
  return mxCache.get(domain);
}

export function probe(host, addrs, timeout = 10000) {
  return new Promise((resolve) => {
    const res = {}; let step = 0, i = 0, buf = ''; const s = net.createConnection(25, host);
    const end = (v) => { s.destroy(); resolve(v ?? res); };
    s.setTimeout(timeout, () => end({ error: 'timeout' })); s.on('error', (e) => end({ error: e.code || 'error' }));
    const w = (l) => s.write(l + '\r\n');
    s.on('data', (d) => {
      buf += d; const last = buf.split(/\r?\n/).filter(Boolean).pop() || ''; if (!/\r?\n$/.test(buf) || /^\d{3}-/.test(last)) return;
      const code = Number(last.slice(0, 3)); buf = '';
      if (step === 0) { w('EHLO verify.local'); step = 1; } else if (step === 1) { w('MAIL FROM:<check@verify.local>'); step = 2; }
      else if (step === 2) { w(`RCPT TO:<${addrs[0]}>`); step = 3; }
      else { res[addrs[i]] = code; i++; if (i >= addrs.length) { w('QUIT'); return end(); } w(`RCPT TO:<${addrs[i]}>`); }
    });
  });
}

export async function verifyAddress(address, { smtp = false } = {}) {
  const domain = String(address).split('@')[1]?.toLowerCase();
  const checks = { syntax: SYNTAX.test(address), roleAccount: ROLE.test(String(address).split('@')[0]), freeMail: FREE.has(domain), mx: null, smtp: null, catchAll: null };
  let status = 'unchecked';
  if (!checks.syntax) status = 'syntax-invalid'; else if (checks.freeMail) status = 'free-mail'; else if (checks.roleAccount) status = 'role-account';
  if (checks.syntax) {
    const m = await mx(domain);
    checks.mx = m === null ? null : m.length > 0;
    if (checks.mx === false) status = 'no-mx'; else if (checks.mx && status === 'unchecked') status = 'mx-ok';
    if (smtp && checks.mx && !checks.freeMail) {
      const ghost = `zz${Math.random().toString(36).slice(2, 9)}@${domain}`;
      const r = await probe(m[0].exchange, [ghost, address]);
      if (!r.error) {
        checks.catchAll = r[ghost] === 250; checks.smtp = r[address];
        status = checks.catchAll ? 'catch-all' : r[address] === 250 ? 'smtp-valid' : r[address] >= 500 ? 'smtp-invalid' : status;
      } else checks.smtp = r.error;
    }
  }
  return { address, status, checks, checkedAt: new Date().toISOString() };
}
