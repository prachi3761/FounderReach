import React, { useEffect, useMemo, useRef, useState } from 'react';
import foundersData from './data/founders.json';
import { api, type ServerEvent } from './api';
import verificationData from './data/verification.json';
import hiringCheck from './data/hiring-check.json';
import { parseCv, rank, makeDraft, profileText, keywords, first } from '../shared/engine.mjs';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.js?url';

(pdfjsLib as any).GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type Founder = {
  id: string; name: string; company: string; role: string; industry: string;
  contactInfo: string; contactType: string; directEmail: string; generalEmail: string;
  domain: string; linkedin: string; bio: string; sources: string[]; location: string; verificationStatus:string;
  companyLinkedin?: string; linkedinSource?: string; conflictNote?: string; selfSourced?: boolean; sourcedAt?: string; education?: string[]; pastCompanies?: string[]; altEmails?: string[]; locationSource?: string; foundingTeam?: string; companyAbout?: string; hiringStatus?: string; openings?: string; hiringSource?: string; hiringOrigin?: string; hiringNote?: string; hiringCheckedAt?: string;
};
type Ver = { address: string; status: string; checks: Record<string, unknown>; checkedAt: string };
const VER = verificationData as Record<string, Ver>;
const VER_LABEL: Record<string, string> = { 'unchecked': 'Syntax OK · mailbox not checked', 'mx-ok': 'Domain has mail server', 'no-mx': 'No mail server (do not use)', 'role-account': 'Shared inbox, not a personal address', 'free-mail': 'Free-mail address, not company-verified', 'syntax-invalid': 'Invalid format', 'smtp-valid': 'Mailbox accepted', 'catch-all': 'Catch-all domain, uncertain', 'smtp-invalid': 'Mailbox rejected (do not use)' };
type HC = { status: string; url?: string; roleHits?: number; note: string; checkedAt: string; openings?: {title:string;location:string;department?:string;url:string;description?:string;source:string}[]; possibleLinks?: {title:string;url:string}[] };
const HCHECK = hiringCheck as Record<string, HC>;
const hcOf = (company: string): HC | undefined => LIVE.hiring[company] || HCHECK[company];
// Results from server-side checks override the bundled snapshot.
const LIVE: { email: Record<string, Ver>; hiring: Record<string, HC> } = { email: {}, hiring: {} };
const verOf = (id: string): Ver | undefined => LIVE.email[id] || VER[id];

type Profile = { name:string; education:string; experience:string; skills:string; interests:string; targetRole:string; targetIndustries:string; location:string; about:string; cvText:string; cvName:string; testEmail:string };
type Draft = { founderId:string; subject:string; body:string; status:'Draft'|'Reviewed'|'Test sent'|'Contacted (simulated)'|'Replied'|'Meeting'|'Archived'; updatedAt:string; note?:string; followUpAt?:string };
const STATUSES=['Draft','Reviewed','Test sent','Contacted (simulated)','Replied','Meeting','Archived'] as const;
const founders = foundersData as Founder[];
const emptyProfile:Profile = {name:'',education:'',experience:'',skills:'',interests:'',targetRole:'',targetIndustries:'',location:'',about:'',cvText:'',cvName:'',testEmail:''};
const KEY_PROFILE='india-outreach-profile-v1', KEY_DRAFTS='india-outreach-drafts-v1';

