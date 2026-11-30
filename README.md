# ShoeZe · 鞋择

面向篮球爱好者的选鞋 Agent（作品集项目）。

输入 12 维画像或一段自然语言，输出带适配度评分与可溯源证据的 Top 10 篮球鞋。

## 状态

M0 · 骨架与可见 UI（Mock 数据预览）

## 本地运行

```bash
npm install
npm run dev
# http://localhost:3000
```

类型检查：

```bash
npm run typecheck
```

## 文档

- [产品与技术规格](docs/SPEC.md)
- [里程碑](docs/ROADMAP.md)
- [当前状态](docs/STATUS.md)

## 说明

M0 页面中的鞋款、评分与评测证据均为示意数据，不代表真实推荐结论。
后续里程碑将接入离线数据管线与真实模型（DeepSeek），密钥仅从环境变量读取。
