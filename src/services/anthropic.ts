// Anthropic(Claude) 제공자. 메인 프로세스에서만 쓴다. 키·본문은 로그에 남기지 않는다.
import Anthropic from '@anthropic-ai/sdk';
import { AiError, buildUserPrompt, NoticeInput, OUTPUT_SCHEMA, RawSummary, Summarizer, SYSTEM_PROMPT } from './ai';

export const ANTHROPIC_MODELS: { id: string; label: string }[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (기본)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (가볍고 저렴)' },
];

export function anthropicSummarizer(apiKey: string, model: string): Summarizer {
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 60_000 });
  return {
    provider: 'anthropic',
    model,
    async summarize(n: NoticeInput): Promise<RawSummary> {
      let res;
      try {
        res = await client.beta.messages.create({
          model,
          max_tokens: 4000,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system: SYSTEM_PROMPT,
          messages: [{ role: 'user', content: buildUserPrompt(n) }],
          output_config: { effort: 'low', format: { type: 'json_schema', schema: OUTPUT_SCHEMA as unknown as Record<string, unknown> } },
        });
      } catch (e) {
        if (e instanceof Anthropic.AuthenticationError) throw new AiError('API 키가 올바르지 않거나 만료됐어요.', 'auth');
        if (e instanceof Anthropic.PermissionDeniedError) throw new AiError('이 키로는 선택한 모델을 쓸 수 없어요.', 'auth');
        if (e instanceof Anthropic.RateLimitError) throw new AiError('요청 한도에 걸렸어요. 잠시 뒤 다시 시도해요.', 'rate');
        if (e instanceof Anthropic.APIConnectionError) throw new AiError('AI 서버에 연결하지 못했어요.', 'network');
        if (e instanceof Anthropic.APIError) throw new AiError(`AI 요청 실패 (HTTP ${e.status ?? '?'})`, 'other');
        throw new AiError('AI 요청 중 알 수 없는 오류가 났어요.', 'other');
      }
      if (res.stop_reason === 'refusal') throw new AiError('AI가 이 공지 요약을 거절했어요. 원문을 확인해 주세요.', 'refusal');
      const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
      try {
        return JSON.parse(text) as RawSummary;
      } catch {
        throw new AiError('AI 응답을 해석하지 못했어요.', 'invalid');
      }
    },
  };
}
