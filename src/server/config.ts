export interface Config {
  port: number;
  host: string;
  databasePath: string;
  rulesFile: string | undefined;
  seedData: boolean;
  demoTraffic: boolean;
  trafficIntervalMs: number;
  reviewer: 'mock' | 'openai' | 'off';
  llmBaseUrl: string;
  llmApiKey: string | undefined;
  llmModel: string | undefined;
  llmApply: boolean;
  llmTimeoutMs: number;
  piiTokenSecret: string | undefined;
}

function int(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer, got "${raw}"`);
  return n;
}

const bool = (v: string | undefined, fallback: boolean) => (v === undefined || v === '' ? fallback : !/^(false|0|no|off)$/i.test(v));

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const reviewer = (env.LLM_REVIEWER || 'mock').toLowerCase();
  if (reviewer !== 'mock' && reviewer !== 'openai' && reviewer !== 'off') {
    throw new Error('LLM_REVIEWER must be "mock", "openai" or "off"');
  }
  if (reviewer === 'openai' && !env.LLM_MODEL) throw new Error('LLM_REVIEWER=openai needs LLM_MODEL (and usually LLM_API_KEY)');
  return {
    port: int(env, 'PORT', 3001),
    host: env.HOST || 'localhost',
    databasePath: env.DATABASE_PATH || 'data/risk.db',
    rulesFile: env.RULES_FILE || undefined,
    seedData: bool(env.SEED_DATA, true),
    demoTraffic: bool(env.DEMO_TRAFFIC, true),
    trafficIntervalMs: int(env, 'TRAFFIC_INTERVAL_MS', 2500),
    reviewer,
    llmBaseUrl: env.LLM_BASE_URL || 'https://api.openai.com/v1',
    llmApiKey: env.LLM_API_KEY || undefined,
    llmModel: env.LLM_MODEL || undefined,
    llmApply: bool(env.LLM_APPLY, true),
    llmTimeoutMs: int(env, 'LLM_TIMEOUT_MS', 10_000),
    piiTokenSecret: env.PII_TOKEN_SECRET || undefined,
  };
}
