import type { EngineProfile, RecommendResult } from '@/lib/core/engine';
import { PREF_LABELS } from '@/lib/types';
import { recommendFromDb } from '@/lib/data/repo';
import { evidenceFor } from '@/lib/data/db';

/** 工具 1：extract_profile —— 确定性解析自然语言（LLM 层后续增强）。 */
export function extractProfile(text: string): Partial<EngineProfile> {
  const p: Partial<EngineProfile> = {};
  const budget =
    text.match(/(\d{3,4})\s*(?:元|块|以内|预算|左右)/) ??
    text.match(/[¥￥]\s*(\d{3,4})/) ??
    text.match(/预算\s*(\d{3,4})/);
  if (budget) p.budgetMax = Number(budget[1]);
  if (/室外|水泥|外场/.test(text)) p.court = '室外';
  else if (/室内|木地板|内场/.test(text)) p.court = '室内';
  if (/后卫|控卫|分卫/.test(text)) p.position = '后卫';
  else if (/内线|中锋|大前/.test(text)) p.position = '内线';
  else if (/锋线|小前/.test(text)) p.position = '锋线';
  const kg = text.match(/(\d{2,3})\s*(?:kg|公斤|千克)/i);
  if (kg) p.weight = Number(kg[1]);
  const keywords = ['耐磨', '缓震', '包裹', '轻量', '透气', '抓地', '支撑', '颜值'].filter((k) =>
    text.includes(k)
  );
  if (keywords.length) p.keywords = keywords;
  // 自然语言里的「缓震/耐磨…」直接映射为偏好开关（选中 = 5），否则只进召回、不参与打分权重
  const prefByLabel = Object.fromEntries(
    Object.entries(PREF_LABELS).map(([k, label]) => [label, k])
  ) as Record<string, keyof typeof PREF_LABELS>;
  const prefs: Partial<Record<keyof typeof PREF_LABELS, number>> = {};
  for (const k of keywords) {
    const dim = prefByLabel[k];
    if (dim) prefs[dim] = 5;
  }
  if (Object.keys(prefs).length) p.prefs = prefs;
  return p;
}

/** 工具 2+3：recall + score_fit —— 过滤/召回（FTS+向量）/打分一体（确定性）。 */
export function recallAndScore(profile: EngineProfile, query?: string): Promise<RecommendResult> {
  return recommendFromDb(profile, 10, query);
}

/** 工具 4：retrieve_evidence —— 证据溯源。 */
export function retrieveEvidence(shoeId: string) {
  return evidenceFor(shoeId).map((e) => ({ ...e, dimensions: JSON.parse(e.dimensions) as string[] }));
}

/** 工具 6：verify —— 结果自检（硬约束满足 / 数量 / 分数范围）。 */
export function verifyResult(profile: EngineProfile, result: RecommendResult): string[] {
  const issues: string[] = [];
  for (const s of result.top) {
    if (typeof profile.budgetMax === 'number' && s.price_low > profile.budgetMax) {
      issues.push(`${s.id} 超预算`);
    }
    if (s.fit.total < 0 || s.fit.total > 100) issues.push(`${s.id} 分数越界`);
  }
  if (result.candidates > 0 && result.top.length === 0) issues.push('有候选但 Top 为空');
  return issues;
}