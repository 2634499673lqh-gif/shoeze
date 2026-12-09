import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');

function py(code: string): string {
  return execFileSync('python3', ['-c', code], { cwd: ROOT, encoding: 'utf8' }).trim();
}

// 识货讨论区问答是弱证据（0.45）：每条问答 URL 不同，若按独立作者累计，
// 3 条问答 = 3 作者 / 1.35 信任，叠加一条 B站视频就会违规把维度顶成 known。
test('识货讨论区：3 条问答只算 1 个讨论席，不能把维度顶成 known', () => {
  const out = py(`
import sys, json; sys.path.insert(0, 'scripts')
from wiki_coverage import support_profile
by_id = {
 'S1': {'id':'S1','platform':'B站','author':'某UP','author_id':'mid1','url':'u1'},
 'S2': {'id':'S2','platform':'识货·讨论','author':'提问者A','author_id':'','url':'q1'},
 'S3': {'id':'S3','platform':'识货·讨论','author':'提问者B','author_id':'','url':'q2'},
 'S4': {'id':'S4','platform':'识货·讨论','author':'提问者C','author_id':'','url':'q3'},
}
rows = [{'source_id': s} for s in ('S1','S2','S3','S4')]
a, t = support_profile(by_id, rows)
b, t2 = support_profile(by_id, rows[1:])
print(json.dumps({'mix': [a, t], 'qa_only': [b, t2]}))
`);
  const r = JSON.parse(out);
  // B站视频 0.75 + 讨论席 0.45 = 2 作者 / 1.2 < 1.4 → 只能 weak
  assert.deepEqual(r.mix, [2, 1.2]);
  assert.ok(r.mix[1] < 1.4);
  // 只有讨论区：1 个讨论席 / 0.45
  assert.deepEqual(r.qa_only, [1, 0.45]);
});

test('识货讨论区：subscores 侧权重不随问答条数叠加', () => {
  const out = py(`
import sys, json; sys.path.insert(0, 'scripts')
from compute_subscores import QA_SEAT_WEIGHT, kind_weight, SOURCE_WEIGHTS
print(json.dumps({'seat': QA_SEAT_WEIGHT, 'qa_kind': kind_weight('shihuo_qa', '某人'),
                  'platform': SOURCE_WEIGHTS.get('识货·讨论')}))
`);
  const r = JSON.parse(out);
  assert.equal(r.seat, 0.45);
  assert.equal(r.qa_kind, 0.45);
  assert.equal(r.platform, 0.45);
});

test('讨论席权重不高于单条评论（弱证据口径一致）', () => {
  const out = py(`
import sys, json; sys.path.insert(0, 'scripts')
from wiki_coverage import COMMENT_TRUST, QA_TRUST
print(json.dumps({'comment': COMMENT_TRUST, 'qa': QA_TRUST}))
`);
  const r = JSON.parse(out);
  assert.equal(r.qa, r.comment);
  assert.ok(r.qa < 0.75);
});

