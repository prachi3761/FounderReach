// Thin client for the FounderReach API. If the server is not running, callers fall back to browser storage.
const CID_KEY = 'founderreach-client-id';
const TOKEN_KEY = 'founderreach-auth-token';
export function clientId(): string {
  try {
    let v = localStorage.getItem(CID_KEY);
    if (!v) { v = crypto.randomUUID(); localStorage.setItem(CID_KEY, v); }
    return v;
  } catch { return 'anonymous-session'; }
}

async function req<T>(method: string, url: string, body?: unknown, timeoutMs = 8000): Promise<T> {
  const res = await fetch(url, {
    method, signal: AbortSignal.timeout(timeoutMs),
    headers: { 'Content-Type': 'application/json', 'x-client-id': clientId(), ...(localStorage.getItem(TOKEN_KEY) ? { Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY)}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null; try { json = JSON.parse(text); } catch { /* not json: server absent or a proxy error page */ }
  if (!res.ok || json === null) throw new Error(json?.error || `Server unavailable (${res.status})`);
  return json as T;
}

export type Health = { ok: boolean; storage: string; founders: number; mail: string; dns: boolean; ai?: {enabled:boolean;model:string;provider?:string} };
export type ServerEvent = { id: number; founder_id: string | null; type: string; detail: string; at: string };
export const api = {
  register: (email:string,password:string) => req<{token:string;user:{id:string;email:string}}>('POST','/api/auth/register',{email,password}),
  login: (email:string,password:string) => req<{token:string;user:{id:string;email:string}}>('POST','/api/auth/login',{email,password}),
  logout: () => req<{ok:boolean}>('POST','/api/auth/logout',{}),
  health: () => req<Health>('GET', '/api/health', undefined, 2500),
  state: () => req<{ profile: any | null; drafts: any[] }>('GET', '/api/state'),
  checks: () => req<{ email: Record<string, any>; hiring: Record<string, any> }>('GET', '/api/checks'),
  putProfile: (p: unknown) => req<{ ok: true }>('PUT', '/api/profile', p),
  putDrafts: (drafts: unknown[]) => req<{ drafts: any[] }>('PUT', '/api/drafts', { drafts }),
  events: () => req<{ events: ServerEvent[] }>('GET', '/api/events'),
  testSend: (b: { to: string; subject: string; body: string; founderId?: string }) => req<{ ok: true; mode: 'smtp' | 'dry-run'; note?: string }>('POST', '/api/test-send', b, 20000),
  verifyEmail: (founderId: string) => req<any>('POST', '/api/verify-email', { founderId }, 30000),
  hiringCheck: (company: string) => req<any>('POST', '/api/hiring-check', { company }, 60000),
  aiStatus: () => req<{enabled:boolean;model:string;provider?:string}>('GET','/api/ai/status'),
  aiParse: (text: string) => req<any>('POST','/api/ai/parse',{text},95000),
  aiDraft: (founderId: string, profile: unknown) => req<{subject:string;body:string}>('POST','/api/ai/draft',{founderId,profile},95000),
  aiRank: (profile: unknown) => req<any>('POST','/api/ai/rank',{profile},95000),
};
