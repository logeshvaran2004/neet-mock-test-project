import express from 'express';
import { existsSync, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { createHash } from 'node:crypto';
import { extractText, getDocumentProxy } from 'unpdf';

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';
if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.warn('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set before database features can work.');
}
async function db(path: string, init: RequestInit = {}) {
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error('Database is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Render Environment.');
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json',
      ...(init.headers || {})
    }
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Supabase database error (${response.status}): ${body.slice(0, 500)}`);
  return body ? JSON.parse(body) : [];
}
const SUBJECTS = ['Physics','Chemistry','Botany','Zoology'];
const TYPES = ['Uploaded PDF','Verified PYQ','NCERT','Question bank','AI-generated'];
const enc = (v: string) => encodeURIComponent(v);

async function add(q: any) {
  if (!SUBJECTS.includes(q.subject) || !q.text || q.options?.length !== 4) return 0;
  const norm = (s: string) => String(s).toLowerCase().replace(/[^\p{L}\p{N}+\-=^/.]/gu, '');
  const hash = createHash('sha1').update(norm(q.text) + q.options.map(norm).sort().join('|') + (q.image || '')).digest('hex');
  const answer = [0,1,2,3].includes(q.answer) ? q.answer : null;
  const rows = await db('q?on_conflict=hash', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify([{ hash, subject:q.subject, chapter:q.chapter || '', topic:q.topic || '',
      difficulty:q.difficulty || 'Unrated', year:q.year || null, type:q.type || 'Question bank',
      source:q.source || 'Unspecified', text:q.text, options:q.options, answer,
      explanation:q.explanation || '', image:q.image || null }])
  });
  return rows.length ? 1 : 0;
}

async function seed() {
  for (const file of ['seed.json', 'seed2.json']) {
    if (!existsSync(file)) continue;
    const items = JSON.parse(readFileSync(file, 'utf8'));
    for (const q of items) await add(q);
  }
}
seed().then(() => console.log('Seed import complete')).catch(e => console.error('Seed import failed:', e.message));

// Numbered questions with options labelled (1)-(4)
export function parse(text: string, key: string) {
  const answers = new Map([...key.matchAll(/(\d+)\s*[-.:)]\s*\(?([1-4])\)?/g)].map(m => [+m[1], +m[2] - 1]));
  return text.split(/(?:^|\n)\s*(?=\d{1,3}\s*[.)]\s)/).flatMap(block => {
    const m = block.match(/^(\d{1,3})\s*[.)]\s+([\s\S]*?)\(1\)([\s\S]*?)\(2\)([\s\S]*?)\(3\)([\s\S]*?)\(4\)([\s\S]*)$/);
    return m ? [{ n: +m[1], text: m[2].trim(), options: m.slice(3, 7).map(s => s.trim()), answer: answers.get(+m[1]) }] : [];
  });
}

async function generate(subject: string, topic: string, difficulty: string, n: number) {
  if (!process.env.ANTHROPIC_API_KEY) return;
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: process.env.AI_MODEL || 'claude-3-5-sonnet-latest', max_tokens: 16000, messages: [{ role: 'user', content:
      `Write ${n} original NEET-pattern ${subject} MCQs on "${topic}", difficulty ${difficulty}, based on NCERT. Verify each answer. Do not claim they are previous-year questions. Reply with only a JSON array of {"text","options":[4 strings],"answer":0-3,"explanation","chapter","difficulty":"Easy|Medium|Hard"}` }] }) });
  if (!r.ok) throw new Error('AI request failed: ' + (await r.text()).slice(0, 200));
  const t = (await r.json() as any).content.map((c: any) => c.text || '').join('');
  for (const q of JSON.parse(t.slice(t.indexOf('['), t.lastIndexOf(']') + 1)))
    await add({ ...q, subject, topic, year: null, type: 'AI-generated', source: 'AI-generated practice (unverified)' });
}

const app = express();
const allowedOrigins = (process.env.FRONTEND_ORIGIN || 'http://localhost:5173,http://localhost:3000').split(',').map(x => x.trim()).filter(Boolean);
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.includes(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '30mb' }));
const fail = (m: string): never => { throw new Error(m); };

app.get('/api/health', (_req, res) => res.json({ ok:true, databaseConfigured:!!(SUPABASE_URL && SUPABASE_KEY) }));

app.get('/api/bank', async (req, res, next) => {
  try {
    const rows = await db('q?select=id,subject,chapter,topic,difficulty,year,type,source,text,answer&order=id.desc&limit=1000');
    const s = String(req.query.s || '').toLowerCase();
    const filtered = rows.filter((q:any) => [q.text,q.subject,q.chapter,q.topic,q.difficulty,q.year].join(' ').toLowerCase().includes(s));
    const counts = Object.values(filtered.reduce((acc:any,q:any) => {
      const k = q.subject + '|' + q.type;
      if (!acc[k]) acc[k] = { subject:q.subject, type:q.type, n:0, usable:0 };
      acc[k].n++; if (q.answer !== null) acc[k].usable++;
      return acc;
    }, {}));
    res.json({ counts, rows:filtered.slice(0,50) });
  } catch(e) { next(e); }
});

app.post('/api/import', async (req, res, next) => {
  try {
    if (!Array.isArray(req.body)) fail('Expected a JSON array');
    let added = 0;
    for (const q of req.body) {
      if (q.type === 'Verified PYQ' && !(q.year && q.source)) continue;
      added += await add({ ...q, type:TYPES.includes(q.type) ? q.type : 'Question bank' });
    }
    res.json({ added });
  } catch(e) { next(e); }
});

app.post('/api/pdf', async (req, res, next) => {
  try {
    const { data, key, from, to, ...meta } = req.body;
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(Buffer.from(data, 'base64'))), { mergePages:false });
    const found = parse((text as string[]).join('\n'), key || '').filter(q => q.n >= (+from || 1) && q.n <= (+to || 999));
    let added = 0;
    for (const { n, ...q } of found) added += await add({ ...meta, ...q, source:`${meta.source} Q${n}` });
    res.json({ found:found.length, added, withAnswer:found.filter(q => q.answer !== undefined).length });
  } catch(e) { next(e); }
});

app.post('/api/exam', async (req, res, next) => {
  try {
    const { rows: selections, minutes, difficulty, types } = req.body;
    const ids: number[] = [], notes: string[] = [];
    if (!(minutes > 0) || !types?.length) fail('Set a duration and at least one source');
    for (const { subject, topics, count } of selections) {
      if (!(count > 0)) continue;
      const list: string[] = String(topics || '').split(/[,\n]/).map((t:string) => t.trim()).filter(Boolean);
      const filters = new URLSearchParams({ select:'id,subject,chapter,topic,difficulty,year,type,source,text,options,answer,explanation,image',
        subject:`eq.${subject}`, answer:'not.is.null', type:`in.(${types.join(',')})`, limit:'1000' });
      if (difficulty !== 'Mixed') filters.set('difficulty', `eq.${difficulty}`);
      const pool = await db('q?' + filters.toString());
      const matching = pool.filter((q:any) => !list.length || list.some(t => [q.topic,q.chapter,q.text].join(' ').toLowerCase().includes(t.toLowerCase())));
      matching.sort(() => Math.random() - 0.5);
      let got = matching.slice(0, count);
      if (got.length < count && types.includes('AI-generated') && process.env.ANTHROPIC_API_KEY) {
        try {
          await generate(subject, list.join(', ') || 'full NEET syllabus', difficulty, Math.min(count-got.length,45));
          const again = await db('q?' + filters.toString());
          const more = again.filter((q:any) => !list.length || list.some(t => [q.topic,q.chapter,q.text].join(' ').toLowerCase().includes(t.toLowerCase())));
          more.sort(() => Math.random() - 0.5);
          got = more.slice(0,count);
        } catch(e:any) { notes.push(e.message); }
      }
      if (got.length < count) notes.push(`${subject}: ${got.length} of ${count} available`);
      ids.push(...got.map((x:any) => Number(x.id)));
    }
    if (!ids.length) fail('No matching questions with answers. Upload/import some, or enable AI. ' + notes.join('; '));
    const now = Date.now(), duration = minutes * 60;
    const created = await db('a?select=id', { method:'POST', headers:{ Prefer:'return=representation' },
      body:JSON.stringify([{ created:now, ids, state:{}, remaining:duration, since:now, duration }]) });
    res.json({ id:Number(created[0].id), notes });
  } catch(e) { next(e); }
});

const left = (a:any) => Math.max(0, Number(a.remaining) - (a.since ? (Date.now()-Number(a.since))/1000 : 0));
async function submit(a:any) {
  if (a.result) return a;
  const state = a.state || {};
  const ids = a.ids || [];
  const qs = await db(`q?select=*&id=in.(${ids.join(',')})`);
  const byId = new Map(qs.map((q:any) => [Number(q.id),q]));
  const items = ids.map((id:number) => {
    const q:any = byId.get(Number(id));
    if (!q) return null;
    const sel = state[id]?.sel ?? null;
    return { ...q, sel, marked:!!state[id]?.marked, status:sel === null ? 'unanswered' : sel === q.answer ? 'correct' : 'incorrect' };
  }).filter(Boolean);
  const c = items.filter((i:any) => i.status === 'correct').length, w = items.filter((i:any) => i.status === 'incorrect').length;
  const result = { score:4*c-w, max:4*items.length, correct:c, incorrect:w, unanswered:items.length-c-w,
    accuracy:c+w ? Math.round(100*c/(c+w)) : 0, taken:Math.round(Number(a.duration)-left(a)), items };
  const updated = await db(`a?id=eq.${a.id}`, { method:'PATCH', headers:{ Prefer:'return=representation' },
    body:JSON.stringify({ result, remaining:left(a), since:null }) });
  return updated[0] || { ...a, result };
}
async function load(id:any) {
  const rows = await db(`a?select=*&id=eq.${Number(id)}&limit=1`);
  let a = rows[0] || fail('Test not found');
  if (!a.result && left(a) <= 0) a = await submit(a);
  return a;
}
async function view(a:any) {
  if (a.result) return { id:a.id, result:a.result };
  const qs = await db(`q?select=id,subject,topic,type,source,year,text,options,image&id=in.(${(a.ids || []).join(',')})`);
  const byId = new Map(qs.map((q:any) => [Number(q.id),q]));
  return { id:a.id, remaining:left(a), paused:!a.since, state:a.state || {},
    questions:(a.ids || []).map((id:number) => byId.get(Number(id))).filter(Boolean) };
}

app.get('/api/exam/:id', async (req,res,next) => { try { res.json(await view(await load(req.params.id))); } catch(e) { next(e); } });
app.post('/api/exam/:id', async (req,res,next) => {
  try {
    let a = await load(req.params.id);
    const { state, action } = req.body;
    if (!a.result) {
      if (state && a.since) {
        await db(`a?id=eq.${a.id}`, { method:'PATCH', body:JSON.stringify({ state }) });
        a.state = state;
      }
      if (action === 'pause') {
        const remaining = left(a);
        await db(`a?id=eq.${a.id}`, { method:'PATCH', body:JSON.stringify({ remaining, since:null }) });
      }
      if (action === 'resume' && !a.since) await db(`a?id=eq.${a.id}`, { method:'PATCH', body:JSON.stringify({ since:Date.now() }) });
      if (action === 'submit') a = await submit(a);
    }
    res.json(await view(await load(a.id)));
  } catch(e) { next(e); }
});
app.get('/api/history', async (_req,res,next) => {
  try {
    const rows = await db('a?select=id,created,result&order=id.desc&limit=100');
    res.json(rows.map((a:any) => ({ id:a.id, created:a.created, result:a.result })));
  } catch(e) { next(e); }
});

app.use('/img', express.static('img'));
app.use(express.static('dist'));
app.use((e:any,_q:any,res:any,_n:any) => { console.error(e); res.status(400).json({ error:e.message || 'Unexpected server error' }); });
const port = +(process.env.PORT || 3000);
app.listen(port,'0.0.0.0',() => {
  console.log('This computer: http://localhost:' + port);
  for (const n of Object.values(networkInterfaces()).flat()) if (n?.family === 'IPv4' && !n.internal) console.log(`Phone/tablet on same Wi-Fi: http://${n.address}:${port}`);
});