function downloadCsv(){
  const headers=['Founder','Company','Role','Industry','Location','Contact','Contact type','LinkedIn','Verification status','Education','Past companies','Email check','Location source'];
  const rows=founders.map(f=>[f.name,f.company,f.role,f.industry,f.location,f.contactInfo,f.contactType,f.linkedin,f.verificationStatus,(f.education||[]).join('; '),(f.pastCompanies||[]).join('; '),verOf(f.id)?.status||'not run',f.locationSource||'']);
  const csv=[headers,...rows].map(r=>r.map(v=>'"'+String(v||'').replace(/"/g,'""')+'"').join(',')).join('\n');
  const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'})); a.download='india-startup-founder-directory.csv'; a.click(); URL.revokeObjectURL(a.href);
}

export default function App(){
  const [showLanding,setShowLanding]=useState(true);
  const [authRequested,setAuthRequested]=useState(false);
  const [authToken,setAuthToken]=useState(()=>localStorage.getItem('founderreach-auth-token')||'');
  const [authMode,setAuthMode]=useState<'login'|'register'>('login');
  const [authEmail,setAuthEmail]=useState(''),[authPassword,setAuthPassword]=useState(''),[authBusy,setAuthBusy]=useState(false),[authError,setAuthError]=useState('');
  const submitAuth=async(e:React.FormEvent)=>{e.preventDefault();setAuthBusy(true);setAuthError('');try{const r=authMode==='register'?await api.register(authEmail,authPassword):await api.login(authEmail,authPassword);localStorage.setItem('founderreach-auth-token',r.token);setAuthToken(r.token);setAuthRequested(false);}catch(err:any){setAuthError(err.message||'Authentication failed.');}finally{setAuthBusy(false)}};
  const signOut=async()=>{try{await api.logout()}catch{}localStorage.removeItem('founderreach-auth-token');setAuthToken('');setMode('checking');hydrated.current=false;};
  const [tab,setTab]=useState<'background'|'discover'|'drafts'|'tracker'>('background');
  const [profile,setProfile]=useState<Profile>(()=>{try{return {...emptyProfile,...JSON.parse(localStorage.getItem(KEY_PROFILE)||'{}')}}catch{return emptyProfile}});
  const [drafts,setDrafts]=useState<Draft[]>(()=>{try{return JSON.parse(localStorage.getItem(KEY_DRAFTS)||'[]')}catch{return []}});
  const [query,setQuery]=useState(''),[industry,setIndustry]=useState('All industries'),[selected,setSelected]=useState<Founder|null>(null);
  const [draftId,setDraftId]=useState<string|null>(null),[notice,setNotice]=useState('');
  useEffect(()=>localStorage.setItem(KEY_PROFILE,JSON.stringify(profile)),[profile]);
  useEffect(()=>localStorage.setItem(KEY_DRAFTS,JSON.stringify(drafts)),[drafts]);
  // ---- Backend sync: SQLite via the API when it is running, browser storage otherwise ----
  const [mode,setMode]=useState<'checking'|'server'|'offline'>('checking');
  const [srv,setSrv]=useState<{mail:string;ai?:{enabled:boolean;model:string}}|null>(null);
  const [events,setEvents]=useState<ServerEvent[]>([]);
  const [busy,setBusy]=useState('');
  const [aiScores,setAiScores]=useState<Record<string,{score:number;reasons:string[]}>>({});
  const [,bump]=useState(0);
  const hydrated=useRef(false);
  const refreshEvents=()=>api.events().then(r=>setEvents(r.events)).catch(()=>{});
  useEffect(()=>{if(!authToken)return;let dead=false;(async()=>{try{
    const h=await api.health();const st=await api.state();const ck=await api.checks();if(dead)return;
    LIVE.email=ck.email as Record<string,Ver>;LIVE.hiring=ck.hiring as Record<string,HC>;
    if(st.profile)setProfile(p=>({...p,...st.profile}));else if(profile.name||profile.cvText)await api.putProfile(profile);
    if(st.drafts.length)setDrafts(st.drafts);else if(drafts.length)await api.putDrafts(drafts);
    setSrv(h);setMode('server');hydrated.current=true;bump(x=>x+1);refreshEvents();
  }catch{if(!dead)setMode('offline')}})();return()=>{dead=true}},[authToken]);
  useEffect(()=>{if(!authToken||mode!=='server'||!hydrated.current)return;const t=setTimeout(()=>{api.putProfile(profile).catch(()=>setMode('offline'))},700);return()=>clearTimeout(t)},[profile,mode,authToken]);
  useEffect(()=>{if(!authToken||mode!=='server'||!hydrated.current)return;const t=setTimeout(()=>{api.putDrafts(drafts).then(refreshEvents).catch(()=>setNotice('Could not save to the server. Changes are kept in this browser.'))},700);return()=>clearTimeout(t)},[drafts,mode,authToken]);
  const runEmailCheck=async(f:Founder)=>{setBusy('e'+f.id);try{const r=await api.verifyEmail(f.id);LIVE.email[f.id]=r as Ver;bump(x=>x+1);setNotice(`Email check: ${VER_LABEL[r.status]||r.status}`);refreshEvents()}catch(e:any){setNotice(e.message||'Email check failed')}setBusy('')};
  const runHiringCheck=async(f:Founder)=>{setBusy('h'+f.id);try{const r=await api.hiringCheck(f.company);LIVE.hiring[f.company]=r as HC;bump(x=>x+1);setNotice(r.note);refreshEvents()}catch(e:any){setNotice(e.message||'Hiring check failed')}setBusy('')};
  const rerankWithAI=async()=>{
    setBusy('ai-rank');
    try{
      const raw=await api.aiRank(profile);
      const parsed=typeof raw==='string'?JSON.parse(raw):raw;
      const next:Record<string,{score:number;reasons:string[]}>={};
      for(const item of (parsed.ranked||[])){if(item.id)next[item.id]={score:Math.max(0,Math.min(100,Number(item.score)||0)),reasons:Array.isArray(item.reasons)?item.reasons:[]};}
      if(!Object.keys(next).length)throw new Error('AI returned no ranked profiles');
      setAiScores(next);setNotice(`Gemini AI (${srv?.ai?.model||'Gemini'}) reranked ${Object.keys(next).length} relevant founder profiles.`);
    }catch(e:any){setNotice(e.message||'AI matching unavailable. Check your Gemini API key and quota.')}
    setBusy('');
  };
  const enhanceDraftWithAI=async()=>{
    if(!chosen)return;
    setBusy('ai'+chosen.id);
    try{
      const result=await api.aiDraft(chosen.id,profile);
      if(!result.subject||!result.body)throw new Error('AI returned an incomplete draft');
      updateDraft(chosen.id,{subject:result.subject,body:result.body,status:'Draft'});
      setNotice('Draft enhanced with Google Gemini AI. Review every detail before use.');
    }catch(e:any){setNotice(e.message||'AI draft unavailable. Check your Gemini API key and quota.')}
    setBusy('');
  };
  const sendTest=async()=>{
    if(!chosen||!activeDraft){setNotice('Choose an email draft first.');return}
    if(!/.+@.+\..+/.test(profile.testEmail)){setNotice('Enter your own valid email address first.');return}
    if(busy==='test-send')return;
    const followUpAt=new Date(Date.now()+7*864e5).toISOString();
    setBusy('test-send');
    try{
      if(mode==='server'){
        await api.putProfile(profile);
        const r=await api.testSend({to:profile.testEmail,subject:activeDraft.subject,body:activeDraft.body,founderId:chosen.id});
        updateDraft(chosen.id,{status:'Test sent',followUpAt});
        setNotice(r.mode==='smtp'?`Test email sent to ${profile.testEmail}.`:'Test saved to the server outbox. Configure SMTP in .env to deliver it.');
        refreshEvents();
      }else{
        const mailto=`mailto:${encodeURIComponent(profile.testEmail)}?subject=${encodeURIComponent(activeDraft.subject)}&body=${encodeURIComponent(activeDraft.body)}`;
        window.location.href=mailto;
        updateDraft(chosen.id,{status:'Test sent',followUpAt});
        setNotice('Your email app should open with the test addressed to you. Send it from your email app.');
      }
    }catch(e:any){
      setNotice(e?.message||'Test email could not be prepared. Check the server and SMTP settings.');
    }finally{
      setBusy('');
    }
  };
  useEffect(()=>{if(!notice)return;const t=setTimeout(()=>setNotice(''),3200);return()=>clearTimeout(t)},[notice]);
  const industries=useMemo(()=>['All industries',...Array.from(new Set(founders.map(f=>f.industry))).sort()],[]);
  const ranked=useMemo(()=>founders.map(f=>({...f,...rank(f,profile),...(aiScores[f.id]||{})})).sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name)),[profile,aiScores]);
  const visible=ranked.filter(f=>(industry==='All industries'||f.industry===industry)&&(`${f.name} ${f.company} ${f.industry} ${f.bio} ${f.openings||''}`.toLowerCase().includes(query.toLowerCase())));
  const draftFor=(id:string)=>drafts.find(d=>d.founderId===id);
  const startDraft=(f:Founder)=>{const existing=draftFor(f.id);if(!existing){const d=makeDraft(f,profile);setDrafts(ds=>[...ds,{founderId:f.id,...d,status:'Draft',updatedAt:new Date().toISOString()}]);}setDraftId(f.id);setSelected(null);setTab('drafts')};
  const updateDraft=(id:string,patch:Partial<Draft>)=>setDrafts(ds=>ds.map(d=>d.founderId===id?{...d,...patch,updatedAt:new Date().toISOString()}:d));
  const chosen=founders.find(f=>f.id===draftId)||null;
  const activeDraft=chosen?draftFor(chosen.id):undefined;
  const setField=(k:keyof Profile,v:string)=>setProfile(p=>({...p,[k]:v}));
  const readFile=async(file:File)=>{
    try{
      let extracted='';
      const lower=file.name.toLowerCase();
      if(file.type==='text/plain'||/\.(txt|md)$/i.test(lower)){
        extracted=await file.text();
      }else if(file.type==='application/pdf'||lower.endsWith('.pdf')){
        const data=new Uint8Array(await file.arrayBuffer());
        const pdf=await (pdfjsLib as any).getDocument({data}).promise;
        const pages:string[]=[];
        for(let pageNo=1;pageNo<=pdf.numPages;pageNo++){
          const page=await pdf.getPage(pageNo);
          const content=await page.getTextContent();
          pages.push(content.items.map((item:any)=>item.str||'').join(' '));
        }
        extracted=pages.join('\n');
        if(!extracted.trim()) throw new Error('No selectable text found. This may be a scanned/image-only PDF.');
      }else if(/\.(docx?)$/i.test(lower)){
        const mammoth=await import('mammoth');
        const result=await mammoth.extractRawText({arrayBuffer:await file.arrayBuffer()});
        extracted=result.value||'';
      }else{
        throw new Error('Please upload a PDF, DOCX, DOC, TXT or MD file.');
      }
      if(!extracted.trim()) throw new Error('No readable text was found in this file.');
      let facts=parseCv(extracted);
      if(mode==='server'&&srv?.ai?.enabled){
        try{
          const aiFacts=await api.aiParse(extracted);
          facts={...facts,name:aiFacts.name||facts.name,email:aiFacts.email||facts.email,schools:aiFacts.education?[aiFacts.education]:facts.schools,companies:aiFacts.experience?[aiFacts.experience]:facts.companies,skills:Array.isArray(aiFacts.skills)?aiFacts.skills:facts.skills,industries:Array.isArray(aiFacts.targetIndustries)?aiFacts.targetIndustries:facts.industries};
          setProfile(p=>({...p,interests:p.interests||((aiFacts.interests||[]).join(', ')),targetRole:p.targetRole||aiFacts.targetRole||''}));
        }catch{/* deterministic parser remains available if Gemini is unavailable */}
      }
      setProfile(p=>({...p,cvText:extracted,cvName:file.name,name:p.name||facts.name,education:p.education||facts.schools.join(', '),experience:p.experience||facts.companies.join(', '),skills:p.skills||facts.skills.join(', '),targetIndustries:p.targetIndustries||facts.industries.join(', '),testEmail:p.testEmail||facts.email}));
      setTab('discover');
      setNotice(`Resume text extracted from ${file.name}. Matching recommendations are updated automatically.`);
    }catch(error){
      const message=error instanceof Error?error.message:'Could not read this file.';
      setProfile(p=>({...p,cvName:file.name}));
      setNotice(`${message} You can paste the resume text into the CV text box instead.`);
    }
  };
  const cvFacts=useMemo(()=>parseCv(profileText(profile)+' '+profile.education+' '+profile.experience),[profile]);
  const extracted=useMemo(()=>{const t=[profile.cvText,profile.education,profile.experience,profile.skills,profile.interests,profile.about].join(' ');return keywords(t)},[profile]);
  const counts={draft:drafts.filter(d=>d.status==='Draft').length,reviewed:drafts.filter(d=>d.status==='Reviewed').length,test:drafts.filter(d=>d.status==='Test sent').length,replied:drafts.filter(d=>d.status==='Replied').length,meeting:drafts.filter(d=>d.status==='Meeting').length,contacted:drafts.filter(d=>d.status==='Contacted (simulated)').length};

  if(showLanding) return <div className="landing-page">
    <header className="landing-nav">
      <a className="landing-logo" href="#" onClick={e=>e.preventDefault()}><span className="landing-mark">F</span> FounderReach</a>
      <nav><a href="#how-it-works">How it works</a><a href="#features">Features</a><a href="#workflow">Workflow</a></nav>
      <div className="landing-actions"><button className="landing-signin" onClick={()=>{setAuthMode('login');setAuthRequested(true);setShowLanding(false)}}>Sign in</button><button className="landing-cta small" onClick={()=>{setAuthMode('register');setAuthRequested(true);setShowLanding(false)}}>Try it out <span>→</span></button></div>
    </header>
    <main>
      <section className="landing-hero">
        <div className="landing-kicker"><span></span> BUILT FOR INDIA'S STARTUP ECOSYSTEM</div>
        <h1>AI-powered founder<br/><em>outreach, made personal.</em></h1>
        <p>Find the right startup founders, understand what you have in common, and create thoughtful outreach that sounds like you.</p>
        <div className="landing-hero-actions"><button className="landing-cta" onClick={()=>{setAuthMode('register');setAuthRequested(true);setShowLanding(false)}}>Try it out <span>→</span></button><a href="#how-it-works">See how it works <span>↓</span></a></div>
        <div className="landing-proof"><span>✦</span> Resume-based matching <i/> <span>✦</span> Personalised email drafts <i/> <span>✦</span> Outreach tracking</div>
      </section>
      <section className="landing-workflow" id="how-it-works">
        <div className="landing-section-heading"><div className="landing-kicker">A SIMPLE, GUIDED WORKFLOW</div><h2>From your background<br/>to meaningful conversations.</h2><p>Everything you need to find relevant people and manage thoughtful outreach in one place.</p></div>
        <div className="landing-steps" id="workflow">
          <article><b>01</b><h3>Add your background</h3><p>Upload your resume and tell us a little about yourself.</p><span>CV parsing · Skills · Interests</span></article>
          <article><b>02</b><h3>Find the right founders</h3><p>Explore people ranked by relevance, shared experience and startup fit.</p><span>Founder profiles · Match reasons</span></article>
          <article><b>03</b><h3>Review your emails</h3><p>Generate personalised drafts, edit them, and approve before any test send.</p><span>AI-assisted · Human reviewed</span></article>
          <article><b>04</b><h3>Track your outreach</h3><p>Keep your drafts, follow-ups and conversations organised.</p><span>Pipeline · Activity log</span></article>
        </div>
      </section>
      <section className="landing-bottom" id="features"><div><div className="landing-kicker">YOUR OUTREACH WORKSPACE</div><h2>Less searching.<br/>More meaningful outreach.</h2></div><button className="landing-cta" onClick={()=>{setAuthMode('register');setAuthRequested(true);setShowLanding(false)}}>Create your workspace <span>→</span></button></section>
    </main>
    <footer className="landing-footer"><span>FounderReach</span><span>India startup founder outreach workspace</span></footer>
  </div>;

  if(!authToken||authRequested) return <div className="auth-shell"><div className="auth-brand"><span className="brandmark">m</span><span>Founder<span className="brand-light">Reach</span></span></div><section className="auth-card"><div className="eyebrow">INDIA STARTUP OUTREACH WORKSPACE</div><h1>{authMode==='login'?'Welcome back':'Create your account'}</h1><p>{authMode==='login'?'Log in to access your founder matching workspace.':'Sign up to save your CV profile, founder matches and outreach drafts.'}</p><form onSubmit={submitAuth}><label>Email address<input type="email" autoComplete="email" required value={authEmail} onChange={e=>setAuthEmail(e.target.value)} placeholder="you@example.com"/></label><label>Password<input type="password" autoComplete={authMode==='login'?'current-password':'new-password'} minLength={8} required value={authPassword} onChange={e=>setAuthPassword(e.target.value)} placeholder="At least 8 characters"/></label>{authError&&<div className="auth-error">{authError}</div>}<button className="primary wide" disabled={authBusy}>{authBusy?'Please wait…':authMode==='login'?'Log in':'Create account'}</button></form><div className="auth-switch">{authMode==='login'?"Don't have an account?":"Already have an account?"} <button onClick={()=>{setAuthMode(authMode==='login'?'register':'login');setAuthError('')}}>{authMode==='login'?'Sign up':'Log in'}</button></div><div className="auth-switch"><button onClick={()=>{setShowLanding(true);setAuthRequested(false);setAuthError('')}}>← Back to home</button></div><small className="auth-security">Passwords are securely hashed on the server. Your workspace is private to your account.</small></section></div>;

  return <div className="shell">
    
    <header className="topbar dashboard-topbar"><a className="brand" href="#" onClick={e=>{e.preventDefault();setTab('background')}}><span className="brandmark">m</span><span>Founder<span className="brand-light">Reach</span></span></a>
      <nav className="nav dashboard-nav" aria-label="Main workspace navigation">{([{id:'background',label:'Upload CV',n:'01'},{id:'discover',label:'Recommendations',n:'02'},{id:'drafts',label:'Email drafts',n:'03'},{id:'tracker',label:'Outreach tracker',n:'04'}] as const).map(x=><button key={x.id} className={tab===x.id?'active':''} onClick={()=>setTab(x.id)}><small>{x.n}</small>{x.label}</button>)}</nav>
      <div className="top-right"><span className="db-pill"><i/> India startup database · {founders.length}</span><span className="db-pill" title="Profile and tracker are saved in SQLite on the server when it is running"><i/> {mode==="server"?`Server · SQLite · mail ${srv?.mail}`:mode==="offline"?"Offline · browser storage":"Connecting…"}</span><button className="export" onClick={signOut}>Log out</button><button className="export" onClick={downloadCsv}>Export CSV ↓</button></div>
    </header>
    <main className="main">
      <div className="dashboard-heading">
      <div className="intro"><div><div className="eyebrow">INDIA STARTUP OUTREACH WORKSPACE</div><h1>{tab==='background'?'Build your founder outreach profile':tab==='discover'?'Recommended founders at hiring startups':tab==='drafts'?'Personalised emails, ready for review':tab==='tracker'?'Keep every conversation moving':'Find and verify founder emails'}</h1><p>{tab==='background'?'Add your background so recommendations and drafts reflect your actual experience.':tab==='discover'?'Your CV is matched automatically against the startup and hiring-role directory. Open a result to see the founder, company overview, listed openings, LinkedIn and contact details.':tab==='drafts'?'Review, edit and mark drafts. This assignment never sends email to real founders.':tab==='tracker'?'Track draft, review and follow-up status in one place.':'A practical, low-cost workflow for sourcing and validating founder contact details.'}</p></div><div className="intro-stat"><b>{founders.length}</b><span>founder / hiring contact profiles</span></div></div>
      </div>

      {tab==='background'&&<section className="profile-layout">
        <div className="panel form-panel"><div className="panel-head"><div><div className="eyebrow">STEP 1 · ADD YOUR BACKGROUND</div><h2>Your story, in your words.</h2><p>Upload a CV or enter a few details. You can edit every extracted fact.</p></div><span className="step-badge">01 / 04</span></div>
          <label className="upload"><input type="file" accept=".txt,.md,.pdf,.doc,.docx" onChange={e=>{const f=e.target.files?.[0];if(f)void readFile(f)}}/><span className="upload-icon">↥</span><span><b>{profile.cvName||'Upload your CV'}</b><small>Upload PDF, DOCX, DOC, TXT or MD · Resume text is extracted automatically</small></span><strong>Choose file</strong></label>
          <div className="form-grid">
            <label>Your name<input value={profile.name} onChange={e=>setField('name',e.target.value)} placeholder="e.g. Prachi Sharma"/></label>
            <label>Education<input value={profile.education} onChange={e=>setField('education',e.target.value)} placeholder="e.g. B.Tech, NSUT, 2027"/></label>
            <label>Previous experience<input value={profile.experience} onChange={e=>setField('experience',e.target.value)} placeholder="Internships, projects, companies"/></label>
            <label>Target role<input value={profile.targetRole} onChange={e=>setField('targetRole',e.target.value)} placeholder="e.g. Full Stack Developer Intern"/></label>
            <label>Skills<input value={profile.skills} onChange={e=>setField('skills',e.target.value)} placeholder="e.g. React, Node.js, MongoDB, Python"/></label>
            <label>Target industries<input value={profile.targetIndustries} onChange={e=>setField('targetIndustries',e.target.value)} placeholder="e.g. SaaS, AI, FinTech, HealthTech"/></label>
            <label>Interests<input value={profile.interests} onChange={e=>setField('interests',e.target.value)} placeholder="e.g. AI products, climate tech, fintech"/></label>
            <label>Preferred location<input value={profile.location} onChange={e=>setField('location',e.target.value)} placeholder="e.g. Bengaluru, Delhi, Remote"/></label>
            <label>Your email (for a test send)<input type="email" value={profile.testEmail} onChange={e=>setField('testEmail',e.target.value)} placeholder="you@example.com"/></label>
          </div>
          <label className="full-field">A little more about you<textarea rows={3} value={profile.about} onChange={e=>setField('about',e.target.value)} placeholder="What have you built? What kind of teams or problems excite you? Add facts you want reflected in outreach."/></label>
          <label className="full-field">Paste CV text for local fact extraction<textarea rows={5} value={profile.cvText} onChange={e=>setField('cvText',e.target.value)} onBlur={()=>{if(profile.cvText.trim().length>40){setTab('discover');setNotice('Profile matched. Recommended people are ready below.')}}} placeholder="Optional: review or edit the extracted resume text here. Recommendations update automatically."/></label>
          <div className="form-actions"><span className="muted">Saved automatically · Matches update from your profile</span><button className="primary" onClick={()=>setTab('discover')}>View recommendations <b>→</b></button></div>
        </div>
        <aside className="panel facts-panel"><div className="eyebrow">WHAT WE READ</div><h3>Facts we will use</h3><p>These facts drive the ranking and the emails.</p>{([['Education',cvFacts.schools],['Past companies',cvFacts.companies],['Skills',cvFacts.skills],['Interests / industries',cvFacts.industries]] as [string,string[]][]).map(([t,v])=><div key={t} style={{marginBottom:10}}><small><b>{t}</b></small><div className="fact-chips">{v.length?v.map(w=><span key={w}>{w}</span>):<small>None found. Add it in the form.</small>}</div></div>)}<small>Facts come from lexicon matching. Wrong or missing? Edit the form on the left.</small></aside>
      </section>}

      {tab==='discover'&&<section className="discover-layout">
        <div className="filters panel"><div className="searchbox"><span>⌕</span><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search founders, companies, skills…"/></div><select value={industry} onChange={e=>setIndustry(e.target.value)}>{industries.map(x=><option key={x}>{x}</option>)}</select><div className="result-count"><b>{visible.length}</b> matching founder / hiring contacts <button className="secondary" disabled={!srv?.ai?.enabled||busy==='ai-rank'} onClick={rerankWithAI}>{busy==='ai-rank'?'AI ranking…':'Rerank with Gemini AI'}</button></div></div>
        <div className="founder-list" aria-label="Founder recommendations">{visible.map((f,i)=><article className="founder-card" key={f.id}><div className="rank-number">{String(i+1).padStart(2,'0')}</div><div className="avatar">{f.name.split(' ').map(x=>x[0]).slice(0,2).join('')}</div><div className="founder-main"><div className="founder-title"><h3>{f.name}</h3><span className="match">{f.score}% match</span></div><p>{f.role} · <b>{f.company}</b></p><div className="meta"><span>{f.industry}</span><span>{f.location}</span></div>{f.openings&&<div className="reason"><b>Listed openings:</b> {f.openings}</div>}<div className="reason">{f.reasons[0]}</div></div><div className="card-actions"><button className="secondary" onClick={()=>setSelected(f)}>View profile</button><button className="icon-btn" title="Create email draft" onClick={()=>startDraft(f)}>↗</button></div></article>)}</div>
        <div className="footnote">Recommendations are ranked from your CV against the supplied Indian startup and hiring-role dataset. Hiring labels are reproduced from the uploaded December 2026 spreadsheet and have not been independently verified; confirm each opening on the company careers page before applying.</div>
      </section>}

      {tab==='drafts'&&<section className="draft-layout">
        <aside className="panel draft-queue"><div className="panel-head compact"><div><div className="eyebrow">YOUR OUTREACH</div><h2>{drafts.length} drafts</h2></div></div>{drafts.length===0?<div className="empty">No drafts yet. Find a founder and select “Create email draft”.</div>:drafts.map(d=>{const f=founders.find(x=>x.id===d.founderId)!;return <button key={d.founderId} className={`queue-row ${draftId===d.founderId?'selected':''}`} onClick={()=>setDraftId(d.founderId)}><span className="avatar small">{f.name.split(' ').map(x=>x[0]).slice(0,2).join('')}</span><span><b>{f.name}</b><small>{f.company}</small></span><em>{d.status}</em></button>})}</aside>
          <div className="panel editor">{activeDraft&&chosen?<><div className="editor-top"><div><div className="eyebrow">REVIEW BEFORE SENDING</div><h2>{chosen.name}</h2><p>{chosen.role} · {chosen.company}</p></div><a className="text-link" href={chosen.linkedin} target="_blank" rel="noreferrer">LinkedIn ↗</a></div><label>To / contact reference<input readOnly value={chosen.directEmail||chosen.generalEmail||chosen.domain||'No public email listed — use LinkedIn'}/></label><label>Subject<input value={activeDraft.subject} onChange={e=>updateDraft(chosen.id,{subject:e.target.value})}/></label><label>Test recipient — your own email<input type="email" value={profile.testEmail} onChange={e=>setField('testEmail',e.target.value)} placeholder="Enter your email to test the draft"/></label><label>Email body<textarea rows={13} value={activeDraft.body} onChange={e=>updateDraft(chosen.id,{body:e.target.value})}/></label><div className="editor-actions">
            <button type="button" className="secondary" onClick={()=>{const d=makeDraft(chosen,profile);updateDraft(chosen.id,{...d,status:'Draft'});setNotice('Draft regenerated.');}}>Regenerate</button>
            <button type="button" className="secondary" disabled={!srv?.ai?.enabled||busy==='ai'+chosen.id} onClick={enhanceDraftWithAI}>{busy==='ai'+chosen.id?'AI writing…':'Enhance with Gemini AI'}</button>
            <button type="button" className="secondary" onClick={async()=>{const text=`Subject: ${activeDraft.subject}\n\n${activeDraft.body}`;try{await navigator.clipboard.writeText(text);setNotice('Email draft copied.')}catch{setNotice('Clipboard access blocked by browser. Select and copy the email text manually.')}}}>Copy draft</button>
            <button type="button" className="secondary" onClick={()=>{updateDraft(chosen.id,{status:'Reviewed'});setNotice('Draft marked as reviewed.');}}>Mark reviewed</button>
            <button type="button" className="secondary" onClick={()=>{updateDraft(chosen.id,{status:'Contacted (simulated)',followUpAt:new Date(Date.now()+7*864e5).toISOString()});setNotice('Logged as contacted (simulated).');}}>Log as contacted (simulated)</button>
            <button type="button" className="primary" disabled={busy==='test-send'} onClick={sendTest}>{busy==='test-send'?'Preparing test…':mode==='server'?'Send test to myself':'Prepare test email to myself ↗'}</button>
          </div></>:<div className="empty large">Choose a draft from the left, or create one from a founder profile.</div>}</div>
        </section>}

      {tab==='tracker'&&<section className="tracker-layout tracker-workspace"><div className="stats-grid"><div className="stat-card"><small>Drafts</small><b>{counts.draft}</b></div><div className="stat-card"><small>Reviewed</small><b>{counts.reviewed}</b></div><div className="stat-card"><small>Test sends</small><b>{counts.test}</b></div><div className="stat-card"><small>Contacted (simulated)</small><b>{counts.contacted}</b></div><div className="stat-card"><small>Replies</small><b>{counts.replied}</b></div><div className="stat-card"><small>Meetings</small><b>{counts.meeting}</b></div></div><div className="panel tracker-table"><div className="panel-head compact"><div><div className="eyebrow">OUTREACH PIPELINE</div><h2>Founder follow-up</h2></div><span className="muted">{drafts.length} tracked</span></div>{drafts.length===0?<div className="empty">Your pipeline is empty. Create a draft from the founder list to start tracking.</div>:<div className="table-scroll"><table><thead><tr><th>Founder</th><th>Company</th><th>Contact</th><th>Status</th><th>Email check</th><th>Follow-up</th><th>Note</th><th>Last updated</th></tr></thead><tbody>{drafts.map(d=>{const f=founders.find(x=>x.id===d.founderId)!;return <tr key={d.founderId}><td><b>{f.name}</b></td><td>{f.company}</td><td>{f.directEmail||f.generalEmail||'LinkedIn'}</td><td><select value={d.status} onChange={e=>{const st=e.target.value as Draft['status'];updateDraft(f.id,{status:st,...(st==='Contacted (simulated)'?{followUpAt:new Date(Date.now()+7*864e5).toISOString()}:{})})}}>{STATUSES.map(s=><option key={s}>{s}</option>)}</select></td><td>{VER_LABEL[verOf(f.id)?.status||'unchecked']}</td><td>{d.followUpAt?new Date(d.followUpAt).toLocaleDateString():'—'}{d.followUpAt&&new Date(d.followUpAt)<=new Date()&&['Test sent','Contacted (simulated)'].includes(d.status)?' (due)':''}</td><td><input value={d.note||''} placeholder="What happened next?" onChange={e=>updateDraft(f.id,{note:e.target.value})}/></td><td>{new Date(d.updatedAt).toLocaleDateString()}</td></tr>})}</tbody></table></div>}</div>{mode==='server'&&<div className="panel" style={{marginTop:16}}><div className="eyebrow">ACTIVITY LOG · SAVED ON THE SERVER</div>{events.length?<ul>{events.slice(0,12).map(ev=><li key={ev.id}>{new Date(ev.at).toLocaleString()} · {ev.type.replace(/_/g,' ')}{ev.founder_id?` · ${founders.find(x=>x.id===ev.founder_id)?.name||ev.founder_id}`:''}{ev.detail?` · ${ev.detail}`:''}</li>)}</ul>:<p>No activity yet.</p>}</div>}</section>}
    </main>
    <footer><span>FounderReach · personalised founder outreach</span><span>CV-based recommendations · human-reviewed emails</span></footer>
    {selected&&<div className="modal-backdrop" onClick={()=>setSelected(null)}><section className="profile-modal" onClick={e=>e.stopPropagation()}><button className="close" onClick={()=>setSelected(null)}>×</button><div className="eyebrow">PERSON PROFILE · FOUNDER / CONTACT</div><h2>{selected.name}</h2><p className="modal-sub">{selected.role} · {selected.company}</p><div className="profile-tags">{selected.selfSourced&&<span>Self-sourced {selected.sourcedAt}</span>}<span>{selected.industry}</span><span>{selected.location}{selected.locationSource?' *':''}</span>{(selected.education||[]).map(x=><span key={x}>🎓 {x}</span>)}{(selected.pastCompanies||[]).map(x=><span key={x}>Ex-{x}</span>)}</div>{selected.locationSource&&<small>* {selected.locationSource}</small>}{selected.companyAbout?.trim()&&selected.companyAbout.trim()!==selected.bio?.trim()&&<><h3>About the startup</h3><p className="bio">{selected.companyAbout}</p></>}{selected.foundingTeam&&<><h3>Founding team</h3><p className="bio">{selected.foundingTeam}</p></>}<h3>Founder description / background</h3><p className="bio">{selected.bio}</p>{selected.openings&&<><h3>Hiring status & listed openings</h3><p className="bio">{selected.hiringStatus}<br/><b>Roles:</b> {selected.openings}<br/><small>Source: {selected.hiringSource} · {selected.hiringCheckedAt||'no check date'} · {selected.hiringOrigin||''}</small>{hcOf(selected.company)&&<><br/><small><b>Careers page check ({hcOf(selected.company)!.checkedAt.slice(0,10)}):</b> {hcOf(selected.company)!.note}{hcOf(selected.company)!.url&&<> <a href={hcOf(selected.company)!.url} target="_blank" rel="noreferrer">open ↗</a></>}</small></>}{(hcOf(selected.company)?.openings||[]).length>0&&<div className="live-openings"><b>Published openings found</b>{hcOf(selected.company)!.openings!.map((job,i)=><div className="live-job" key={job.url+i}><a href={job.url} target="_blank" rel="noreferrer">{job.title} ↗</a><small>{job.location}{job.department?` · ${job.department}`:''} · {job.source}</small>{job.description&&<small>{job.description}</small>}</div>)}</div>}{(hcOf(selected.company)?.possibleLinks||[]).length>0&&<div className="live-openings"><b>Possible roles — manual review required</b>{hcOf(selected.company)!.possibleLinks!.map((job,i)=><div className="live-job" key={job.url+i}><a href={job.url} target="_blank" rel="noreferrer">{job.title} ↗</a></div>)}</div>}</p></>}{selected.conflictNote&&<p className="safety">Source conflict: {selected.conflictNote}</p>}{selected.linkedinSource&&!selected.linkedin&&<p className="safety">LinkedIn: {selected.linkedinSource}.</p>}<h3>Why this profile may be relevant</h3><ul>{rank(selected,profile).reasons.map((r,i)=><li key={i}>{r}</li>)}</ul><h3>Email / contact details</h3><p className="bio">{selected.contactInfo||'No public contact information listed.'}<br/><b>Email check:</b> {VER_LABEL[verOf(selected.id)?.status||'unchecked']} · <b>Source status:</b> {selected.verificationStatus}{selected.altEmails&&selected.altEmails.length>0&&<><br/><b>Other address in sources:</b> {selected.altEmails.join(', ')}</>}</p>{mode==="server"&&<div className="modal-links"><button className="secondary" disabled={busy==='e'+selected.id} onClick={()=>runEmailCheck(selected)}>{busy==='e'+selected.id?'Checking…':'Run email check (server)'}</button><button className="secondary" disabled={busy==='h'+selected.id} onClick={()=>runHiringCheck(selected)}>{busy==='h'+selected.id?'Checking…':'Check careers page (server)'}</button></div>}<div className="modal-links">{selected.companyLinkedin&&<a href={selected.companyLinkedin} target="_blank" rel="noreferrer">Company LinkedIn ↗</a>}{selected.linkedin&&<a href={selected.linkedin} target="_blank" rel="noreferrer">LinkedIn profile ↗</a>}{selected.sources.map(s=><a key={s} href={s} target="_blank" rel="noreferrer">Research source ↗</a>)}</div><button className="primary wide" onClick={()=>startDraft(selected)}>Create personalised email →</button></section></div>}
    {notice&&<div className="toast">{notice}</div>}
  </div>;
}


