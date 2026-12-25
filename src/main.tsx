import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';

const S = ['Physics','Chemistry','Botany','Zoology'];
const T = ['Uploaded PDF','Verified PYQ','NCERT','Question bank','AI-generated'];
const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
const api = async (url: string, body?: any) => {
  const r = await fetch(`${API_BASE}/api/${url}`, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const raw = await r.text();
  let j: any;
  try { j = raw ? JSON.parse(raw) : {}; }
  catch { throw new Error(`API returned non-JSON (${r.status}). Check the backend URL and deployment. ${raw.slice(0, 160)}`); }
  if (!r.ok) throw new Error(j.error || `API request failed: ${r.status}`);
  return j;
};
const guard = (p: Promise<any>) => p.catch(e => alert(e.message));
const Body = ({ q, n }) => q.image ? <><p>Question {n}</p><div className="overflow-x-auto"><a href={q.image} target="_blank"><img src={q.image} alt={q.text} className="w-full min-w-[500px] max-w-2xl bg-white" /></a></div></> : <p className="whitespace-pre-wrap">{n}. {q.text}</p>;
const card = 'border rounded-xl p-4 bg-white shadow-sm space-y-2';
const Tag = ({ q }) => <p className="text-xs text-slate-500"><b className={q.type === 'AI-generated' ? 'text-amber-700' : 'text-emerald-700'}>{q.type}</b> · {q.subject} · {q.topic || 'No topic'} {q.year || ''} · {q.source}</p>;

function Setup({ start, preset }) {
  const [rows, set] = useState(() => S.map(subject => ({ subject, topics: preset?.[subject] || '', count: preset ? (preset[subject] ? 10 : 0) : 5 })));
  const [minutes, setMin] = useState(30), [difficulty, setD] = useState('Mixed'), [types, setT] = useState(T), [busy, setB] = useState(false);
  const edit = (i: number, v: any) => set(rows.map((r, j) => j === i ? { ...r, ...v } : r));
  return <div className="space-y-3">
    <div className="grid md:grid-cols-2 gap-3">{rows.map((r, i) => <div key={r.subject} className={card}>
      <h2 className="font-bold">{r.subject}</h2>
      <textarea placeholder="Topics, comma separated (blank = all)" value={r.topics} onChange={e => edit(i, { topics: e.target.value })} />
      <label>Questions<input type="number" min="0" value={r.count} onChange={e => edit(i, { count: +e.target.value })} /></label></div>)}</div>
    <div className={card}>
      <label>Duration (minutes)<input type="number" min="1" value={minutes} onChange={e => setMin(+e.target.value)} /></label>
      <label>Difficulty<select value={difficulty} onChange={e => setD(e.target.value)}>{['Easy','Medium','Hard','Mixed'].map(d => <option key={d}>{d}</option>)}</select></label>
      <div className="flex flex-wrap gap-3">{T.map(t => <label key={t}><input className="!w-auto mr-1" type="checkbox" checked={types.includes(t)} onChange={() => setT(types.includes(t) ? types.filter(x => x !== t) : [...types, t])} />{t}</label>)}</div>
      <button className="bg-indigo-600 text-white" disabled={busy} onClick={async () => { setB(true); await guard(api('exam', { rows, minutes, difficulty, types }).then(r => { if (r.notes.length) alert(r.notes.join('\n')); start(r.id); })); setB(false); }}>{busy ? 'Preparing…' : 'Start test'}</button>
    </div></div>;
}

function Exam({ id, done }) {
  const [x, setX] = useState<any>(null), [i, setI] = useState(0), [left, setL] = useState(0);
  const load = (d: any) => { setX(d); if (d.result) done(); else setL(d.remaining); };
  const send = (body: any) => guard(api('exam/' + id, body).then(load));
  useEffect(() => { guard(api('exam/' + id).then(load)); }, [id]);
  useEffect(() => {
    if (!x || x.result || x.paused) return;
    const end = Date.now() + x.remaining * 1000;
    const t = setInterval(() => { const l = (end - Date.now()) / 1000; setL(Math.max(0, l)); if (l <= 0) { clearInterval(t); send({}); } }, 500);
    return () => clearInterval(t);
  }, [x]);
  if (!x?.questions) return <p>Loading…</p>;
  const q = x.questions[i], st = x.state[q.id] || {};
  const save = (v: any) => { const state = { ...x.state, [q.id]: { ...st, ...v } }; setX({ ...x, state, remaining: left }); send({ state }); };
  const answered = x.questions.filter(q => x.state[q.id]?.sel != null).length;
  const time = new Date(Math.ceil(left) * 1000).toISOString().slice(11, 19);
  return <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_16rem] gap-3 items-start">
    <div className={card}>
      <div className="flex justify-between items-center sticky top-0 bg-white py-1"><b className="text-xl">⏱ {time}</b><button onClick={() => send({ action: x.paused ? 'resume' : 'pause' })}>{x.paused ? 'Resume' : 'Pause'}</button></div>
      {x.paused ? <p>Test paused.</p> : <>
        <Tag q={q} /><Body q={q} n={i + 1} />
        {q.options.map((o, k) => <button key={k} className={'block w-full text-left ' + (st.sel === k ? 'bg-indigo-100 border-indigo-600' : '')} onClick={() => save({ sel: k })}>{q.image ? o : `(${k + 1}) ${o}`}</button>)}
        <div className="flex flex-wrap gap-2">
          <button disabled={!i} onClick={() => setI(i - 1)}>Previous</button>
          <button disabled={i === x.questions.length - 1} onClick={() => setI(i + 1)}>Next</button>
          <button onClick={() => save({ sel: null })}>Clear Response</button>
          <button onClick={() => save({ marked: !st.marked })}>{st.marked ? 'Unmark' : 'Mark for Review'}</button></div></>}
    </div>
    <aside className={card}>
      <p>Answered {answered} · Unanswered {x.questions.length - answered}</p>
      <div className="grid grid-cols-6 sm:grid-cols-10 md:grid-cols-4 gap-1 max-h-80 overflow-y-auto p-1">{x.questions.map((q, k) => { const s = x.state[q.id] || {}; return <button key={q.id} onClick={() => setI(k)} className={`!px-0 ${s.marked ? 'bg-purple-500 text-white' : s.sel != null ? 'bg-emerald-500 text-white' : ''} ${k === i ? 'ring-2 ring-indigo-600' : ''}`}>{k + 1}</button>; })}</div>
      <p className="text-xs">Green: answered · Purple: marked</p>
      <button className="bg-rose-600 text-white w-full" onClick={() => confirm('Submit test?') && send({ action: 'submit' })}>Submit</button>
    </aside></div>;
}

