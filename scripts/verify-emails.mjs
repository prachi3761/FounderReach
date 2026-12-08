// Batch email check: node scripts/verify-emails.mjs [--smtp]  -> src/data/verification.json
import fs from 'node:fs';
import { verifyAddress, dnsWorks } from '../server/verify.mjs';
const SMTP = process.argv.includes('--smtp');
const founders = JSON.parse(fs.readFileSync('src/data/founders.json', 'utf8'));
console.log(`DNS reachable: ${await dnsWorks()}${SMTP ? ' · SMTP probing on' : ''}`);
const out = {};
for (const f of founders) { const a = f.directEmail || (f.altEmails || [])[0]; if (a) out[f.id] = await verifyAddress(a, { smtp: SMTP }); }
fs.writeFileSync('src/data/verification.json', JSON.stringify(out, null, 1));
const tally = {}; Object.values(out).forEach((v) => (tally[v.status] = (tally[v.status] || 0) + 1)); console.log(tally);
