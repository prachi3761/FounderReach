// Batch careers check: node scripts/check-hiring.mjs [company-filter] -> src/data/hiring-check.json
import fs from 'node:fs';
import { checkCareers } from '../server/hiring.mjs';
const only = process.argv[2]?.toLowerCase();
const data = JSON.parse(fs.readFileSync('src/data/founders.json', 'utf8'));
const companies = new Map(); for (const f of data) if (!companies.has(f.company)) companies.set(f.company, f.domain);
const file = 'src/data/hiring-check.json';
const out = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
for (const [name, domain] of companies) { if (only && !name.toLowerCase().includes(only)) continue; out[name] = await checkCareers(name, domain); console.log(name.padEnd(32), out[name].status); }
fs.writeFileSync(file, JSON.stringify(out, null, 1));