const group = (items: any[], key: (i: any) => string) => Object.entries(items.reduce((m, i) => { const g = m[key(i)] ||= { c: 0, n: 0, s: 0 }; g.n++; if (i.status === 'correct') { g.c++; g.s += 4; } if (i.status === 'incorrect') g.s--; return m; }, {} as any)) as [string, any][];
const Bar = ({ label, pct, note }) => <div className="text-sm">{label} — {note}<div className="bg-slate-200 h-2 rounded"><div className="bg-indigo-600 h-2 rounded" style={{ width: Math.max(0, pct) + '%' }} /></div></div>;

function Result({ id }) {
  const [r, setR] = useState<any>(null), [f, setF] = useState('all');
  useEffect(() => { guard(api('exam/' + id).then(d => setR(d.result))); }, [id]);
  if (!r) return <p>Loading…</p>;
  return <div className="space-y-3">
    <div className={card}><h2 className="text-2xl font-bold">Score {r.score} / {r.max}</h2>
      <p>Correct {r.correct} · Incorrect {r.incorrect} · Unanswered {r.unanswered} · Accuracy {r.accuracy}% · Time {Math.floor(r.taken / 60)}m {r.taken % 60}s</p>
      {[['Subject', (i: any) => i.subject], ['Topic', (i: any) => `${i.subject}: ${i.topic || i.chapter || 'General'}`]].map(([h, k]: any) => <div key={h}><h3 className="font-bold">{h}-wise</h3>{group(r.items, k).map(([n, g]) => <Bar key={n} label={n} pct={100 * g.c / g.n} note={`${g.c}/${g.n} correct, ${g.s} marks`} />)}</div>)}</div>
    <div className="flex flex-wrap gap-2">{['all','correct','incorrect','unanswered','marked'].map(v => <button key={v} className={f === v ? 'bg-indigo-600 text-white' : ''} onClick={() => setF(v)}>{v}</button>)}</div>
    {r.items.map((q, n) => (f === 'all' || q.status === f || (f === 'marked' && q.marked)) && <div key={q.id} className={card}>
      <Tag q={q} /><Body q={q} n={n + 1} />
      {q.options.map((o, k) => <p key={k} className={k === q.answer ? 'bg-emerald-100' : k === q.sel ? 'bg-rose-100' : ''}>{q.image ? o : `(${k + 1}) ${o}`}{k === q.answer ? ' ✓ correct' : ''}{k === q.sel ? ' ← yours' : ''}</p>)}
      <p className="text-sm"><b>Explanation:</b> {q.explanation || 'Not provided by this source.'}</p></div>)}
  </div>;
}

