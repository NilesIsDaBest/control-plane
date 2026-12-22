export interface RunEvent {
  seq: number;
  stage: string;
  status: 'ok' | 'warn' | 'error';
  latency_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  model: string;
  detail: string;
}

export interface DiffRiskReport {
  files_changed: number;
  lines_added: number;
  lines_removed: number;
  risk_score: number;
  risk_level: 'low' | 'medium' | 'high';
  flags: string[];
  unified_diff: string;
}

export interface PatchReport {
  run_id: string;
  resolved: boolean;
  repro_verified_red: boolean;
  repro_test_path: string;
  attempts: number;
  rollbacks: number;
  total_latency_ms: number;
  total_prompt_tokens: number;
  total_completion_tokens: number;
  summary: string;
  diff_risk: DiffRiskReport;
  events: RunEvent[];
  pr_markdown: string;
  failure_reason: string;
}

export interface RunListItem {
  run_id: string;
  case_id: string;
  title: string;
  mode: string;
  status: string;
  resolved: number | null;
  attempts: number;
  rollbacks: number;
  risk_score: number;
  risk_level: string;
  total_latency_ms: number;
  total_prompt_tokens: number;
  total_completion_tokens: number;
  created_at: number;
}

export interface DemoCase {
  case_id: string;
  title: string;
  description: string;
  expected_behavior: string;
}

export interface BenchmarkCaseResult {
  case_id: string;
  title: string;
  resolved: boolean;
  repro_verified_red: boolean;
  attempts: number;
  rollbacks: number;
  lines_changed: number;
  risk_score: number;
  latency_ms: number;
}

export interface BenchmarkReport {
  total_cases: number;
  resolved_cases: number;
  pass_at_1: number;
  avg_attempts: number;
  avg_lines_changed: number;
  total_latency_ms: number;
  cases: BenchmarkCaseResult[];
}

export interface TraceSpan {
  step_index: number;
  agent: string;
  model: string;
  status: string;
  latency_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  detail: string;
}

export interface TraceBreakdown {
  agent: string;
  calls: number;
  failures: number;
  total_latency_ms: number;
  total_tokens: number;
  estimated_cost_usd: number;
}

export interface TraceResponse {
  run_id: string;
  summary: {
    total_spans: number;
    total_latency_ms: number;
    total_tokens: number;
    total_cost_usd: number;
    failure_count: number;
    retry_storm_detected: boolean;
    bottleneck_agent: string;
    breakdowns: TraceBreakdown[];
    warnings: string[];
  };
  spans: TraceSpan[];
}

export interface PromptVariantSummary {
  variant: string;
  pass_rate: number;
  passed_cases: number;
  total_cases: number;
  avg_latency_ms: number;
  total_tokens: number;
}

export interface PromptABResponse {
  baseline: PromptVariantSummary;
  candidate: PromptVariantSummary;
  diff: {
    improved_cases: string[];
    regressed_cases: string[];
    pass_rate_delta: number;
    latency_delta_ms: number;
    token_delta: number;
  };
}

export interface RagMetric {
  strategy: string;
  k: number;
  recall_at_k: number;
  mrr: number;
  ndcg_at_k: number;
  avg_latency_ms: number;
}

export interface HalluVerdict {
  claim: string;
  status: 'supported' | 'weak' | 'unsupported';
  overlap_score: number;
  missing_numbers: string[];
  best_source: string;
}

export interface HalluResponse {
  groundedness_score: number;
  total_claims: number;
  supported_count: number;
  weak_count: number;
  unsupported_count: number;
  verdicts: HalluVerdict[];
}
