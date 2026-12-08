// Hiring checker: prefer public ATS job-board feeds and return actual vacancy records.
// Generic careers-page keyword hits are labelled as page evidence, never as confirmed vacancies.
import { dnsWorks } from './verify.mjs';

export const slug = (n) => n.replace(/\(.*?\)/g, '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const clean = (s, max = 700) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

async function json(url) {
  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'FounderReach/1.0 (public job board lookup)', Accept: 'application/json' } });
  if (!r.ok) return null;
  return r.json();
}
async function text(url) {
  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'FounderReach/1.0' } });
  if (!r.ok) return null;
  return { url: r.url, html: (await r.text()).slice(0, 500_000) };
}
const mapJobs = (items, source, base) => (items || []).map((j) => ({
  title: clean(j.title || j.text || j.name, 180),
  location: clean(j.location?.name || j.categories?.location || j.location || j.department || 'Not specified', 160),
  department: clean(j.department || j.categories?.team || j.team || '', 120),
  url: j.absolute_url || j.hostedUrl || j.applyUrl || j.url || (j.id ? `${base}/${j.id}` : base),
  description: clean(j.content || j.descriptionPlain || j.description || j.summary || '', 500),
  source, checkedAt: new Date().toISOString(),
})).filter((j) => j.title && j.url);

async function atsJobs(company, domain) {
  const s = slug(company);
  const domainSlug = String(domain || '').split(',')[0].replace(/^@/, '').split('.')[0].toLowerCase();
  const slugs = [...new Set([s, domainSlug].filter(Boolean))];
  for (const board of slugs) {
    try {
      const d = await json(`https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`);
      const jobs = mapJobs(d?.jobs, 'Greenhouse', `https://boards.greenhouse.io/${board}`);
      if (jobs.length) return jobs;
    } catch {}
    try {
      const d = await json(`https://api.lever.co/v0/postings/${board}?mode=json`);
      const jobs = mapJobs(d, 'Lever', `https://jobs.lever.co/${board}`);
      if (jobs.length) return jobs;
    } catch {}
    try {
      const d = await json(`https://api.ashbyhq.com/posting-api/job-board/${board}`);
      const jobs = mapJobs(d?.jobs, 'Ashby', `https://jobs.ashbyhq.com/${board}`);
      if (jobs.length) return jobs;
    } catch {}
  }
  return [];
}
const ROLE = /\b(intern(ship)?s?|engineer(ing)?|developer|product|designer|analyst|data|ml|operations|growth|sales|apply now|open (roles|positions)|we'?re hiring)\b/gi;
export async function checkCareers(company, domainField = '') {
  const domain = String(domainField).split(',')[0].replace('@', '').trim();
  const checkedAt = new Date().toISOString();
  if (!(await dnsWorks())) return { status: 'network-unavailable', checkedAt, note: 'This server cannot reach the internet (DNS failed). Run it on a normal network.', openings: [] };
  try {
    const jobs = await atsJobs(company, domain);
    if (jobs.length) return { status: 'verified-openings-found', checkedAt, sourceType: 'public-ats-feed', openings: jobs, note: `Found ${jobs.length} published vacancy record(s) from a public ${jobs[0].source} job-board feed. Check the linked listing for current availability.` };
  } catch {}
  const s = slug(company);
  const urls = [domain && `https://${domain}/careers`, domain && `https://${domain}/jobs`, domain && `https://careers.${domain}`, domain && `https://jobs.${domain}`].filter(Boolean);
  for (const u of urls) {
    try {
      const page = await text(u);
      if (!page) continue;
      const html = page.html;
      const noJobs = /no (open )?(positions|roles|jobs)|currently no openings/i.test(html);
      const hits = (html.match(ROLE) || []).length;
      const links = [...html.matchAll(/href=["']([^"']+)["'][^>]*>([\s\S]{0,250}?)<\/a>/gi)]
        .map((m) => ({ url: new URL(m[1], page.url).toString(), title: clean(m[2], 140) }))
        .filter((x) => x.title && new RegExp(ROLE.source, 'i').test(x.title));
      ROLE.lastIndex = 0;
      return { status: noJobs ? 'page-says-no-openings' : 'careers-page-needs-review', url: page.url, roleHits: hits, checkedAt, sourceType: 'careers-page-text-only', openings: [], possibleLinks: links.slice(0, 15), note: noJobs ? 'Careers page says there are no openings.' : `Careers page found, but no structured job-board feed was identified. ${links.length} possible role links need manual review; keyword hits are not confirmed vacancies.` };
    } catch {}
  }
  return { status: 'no-careers-page-found', checkedAt, openings: [], note: `No public ATS feed or common careers URL was found for ${company}. Check the company site manually.` };
}
