/**
 * What a research call costs, from the API's usage numbers (Anthropic list prices,
 * checked 2026-12-15). Claude Haiku 5.5: $0.10 per million input tokens and $0.50 per
 * million output tokens for prompts up to 100K tokens, $0.50 and $2.50 beyond. Web search:
 * $10 per 1,000 searches. Web fetch is not billed beyond its tokens.
 */
export const MODEL = 'claude-haiku-5-5';

const SHORT = { input: 0.1, output: 0.5 };
const LONG = { input: 0.5, output: 2.5 };
const LONG_PROMPT_TOKENS = 100_000;
export const SEARCH_USD = 0.01;

export type RequestUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
};

/** Cost in dollars of one Messages API response. Cache tokens are priced as input (an upper bound). */
export function requestCostUsd(u: RequestUsage): number {
  const input = u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
  const rate = input > LONG_PROMPT_TOKENS ? LONG : SHORT;
  const searches = u.server_tool_use?.web_search_requests ?? 0;
  return (input * rate.input + u.output_tokens * rate.output) / 1_000_000 + searches * SEARCH_USD;
}

/** Rounds up to the cent, so the stored cost never understates the bill. */
export function centsUp(usd: number): number {
  return Math.ceil(usd * 100 - 1e-9) / 100;
}
