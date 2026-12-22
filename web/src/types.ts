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

