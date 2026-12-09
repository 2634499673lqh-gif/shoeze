/**来源可信度权重：与 scripts/compute_subscores.py 的 SOURCE_WEIGHTS / T1_AUTHORS 保持一致。
 *
 Python 侧是评分与 coverage 的唯一实现；这里只用于前端展示，避免 UI 标出与实际计分不同的权重。
 */
export const SOURCE_WEIGHTS: Record<string, number> = {
  'B站·专栏': 1.0,
  识货: 0.9,
  媒体: 0.8,
  虎扑: 0.85,
  B站: 0.75,
  'B站·评论': 0.45,
  // 识货讨论区问答：与评论同级弱证据，永不升 known
  '识货·讨论': 0.45,
};

/** T1：长期实战长测/编辑型测评人，其视频按专栏级 1.0 计。 */
export const T1_AUTHORS = new Set([
  'ENZO1204',
  '鞋道馆',
  '极客鞋谈',
  '庄维老师',
  'XCin',
  'xcin',
  '鞋吧Sneaker',
  '硬玩家',
  '亚当球鞋',
  '灰机佳明的球鞋',
]);

export function sourceTrust(platform: string, author?: string): number {
  if (platform === 'B站' && author && T1_AUTHORS.has(author)) return 1.0;
  return SOURCE_WEIGHTS[platform] ?? 0.75;
}
