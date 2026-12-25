import express from 'express';
import { existsSync, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { extractText, getDocumentProxy } from 'unpdf';

const db = new DatabaseSync(process.env.DB || 'neet.db');
db.exec(`CREATE TABLE IF NOT EXISTS q(id INTEGER PRIMARY KEY,hash TEXT UNIQUE,subject,chapter,topic,difficulty,year,type,source,text,options,answer INTEGER,explanation);
CREATE TABLE IF NOT EXISTS a(id INTEGER PRIMARY KEY,created,ids,state,remaining REAL,since REAL,duration,result)`);
try { db.exec('ALTER TABLE q ADD COLUMN image'); } catch {}
const SUBJECTS = ['Physics','Chemistry','Botany','Zoology'];
const all = (s: string, ...p: any[]) => db.prepare(s).all(...p) as any[];
const one = (s: string, ...p: any[]) => db.prepare(s).get(...p) as any;
const run = (s: string, ...p: any[]) => db.prepare(s).run(...p);

function add(q: any) {
  if (!SUBJECTS.includes(q.subject) || !q.text || q.options?.length !== 4) return 0;
  const norm = (s: string) => String(s).toLowerCase().replace(/[^\p{L}\p{N}+\-=^/.]/gu, '');
  const hash = createHash('sha1').update(norm(q.text) + q.options.map(norm).sort().join('|') + (q.image || '')).digest('hex');
  const answer = [0,1,2,3].includes(q.answer) ? q.answer : null;
  return Number(run('INSERT OR IGNORE INTO q(hash,subject,chapter,topic,difficulty,year,type,source,text,options,answer,explanation,image) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    hash, q.subject, q.chapter || '', q.topic || '', q.difficulty || 'Unrated', q.year || null, q.type || 'Question bank', q.source || 'Unspecified', q.text, JSON.stringify(q.options), answer, q.explanation || '', q.image || null).changes);
}

db.exec('BEGIN');
for (const f of ['seed.json', 'seed2.json']) if (existsSync(f)) JSON.parse(readFileSync(f, 'utf8')).forEach(add);
db.exec('COMMIT');

// Numbered questions with options labelled (1)-(4)
export function parse(text: string, key: string) {
  const answers = new Map([...key.matchAll(/(\d+)\s*[-.:)]\s*\(?([1-4])\)?/g)].map(m => [+m[1], +m[2] - 1]));
  return text.split(/(?:^|\n)\s*(?=\d{1,3}\s*[.)]\s)/).flatMap(block => {
    const m = block.match(/^(\d{1,3})\s*[.)]\s+([\s\S]*?)\(1\)([\s\S]*?)\(2\)([\s\S]*?)\(3\)([\s\S]*?)\(4\)([\s\S]*)$/);
    return m ? [{ n: +m[1], text: m[2].trim(), options: m.slice(3, 7).map(s => s.trim()), answer: answers.get(+m[1]) }] : [];
  });
}

async function generate(subject: string, topic: string, difficulty: string, n: number) {
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: process.env.AI_MODEL || 'claude-sonnet-5-6', max_tokens: 16000, messages: [{ role: 'user', content:
      `Write ${n} original NEET-pattern ${subject} MCQs on "${topic}", difficulty ${difficulty}, based on NCERT. Verify each answer. Do not claim they are previous-year questions. Reply with only a JSON array of {"text","options":[4 strings],"answer":0-3,"explanation","chapter","difficulty":"Easy|Medium|Hard"}` }] }) });
  if (!r.ok) throw new Error('AI request failed: ' + (await r.text()).slice(0, 200));
  const t = (await r.json()).content.map((c: any) => c.text || '').join('');
  for (const q of JSON.parse(t.slice(t.indexOf('['), t.lastIndexOf(']') + 1)))
    add({ ...q, subject, topic, year: null, type: 'AI-generated', source: 'AI-generated practice (unverified)' });
}

const app = express();
// Allow the Netlify frontend to call this API. Set FRONTEND_ORIGIN to your exact Netlify URL.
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
const fail = (m: string) => { throw new Error(m); };
const TYPES = ['Uploaded PDF','Verified PYQ','NCERT','Question bank','AI-generated'];

app.get('/api/bank', (req, res) => {
  const s = `%${req.query.s || ''}%`;
  res.json({ counts: all('SELECT subject,type,COUNT(*) n,COUNT(answer) usable FROM q GROUP BY subject,type'),
    rows: all(`SELECT id,subject,chapter,topic,difficulty,year,type,source,text FROM q WHERE text||' '||subject||' '||chapter||' '||topic||' '||difficulty||' '||IFNULL(year,'') LIKE ? ORDER BY id DESC LIMIT 50`, s) });
});
app.post('/api/import', (req, res) => {
  if (!Array.isArray(req.body)) fail('Expected a JSON array');
  res.json({ added: req.body.reduce((n: number, q: any) => {
    if (q.type === 'Verified PYQ' && !(q.year && q.source)) return n;
    return n + add({ ...q, type: TYPES.includes(q.type) ? q.type : 'Question bank' }); }, 0) });
});
app.post('/api/pdf', async (req, res) => {
  const { data, key, from, to, ...meta } = req.body;
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(Buffer.from(data, 'base64'))), { mergePages: false });
  const found = parse((text as string[]).join('\n'), key || '').filter(q => q.n >= (+from || 1) && q.n <= (+to || 999));
  let added = 0;
  for (const { n, ...q } of found) added += add({ ...meta, ...q, source: `${meta.source} Q${n}` });
  res.json({ found: found.length, added, withAnswer: found.filter(q => q.answer !== undefined).length });
});

