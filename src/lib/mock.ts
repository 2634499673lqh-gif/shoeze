import type { Profile, Shoe, Trace } from "./types";

// M0 阶段的示意数据：用于验证 UI 与端到端流程，不代表真实推荐结论。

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
    cushion: 4,
    containment: 3,
    lightweight: 3,
    durability: 4,
    breathability: 2,
    looks: 3,
  },
};

export const mockTrace: Trace = {
  totalShoes: 120,
  afterHardFilter: 37,
  recalled: 30,
  clarifyRounds: 1,
};

export const mockShoes: Shoe[] = [
  {
    id: "wow11",
    name: "韦德之道 11",
    brand: "李宁",
    price: 849,
    score: 94,
    subscores: {
      cushion: 9.2,
      containment: 9.0,
      lightweight: 7.6,
      durability: 8.2,
      breathability: 7.4,
      looks: 9.4,
    },
    tags: ["全能旗舰", "宽脚友好", "外场可打"],
    reason:
      "多份长测一致给出“前掌空间宽裕、包裹可调”的评价，与你“宽脚 + 缓震优先”的画像高度吻合；外场耐磨口碑在同价位领先，预算内综合风险最低。",
    evidence: [
      { platform: "B站", title: "三个月实战长测：宽脚后卫怎么选", date: "2026-09" },
      { platform: "虎扑", title: "韦德之道 11 外场耐磨讨论帖", date: "2026-08" },
      { platform: "识货", title: "价位与配色行情记录", date: "2026-10" },
    ],
  },
  {
    id: "kuangchao5pro",
    name: "狂潮 5 Pro",
    brand: "安踏",
    price: 599,
    score: 91,
    subscores: {
      cushion: 8.8,
      containment: 8.6,
      lightweight: 7.2,
      durability: 9.0,
      breathability: 7.0,
      looks: 8.4,
    },
    tags: ["水泥地首选", "性价比", "抗扭扎实"],
    reason:
      "室外水泥地场景的证据密度最高，耐磨与抗扭评价稳定；牺牲了一部分轻量，但对你当前的场地与频率是更稳的取舍。",
    evidence: [
      { platform: "B站", title: "水泥地实战一个月：耐磨实测", date: "2026-07" },
      { platform: "虎扑", title: "学生党外场鞋横评", date: "2026-09" },
    ],
  },
  {
    id: "gtcut3",
    name: "G.T. Cut 3",
    brand: "Nike",
    price: 1399,
    score: 88,
    subscores: {
      cushion: 8.4,
      containment: 8.8,
      lightweight: 9.0,
      durability: 6.8,
      breathability: 8.6,
      looks: 8.8,
    },
    tags: ["轻量后卫", "启动快", "室内优先"],
    reason:
      "轻量与响应是你列表中最好的，但耐磨证据偏弱、价格超出预算上限；作为“室内比赛日”备选进入榜单，不适合作为唯一一双外场鞋。",
    evidence: [
      { platform: "B站", title: "后卫鞋年度横评：启动与重量", date: "2026-10" },
      { platform: "识货", title: "价格走势与配色行情", date: "2026-11" },
    ],
  },
  {
    id: "taijishanxian5",
    name: "态极闪现 5",
    brand: "匹克",
    price: 469,
    score: 85,
    subscores: {
      cushion: 8.8,
      containment: 7.6,
      lightweight: 8.0,
      durability: 7.8,
      breathability: 7.6,
      looks: 7.8,
    },
    tags: ["高性价比", "软弹脚感", "宽脚可选"],
    reason:
      "脚感软弹、价格友好，适合预算敏感场景；包裹证据略弱于榜单前两名，变向强度高时建议试穿确认锁定感。",
    evidence: [
      { platform: "B站", title: "四百元档实战鞋横评", date: "2026-06" },
      { platform: "虎扑", title: "闪现系列脚感讨论", date: "2026-08" },
    ],
  },
  {
    id: "yinsu12",
    name: "音速 12",
    brand: "李宁",
    price: 449,
    score: 82,
    subscores: {
      cushion: 7.8,
      containment: 8.0,
      lightweight: 8.6,
      durability: 7.6,
      breathability: 8.0,
      looks: 8.2,
    },
    tags: ["轻质", "后卫友好", "预算内"],
    reason:
      "轻量和透气在预算段内突出，适合频次不高的外场使用；缓震上限一般，大体重或连续高强度比赛需降权考虑。",
    evidence: [
      { platform: "B站", title: "轻量后卫鞋对比：音速 12 vs GT Cut", date: "2026-09" },
      { platform: "虎扑", title: "学生党 500 内选择", date: "2026-10" },
    ],
  },
  {
    id: "harden8",
    name: "Harden Vol. 8",
    brand: "adidas",
    price: 899,
    score: 79,
    subscores: {
      cushion: 8.6,
      containment: 8.4,
      lightweight: 6.8,
      durability: 8.0,
      breathability: 7.2,
      looks: 8.0,
    },
    tags: ["缓震", "锁定感", "内场更优"],
    reason:
      "缓震与包裹证据充分，但重量和外场耐磨评价拖累总分；若你未来以室内为主，它的排序会明显上升。",
    evidence: [
      { platform: "B站", title: "后撤步党的鞋：缓震与侧向支撑", date: "2026-07" },
      { platform: "识货", title: "折扣季价格记录", date: "2026-10" },
    ],
  },
  {
    id: "lebron21",
    name: "LeBron 21",
    brand: "Nike",
    price: 1299,
    score: 76,
    subscores: {
      cushion: 9.0,
      containment: 8.2,
      lightweight: 6.2,
      durability: 7.4,
      breathability: 6.6,
      looks: 8.6,
    },
    tags: ["堆料缓震", "大体重", "内线"],
    reason:
      "缓震上限很高，适合体重更大的锋线或内线；对你 72kg 的后卫画像属于“性能过剩”，重量会拖慢连续变向。",
    evidence: [
      { platform: "B站", title: "大体重实战：缓震保护怎么选", date: "2026-06" },
      { platform: "虎扑", title: "LeBron 系列脚感讨论", date: "2026-09" },
    ],
  },
  {
    id: "ag5",
    name: "AG5",
    brand: "361°",
    price: 399,
    score: 73,
    subscores: {
      cushion: 8.2,
      containment: 7.8,
      lightweight: 7.0,
      durability: 8.8,
      breathability: 7.4,
      looks: 7.6,
    },
    tags: ["外场耐磨", "锋线", "平价"],
    reason:
      "耐磨与稳定是核心卖点，适配室外高频使用；后卫向的启动响应一般，作为“耐造型外场替补”进入榜单。",
    evidence: [
      { platform: "B站", title: "三百元外场鞋谁最耐", date: "2026-08" },
      { platform: "虎扑", title: "AG 系列实战反馈汇总", date: "2026-09" },
    ],
  },
  {
    id: "curry11",
    name: "Curry 11",
    brand: "UA",
    price: 1099,
    score: 70,
    subscores: {
      cushion: 7.6,
      containment: 8.8,
      lightweight: 7.8,
      durability: 6.6,
      breathability: 8.2,
      looks: 7.4,
    },
    tags: ["包裹出色", "投射型", "室内"],
    reason:
      "包裹与场地感是榜单最佳之一，但耐磨偏弱、价格超预算；若你以室内投射为主，它的价值会被低估在总分里。",
    evidence: [
      { platform: "B站", title: "投射流后卫的鞋怎么挑", date: "2026-07" },
      { platform: "虎扑", title: "Curry 系列外场损耗讨论", date: "2026-10" },
    ],
  },
  {
    id: "kuangchao5",
    name: "狂潮 5",
    brand: "安踏",
    price: 379,
    score: 67,
    subscores: {
      cushion: 7.4,
      containment: 7.2,
      lightweight: 7.0,
      durability: 8.6,
      breathability: 7.0,
      looks: 7.2,
    },
    tags: ["入门", "耐磨", "学生党"],
    reason:
      "标准外场入门选择，价格与耐磨均衡；缓震和包裹上限有限，适合作为训练备用鞋，而非比赛主力。",
    evidence: [
      { platform: "B站", title: "预算三百实战鞋推荐", date: "2026-08" },
      { platform: "识货", title: "入门档价格记录", date: "2026-11" },
    ],
  },
];
