import {
  emailAutomationDecisionJsonSchema,
  isEmailAutomationDecision,
  type ClassifierConnectionTestResponse,
  type ClassifierProvider,
  type EmailAutomationDecision,
} from '@jobapp/shared';
import { getSetting } from './automationSettings.ts';
import { streamCodexResponse } from './automationCodexAuth.ts';
import type { SqliteDb } from './sqliteDb.ts';
import { buildRedactedEmailContent } from './privacyRedactor.ts';
import {
  classifyJobEmailWithNim,
  getNimConfigFromEnv,
  logNimConfig,
  testNimConnection,
} from './nimClassifier.ts';
import type { CodexResponseInput } from './codexClient.ts';

const CLASSIFIER_TEST_TIMEOUT_MS = 20_000;

function parseJsonObject(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('Response did not contain a JSON object');
    return JSON.parse(match[0]);
  }
}

export class ClassifierConnectionError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
    this.name = 'ClassifierConnectionError';
  }
}

export async function classifyJobEmailWithCodex(
  db: SqliteDb,
  email: ReturnType<typeof buildRedactedEmailContent>,
  model?: string,
  signal?: AbortSignal,
): Promise<EmailAutomationDecision> {
  const instructions = `Classify job-application emails. Return only JSON matching the schema:
${JSON.stringify(emailAutomationDecisionJsonSchema, null, 2)}
You MUST identify and extract the company name into the "company" field, and the job title/position into the "role" field. If the company name or job title/role cannot be determined, set them to "Unknown" or "".
Use application_submitted for submitted/applied confirmations, rejection for rejected/not selected, closed_or_expired for closed/expired job posts, interview_or_next_step for interviews/assessments, not_job_related for unrelated mail, and uncertain when evidence is weak. Prefer queue_review unless action is clear.
Ensure the output is a single valid JSON object. Do not include markdown code block styling or backticks.`;

  const input: CodexResponseInput = {
    model: model || undefined,
    input: [{ role: 'user', content: JSON.stringify(email) }],
    instructions,
  };

  const upstream = await streamCodexResponse(db, input, signal);
  if (!upstream.body) {
    throw new Error('Codex response stream is empty');
  }

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let fullText = '';
  let leftover = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    const chunk = decoder.decode(value);
    const lines = (leftover + chunk).split('\n');
    leftover = lines.pop() || '';

    for (const line of lines) {
      if (line.startsWith('data: ')) {
        const dataStr = line.slice(6).trim();
        if (dataStr && dataStr !== '[DONE]') {
          try {
            const event = JSON.parse(dataStr);
            if (event.type === 'response.output_text.delta' && event.delta) {
              fullText += event.delta;
            }
          } catch {
            // partial SSE line
          }
        }
      }
    }
  }

  if (leftover.startsWith('data: ')) {
    const dataStr = leftover.slice(6).trim();
    if (dataStr && dataStr !== '[DONE]') {
      try {
        const event = JSON.parse(dataStr);
        if (event.type === 'response.output_text.delta' && event.delta) {
          fullText += event.delta;
        }
      } catch {
        // partial SSE line
      }
    }
  }

  const parsed = parseJsonObject(fullText);
  if (!isEmailAutomationDecision(parsed)) {
    throw new Error('Codex response failed email automation schema validation');
  }
  return parsed;
}

export async function testClassifierConnection(
  db: SqliteDb,
  input: {
    provider: ClassifierProvider;
    model: string;
    nimApiKey?: string;
    nimEndpointPath?: string;
  },
): Promise<ClassifierConnectionTestResponse> {
  const model = input.model.trim();
  if (!model) {
    throw new ClassifierConnectionError('Model name cannot be empty.', 400);
  }

  const startedAt = Date.now();
  const signal = AbortSignal.timeout(CLASSIFIER_TEST_TIMEOUT_MS);
  try {
    if (input.provider === 'codex') {
      const upstream = await streamCodexResponse(
        db,
        {
          model,
          instructions: 'Reply with exactly "ok".',
          input: [{ role: 'user', content: 'Connection test. Reply with ok.' }],
        },
        signal,
      );
      await upstream.body?.cancel();
    } else {
      const envConfig = getNimConfigFromEnv();
      let apiKey = envConfig.apiKey;
      let apiKeySource: 'Database' | 'Environment' | 'Request' | 'Default' = 'Default';

      if (envConfig.apiKey) {
        apiKeySource = 'Environment';
      }

      const dbApiKey = await getSetting(db, 'nim_api_key');
      if (dbApiKey) {
        apiKey = dbApiKey;
        apiKeySource = 'Database';
      }

      if (input.nimApiKey) {
        apiKey = input.nimApiKey;
        apiKeySource = 'Request';
      }

      let endpointPath = envConfig.endpointPath;

      const dbEndpointPath = await getSetting(db, 'nim_endpoint_path');
      if (dbEndpointPath) {
        endpointPath = dbEndpointPath;
      }

      if (input.nimEndpointPath) {
        endpointPath = input.nimEndpointPath;
      }

      const config = {
        apiKey,
        model,
        baseUrl: envConfig.baseUrl,
        endpointPath,
      };

      logNimConfig(config, apiKeySource);
      await testNimConnection(config, signal);
    }
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Classifier connection test failed';
    const statusCode =
      error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError')
        ? 504
        : message.includes('not connected') || message.includes('Missing ')
          ? 409
          : 502;
    throw new ClassifierConnectionError(message, statusCode);
  }

  const providerLabel = input.provider === 'codex' ? 'ChatGPT Plus' : 'NVIDIA NIM';
  return {
    ok: true,
    provider: input.provider,
    model,
    message: `${providerLabel} ${model} connection OK.`,
    latencyMs: Date.now() - startedAt,
  };
}

export async function classifyJobEmail(
  db: SqliteDb,
  email: ReturnType<typeof buildRedactedEmailContent>,
  signal?: AbortSignal,
): Promise<EmailAutomationDecision> {
  const provider = (await getSetting(db, 'classifier_provider')) || 'nim';
  const model = await getSetting(db, 'classifier_model');

  if (provider === 'codex') {
    return classifyJobEmailWithCodex(db, email, model, signal);
  }

  const envConfig = getNimConfigFromEnv();
  let apiKey = envConfig.apiKey;
  let apiKeySource: 'Database' | 'Environment' | 'Default' = 'Default';

  if (envConfig.apiKey) {
    apiKeySource = 'Environment';
  }

  const nimApiKey = await getSetting(db, 'nim_api_key');
  if (nimApiKey) {
    apiKey = nimApiKey;
    apiKeySource = 'Database';
  }

  const dbEndpointPath = await getSetting(db, 'nim_endpoint_path');

  const config = {
    apiKey,
    model: model || envConfig.model,
    baseUrl: envConfig.baseUrl,
    endpointPath: dbEndpointPath || envConfig.endpointPath,
  };

  logNimConfig(config, apiKeySource);
  return classifyJobEmailWithNim(email, config, signal);
}