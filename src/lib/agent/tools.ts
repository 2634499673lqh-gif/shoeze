import type { EngineProfile, RecommendResult } from '@/lib/core/engine';
import { profileToQuery } from '@/lib/core/query';
import { PREF_LABELS } from '@/lib/types';
import { recommendFromDb } from '@/lib/data/repo';
import { evidenceFor } from '@/lib/data/db';

const KEYWORD_PATTERNS: Record<string, RegExp> = {
  缓震: /缓震|脚感软|落地不震/,
  包裹: /包裹|鞋面包裹/,
  轻量: /轻量|轻一点|轻便|轻巧|要轻|不压脚/,
  耐磨: /耐磨|耐操|外场耐磨/,
  透气: /透气|不闷脚/,
  抓地: /抓地|防滑/,
  支撑: /支撑|足弓支撑/,
  稳定: /稳定|防侧翻|抗扭/,
  回弹: /回弹|启动响应|弹性/,
  颜值: /颜值|好看|外观/,
};

/** 否定语境：如「耐磨无所谓」「不要求缓震」「不太在意透气」。 */
function isNegated(text: string, kw: string): boolean {
  const before = new RegExp(
    `(?:不|别|无需|不用|不在乎|不在意|无所谓|不重要|不要求|不需要)(?:太|很|那么|怎么)?(?:在意|看重|要求|需要|强调)?[^，。；,.;!！?？]{0,4}${kw}`
  );
  const after = new RegExp(`${kw}(?:无所谓|不重要|不要求|不强调|不用太|别太|不是重点|可以忽略)`);
  return before.test(text) || after.test(text);
}

/** 工具 1：extract_profile —— 确定性解析自然语言（LLM 层后续增强）。 */
export function extractProfile(text: string): Partial<EngineProfile> {
  const p: Partial<EngineProfile> = {};
  const budget =
    text.match(/(\d{3,4})\s*(?:元|块|以内|预算|左右|封顶|以下)/) ??
    text.match(/[¥￥]\s*(\d{3,4})/) ??
    text.match(/预算\s*(\d{3,4})/);
  if (budget) p.budgetMax = Number(budget[1]);

  // 场地：先识别「都打」，否则「室内外」会被拆成单一场地
  if (/室内外|内外场|都打|室内.{0,3}室外|室外.{0,3}室内/.test(text)) p.court = '混合';
  else if (/室外|水泥|外场/.test(text)) p.court = '室外';
  else if (/室内|木地板|内场/.test(text)) p.court = '室内';

  if (/后卫|控卫|分卫|SG|PG/i.test(text)) p.position = '后卫';
  else if (/内线|中锋|大前|C\b/i.test(text)) p.position = '内线';
  else if (/锋线|小前|SF/i.test(text)) p.position = '锋线';

  // 体重：支持 kg / 斤 / 「178/72」写法；斤按 2 斤 = 1kg 换算
  const jin = text.match(/(\d{2,3})\s*斤/);
  const kg = text.match(/(\d{2,3}(?:\.\d+)?)\s*(?:kg|公斤|千克)/i);
  const hw = text.match(/(\d{3})\s*[/／]\s*(\d{2,3})/);
  if (jin) p.weight = Math.round(Number(jin[1]) / 2);
  else if (kg) p.weight = Number(kg[1]);
  else if (hw) p.weight = Number(hw[2]);
  if (hw) p.height = Number(hw[1]);
  else {
    const cm = text.match(/(\d{3})\s*(?:cm|厘米)/i);
    if (cm) p.height = Number(cm[1]);
  }

  const age = text.match(/(\d{1,2})\s*岁/);
  if (age) p.age = Number(age[1]);
  const size = text.match(/(\d{2})\s*码/);
  if (size) p.sizeEU = Number(size[1]);
  if (/宽脚|脚宽|宽楦/.test(text)) p.width = '宽';
  else if (/窄脚|瘦脚|窄楦/.test(text)) p.width = '窄';
  else if (/标准脚|正常脚型/.test(text)) p.width = '标准';
  if (/扁平足|扁平/.test(text)) p.arch = '扁平';
  else if (/高足弓/.test(text)) p.arch = '高足弓';
  else if (/正常足弓/.test(text)) p.arch = '正常';
  if (/高脚背|脚背高/.test(text)) p.highInstep = true;

  const freq = text.match(/每周\s*(?:[1-7]|[一二三四五六日天])\s*次?/);
  if (freq) p.freq = freq[0];
  const styles = ['突破', '投射', '背身', '防守', '三分', '组织', '快攻'].filter((s) =>
    text.includes(s)
  );
  if (styles.length) p.style = styles;

  // 关键词：同义词归一到 10 个引擎维度；否定语境（耐磨无所谓）不计入召回与偏好
  const keywords = Object.entries(KEYWORD_PATTERNS)
    .filter(([label, re]) => re.test(text) && !isNegated(text, label))
    .map(([label]) => label);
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
  return recommendFromDb(profile, 10, query?.trim() || profileToQuery(profile));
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