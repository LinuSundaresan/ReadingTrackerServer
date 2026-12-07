import { AppError } from '../shared/utils/errors.js';

/**
 * Provider-agnostic AI adapter.
 * Remains safely disabled unless explicit AI_API_KEY configuration is supplied.
 * Never fabricates book facts or bypasses key checks.
 */
export function createAiAdapter({ envConfig, fetchImpl = globalThis.fetch, logger } = {}) {
  const apiKey = envConfig?.AI_API_KEY || null;
  const provider = envConfig?.AI_PROVIDER && envConfig.AI_PROVIDER !== 'none'
    ? envConfig.AI_PROVIDER
    : apiKey
      ? 'openai_compatible'
      : 'none';
  const model = envConfig?.AI_MODEL || 'gpt-4o-mini';
  const baseUrl = (envConfig?.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  const enabled = Boolean(apiKey);

  function getStatus() {
    return {
      enabled,
      provider,
      model: enabled ? model : null,
      dailyRequestLimit: Number(envConfig?.AI_DAILY_REQUEST_LIMIT || 15),
      dailyTokenBudget: Number(envConfig?.AI_DAILY_TOKEN_BUDGET || 12000),
      privacyNotice:
        'AI features are strictly opt-in. Only your selected reading notes/quotes and permitted catalog metadata are sent; no passwords, private loans, or unpermitted notes are shared. Responses exclude spoilers matching your ceiling and must not invent book facts.',
    };
  }

  async function generateStructured({ systemPrompt, userPrompt, maxTokens = 700 } = {}) {
    if (!enabled) {
      throw new AppError(
        503,
        'AI_DISABLED',
        'AI assistant is safely disabled because no AI provider API key is configured.',
      );
    }

    if (typeof fetchImpl !== 'function') {
      throw new AppError(503, 'AI_PROVIDER_UNAVAILABLE', 'HTTP client is unavailable for AI provider.');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);

    try {
      const response = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          max_tokens: maxTokens,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        logger?.warn({ status: response.status }, 'AI provider returned error response');
        throw new AppError(
          502,
          'AI_PROVIDER_ERROR',
          payload?.error?.message || 'Configured AI provider rejected the request.',
        );
      }

      const content = payload?.choices?.[0]?.message?.content || '';
      const totalTokens =
        Number(payload?.usage?.total_tokens) ||
        Math.ceil(((systemPrompt?.length || 0) + (userPrompt?.length || 0) + content.length) / 4);

      return {
        text: String(content).trim(),
        tokensUsed: Math.max(1, totalTokens),
        provider,
        model,
      };
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err?.name === 'AbortError') {
        throw new AppError(504, 'AI_PROVIDER_TIMEOUT', 'AI provider request timed out.');
      }
      throw new AppError(502, 'AI_PROVIDER_ERROR', err?.message || 'Unable to reach AI provider.');
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return {
    getStatus,
    generateStructured,
  };
}
