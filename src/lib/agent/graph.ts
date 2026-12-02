import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import type { EngineProfile, RecommendResult } from '@/lib/core/engine';
import { isProfileOnlyInput, profileToQuery } from '@/lib/core/query';
import { getProvider } from '@/lib/providers/llm';
import { budgetAllow, budgetRecord } from '@/lib/server/llm-budget';
import { extractProfile, recallAndScore, verifyResult } from './tools';

/** Agent 状态（SPEC §4.3）：intake → clarify* → recommend → verify → done */
export const AgentState = Annotation.Root({
  input: Annotation<string>(),
  profile: Annotation<Partial<EngineProfile>>({
    reducer: (a, b) => ({ ...a, ...b }),
    default: () => ({}),
  }),
  clarifyCount: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
  question: Annotation<string | null>({ reducer: (_a, b) => b, default: () => null }),
  result: Annotation<RecommendResult | null>({ reducer: (_a, b) => b, default: () => null }),
  issues: Annotation<string[]>({ reducer: (_a, b) => b, default: () => [] }),
  phase: Annotation<string>({ reducer: (_a, b) => b, default: () => 'intake' }),
});

export type AgentStateType = typeof AgentState.State;

const REQUIRED: { key: keyof EngineProfile; ask: string }[] = [
  { key: 'budgetMax', ask: '你的预算上限大概是多少？（¥300–2000）' },
  { key: 'court', ask: '主要在室外水泥地还是室内木地板打球？' },
  { key: 'position', ask: '你打什么位置？后卫 / 锋线 / 内线？' },
];

const MAX_CLARIFY = 2;

function missingField(profile: Partial<EngineProfile>) {
  return REQUIRED.find((r) => profile[r.key] === undefined);
}

async function intake(state: AgentStateType) {
  const parsed = extractProfile(state.input);
  return { profile: parsed, phase: 'intake', question: null };
}

function routeAfterIntake(state: AgentStateType): 'clarify' | 'recommend' {
  const missing = missingField(state.profile);
  return missing && state.clarifyCount < MAX_CLARIFY ? 'clarify' : 'recommend';
}

async function clarify(state: AgentStateType) {
  const missing = missingField(state.profile)!;
  const provider = getProvider();
  let question = missing.ask;
  if (provider.name !== 'mock' && budgetAllow()) {
    // LLM 职责：结合已知画像改写追问措辞（决策仍由确定性骨架给出）
    try {
      budgetRecord();
      question = await provider.chat([
        { role: 'system', content: '你是选鞋助手。把下面的追问改写得自然简短，只输出问题本身。' },
        { role: 'user', content: `已知画像：${JSON.stringify(state.profile)}。追问：${missing.ask}` },
      ], { temperature: 0.3, maxTokens: 80 });
    } catch {
      question = missing.ask; // LLM 不可用时保留确定性追问
    }
  }
  return { question, clarifyCount: state.clarifyCount + 1, phase: 'clarify' };
}

async function recommend(state: AgentStateType) {
  const profileQuery = profileToQuery(state.profile);
  // 表单/重排占位输入直接用画像查询；追问回答等短输入再拼上完整画像，
  // 避免最后一轮只说「预算 800」时丢掉前面已解析的场地/位置/偏好。
  const query = isProfileOnlyInput(state.input)
    ? profileQuery
    : `${state.input} ${profileQuery}`;
  const result = await recallAndScore(state.profile as EngineProfile, query);
  return { result, phase: 'recommend' };
}

async function verify(state: AgentStateType) {
  const issues = state.result ? verifyResult(state.profile as EngineProfile, state.result) : ['无结果'];
  return { issues, phase: 'done' };
}

const graph = new StateGraph(AgentState)
  .addNode('intake', intake)
  .addNode('clarify', clarify)
  .addNode('recommend', recommend)
  .addNode('verify', verify)
  .addEdge(START, 'intake')
  .addConditionalEdges('intake', routeAfterIntake, ['clarify', 'recommend'])
  .addEdge('clarify', END)
  .addEdge('recommend', 'verify')
  .addEdge('verify', END)
  .compile();

/** 单轮入口：新用户输入或追问回答都走这里（prev 携带上一轮状态）。 */
export async function runAgent(input: string, prev?: Partial<AgentStateType>) {
  return graph.invoke({
    input,
    profile: prev?.profile ?? {},
    clarifyCount: prev?.clarifyCount ?? 0,
  });
}