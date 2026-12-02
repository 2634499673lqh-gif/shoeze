import type { Profile } from "./types";

// 示例画像（12 维表单默认值）：用于首页预填与 /results 离线快照（快照由真实引擎生成，见 npm run snapshot）。

export const mockProfile: Profile = {
  age: 24,
  gender: "男",
  height: 178,
  weight: 72,
  sizeEU: 42,
  width: "宽",
  arch: "正常",
  highInstep: true,
  court: "室外",
  freq: "每周 2–3 次",
  budgetMax: 800,
  position: "后卫",
  style: ["突破", "投射"],
  prefs: {
    cushion: 5,
    containment: 0,
    lightweight: 0,
    durability: 5,
    breathability: 0,
    grip: 0,
    support: 0,
    stability: 0,
    bounce: 0,
    looks: 0,
  },
};
