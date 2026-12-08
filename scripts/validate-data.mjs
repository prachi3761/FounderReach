// Data quality gate: node scripts/validate-data.mjs   (exit code 1 on any failure)
import fs from 'node:fs';
const d = JSON.parse(fs.readFileSync('src/data/founders.json', 'utf8'));
const ver = JSON.parse(fs.readFileSync('src/data/verification.json', 'utf8'));
const errs = [], warns = [];
const ids = new Set();
for (const f of d) {
  if (ids.has(f.id)) errs.push(`duplicate id ${f.id}`); ids.add(f.id);
  for (const k of ['id', 'name', 'company', 'role', 'bio']) if (!f[k]) errs.push(`${f.id}: missing ${k}`);
  if (!Array.isArray(f.sources) || !f.sources.length) warns.push(`${f.id}: no source URL`);
  if (f.directEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.directEmail)) errs.push(`${f.id}: bad email syntax`);
  if (f.hiringCheckedAt && !/^\d{4}-\d{2}-\d{2}/.test(f.hiringCheckedAt)) errs.push(`${f.id}: bad hiringCheckedAt`);
  if (f.selfSourced && !f.sources?.length) errs.push(`${f.id}: self-sourced record needs sources`);
  if (/verified/i.test(f.verificationStatus || '') && !/not (independently )?verified|unverified/i.test(f.verificationStatus) && ver[f.id]?.status === 'unchecked')
    warns.push(`${f.id}: says verified but the mailbox check has not run`);
}
const seen = new Map();
for (const f of d) { const k = `${f.name}|${f.company}`.toLowerCase(); if (seen.has(k)) errs.push(`duplicate person ${k}`); seen.set(k, 1); }
const n = (fn) => d.filter(fn).length;
console.log(`${d.length} records · ${new Set(d.map((f) => f.company)).size} companies · self-sourced ${n((f) => f.selfSourced)} · direct email ${n((f) => f.directEmail)} · education ${n((f) => f.education?.length)} · location unknown ${n((f) => f.location === 'Not listed')}`);
warns.slice(0, 8).forEach((w) => console.log('warn', w)); if (warns.length > 8) console.log(`warn ... and ${warns.length - 8} more`);
errs.forEach((e) => console.log('ERROR', e));
process.exit(errs.length ? 1 : 0);
