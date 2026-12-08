export type CvFacts = { name: string; email: string; skills: string[]; schools: string[]; companies: string[]; industries: string[] };
export function parseCv(text: string): CvFacts;
export const keywords: (s: string) => string[];
export const first: (s: string) => string;
export const profileText: (p: any) => string;
export function hiringLine(f: any): string;
export function makeDraft(f: any, p: any): { subject: string; body: string };
export function rank(f: any, p: any): { score: number; reasons: string[]; sharedSchools: string[]; sharedCos: string[] };
export function rankAll(founders: any[], p: any): any[];
