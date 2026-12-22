import { useEffect, useState } from 'react';
import type {
  BenchmarkReport,
  DemoCase,
  HalluResponse,
  PatchReport,
  PromptABResponse,
  RagMetric,
  RunEvent,
  RunListItem,
  TraceResponse,
} from './types';

type Tab = 'console' | 'history' | 'trace' | 'eval' | 'benchmarks';
type HistoryFilter = 'all' | 'resolved' | 'failed' | 'error' | 'openrouter' | 'demo';

function formatDuration(ms: number): string {
  if (!ms || ms <= 0) return '—';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

function formatTimeAgo(epochSec: number): string {
  if (!epochSec) return '—';
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - epochSec));
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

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
  const [healthOnline, setHealthOnline] = useState<boolean>(true);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const [historyQuery, setHistoryQuery] = useState('');

  // Live OpenRouter form state
  const [mode, setMode] = useState<'demo' | 'live'>('demo');
  const [repoPath, setRepoPath] = useState('');
  const [issueTitle, setIssueTitle] = useState('');
  const [issueDesc, setIssueDesc] = useState('');
  const [targetHint, setTargetHint] = useState('');
  const [patchModel, setPatchModel] = useState('openrouter/free');

  // Trace Flamegraph state
  const [traceRunId, setTraceRunId] = useState('');
  const [trace, setTrace] = useState<TraceResponse | null>(null);

  // Eval Studio state
  const [promptAB, setPromptAB] = useState<PromptABResponse | null>(null);
  const [ragMetrics, setRagMetrics] = useState<RagMetric[]>([]);
  const [halluSource, setHalluSource] = useState('Starter plan costs $19 per month with 10000 API calls and 99.9% uptime SLA.');
  const [halluAnswer, setHalluAnswer] = useState(
    'Starter plan costs $19 per month with 10000 API calls. Enterprise guarantees 99.99% uptime and 500 free GPUs.'
  );
  const [halluReport, setHalluReport] = useState<HalluResponse | null>(null);
  const [evalBusy, setEvalBusy] = useState<string | null>(null);

  const refreshRuns = async () => {
    const res = await fetch('/api/runs');
    if (res.ok) {
      const data: RunListItem[] = await res.json();
      setRuns(data);
      if (!traceRunId && data.length > 0) {
        setTraceRunId(data[0].run_id);
      }
    }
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

    const checkHealth = () => {
      fetch('/api/health')
        .then((r) => setHealthOnline(r.ok))
        .catch(() => setHealthOnline(false));
    };
    checkHealth();
    const timer = window.setInterval(checkHealth, 10_000);
    return () => window.clearInterval(timer);
  }, []);

  const loadTrace = async (id: string) => {
    if (!id) return;
    setTraceRunId(id);
    const res = await fetch(`/api/trace/runs/${id}`);
    if (res.ok) setTrace(await res.json());
  };

  useEffect(() => {
    if (tab === 'trace' && traceRunId) {
      loadTrace(traceRunId).catch(() => {});
    }
  }, [tab, traceRunId]);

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
    setTraceRunId(data.run_id);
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
    setTraceRunId(data.run_id);
    connectStream(data.run_id);
  };

  const openRun = async (runId: string) => {
    const res = await fetch(`/api/runs/${runId}`);
    if (!res.ok) return;
    const data = await res.json();
    setActiveRunId(runId);
    setTraceRunId(runId);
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

  const runPromptAB = async () => {
    setEvalBusy('prompt');
    try {
      const res = await fetch('/api/eval/prompt-ab', { method: 'POST' });
      if (res.ok) setPromptAB(await res.json());
    } finally {
      setEvalBusy(null);
    }
  };

  const runRagBench = async () => {
    setEvalBusy('rag');
    try {
      const res = await fetch('/api/eval/rag-bench', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ k: 3 }),
      });
      if (res.ok) {
        const data = await res.json();
        setRagMetrics(data.metrics || []);
      }
    } finally {
      setEvalBusy(null);
    }
  };

  const runHalluCheck = async () => {
    setEvalBusy('hallu');
    try {
      const res = await fetch('/api/eval/hallu-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          answer: halluAnswer,
          sources: { 'source.md': halluSource },
        }),
      });
      if (res.ok) setHalluReport(await res.json());
    } finally {
      setEvalBusy(null);
    }
  };

  const deleteRun = async (runId: string) => {
    const res = await fetch(`/api/runs/${runId}`, { method: 'DELETE' });
    if (res.ok) {
      setRuns((prev) => prev.filter((r) => r.run_id !== runId));
      if (traceRunId === runId) {
        setTraceRunId('');
        setTrace(null);
      }
      if (activeRunId === runId) {
        setActiveRunId(null);
        setEvents([]);
        setReport(null);
        setActiveStatus('idle');
      }
    }
  };

  const totalTokens = events.reduce((acc, e) => acc + e.prompt_tokens + e.completion_tokens, 0);
  const totalLatency = report?.total_latency_ms ?? events.reduce((acc, e) => acc + e.latency_ms, 0);
  const maxSpanLatency = Math.max(1, ...(trace?.spans.map((s) => s.latency_ms) ?? [1]));

  const resolvedTotal = runs.filter((r) => r.status === 'resolved').length;
  const liveCount = runs.filter((r) => r.mode === 'openrouter').length;
  const demoCount = runs.filter((r) => r.mode === 'demo').length;
  const timedRuns = runs.filter((r) => r.total_latency_ms > 0);
  const avgDurationMs = timedRuns.length
    ? Math.round(timedRuns.reduce((acc, r) => acc + r.total_latency_ms, 0) / timedRuns.length)
    : 0;
  const filteredRuns = runs.filter((r) => {
    if (historyFilter === 'resolved' && r.status !== 'resolved') return false;
    if (historyFilter === 'failed' && r.status !== 'failed') return false;
    if (historyFilter === 'error' && r.status !== 'error') return false;
    if (historyFilter === 'openrouter' && r.mode !== 'openrouter') return false;
    if (historyFilter === 'demo' && r.mode !== 'demo') return false;
    if (historyQuery.trim()) {
      const q = historyQuery.toLowerCase();
      return r.run_id.toLowerCase().includes(q) || r.title.toLowerCase().includes(q);
    }
    return true;
  });

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-dot" />
          <div>
            <div className="brand-name">ControlPlane</div>
            <div className="brand-sub">AI Engineering Suite</div>
          </div>
        </div>

        <nav className="nav">
          <button className={tab === 'console' ? 'nav-btn active' : 'nav-btn'} onClick={() => setTab('console')}>
            Live Console
          </button>
          <button className={tab === 'history' ? 'nav-btn active' : 'nav-btn'} onClick={() => setTab('history')}>
            Run History <span className="pill">{runs.length}</span>
          </button>
          <button className={tab === 'trace' ? 'nav-btn active' : 'nav-btn'} onClick={() => setTab('trace')}>
            Trace Flamegraph
          </button>
          <button className={tab === 'eval' ? 'nav-btn active' : 'nav-btn'} onClick={() => setTab('eval')}>
            Eval Studio
          </button>
          <button className={tab === 'benchmarks' ? 'nav-btn active' : 'nav-btn'} onClick={() => setTab('benchmarks')}>
            Benchmarks
          </button>
        </nav>

        <div className="sidebar-footer">
          <div className="status-row">
            <span className={`status-indicator ${healthOnline ? 'online' : 'offline'}`} />
            {healthOnline ? 'FastAPI + SSE Connected' : 'Server Disconnected'}
          </div>
          <div className="muted footer-stack">patch-pilot · eval-studio · trace</div>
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
                  <select
                    id="demo-case-select"
                    name="demo_case"
                    aria-label="Demo bug case"
                    value={selectedCase}
                    onChange={(e) => setSelectedCase(e.target.value)}
                  >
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
                  <input id="repo-path" name="repo_path" placeholder="Target repo path (e.g. D:\projects\my-app)" value={repoPath} onChange={(e) => setRepoPath(e.target.value)} />
                  <input id="patch-model" name="patch_model" placeholder="Model (default: openrouter/free)" value={patchModel} onChange={(e) => setPatchModel(e.target.value)} />
                  <input id="issue-title" name="issue_title" placeholder="Issue title" value={issueTitle} onChange={(e) => setIssueTitle(e.target.value)} />
                  <input id="target-hint" name="target_hint" placeholder="Optional file hint (e.g. src/app.py)" value={targetHint} onChange={(e) => setTargetHint(e.target.value)} />
                  <textarea id="issue-desc" name="issue_desc" placeholder="Bug description & expected behavior…" value={issueDesc} onChange={(e) => setIssueDesc(e.target.value)} rows={2} />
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
                <div className="kpi-label">Tokens · Duration</div>
                <div className="kpi-value">
                  {totalTokens} <span className="kpi-sub">· {formatDuration(totalLatency)}</span>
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
                <p className="subtitle">Every PatchPilot execution persisted in SQLite. Click any row to inspect.</p>
              </div>
              <button className="secondary-btn" onClick={refreshRuns}>Refresh</button>
            </header>

            <section className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">Total Runs</div>
                <div className="kpi-value">{runs.length}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Resolve Rate</div>
                <div className={`kpi-value ${runs.length && resolvedTotal / runs.length >= 0.5 ? 'risk-low' : 'risk-medium'}`}>
                  {runs.length ? `${Math.round((resolvedTotal / runs.length) * 100)}%` : '—'}
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Live / Demo</div>
                <div className="kpi-value">
                  {liveCount} <span className="kpi-sub">/ {demoCount}</span>
                </div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Avg Duration</div>
                <div className="kpi-value">{formatDuration(avgDurationMs)}</div>
              </div>
            </section>

            <section className="card">
              <div className="filter-bar">
                <div className="filter-pills">
                  {(['all', 'resolved', 'failed', 'error', 'openrouter', 'demo'] as HistoryFilter[]).map((f) => (
                    <button
                      key={f}
                      className={historyFilter === f ? 'filter-pill active' : 'filter-pill'}
                      onClick={() => setHistoryFilter(f)}
                    >
                      {f.toUpperCase()}
                    </button>
                  ))}
                </div>
                <input
                  id="history-search"
                  name="history_search"
                  className="search-input"
                  placeholder="Filter by ID or title…"
                  value={historyQuery}
                  onChange={(e) => setHistoryQuery(e.target.value)}
                />
              </div>

              {filteredRuns.length === 0 ? (
                <div className="empty-box">No runs match the current filter.</div>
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
                      <th>Duration</th>
                      <th>When</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRuns.map((r) => (
                      <tr key={r.run_id} className="clickable" onClick={() => openRun(r.run_id)}>
                        <td className="mono">{r.run_id}</td>
                        <td className="title-cell">{r.title}</td>
                        <td><span className={`mode-badge ${r.mode}`}>{r.mode}</span></td>
                        <td><span className={`state-badge ${r.status}`}>{r.status.toUpperCase()}</span></td>
                        <td>{r.attempts}</td>
                        <td>{r.risk_score}/100</td>
                        <td className="mono">{formatDuration(r.total_latency_ms)}</td>
                        <td className="muted">{formatTimeAgo(r.created_at)}</td>
                        <td className="actions-cell">
                          <button
                            className="icon-del-btn"
                            title="Delete run"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteRun(r.run_id).catch(() => {});
                            }}
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </>
        )}

        {tab === 'trace' && (
          <>
            <header className="topbar">
              <div>
                <h1>Trace Flamegraph</h1>
                <p className="subtitle">Powered by <code>agent-trace</code> — latency bottlenecks, retry storms, and estimated token cost.</p>
              </div>
              <select
                id="trace-run-select"
                name="trace_run_id"
                aria-label="Select run to trace"
                value={traceRunId}
                onChange={(e) => loadTrace(e.target.value)}
              >
                {runs.length === 0 && <option value="">No runs yet</option>}
                {runs.map((r) => (
                  <option key={r.run_id} value={r.run_id}>
                    {r.run_id} — {r.title}
                  </option>
                ))}
              </select>
            </header>

            {trace ? (
              <>
                <section className="kpi-grid">
                  <div className="kpi-card">
                    <div className="kpi-label">Total Spans</div>
                    <div className="kpi-value">{trace.summary.total_spans}</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Bottleneck</div>
                    <div className="kpi-value mono">{trace.summary.bottleneck_agent}</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Est. Cost</div>
                    <div className="kpi-value">${trace.summary.total_cost_usd.toFixed(5)}</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Retry Storm</div>
                    <div className={`kpi-value ${trace.summary.retry_storm_detected ? 'risk-high' : 'risk-low'}`}>
                      {trace.summary.retry_storm_detected ? 'YES' : 'NO'}
                    </div>
                  </div>
                </section>

                <section className="card">
                  <h2>Span Flamegraph</h2>
                  <div className="flame-list">
                    {trace.spans.map((s) => {
                      const pct = Math.max(4, Math.round((s.latency_ms / maxSpanLatency) * 100));
                      return (
                        <div key={s.step_index} className="flame-row">
                          <div className="flame-label mono">#{s.step_index} {s.agent}</div>
                          <div className="flame-track">
                            <div className={`flame-bar ${s.status}`} style={{ width: `${pct}%` }} title={s.detail}>
                              {s.latency_ms} ms
                            </div>
                          </div>
                          <div className="flame-tok mono">{s.prompt_tokens + s.completion_tokens} tok</div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                <section className="card">
                  <h2>Agent Breakdown</h2>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Stage</th>
                        <th>Calls</th>
                        <th>Failures</th>
                        <th>Latency</th>
                        <th>Tokens</th>
                        <th>Est. Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trace.summary.breakdowns.map((b) => (
                        <tr key={b.agent}>
                          <td className="mono">{b.agent}</td>
                          <td>{b.calls}</td>
                          <td>{b.failures}</td>
                          <td>{b.total_latency_ms} ms</td>
                          <td>{b.total_tokens}</td>
                          <td>${b.estimated_cost_usd.toFixed(5)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              </>
            ) : (
              <section className="card">
                <div className="empty-box">Run a PatchPilot task first to inspect its trace flamegraph.</div>
              </section>
            )}
          </>
        )}

        {tab === 'eval' && (
          <>
            <header className="topbar">
              <div>
                <h1>Eval Studio</h1>
                <p className="subtitle">Live controls for <code>prompt-lab</code>, <code>rag-bench</code>, and <code>hallu-guard</code>.</p>
              </div>
            </header>

            <div className="split-grid">
              <section className="card">
                <div className="card-header">
                  <h2>Prompt A/B Regression</h2>
                  <button className="primary-btn" onClick={runPromptAB} disabled={evalBusy === 'prompt'}>
                    {evalBusy === 'prompt' ? 'Running…' : 'Run A/B Diff'}
                  </button>
                </div>
                {promptAB ? (
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Variant</th>
                        <th>Pass Rate</th>
                        <th>Passed</th>
                        <th>Avg Latency</th>
                        <th>Tokens</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[promptAB.baseline, promptAB.candidate].map((v) => (
                        <tr key={v.variant}>
                          <td className="mono">{v.variant}</td>
                          <td><strong>{(v.pass_rate * 100).toFixed(1)}%</strong></td>
                          <td>{v.passed_cases}/{v.total_cases}</td>
                          <td>{v.avg_latency_ms} ms</td>
                          <td>{v.total_tokens}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="empty-box">Compare <code>v1-loose</code> vs <code>v2-strict-json</code> against deterministic assertions.</div>
                )}
              </section>

              <section className="card">
                <div className="card-header">
                  <h2>RAG Retrieval Leaderboard</h2>
                  <button className="primary-btn" onClick={runRagBench} disabled={evalBusy === 'rag'}>
                    {evalBusy === 'rag' ? 'Running…' : 'Run RagBench'}
                  </button>
                </div>
                {ragMetrics.length > 0 ? (
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Strategy</th>
                        <th>Recall@3</th>
                        <th>MRR</th>
                        <th>NDCG@3</th>
                        <th>Latency</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ragMetrics.map((m) => (
                        <tr key={m.strategy}>
                          <td className="mono">{m.strategy}</td>
                          <td>{m.recall_at_k.toFixed(3)}</td>
                          <td>{m.mrr.toFixed(3)}</td>
                          <td>{m.ndcg_at_k.toFixed(3)}</td>
                          <td>{m.avg_latency_ms.toFixed(2)} ms</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="empty-box">Benchmark BM25, TF-IDF, and Hybrid RRF chunking strategies.</div>
                )}
              </section>
            </div>

            <section className="card">
              <div className="card-header">
                <h2>HalluGuard Groundedness Verifier</h2>
                <button className="primary-btn" onClick={runHalluCheck} disabled={evalBusy === 'hallu'}>
                  {evalBusy === 'hallu' ? 'Checking…' : 'Verify Claims'}
                </button>
              </div>
              <div className="live-grid">
                <div>
                  <label className="field-label" htmlFor="hallu-source">Source Document</label>
                  <textarea id="hallu-source" name="hallu_source" rows={3} value={halluSource} onChange={(e) => setHalluSource(e.target.value)} />
                </div>
                <div>
                  <label className="field-label" htmlFor="hallu-answer">LLM Answer to Verify</label>
                  <textarea id="hallu-answer" name="hallu_answer" rows={3} value={halluAnswer} onChange={(e) => setHalluAnswer(e.target.value)} />
                </div>
              </div>
              {halluReport && (
                <div style={{ marginTop: 14 }}>
                  <div className="muted" style={{ marginBottom: 8 }}>
                    Groundedness Score: <strong>{(halluReport.groundedness_score * 100).toFixed(1)}%</strong> · Supported: {halluReport.supported_count} · Weak: {halluReport.weak_count} · Unsupported: {halluReport.unsupported_count}
                  </div>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Status</th>
                        <th>Overlap</th>
                        <th>Claim</th>
                        <th>Missing #s</th>
                      </tr>
                    </thead>
                    <tbody>
                      {halluReport.verdicts.map((v, idx) => (
                        <tr key={idx}>
                          <td><span className={`state-badge ${v.status === 'supported' ? 'resolved' : v.status === 'weak' ? 'running' : 'failed'}`}>{v.status.toUpperCase()}</span></td>
                          <td>{v.overlap_score.toFixed(2)}</td>
                          <td>{v.claim}</td>
                          <td className="mono">{v.missing_numbers.join(', ') || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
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
