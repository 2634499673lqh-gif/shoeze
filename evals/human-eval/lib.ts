import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

export interface Demand {
  id: string;
  text: string;
  meta: Record<string, string | number>;
}

export interface KeyRow {
  blindId: string;
  demandId: string;
  group: 'system' | 'control';
  text: string;
}

export interface KeyFile {
  warning: string;
  seed: number;
  counts: Record<string, number>;
  rows: KeyRow[];
}

export interface Citation {
  quote: string;
  url: string;
  platform: string;
  sourceId: string;
}

export interface ShoeOutput {
  rank: number;
  id?: string;
  name: string;
  reason: string;
  citations: Citation[];
}

export interface ListOutput {
  demandId: string;
  text: string;
  shoes: ShoeOutput[];
  generatedAt: string;
  producer: 'system' | 'control';
  note?: string;
}

export interface CostState {
  calls: number;
  promptTokens: number;
  completionTokens: number;
  cny: number;
  capCny: number;
  priceInputCnyPerM: number;
  priceOutputCnyPerM: number;
  updatedAt: string;
  callsDetail: {
    stage: string;
    model: string;
    promptTokens: number;
    completionTokens: number;
    cny: number;
    at: string;
  }[];
}

const HERE = path.resolve(__dirname);
export const ROOT = path.resolve(HERE, '..', '..');
export const DEMANDS_PATH = path.join(HERE, 'demands.json');
export const KEY_PATH = path.join(HERE, 'key.json');
export const SYSTEM_PATH = path.join(HERE, 'system.json');
export const CONTROL_PATH = path.join(HERE, 'control.json');
export const JUDGE_PATH = path.join(HERE, 'llm-judge.json');
export const COST_PATH = path.join(HERE, 'api-cost.json');

export function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

export function writeJson(file: string, value: unknown): void {
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

export function loadDemands(): Demand[] {
  return readJson<{ demands: Demand[] }>(DEMANDS_PATH).demands;
}

export function loadKey(): KeyFile {
  return readJson<KeyFile>(KEY_PATH);
}

function priceIn(): number {
  return Number(process.env.DEEPSEEK_PRICE_INPUT_CNY_PER_M ?? 2);
}

function priceOut(): number {
  return Number(process.env.DEEPSEEK_PRICE_OUTPUT_CNY_PER_M ?? 8);
}

function capCny(): number {
  return Number(process.env.HUMAN_EVAL_BUDGET_CNY ?? 1);
}

export function readCost(): CostState {
  if (existsSync(COST_PATH)) return readJson<CostState>(COST_PATH);
  return {
    calls: 0,
    promptTokens: 0,
    completionTokens: 0,
    cny: 0,
    capCny: capCny(),
    priceInputCnyPerM: priceIn(),
    priceOutputCnyPerM: priceOut(),
    updatedAt: new Date().toISOString(),
    callsDetail: [],
  };
}

function addCost(stage: string, model: string, promptTokens: number, completionTokens: number) {
  const state = readCost();
  const cny = (promptTokens / 1_000_000) * state.priceInputCnyPerM +
    (completionTokens / 1_000_000) * state.priceOutputCnyPerM;
  state.calls += 1;
  state.promptTokens += promptTokens;
  state.completionTokens += completionTokens;
  state.cny = Math.round((state.cny + cny) * 1e6) / 1e6;
  state.updatedAt = new Date().toISOString();
  state.callsDetail.push({
    stage,
    model,
    promptTokens,
    completionTokens,
    cny: Math.round(cny * 1e6) / 1e6,
    at: state.updatedAt,
  });
  if (state.callsDetail.length > 50) state.callsDetail = state.callsDetail.slice(-50);
  writeJson(COST_PATH, state);
  return state;
}

export interface ChatResult {
  content: string;
  promptTokens: number;
  completionTokens: number;
  cny: number;
  overBudget: boolean;
}

/** DeepSeek OpenAI 兼容调用；只用于对照组生成与 LLM 裁判，带硬预算护栏。 */
export async function deepseekChat(
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
  opts: { maxTokens: number; temperature?: number; stage: string }
): Promise<ChatResult> {
  const apiKey = process.env.DEEPSEEK_API_KEY ?? '';
  if (!apiKey) throw new Error('DEEPSEEK_API_KEY 未配置');
  const baseUrl = process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com';
  const model = process.env.DEEPSEEK_MODEL ?? 'deepseek-chat';
  const before = readCost();
  if (before.cny >= before.capCny * 0.98) {
    throw new Error(`预算护栏触发：已花费 ¥${before.cny.toFixed(4)} / 上限 ¥${before.capCny}`);
  }

  const timeoutMs = Number(process.env.LLM_TIMEOUT_MS ?? 60_000);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Number.isFinite(timeoutMs) ? timeoutMs : 60_000);
  let data: {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: opts.temperature ?? 0.3,
        max_tokens: opts.maxTokens,
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const text = (await res.text()).slice(0, 300);
      throw new Error(`DeepSeek 请求失败：${res.status} ${text}`);
    }
    data = (await res.json()) as typeof data;
  } finally {
    clearTimeout(timer);
  }

  const content = data.choices?.[0]?.message?.content ?? '';
  const promptTokens = Number(data.usage?.prompt_tokens ?? 0);
  const completionTokens = Number(data.usage?.completion_tokens ?? 0);
  const state = addCost(opts.stage, model, promptTokens, completionTokens);
  const cny = (promptTokens / 1_000_000) * state.priceInputCnyPerM +
    (completionTokens / 1_000_000) * state.priceOutputCnyPerM;
  return {
    content,
    promptTokens,
    completionTokens,
    cny: Math.round(cny * 1e6) / 1e6,
    overBudget: state.cny > state.capCny,
  };
}

/** 从模型输出中截取第一个 JSON 对象；失败返回 null。 */
export function parseJsonObject(raw: string): Record<string, unknown> | null {
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]) as Record<string, unknown>;
  } catch {
    return null;
  }
}
