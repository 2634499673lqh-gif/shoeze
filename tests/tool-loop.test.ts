import test from 'node:test';
import assert from 'node:assert/strict';
import { executeTool, runToolLoop, type ToolDriver } from '../src/lib/agent/tool-loop';

test('Mock 工具循环：检索→证据→回答，trace 完整且满足预算', async () => {
  const r = await runToolLoop('我打后卫，室外水泥地，72公斤，预算800以内，想要耐磨和缓震');
  assert.equal(r.mode, 'mock');
  assert.equal(r.stoppedReason, 'final');
  assert.ok(r.shoes.length >= 1);
  assert.ok(r.citations.length >= 1, '应有真实证据引用');
  assert.ok(r.answer.includes('优先看'));
  assert.ok(r.answer.includes(r.shoes[0].model), '回答应引用检索到的型号');
  assert.equal(r.trace[0].actor, 'planner');
  assert.equal(r.trace[r.trace.length - 1].actor, 'final');
  const toolSteps = r.trace.filter((t) => t.actor === 'tool');
  assert.deepEqual(toolSteps.map((t) => t.tool), ['search_shoes', 'get_evidence']);
  assert.ok(toolSteps.every((t) => t.ok === true));
  r.trace.forEach((t, i) => assert.equal(t.index, i));
  for (const s of r.shoes) assert.ok(s.priceLow <= 800);
});

test('缺预算：先追问，不调工具', async () => {
  const r = await runToolLoop('室外打后卫');
  assert.equal(r.stoppedReason, 'final');
  assert.ok(r.answer.includes('预算'));
  assert.equal(r.shoes.length, 0);
  assert.equal(r.trace.filter((t) => t.actor === 'tool').length, 0);
  assert.equal(r.steps, 1);
});

test('自检：工具参数非法时返回 ok=false，不抛异常', async () => {
  const missing = await executeTool('get_evidence', { shoeIds: ['__no_such_shoe__'] });
  assert.equal(missing.ok, false);
  const tooFew = await executeTool('compare_shoes', { shoeIds: ['li-ning-01'] });
  assert.equal(tooFew.ok, false);
  const unknown = await executeTool('drop_table', {});
  assert.equal(unknown.ok, false);
  assert.match(unknown.content, /未知工具/);
});

test('对比与覆盖工具：2 双鞋 10 维、Wiki 页可查询', async () => {
  const cmp = await executeTool('compare_shoes', { shoeIds: ['li-ning-01', 'li-ning-02'] });
  assert.equal(cmp.ok, true);
  const payload = JSON.parse(cmp.content) as { shoes: { dims: Record<string, number> }[] };
  assert.equal(payload.shoes.length, 2);
  assert.equal(Object.keys(payload.shoes[0].dims).length, 10);
  const cov = await executeTool('get_coverage', { shoeId: 'li-ning-01' });
  assert.equal(cov.ok, true);
  const covPayload = JSON.parse(cov.content) as { dims: { coverage: string }[] };
  assert.ok(covPayload.dims.length > 0);
});

test('达到最大轮数：停止并回退确定性回答', async () => {
  const alwaysCall: ToolDriver = {
    name: 'loop-test',
    async plan() {
      return {
        content: '再查一次',
        toolCalls: [{ id: 'c1', name: 'search_shoes', args: { budgetMax: 800, court: '室外', position: '后卫' } }],
      };
    },
  };
  const r = await runToolLoop('预算800 后卫 室外', { driver: alwaysCall, maxSteps: 2 });
  assert.equal(r.stoppedReason, 'max_steps');
  assert.equal(r.steps, 2);
  assert.ok(r.answer.length > 0);
  assert.ok(r.trace.some((t) => t.actor === 'error'));
  assert.ok(r.trace.some((t) => t.actor === 'tool' && t.tool === 'search_shoes'));
  assert.ok(r.shoes.length > 0);
});

test('护栏：字段齐全但未检索就回答 → 回退确定性检索', async () => {
  const noTool: ToolDriver = {
    name: 'no-tool',
    async plan() {
      return { content: '直接推荐一双不存在的鞋', toolCalls: [] };
    },
  };
  const r = await runToolLoop('后卫 室外 预算800', { driver: noTool, maxSteps: 2 });
  assert.equal(r.stoppedReason, 'error');
  assert.ok(r.shoes.length > 0);
  assert.ok(!r.answer.includes('不存在的鞋'));
  assert.ok(r.trace.some((t) => t.summary.includes('未检索直接回答')));
  assert.ok(r.trace.some((t) => t.actor === 'tool' && t.tool === 'search_shoes'));
});
