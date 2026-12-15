/**
 * One court's research: Claude Haiku 5.5 with web search and fetch, answering through
 * the strict submit_brief tool. Handles pause_turn (the server's own tool loop pausing)
 * and one nudge if the model answers in text instead of calling the tool.
 */
import type Anthropic from '@anthropic-ai/sdk';

import { seenUrls } from './checks.ts';
import { MODEL, requestCostUsd, type RequestUsage } from './cost.ts';
import { courtMessage, SUBMIT_TOOL, SYSTEM, WEB_TOOLS } from './prompt.ts';
import type { CourtForBrief, ModelBrief, Usage } from './types.ts';

const MAX_TURNS = 6;

/** The one API call research needs, injectable for tests. */
export type CreateMessage = (body: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>;

export type Research = {
  brief: ModelBrief | null;
  seen: Set<string>;
  usage: Usage;
  error: string | null;
};

export async function researchCourt(create: CreateMessage, court: CourtForBrief, today: string): Promise<Research> {
  const usage: Usage = { inputTokens: 0, outputTokens: 0, webSearches: 0, costUsd: 0 };
  const seen = new Set<string>();
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: courtMessage(court, today) }];
  let nudged = false;

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const res = await create({
      model: MODEL,
      max_tokens: 8000,
      system: SYSTEM,
      tools: [...WEB_TOOLS, SUBMIT_TOOL],
      tool_choice: { type: 'auto' },
      output_config: { effort: 'medium' },
      messages,
    });
    const u = res.usage as unknown as RequestUsage;
    usage.inputTokens += u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
    usage.outputTokens += u.output_tokens;
    usage.webSearches += u.server_tool_use?.web_search_requests ?? 0;
    usage.costUsd += requestCostUsd(u);
    for (const url of seenUrls(res.content as unknown as Array<{ type: string }>)) seen.add(url);

    const submit = res.content.find((b) => b.type === 'tool_use' && b.name === SUBMIT_TOOL.name);
    if (submit && submit.type === 'tool_use') {
      return { brief: submit.input as ModelBrief, seen, usage, error: null };
    }
    if (res.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: res.content as unknown as Anthropic.ContentBlockParam[] });
      continue;
    }
    if (res.stop_reason === 'end_turn' && !nudged) {
      nudged = true;
      messages.push({ role: 'assistant', content: res.content as unknown as Anthropic.ContentBlockParam[] });
      messages.push({ role: 'user', content: 'Call submit_brief now with what you found.' });
      continue;
    }
    return { brief: null, seen, usage, error: `stopped: ${res.stop_reason}` };
  }
  return { brief: null, seen, usage, error: 'too many turns' };
}