// 事实核查没跑通时，页面里会留下 verified=false 的 claim；这些说法不能算证据，
// 页面也不能按「有据」展示。
test('未核验的 claim 不计入覆盖，页面降级为 thin', () => {
  const out = py(`
import sys, json; sys.path.insert(0, 'scripts')
from wiki_coverage import annotate_page
page = {
  'shoe_id': 'x', 'brand': '测试', 'model': '鞋', 'aliases': [], 'status': 'ok',
  'dimensions': {
    'cushion': {'claims': [
      {'text': '缓震很好', 'quote': '缓震很好', 'source_id': 'S1', 'polarity': 'pro', 'verified': False},
      {'text': '缓震偏软', 'quote': '缓震偏软', 'source_id': 'S2', 'polarity': 'pro', 'verified': False},
      {'text': '缓震不错', 'quote': '缓震不错', 'source_id': 'S3', 'polarity': 'pro', 'verified': False},
    ]},
    'grip': {'claims': [
      {'text': '抓地很好', 'quote': '抓地很好', 'source_id': 'S1', 'polarity': 'pro', 'verified': False},
    ]},
  },
  'sources': [], 'stats': {},
}
sources = [
  {'id': 'S1', 'url': 'u1', 'platform': 'B站', 'author': 'A', 'author_id': 'a', 'text': '缓震很好 抓地很好'},
  {'id': 'S2', 'url': 'u2', 'platform': 'B站', 'author': 'B', 'author_id': 'b', 'text': '缓震偏软'},
  {'id': 'S3', 'url': 'u3', 'platform': 'B站', 'author': 'C', 'author_id': 'c', 'text': '缓震不错'},
]
out = annotate_page(page, sources)
print(json.dumps({'status': out['status'], 'reason': out['stats'].get('thin_reason'),
                  'perf': out['stats']['perf_claims'], 'unverified': out['stats']['claim_kinds'].get('unverified'),
                  'cov': {k: v.get('coverage') for k, v in out['dimensions'].items()}}))
`);
  const r = JSON.parse(out);
  assert.equal(r.status, 'thin');
  assert.equal(r.unverified, 4);
  assert.equal(r.perf, 0);
  assert.notEqual(r.cov.cushion, 'known');
});
test('来源闸门：抽奖导流与 AI 模板账号被拦下，真实测评不受影响', () => {
  const out = py(`
import sys, json; sys.path.insert(0, 'scripts')
from models import is_low_quality_source
cases = [
 ('「别等涨价才后悔！全城13粉紫黄开箱」',
  '📦 鞋盒刚拆开我就被这渐变配色拿捏了！💡 硬核实测干货：启动爆发…👇 互动环节：评论区聊聊，揪1位兄弟送同款渐变鞋带！',
  '识货AE198'),
 ('李宁驭帅19聚核芯春日桔色 开箱实测',
  '驭帅19春日桔色开箱，实物比官图亮眼，中帮护踝超实用！客观说缺点：鞋舌偏宽易磨踝。',
  '识货AE198'),
 ('全城13 实战长测', '穿了三个月外场，缓震衰减不明显，鞋面包裹偏紧，宽脚建议大半码。', '普通球友'),
 ('全城13 配色开箱', '配色好看，评论区揪3位兄弟送同款鞋带！', '普通球友'),
]
print(json.dumps([is_low_quality_source(t, x, a) for t, x, a in cases]))
`);
  const r = JSON.parse(out) as (string | null)[];
  assert.equal(r[0], 'ai_template'); // 抽奖导流 + AI 模板账号（整号拦下优先）
  assert.equal(r[1], 'ai_template'); // 同账号其余笔记整号拦下
  assert.equal(r[2], null); // 真实测评不受影响
  assert.equal(r[3], 'promo'); // 普通账号的抽奖导流同样拦下
});
test('ASR 同音错字闸门：抄进结论文本的错字词被识别', () => {
  const out = py(`
import sys, json; sys.path.insert(0, 'scripts')
from wiki_compile import asr_suspect_words
cases = [
 ('中后段包裹润爽，锁定安全性极高', '中后段的包裹非常的润爽。锁定安全性极高'),
 ('后跟清弹框提供优秀支撑', '后跟的清弹框给到一个很好的加固作用'),
 ('初期包裹舒适性不如前作', '出期包裹的舒适性不如前座'),
 ('前掌缓震形变深，回馈明显', '是那种缓震形变极限比较深。回馈。非常明显的认谈'),
 ('外底抓地力非常好', '外底抓地力非常好'),
]
print(json.dumps([asr_suspect_words(t, q) for t, q in cases]))
`);
  const r = JSON.parse(out) as string[][];
  assert.deepEqual(r[0], ['润爽']); // 转写把「柔顺/润」听成「润爽」
  assert.ok(r[1].length > 0); // 「清弹框」只在转写里出现
  assert.deepEqual(r[2], []); // 模型已把「出期/前座」纠正为「初期/前作」
  assert.deepEqual(r[3], []); // 错字只在引文里，结论没有照抄
  assert.deepEqual(r[4], []); // 干净句子
});
