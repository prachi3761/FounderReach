// One implementation of CV parsing, ranking and drafting. The React app and the API server both import this file.
import lex from './lexicon.mjs';

const build = (items) => items.map((i) => ({ label: i.label, re: new RegExp(i.re, i.cs ? '' : 'i') }));
const SCHOOLS = build(lex.schools);
const COMPANIES = build(lex.companies);
const INDUSTRY_TERMS = [
  ['FinTech', /fintech|payments?|lending|insurtech|banking/i], ['AI', /\bai\b|machine learning|\bllm|\bnlp\b|deep learning/i],
  ['SaaS', /saas|b2b software/i], ['HealthTech', /health ?tech|healthcare|biotech|diagnostic/i], ['EdTech', /ed ?tech|education/i],
  ['E-commerce', /e-?commerce|d2c|marketplace|retail/i], ['Logistics', /logistics|supply chain|trucking/i],
  ['Climate', /climate|clean ?tech|\bev\b|electric|energy/i], ['SpaceTech', /space ?tech|aerospace|rocket/i],
  ['AgriTech', /agri ?tech|agriculture|farm/i], ['Web3', /web3|blockchain|crypto/i], ['Robotics', /robotic|automation/i],
];

/** Transparent CV reader: lexicon matches over the text. Every fact is shown and editable in the UI. */
export function parseCv(text) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const first = lines[0] ?? '';
  const name = first.split(/\s+/).length <= 4 && !/resume|curriculum|@|http|\d/i.test(first) ? first : '';
  const email = String(text || '').match(/[\w.+-]+@[\w-]+\.[\w.-]+/)?.[0] ?? '';
  const skills = lex.skills.filter((s) => new RegExp(`(^|[^a-z])${s.replace(/[.+]/g, '\\$&')}([^a-z]|$)`, 'i').test(text));
  return {
    name, email, skills,
    schools: SCHOOLS.filter((s) => s.re.test(text)).map((s) => s.label),
    companies: COMPANIES.filter((c) => c.re.test(text)).map((c) => c.label),
    industries: INDUSTRY_TERMS.filter(([, re]) => re.test(text)).map(([l]) => l),
  };
}

