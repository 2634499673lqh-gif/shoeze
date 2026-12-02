/** 画像 → 检索查询：表单模式没有自然语言输入时，用画像生成中文语义查询。
 *
 * 只服务召回（FTS / 向量），不参与确定性打分；因此这里可以安全地加入
 * 脚型、打法、偏好等「软信息」，不会改变评分口径。
 */
import { PREF_LABELS } from '@/lib/types';

export const FORM_INPUT = '表单画像已填写';
export const RERUN_INPUT = '按调整后的画像重新推荐';

/** 表单/重排占位输入：需要从 profile 生成查询，而不是把占位文字送去嵌入。 */
export function isProfileOnlyInput(input: string): boolean {
  return input === FORM_INPUT || input === RERUN_INPUT;
}

export interface QueryProfile {
  court?: string;
  position?: string;
  weight?: number;
  height?: number;
  width?: string;
  arch?: string;
  highInstep?: boolean;
  style?: string[];
  prefs?: Partial<Record<keyof typeof PREF_LABELS, number>>;
  keywords?: string[];
}

export function profileToQuery(p: QueryProfile): string {
  const parts: string[] = ['篮球鞋'];
  if (p.position) parts.push(`适合${p.position}`);
  if (p.court === '混合') parts.push('室内外都打');
  else if (p.court === '室外') parts.push('室外场 水泥地');
  else if (p.court === '室内') parts.push('室内场 木地板');

  if (typeof p.weight === 'number') {
    if (p.weight >= 90) parts.push('大体重 缓震');
    else parts.push(`${p.weight}公斤`);
  }
  if (p.width && p.width !== '标准') parts.push(`${p.width}脚`);
  if (p.arch === '扁平') parts.push('扁平足 足弓支撑');
  else if (p.arch === '高足弓') parts.push('高足弓');
  if (p.highInstep) parts.push('高脚背');
  if (p.style?.length) parts.push(...p.style);

  const prefs = p.prefs ?? {};
  for (const [dim, label] of Object.entries(PREF_LABELS)) {
    if ((prefs[dim as keyof typeof PREF_LABELS] ?? 0) > 0) parts.push(label);
  }
  if (p.keywords?.length) parts.push(...p.keywords.filter((k) => !parts.includes(k)));

  return [...new Set(parts)].join(' ').slice(0, 160);
}
