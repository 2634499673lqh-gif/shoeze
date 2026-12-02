import test from 'node:test';
import assert from 'node:assert/strict';
import { runAgent } from '../src/lib/agent/graph';
import { extractProfile } from '../src/lib/agent/tools';

test('完整输入 → 直接推荐并自检通过', async () => {
  const s = await runAgent('我打后卫，室外水泥地，72公斤，预算800以内，想要耐磨和缓震');
  assert.equal(s.phase, 'done');
  assert.equal(s.question, null);
  assert.ok(s.result);
  assert.equal(s.result!.top.length, 10);
  assert.deepEqual(s.issues, []);
  assert.equal(s.profile.budgetMax, 800);
  assert.equal(s.profile.court, '室外');
  assert.equal(s.profile.position, '后卫');
});

test('缺预算 → 追问一次', async () => {
  const s = await runAgent('室外打后卫');
  assert.equal(s.phase, 'clarify');
  assert.ok(s.question?.includes('预算'));
  assert.equal(s.clarifyCount, 1);
  assert.equal(s.result, null);
});

test('追问回答后续跑 → 推荐', async () => {
  const s1 = await runAgent('室外打后卫');
  const s2 = await runAgent('预算800以内', s1);
  assert.equal(s2.phase, 'done');
  assert.ok(s2.result!.top.length > 0);
  assert.deepEqual(s2.issues, []);
});

test('追问上限 2 次后强制推荐', async () => {
  const s1 = await runAgent('帮我选鞋');
  const s2 = await runAgent('不知道', s1);
  const s3 = await runAgent('随便', s2);
  assert.equal(s3.phase, 'done');
  assert.ok(s3.result);
});

test('推荐结果全部满足预算硬约束', async () => {
  const s = await runAgent('后卫 室内 预算500以内');
  for (const shoe of s.result!.top) {
    assert.ok(shoe.price_low <= 500);
  }
});

test('自然语言偏好 → prefs 开关（真的参与打分权重）', () => {
  const p = extractProfile('想要缓震和耐磨，预算800以内');
  assert.equal(p.prefs?.cushion, 5);
  assert.equal(p.prefs?.durability, 5);
  assert.equal(p.budgetMax, 800);
});

test('再调整：prev 画像排除的鞋不会出现在重排结果里', async () => {
  const s1 = await runAgent('后卫 室外 预算800以内');
  const banned = s1.result!.top.slice(0, 2).map((x) => x.id);
  const s2 = await runAgent('按调整后的画像重新推荐', {
    profile: { ...s1.profile, excludeIds: banned },
    clarifyCount: 0,
  });
  assert.equal(s2.phase, 'done');
  assert.ok(s2.result!.top.length > 0);
  for (const id of banned) {
    assert.ok(!s2.result!.top.some((x) => x.id === id));
  }
});