function Dashboard({ open, practise }) {
  const [h, setH] = useState<any[]>([]);
  useEffect(() => { guard(api('history').then(setH)); }, []);
  const done = h.filter(a => a.result);
  const weak = group(done.flatMap(a => a.result.items), i => `${i.subject}|${i.topic || i.chapter}`).filter(([, g]) => g.c / g.n < 0.6).sort((a, b) => a[1].c / a[1].n - b[1].c / b[1].n).slice(0, 8);
  const preset = weak.reduce((m, [k]) => { const [s, t] = k.split('|'); m[s] = [m[s], t].filter(Boolean).join(', '); return m; }, {} as any);
  return <div className="space-y-3">
    <div className={card}><h2 className="font-bold">Weak topics to revise (below 60%)</h2>
      {weak.length ? weak.map(([k, g]) => <Bar key={k} label={k.replace('|', ': ')} pct={100 * g.c / g.n} note={`${g.c}/${g.n}`} />) : <p>None yet.</p>}
      <button disabled={!weak.length} onClick={() => practise(preset)}>Practise weak topics</button></div>
    <div className={card}><h2 className="font-bold">History</h2>{h.map(a => <div key={a.id}>
      <Bar label={new Date(a.created).toLocaleString()} pct={a.result ? 100 * a.result.score / a.result.max : 0} note={a.result ? `${a.result.score}/${a.result.max}` : 'in progress'} />
      <button onClick={() => open(a.id, !!a.result)}>{a.result ? 'Review' : 'Continue'}</button></div>)}</div></div>;
}

function Bank() {
  const [b, setB] = useState<any>({ rows: [], counts: [] }), [s, setS] = useState(''), [file, setFile] = useState<File | null>(null), [msg, setMsg] = useState('');
  const [m, setM] = useState<any>({ subject: 'Physics', type: 'Uploaded PDF', source: '', topic: '', year: '', difficulty: 'Unrated', from: '', to: '', key: '' });
  const load = () => guard(api('bank?s=' + encodeURIComponent(s)).then(setB));
  useEffect(() => { load(); }, [s, msg]);
  const upload = async () => {
    if (!file || (m.type === 'Verified PYQ' && !(m.year && m.source))) return alert('Choose a file. PYQs need a year and source.');
    setMsg('Reading…');
    try {
      if (file.name.endsWith('.json')) return setMsg(`Added ${(await api('import', JSON.parse(await file.text()))).added}`);
      const data = await new Promise<string>(res => { const f = new FileReader(); f.onload = () => res((f.result as string).split(',')[1]); f.readAsDataURL(file); });
      const r = await api('pdf', { ...m, source: m.source || file.name, data });
      setMsg(`Found ${r.found}, added ${r.added} new, ${r.withAnswer} with answers`);
    } catch (e: any) { setMsg(e.message); }
  };
  const field = (k: string, label: string) => <input placeholder={label} value={m[k]} onChange={e => setM({ ...m, [k]: e.target.value })} />;
  const pick = (k: string, list: string[]) => <select value={m[k]} onChange={e => setM({ ...m, [k]: e.target.value })}>{list.map(v => <option key={v}>{v}</option>)}</select>;
  return <div className="space-y-3"><div className={card}><h2 className="font-bold">Add questions (PDF or JSON)</h2>
    <input type="file" accept=".pdf,.json" onChange={e => setFile(e.target.files![0])} />
    <div className="grid sm:grid-cols-2 gap-2">{pick('subject', S)}{pick('type', T.slice(0, 4))}{field('topic', 'Topic')}{field('source', 'Source name / URL')}{field('year', 'Year (only if verified)')}{pick('difficulty', ['Unrated','Easy','Medium','Hard'])}{field('from', 'From question no.')}{field('to', 'To question no.')}</div>
    <textarea placeholder="Answer key, e.g. 1-2, 2-4, 3-1" value={m.key} onChange={e => setM({ ...m, key: e.target.value })} />
    <button onClick={upload}>Upload</button><p>{msg}</p></div>
    <div className={card}>{b.counts.map(c => <p key={c.subject + c.type} className="text-sm">{c.subject} · {c.type}: {c.n} ({c.usable} with answers)</p>)}
      <input placeholder="Search text, subject, chapter, topic, difficulty or year" value={s} onChange={e => setS(e.target.value)} />
      {b.rows.map(q => <div key={q.id} className="border-t pt-1"><Tag q={q} /><p>{q.text}</p><p className="text-xs">{q.chapter} · {q.difficulty}</p></div>)}</div></div>;
}

function App() {
  const [page, setP] = useState(location.hash.slice(1) || 'setup'), [preset, setPre] = useState<any>(null);
  const go = (p: string) => { location.hash = p; };
  useEffect(() => { const f = () => setP(location.hash.slice(1) || 'setup'); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  const [name, id] = page.split('/');
  return <main className="max-w-5xl mx-auto p-3 space-y-3 text-slate-900">
    <nav className="flex gap-2 items-center flex-wrap"><b className="mr-auto">NEET Mock Test</b>{['setup','bank','dashboard'].map(p => <button key={p} onClick={() => { setPre(null); go(p); }}>{p}</button>)}</nav>
    {name === 'exam' ? <Exam key={id} id={id} done={() => go('result/' + id)} /> : name === 'result' ? <Result key={id} id={id} /> : name === 'bank' ? <Bank /> :
      name === 'dashboard' ? <Dashboard open={(i, d) => go((d ? 'result/' : 'exam/') + i)} practise={p => { setPre(p); go('setup'); }} /> : <Setup preset={preset} start={i => go('exam/' + i)} />}
  </main>;
}
createRoot(document.getElementById('root')!).render(<App />);