const STOP = new Set(['and', 'the', 'for', 'with', 'from', 'this', 'that', 'you', 'your', 'are', 'was', 'have', 'has', 'into', 'our', 'their', 'work', 'company', 'experience', 'india', 'startup']);
export const keywords = (s) => Array.from(new Set((String(s || '').toLowerCase().match(/[a-z][a-z0-9+#.-]{2,}/g) || []).filter((x) => !STOP.has(x))));
export const first = (s) => String(s || '').trim().split(/\s+/)[0] || 'there';
export const profileText = (p) => [p.cvText, p.education, p.experience, p.skills, p.interests, p.about].join(' ');

/** Only mention hiring when the record has a dated, sourced opening. Never claims a vacancy otherwise. */
export function hiringLine(f) {
  return f.openings && f.hiringCheckedAt && !/not (specified|captured)/i.test(f.openings)
    ? `I saw ${f.company} listed ${f.openings.split(';')[0].trim().toLowerCase()} roles recently.` : '';
}

export function makeDraft(f, p) {
  const cv = parseCv(profileText(p));
  const typed = String(p.skills || '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
  const skillList = (typed.length ? typed : cv.skills).slice(0, 3);
  const skills = skillList.length > 1 ? `${skillList.slice(0, -1).join(', ')} and ${skillList[skillList.length - 1]}` : skillList[0] || '';
  const role = String(p.targetRole || '').trim();
  const edu = String(p.education || '').trim();
  const about = String(p.about || '').trim() || (edu ? (/,/.test(edu) ? `My education: ${edu}.` : `I am a student at ${edu}.`) : 'I am exploring early-career opportunities in this space.');
  const subject = role ? `${role} interest at ${f.company}` : `Question about ${f.company}`;
  const sc = (f.education || []).find((x) => cv.schools.includes(x));
  const co = (f.pastCompanies || []).find((x) => cv.companies.includes(x));
  const shared = sc ? `I noticed we both studied at ${sc}.` : co ? `I noticed we have both worked at ${co}.` : '';
  const sector = f.industry && f.industry !== 'Not listed' ? ` in ${f.industry}` : '';
  const hook = `I have been reading about ${f.company}'s work${sector} and wanted to learn more from someone building it.`;
  const open = hiringLine(f);
  const bg = skills ? `My background includes ${skills}.` : 'I have been building projects and have a strong interest in the space.';
  const askRole = role ? `whether there may be a way for me to contribute as ${/^[aeiou]/i.test(role) ? 'an' : 'a'} ${role.toLowerCase()}` : 'whether there may be a way for me to contribute';
  const name = p.name || '[Your name]';
  const body = `Hi ${first(f.name)},\n\nMy name is ${name}. ${about}\n\n${shared ? shared + ' ' : ''}${hook}${open ? ' ' + open : ''}\n\n${bg} I would be grateful for 15 minutes to hear about your journey at ${f.company} and ${askRole}.\n\nThank you for your time.\n\nBest,\n${name}`;
  return { subject, body };
}

export function rank(f, p) {
  const text = [p.education, p.experience, p.skills, p.interests, p.targetRole, p.targetIndustries, p.location, p.about, p.cvText].join(' ').toLowerCase();
  const words = keywords(text);
  const corpus = (f.company + ' ' + f.industry + ' ' + f.role + ' ' + f.bio + ' ' + (f.openings || '') + ' ' + (f.companyAbout || '')).toLowerCase();
  const matches = words.filter((w) => w.length > 3 && corpus.includes(w));
  const industryMatches = keywords(p.targetIndustries).filter((w) => corpus.includes(w));
  const skillMatches = keywords(p.skills).filter((w) => corpus.includes(w));
  const targetMatches = keywords(p.targetRole).filter((w) => corpus.includes(w));
  const exactIndustry = String(p.targetIndustries || '').toLowerCase().split(/[,/|]/).map((x) => x.trim()).filter(Boolean)
    .some((x) => f.industry.toLowerCase().includes(x) || x.includes(f.industry.toLowerCase()));
  const cv = parseCv(profileText(p) + ' ' + p.education + ' ' + p.experience);
  const sharedSchools = (f.education || []).filter((x) => cv.schools.includes(x));
  const sharedCos = (f.pastCompanies || []).filter((x) => cv.companies.includes(x));
  const connectionBonus = Math.min(30, sharedSchools.length * 20 + sharedCos.length * 16);
  const score = Math.min(98, connectionBonus + Math.max(35, Math.round(42 + Math.min(20, industryMatches.length * 8) + Math.min(18, skillMatches.length * 5) + Math.min(12, targetMatches.length * 4) + (exactIndustry ? 16 : 0) + Math.min(8, matches.length))));
  const reasons = [];
  sharedSchools.forEach((x) => reasons.push(`Shared college: you both list ${x}.`));
  sharedCos.forEach((x) => reasons.push(`Shared past employer: you both list ${x}.`));
  if (exactIndustry) reasons.push(`Industry preference aligns with ${f.industry}.`);
  if (industryMatches.length) reasons.push(`Your target areas overlap with ${industryMatches.slice(0, 3).join(', ')}.`);
  if (skillMatches.length) reasons.push(`Potential skill relevance: ${skillMatches.slice(0, 3).join(', ')}.`);
  if (targetMatches.length) reasons.push("Your target role overlaps with the company's public profile.");
  if (!reasons.length) reasons.push(`Relevant Indian startup in ${f.industry}; explore the founder's background and company fit.`);
  return { score, reasons, sharedSchools, sharedCos };
}

export const rankAll = (founders, p) => founders.map((f) => ({ ...f, ...rank(f, p) })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
