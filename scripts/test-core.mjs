// Core-logic tests: node scripts/test-core.mjs  (bundles src/lib/cv.ts with esbuild, which ships with Vite)
import assert from 'node:assert/strict';
const { parseCv } = await import('../shared/engine.mjs');
const a = parseCv('Riya Nair\nriya@x.com\nB.Tech, IIT Madras 2027\nIntern, Flipkart; Deloitte\nSkills: Python, React, SQL\nfintech payments');
assert.deepEqual(a.schools, ['IIT Madras']); assert.deepEqual(a.companies, ['Flipkart', 'Deloitte']);
assert.ok(a.skills.includes('Python') && a.skills.includes('SQL')); assert.ok(a.industries.includes('FinTech'));
assert.equal(a.name, 'Riya Nair'); assert.equal(a.email, 'riya@x.com');
const b = parseCv('Unrelated text about gardening');
assert.deepEqual([b.schools, b.companies, b.skills], [[], [], []]);
assert.deepEqual(parseCv('studied at IIT Delhi').schools, ['IIT Delhi']);
assert.deepEqual(parseCv('IIT Bombay and IIM Ahmedabad').schools.sort(), ['IIM Ahmedabad', 'IIT Bombay']);
assert.ok(!parseCv('Maximum value in the benefit list').schools.includes('MIT'), 'MIT must not match inside words');
console.log('core tests passed (8 assertions)');
