import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, type Attempt, type Delivery } from './api';
import './style.css';

// Runs load() now and every 3 seconds; ignores answers that arrive too late
function usePolling(load: (alive: () => boolean) => Promise<void>, deps: unknown[]) {
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    const run = () => load(() => alive)
      .then(() => alive && setError(''))
      .catch((e: Error) => alive && setError(e.message));
    void run();
    const timer = setInterval(run, 3000);
    return () => { alive = false; clearInterval(timer); };
  }, deps);
  return error;
}

function List({ apiKey, open }: { apiKey: string; open: (id: string) => void }) {
  const [status, setStatus] = useState('');
  const [pages, setPages] = useState(1);
  const [items, setItems] = useState<Delivery[]>([]);
  const [more, setMore] = useState(false);

  const error = usePolling(async (alive) => {
    const all: Delivery[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < pages; i++) {
      const query = new URLSearchParams({ limit: '20', ...(status && { status }), ...(cursor && { cursor }) });
      const page: { items: Delivery[]; nextCursor: string | null } = await api(apiKey, `?${query}`);
      all.push(...page.items);
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    if (alive()) { setItems(all); setMore(cursor !== null); }
  }, [apiKey, status, pages]);

  return (
    <>
      <label>Status{' '}
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPages(1); }}>
          <option value="">All</option>
          {['queued', 'processing', 'retry_scheduled', 'delivered', 'dead_lettered']
            .map((s) => <option key={s}>{s}</option>)}
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      <table>
        <thead><tr><th>Delivery</th><th>Status</th><th>Attempts</th><th>Created</th></tr></thead>
        <tbody>
          {items.map((d) => (
            <tr key={d.id}>
              <td><button className="link" onClick={() => open(d.id)}>{d.id.slice(0, 8)}</button></td>
              <td className={d.status}>{d.status}</td>
              <td>{d.attemptsCount}</td>
              <td>{new Date(d.createdAt).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!error && items.length === 0 && <p>No deliveries yet. Send an event to see one here.</p>}
      {more && <button onClick={() => setPages(pages + 1)}>Load more</button>}
    </>
  );
}

function Detail({ apiKey, id, back }: { apiKey: string; id: string; back: () => void }) {
  const [delivery, setDelivery] = useState<Delivery>();
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [reason, setReason] = useState('');
  const [replayError, setReplayError] = useState('');

  const error = usePolling(async (alive) => {
    const [d, a] = await Promise.all([
      api<Delivery>(apiKey, `/${id}`),
      api<{ items: Attempt[] }>(apiKey, `/${id}/attempts`),
    ]);
    if (alive()) { setDelivery(d); setAttempts(a.items); }
  }, [apiKey, id]);

  const replay = () => api(apiKey, `/${id}/replay`, reason ? { reason } : {})
    .then(() => setReplayError(''))
    .catch((e: Error) => setReplayError(e.message));

  return (
    <>
      <button onClick={back}>Back</button>
      <h2>Delivery {id.slice(0, 8)}</h2>
      {(error || replayError) && <p role="alert">{error || replayError}</p>}
      {delivery && <p>Status: <strong className={delivery.status}>{delivery.status}</strong></p>}
      {delivery?.status === 'dead_lettered' && (
        <p>
          <input placeholder="Reason (optional)" maxLength={200} value={reason}
            onChange={(e) => setReason(e.target.value)} />
          <button onClick={replay}>Replay</button>
        </p>
      )}
      <ol>
        {attempts.map((a) => (
          <li key={a.id}>
            {a.statusCode ?? a.errorCode} in {a.durationMs} ms, {new Date(a.startedAt).toLocaleTimeString()}
            {a.responseExcerpt && <pre>{a.responseExcerpt}</pre>}
          </li>
        ))}
      </ol>
    </>
  );
}

function App() {
  // sessionStorage is readable by any script on this page: acceptable for a local tool only
  const [apiKey, setApiKey] = useState(() => sessionStorage.getItem('apiKey') ?? '');
  const [draft, setDraft] = useState('');
  const [selected, setSelected] = useState('');
  const use = (key: string) => { sessionStorage.setItem('apiKey', key); setApiKey(key); setSelected(''); };

  return (
    <main>
      <h1>HookRelay Inspector</h1>
      {!apiKey ? (
        <p>
          <input type="password" placeholder="Paste API key" value={draft}
            onChange={(e) => setDraft(e.target.value)} />
          <button onClick={() => use(draft.trim())}>Connect</button>
        </p>
      ) : (
        <>
          <p><button onClick={() => use('')}>Disconnect</button></p>
          {selected
            ? <Detail apiKey={apiKey} id={selected} back={() => setSelected('')} />
            : <List apiKey={apiKey} open={setSelected} />}
        </>
      )}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