app.post('/api/exam', async (req, res) => {
  const { rows, minutes, difficulty, types } = req.body;
  const ids: number[] = [], notes: string[] = [];
  if (!(minutes > 0) || !types?.length) fail('Set a duration and at least one source');
  for (const { subject, topics, count } of rows) {
    if (!(count > 0)) continue;
    const list: string[] = topics.split(/[,\n]/).map((t: string) => t.trim()).filter(Boolean);
    const find = () => all(`SELECT id FROM q WHERE subject=? AND answer IS NOT NULL AND type IN (${types.map(() => '?')})
      ${difficulty === 'Mixed' ? '' : 'AND difficulty=?'} ${list.length ? `AND (${list.map(() => "(topic||' '||chapter||' '||text) LIKE ?")
      .join(' OR ')})` : ''} ORDER BY RANDOM() LIMIT ?`, subject, ...types, ...(difficulty === 'Mixed' ? [] : [difficulty]), ...list.map(t => `%${t}%`), count);
    let got = find();
    if (got.length < count && types.includes('AI-generated') && process.env.ANTHROPIC_API_KEY) {
      try { await generate(subject, list.join(', ') || 'full NEET syllabus', difficulty, Math.min(count - got.length, 45)); got = find(); }
      catch (e: any) { notes.push(e.message); }
    }
    if (got.length < count) notes.push(`${subject}: ${got.length} of ${count} available`);
    ids.push(...got.map(x => x.id));
  }
  if (!ids.length) fail('No matching questions with answers. Upload/import some, or enable AI. ' + notes.join('; '));
  const id = run('INSERT INTO a(created,ids,state,remaining,since,duration) VALUES(?,?,?,?,?,?)', Date.now(), JSON.stringify(ids), '{}', minutes * 60, Date.now(), minutes * 60).lastInsertRowid;
  res.json({ id: Number(id), notes });
});

const left = (a: any) => Math.max(0, a.remaining - (a.since ? (Date.now() - a.since) / 1000 : 0));
function submit(a: any) {
  if (a.result) return;
  const state = JSON.parse(a.state);
  const items = JSON.parse(a.ids).map((id: number) => {
    const q = one('SELECT * FROM q WHERE id=?', id), sel = state[id]?.sel ?? null;
    return { ...q, options: JSON.parse(q.options), sel, marked: !!state[id]?.marked, status: sel === null ? 'unanswered' : sel === q.answer ? 'correct' : 'incorrect' };
  });
  const c = items.filter((i: any) => i.status === 'correct').length, w = items.filter((i: any) => i.status === 'incorrect').length;
  run('UPDATE a SET result=?,remaining=?,since=NULL WHERE id=?', JSON.stringify({ score: 4 * c - w, max: 4 * items.length, correct: c, incorrect: w,
    unanswered: items.length - c - w, accuracy: c + w ? Math.round(100 * c / (c + w)) : 0, taken: Math.round(a.duration - left(a)), items }), left(a), a.id);
}
function load(id: any) {
  let a = one('SELECT * FROM a WHERE id=?', +id) || fail('Test not found');
  if (!a.result && left(a) <= 0) { submit(a); a = one('SELECT * FROM a WHERE id=?', a.id); }
  return a;
}
const view = (a: any) => a.result ? { id: a.id, result: JSON.parse(a.result) } : { id: a.id, remaining: left(a), paused: !a.since, state: JSON.parse(a.state),
  questions: JSON.parse(a.ids).map((id: number) => { const q = one('SELECT id,subject,topic,type,source,year,text,options,image FROM q WHERE id=?', id); return { ...q, options: JSON.parse(q.options) }; }) };

app.get('/api/exam/:id', (req, res) => { res.json(view(load(req.params.id))); });
app.post('/api/exam/:id', (req, res) => {
  const a = load(req.params.id), { state, action } = req.body;
  if (!a.result) {
    if (state && a.since) { run('UPDATE a SET state=? WHERE id=?', JSON.stringify(state), a.id); a.state = JSON.stringify(state); }
    if (action === 'pause') run('UPDATE a SET remaining=?,since=NULL WHERE id=?', left(a), a.id);
    if (action === 'resume' && !a.since) run('UPDATE a SET since=? WHERE id=?', Date.now(), a.id);
    if (action === 'submit') submit(a);
  }
  res.json(view(load(a.id)));
});
app.get('/api/history', (_q, res) => {
  res.json(all('SELECT id FROM a ORDER BY id DESC').map(x => { const a = load(x.id); return { id: a.id, created: a.created, result: a.result && JSON.parse(a.result) }; }));
});
app.use('/img', express.static('img'));
app.use(express.static('dist'));
app.use((e: any, _q: any, res: any, _n: any) => { res.status(400).json({ error: e.message }); });
const port = +(process.env.PORT || 3000);
app.listen(port, '0.0.0.0', () => {
  console.log('This computer: http://localhost:' + port);
  for (const n of Object.values(networkInterfaces()).flat()) if (n?.family === 'IPv4' && !n.internal) console.log(`Phone/tablet on same Wi-Fi: http://${n.address}:${port}`);
});
