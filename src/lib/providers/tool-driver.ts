/** DeepSeek function calling 驱动：OpenAI 兼容 /chat/completions + tools。
 *
 * 只负责「规划」：把模型返回的 tool_calls 解析成结构化调用，执行逻辑仍在 tool-loop.ts，
 * 这样模型永远拿不到数据库写权限，也不会自己编造鞋款/分数。
 */
import type {
  LoopMessage,
  PlannerTurn,
  ToolCallRequest,
  ToolDriver,
  ToolSpec,
} from '@/lib/agent/tool-loop';

interface WireToolCall {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string };
}

interface WireMessage {
  role: string;
  content: string | null;
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

function toWire(m: LoopMessage): WireMessage {
  if (m.role === 'assistant') {
    return {
      role: 'assistant',
      content: m.content || null,
      ...(m.toolCalls?.length
        ? {
            tool_calls: m.toolCalls.map((tc) => ({
              id: tc.id,
              type: 'function' as const,
              function: { name: tc.name, arguments: JSON.stringify(tc.args) },
            })),
          }
        : {}),
    };
  }
  if (m.role === 'tool') return { role: 'tool', content: m.content, tool_call_id: m.toolCallId };
  return { role: m.role, content: m.content };
}

function parseArgs(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export class DeepSeekToolDriver implements ToolDriver {
  readonly name = 'deepseek';
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;

  constructor() {
    this.apiKey = (process.env.DEEPSEEK_API_KEY ?? '').trim();
    this.baseUrl = process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com';
    this.model = process.env.DEEPSEEK_MODEL ?? 'deepseek-chat';
  }

  async plan(messages: LoopMessage[], tools: ToolSpec[]): Promise<PlannerTurn> {
    if (!this.apiKey) throw new Error('DEEPSEEK_API_KEY 未配置');
    const timeoutMs = Number(process.env.LLM_TIMEOUT_MS ?? 30_000);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Number.isFinite(timeoutMs) ? timeoutMs : 30_000);
    try {
      const res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          model: this.model,
          messages: messages.map(toWire),
          tools,
          tool_choice: 'auto',
          temperature: 0.2,
          max_tokens: 700,
        }),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`DeepSeek 工具调用失败：${res.status} ${(await res.text()).slice(0, 200)}`);
      const data = (await res.json()) as {
        choices?: { message?: { content?: string | null; tool_calls?: WireToolCall[] } }[];
      };
      const msg = data.choices?.[0]?.message;
      const toolCalls: ToolCallRequest[] = (msg?.tool_calls ?? [])
        .filter((tc) => tc?.function?.name)
        .slice(0, 4)
        .map((tc, i) => ({
          id: tc.id || `call_${i}`,
          name: tc.function?.name as string,
          args: parseArgs(tc.function?.arguments),
        }));
      return { content: typeof msg?.content === 'string' ? msg.content : '', toolCalls };
    } finally {
      clearTimeout(timer);
    }
  }
}
