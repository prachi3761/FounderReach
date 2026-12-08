// Hosted Gemini API integration. The API key stays on the server and is never sent to the browser.
const apiKey = () => process.env.GEMINI_API_KEY || '';
const model = () => process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const endpoint = () => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model())}:generateContent`;
export const aiConfig = () => ({ provider: 'Google Gemini', enabled: Boolean(apiKey()), model: model() });

export async function askGemini(prompt) {
  if (!apiKey()) throw new Error('Gemini AI is not configured. Add GEMINI_API_KEY to your server .env file.');
  const response = await fetch(endpoint(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey() },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
    }),
    signal: AbortSignal.timeout(60000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data?.error?.message || `Gemini API returned ${response.status}`;
    throw new Error(message);
  }
  const output = data?.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('');
  if (!output) throw new Error('Gemini returned an empty response. Check API quota and model availability.');
  try { return JSON.parse(output); }
  catch {
    const cleaned = output.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    try { return JSON.parse(cleaned); } catch { throw new Error('Gemini returned invalid JSON. Please retry.'); }
  }
}

export async function aiParse(text) {
  const prompt = `Extract facts from this CV. Do not invent anything. Return JSON with keys name, email, education, experience, skills (array), interests (array), targetIndustries (array), targetRole. Use empty strings/arrays when absent.\nCV:\n${String(text).slice(0, 18000)}`;
  return askGemini(prompt);
}
export async function aiDraft(founder, profile) {
  const prompt = `Write a concise, genuine cold email draft. Use only supplied facts; do not invent shared connections, vacancies, credentials or achievements. Ask for a brief conversation. Return JSON {subject,body}. Founder/company: ${JSON.stringify({name:founder.name,role:founder.role,company:founder.company,industry:founder.industry,bio:founder.bio,openings:founder.openings,linkedin:founder.linkedin})}. Candidate: ${JSON.stringify({name:profile.name,education:profile.education,experience:profile.experience,skills:profile.skills,interests:profile.interests,targetRole:profile.targetRole,about:profile.about,cvText:String(profile.cvText||'').slice(0,7000)})}`;
  return askGemini(prompt);
}
export async function aiRank(founders, profile, rankAll) {
  const candidates = rankAll(founders, profile).slice(0, 30).map((f) => ({id:f.id,name:f.name,company:f.company,role:f.role,industry:f.industry,bio:String(f.bio||'').slice(0,500),openings:f.openings||''}));
  const prompt = `Rank these candidate founders for this person's background and target role. Score each 0-100 using only evidence. Give concise reasons, do not infer open vacancies. Return JSON {ranked:[{id,score,reasons:[string]}]}. Person: ${JSON.stringify({education:profile.education,experience:profile.experience,skills:profile.skills,interests:profile.interests,targetRole:profile.targetRole,targetIndustries:profile.targetIndustries,cvText:String(profile.cvText||'').slice(0,5000)})}. Candidates: ${JSON.stringify(candidates)}`;
  return askGemini(prompt);
}
