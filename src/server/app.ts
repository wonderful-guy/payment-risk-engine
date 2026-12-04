import { defaultRulesFile, loadRulesFile } from '../engine/config.js';
import { MockReviewer } from '../review/mock.js';
import { OpenAICompatibleReviewer } from '../review/openai.js';
import type { Reviewer } from '../review/types.js';
import type { Config } from './config.js';
import { openDb } from './db.js';
import { RiskService } from './service.js';

export function reviewerFromConfig(config: Config): Reviewer | null {
  if (config.reviewer === 'off') return null;
  if (config.reviewer === 'mock') return new MockReviewer();
  return new OpenAICompatibleReviewer({
    baseUrl: config.llmBaseUrl,
    model: config.llmModel!,
    ...(config.llmApiKey ? { apiKey: config.llmApiKey } : {}),
  });
}

export function createService(config: Config): RiskService {
  return new RiskService(openDb(config.databasePath), {
    rulesFile: config.rulesFile ? loadRulesFile(config.rulesFile) : defaultRulesFile(),
    reviewer: reviewerFromConfig(config),
    llmApply: config.llmApply,
    llmTimeoutMs: config.llmTimeoutMs,
    ...(config.piiTokenSecret ? { maskSecret: config.piiTokenSecret } : {}),
  });
}
