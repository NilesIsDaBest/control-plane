import { useEffect, useState } from 'react';
import type { BenchmarkReport, DemoCase, PatchReport, RunEvent, RunListItem } from './types';

type Tab = 'console' | 'history' | 'benchmarks';

function DiffViewer({ diff }: { diff: string }) {
  if (!diff.trim()) {
    return <div className="empty-box">No diff generated yet.</div>;
  }
  const lines = diff.split('\n');
  return (
    <pre className="diff-view">
      {lines.map((line, i) => {
        let cls = 'diff-line';
        if (line.startsWith('+') && !line.startsWith('+++')) cls += ' diff-add';
        else if (line.startsWith('-') && !line.startsWith('---')) cls += ' diff-del';
        else if (line.startsWith('@@') || line.startsWith('---') || line.startsWith('+++')) cls += ' diff-meta';
        return (
          <div key={i} className={cls}>
            {line || ' '}
          </div>
        );
      })}
    </pre>
  );
}

export default function App() {
  const [tab, setTab] = useState<Tab>('console');
  const [cases, setCases] = useState<DemoCase[]>([]);
  const [selectedCase, setSelectedCase] = useState('discount-clamp');
  const [runs, setRuns] = useState<RunListItem[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [activeStatus, setActiveStatus] = useState<'idle' | 'running' | 'resolved' | 'failed' | 'error'>('idle');
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [report, setReport] = useState<PatchReport | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [bench, setBench] = useState<BenchmarkReport | null>(null);
  const [benchRunning, setBenchRunning] = useState(false);

  // Live OpenRouter form state
  const [mode, setMode] = useState<'demo' | 'live'>('demo');
  const [repoPath, setRepoPath] = useState('');
  const [issueTitle, setIssueTitle] = useState('');
  const [issueDesc, setIssueDesc] = useState('');
  const [targetHint, setTargetHint] = useState('');
  const [patchModel, setPatchModel] = useState('openrouter/free');

  const refreshRuns = async () => {
    const res = await fetch('/api/runs');
    if (res.ok) setRuns(await res.json());
  };

  useEffect(() => {
    fetch('/api/cases')
      .then((r) => r.json())
      .then((data: DemoCase[]) => {
        setCases(data);
        if (data.length > 0) setSelectedCase(data[0].case_id);
      })
      .catch(() => {});
    refreshRuns().catch(() => {});
    fetch('/api/bench')
      .then((r) => r.json())
      .then((items: { report: BenchmarkReport }[]) => {
        if (items.length > 0) setBench(items[0].report);
      })
      .catch(() => {});
  }, []);

  const connectStream = (runId: string) => {
    const es = new EventSource(`/api/runs/${runId}/stream`);
    es.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === 'event') {
        const ev = msg.data as RunEvent;
        setEvents((prev) => (prev.some((p) => p.seq === ev.seq) ? prev : [...prev, ev]));
      } else if (msg.type === 'done') {
        const rep = msg.data as PatchReport;
        setReport(rep);
        setActiveStatus(rep.resolved ? 'resolved' : 'failed');
        es.close();
        refreshRuns().catch(() => {});
      } else if (msg.type === 'error') {
        setErrorMsg(msg.data?.message || 'Run failed');
        setActiveStatus('error');
        es.close();
        refreshRuns().catch(() => {});
      }
    };
    es.onerror = () => {
      es.close();
    };
  };

  const startDemoRun = async () => {
    setErrorMsg('');
    setEvents([]);
    setReport(null);
    setActiveStatus('running');
    const res = await fetch('/api/runs/demo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ case_id: selectedCase }),
    });
    if (!res.ok) {
      setErrorMsg('Failed to start demo run.');
      setActiveStatus('error');
      return;
    }
    const data = await res.json();
    setActiveRunId(data.run_id);
    connectStream(data.run_id);
  };

  const startLiveRun = async () => {
    setErrorMsg('');
    setEvents([]);
    setReport(null);
    setActiveStatus('running');
    const res = await fetch('/api/runs/live', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repo_path: repoPath,
        title: issueTitle,
        description: issueDesc,
        target_hints: targetHint ? [targetHint] : [],
        repro_model: patchModel,
        patch_model: patchModel,
        debug_model: patchModel,
      }),
    });
    if (!res.ok) {
      setErrorMsg('Failed to start live run.');
      setActiveStatus('error');
      return;
    }
    const data = await res.json();
    setActiveRunId(data.run_id);
    connectStream(data.run_id);
  };

  const openRun = async (runId: string) => {
    const res = await fetch(`/api/runs/${runId}`);
    if (!res.ok) return;
    const data = await res.json();
    setActiveRunId(runId);
    setEvents(data.events || []);
    setReport(data.report || null);
    setActiveStatus(
      data.status === 'resolved'
        ? 'resolved'
        : data.status === 'running'
        ? 'running'
        : data.status === 'error'
        ? 'error'
        : 'failed'
    );
    setTab('console');
    if (data.status === 'running') connectStream(runId);
  };

  const triggerBench = async () => {
    setBenchRunning(true);
    try {
      const res = await fetch('/api/bench', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setBench(data.report);
      }
    } finally {
      setBenchRunning(false);
    }
  };

  const totalTokens = events.reduce((acc, e) => acc + e.prompt_tokens + e.completion_tokens, 0);
  const totalLatency = report?.total_latency_ms ?? events.reduce((acc, e) => acc + e.latency_ms, 0);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-dot" />
          <div>
            <div className="brand-name">ControlPlane</div>
            <div className="brand-sub">PatchPilot Engine</div>
          </div>
        </div>

        <nav className="nav">
          <button className={tab === 'console' ? 'nav-btn active' : 'nav-btn'} onClick={() => setTab('console')}>
            Live Console
          </button>
          <button className={tab === 'history' ? 'nav-btn active' : 'nav-btn'} onClick={() => setTab('history')}>
            Run History <span className="pill">{runs.length}</span>
          </button>
          <button className={tab === 'benchmarks' ? 'nav-btn active' : 'nav-btn'} onClick={() => setTab('benchmarks')}>
            Benchmarks
          </button>
        </nav>

        <div className="sidebar-footer">
          <div className="status-row">
            <span className="status-indicator online" />
            FastAPI + SSE Connected
          </div>
          <div className="muted">SQLite persistent store</div>
        </div>
      </aside>

      <main className="main">
        {tab === 'console' && (
          <>
            <header className="topbar">
              <div>
                <h1>Run Console</h1>
                <p className="subtitle">Repro-first issue resolution with isolated sandbox verification &amp; live event streaming.</p>
              </div>
              <div className="badge-group">
                {activeRunId && <span className="mono-badge">{activeRunId}</span>}
                <span className={`state-badge ${activeStatus}`}>{activeStatus.toUpperCase()}</span>
              </div>
            </header>

            <section className="card controls-card">
              <div className="mode-toggle">
                <button className={mode === 'demo' ? 'seg active' : 'seg'} onClick={() => setMode('demo')}>
                  Offline Demo
                </button>
                <button className={mode === 'live' ? 'seg active' : 'seg'} onClick={() => setMode('live')}>
                  Live Repo (OpenRouter)
                </button>
              </div>

              {mode === 'demo' ? (
                <div className="form-row">
                  <select value={selectedCase} onChange={(e) => setSelectedCase(e.target.value)}>
                    {cases.map((c) => (
                      <option key={c.case_id} value={c.case_id}>
                        {c.case_id} — {c.title}
                      </option>
                    ))}
                  </select>
                  <button className="primary-btn" onClick={startDemoRun} disabled={activeStatus === 'running'}>
                    {activeStatus === 'running' ? 'Running…' : 'Run PatchPilot'}
                  </button>
                </div>
              ) : (
                <div className="live-grid">
                  <input placeholder="Target repo path (e.g. D:\projects\my-app)" value={repoPath} onChange={(e) => setRepoPath(e.target.value)} />
                  <input placeholder="Model (default: openrouter/free)" value={patchModel} onChange={(e) => setPatchModel(e.target.value)} />
                  <input placeholder="Issue title" value={issueTitle} onChange={(e) => setIssueTitle(e.target.value)} />
                  <input placeholder="Optional file hint (e.g. src/app.py)" value={targetHint} onChange={(e) => setTargetHint(e.target.value)} />
                  <textarea placeholder="Bug description & expected behavior…" value={issueDesc} onChange={(e) => setIssueDesc(e.target.value)} rows={2} />
                  <button className="primary-btn" onClick={startLiveRun} disabled={activeStatus === 'running' || !repoPath || !issueTitle}>
                    {activeStatus === 'running' ? 'Running…' : 'Launch Live Run'}
                  </button>
                </div>
              )}

              {errorMsg && <div className="error-banner">{errorMsg}</div>}
            </section>

            <section className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">Attempts</div>
                <div className="kpi-value">{report?.attempts ?? (events.filter((e) => e.stage === 'patch_applied').length || 0)}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Rollbacks</div>
                <div className="kpi-value">{report?.rollbacks ?? events.filter((e) => e.stage === 'rollback').length}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Diff Risk</div>
                <div className={`kpi-value risk-${report?.diff_risk?.risk_level ?? 'low'}`}>
                  {report ? `${report.diff_risk.risk_score}/100` : '—'}
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Tokens · Latency</div>
                <div className="kpi-value">
                  {totalTokens} <span className="kpi-sub">· {totalLatency} ms</span>
                </div>
              </div>
            </section>

            <div className="split-grid">
              <section className="card">
                <h2>Live Event Timeline</h2>
                {events.length === 0 ? (
                  <div className="empty-box">Launch a run to stream PatchPilot events here in real time.</div>
                ) : (
                  <div className="timeline">
                    {events.map((ev) => (
                      <div key={ev.seq} className={`event-row ${ev.status}`}>
                        <span className="ev-seq">#{ev.seq}</span>
                        <span className="ev-stage">{ev.stage}</span>
                        <span className="ev-detail">{ev.detail}</span>
                        <span className="ev-meta">{ev.latency_ms ? `${ev.latency_ms}ms` : ''}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="card">
                <div className="card-header">
                  <h2>Unified Diff</h2>
                  {report?.diff_risk && (
                    <span className="muted">
                      +{report.diff_risk.lines_added} / -{report.diff_risk.lines_removed}
                    </span>
                  )}
                </div>
                <DiffViewer diff={report?.diff_risk?.unified_diff ?? ''} />
              </section>
            </div>

            {report?.pr_markdown && (
              <section className="card">
                <h2>Generated PR Summary</h2>
                <pre className="md-view">{report.pr_markdown}</pre>
              </section>
            )}
          </>
        )}

        {tab === 'history' && (
          <>
            <header className="topbar">
              <div>
                <h1>Run History</h1>
                <p className="subtitle">Every PatchPilot execution persisted in SQLite. Click a row to inspect.</p>
              </div>
              <button className="secondary-btn" onClick={refreshRuns}>Refresh</button>
            </header>
            <section className="card">
              {runs.length === 0 ? (
                <div className="empty-box">No runs recorded yet.</div>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Run ID</th>
                      <th>Title</th>
                      <th>Mode</th>
                      <th>Status</th>
                      <th>Attempts</th>
                      <th>Risk</th>
                      <th>Latency</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((r) => (
                      <tr key={r.run_id} className="clickable" onClick={() => openRun(r.run_id)}>
                        <td className="mono">{r.run_id}</td>
                        <td>{r.title}</td>
                        <td>{r.mode}</td>
                        <td><span className={`state-badge ${r.status}`}>{r.status.toUpperCase()}</span></td>
                        <td>{r.attempts}</td>
                        <td>{r.risk_score}/100</td>
                        <td>{r.total_latency_ms} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </>
        )}

        {tab === 'benchmarks' && (
          <>
            <header className="topbar">
              <div>
                <h1>Benchmarks</h1>
                <p className="subtitle">Seeded bug suite measuring Pass@1, repro verification, patch minimality, and risk.</p>
              </div>
              <button className="primary-btn" onClick={triggerBench} disabled={benchRunning}>
                {benchRunning ? 'Running Suite…' : 'Run Benchmark Suite'}
              </button>
            </header>

            {bench ? (
              <>
                <section className="kpi-grid">
                  <div className="kpi-card">
                    <div className="kpi-label">Pass@1</div>
                    <div className="kpi-value risk-low">{(bench.pass_at_1 * 100).toFixed(1)}%</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Resolved</div>
                    <div className="kpi-value">{bench.resolved_cases}/{bench.total_cases}</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Avg Attempts</div>
                    <div className="kpi-value">{bench.avg_attempts}</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Avg Diff Lines</div>
                    <div className="kpi-value">{bench.avg_lines_changed}</div>
                  </div>
                </section>
                <section className="card">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Case</th>
                        <th>Issue</th>
                        <th>Result</th>
                        <th>Repro Red</th>
                        <th>Attempts</th>
                        <th>Diff Lines</th>
                        <th>Risk</th>
                        <th>Latency</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bench.cases.map((c) => (
                        <tr key={c.case_id}>
                          <td className="mono">{c.case_id}</td>
                          <td>{c.title}</td>
                          <td><span className={`state-badge ${c.resolved ? 'resolved' : 'failed'}`}>{c.resolved ? 'PASS' : 'FAIL'}</span></td>
                          <td>{c.repro_verified_red ? 'yes' : 'no'}</td>
                          <td>{c.attempts}</td>
                          <td>{c.lines_changed}</td>
                          <td>{c.risk_score}/100</td>
                          <td>{c.latency_ms} ms</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              </>
            ) : (
              <section className="card">
                <div className="empty-box">No benchmark runs yet. Click <strong>Run Benchmark Suite</strong> to measure Pass@1.</div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}

