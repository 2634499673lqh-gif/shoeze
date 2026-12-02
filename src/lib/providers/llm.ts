export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
}

export interface LLMProvider {
  readonly name: string;
  chat(messages: ChatMessage[], options?: ChatOptions): Promise<string>;
}

/** 开发期占位：不访问网络，返回固定内容，保证端到端流程可跑。 */
export class MockProvider implements LLMProvider {
  readonly name = "mock";

  async chat(messages: ChatMessage[]): Promise<string> {
    const last = messages[messages.length - 1]?.content ?? "";
    return `[mock] 已接收：${last.slice(0, 40)}…（M0 阶段不调用真实模型）`;
  }
}

/** 运行时接入真实模型：OpenAI 兼容接口。密钥只从环境变量读取。 */
export class DeepSeekProvider implements LLMProvider {
  readonly name = "deepseek";
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;

  constructor() {
    this.apiKey = process.env.DEEPSEEK_API_KEY ?? "";
    this.baseUrl = process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com";
    this.model = process.env.DEEPSEEK_MODEL ?? "deepseek-chat";
  }

  async chat(messages: ChatMessage[], options?: ChatOptions): Promise<string> {
    if (!this.apiKey) {
      throw new Error("DEEPSEEK_API_KEY 未配置");
    }
    // 超时保护：请求挂起时中止，调用方回退确定性模板，避免路由长时间占用。
    const timeoutMs = Number(process.env.LLM_TIMEOUT_MS ?? 30_000);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Number.isFinite(timeoutMs) ? timeoutMs : 30_000);
    try {
      const res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          temperature: options?.temperature ?? 0.2,
          max_tokens: options?.maxTokens ?? 1024,
        }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        throw new Error(`DeepSeek 请求失败：${res.status} ${await res.text()}`);
      }
      const data = (await res.json()) as {
        choices: { message: { content: string } }[];
      };
      return data.choices[0]?.message?.content ?? "";
    } finally {
      clearTimeout(timer);
    }
  }
}

export function getProvider(): LLMProvider {
  return process.env.LLM_PROVIDER === "deepseek"
    ? new DeepSeekProvider()
    : new MockProvider();
}
