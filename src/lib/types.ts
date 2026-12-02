export type Gender = "男" | "女" | "不限";
export type FootWidth = "窄" | "标准" | "宽";
export type Arch = "扁平" | "正常" | "高足弓";
export type Court = "室内" | "室外" | "都打";
export type Position = "后卫" | "锋线" | "内线";

export interface Prefs {
  cushion: number;
  containment: number;
  lightweight: number;
  durability: number;
  breathability: number;
  grip: number;
  support: number;
  stability: number;
  bounce: number;
  looks: number;
}

export const PREF_LABELS: Record<keyof Prefs, string> = {
  cushion: "缓震",
  containment: "包裹",
  lightweight: "轻量",
  durability: "耐磨",
  breathability: "透气",
  grip: "抓地",
  support: "支撑",
  stability: "稳定",
  bounce: "回弹",
  looks: "颜值",
};

export const RADAR_KEYS: (keyof Prefs)[] = [
  "cushion",
  "containment",
  "lightweight",
  "durability",
  "breathability",
  "grip",
  "support",
  "stability",
  "bounce",
  "looks",
];

export interface Profile {
  age: number;
  gender: Gender;
  height: number;
  weight: number;
  sizeEU: number;
  width: FootWidth;
  arch: Arch;
  highInstep: boolean;
  court: Court;
  freq: string;
  budgetMax: number;
  position: Position;
  style: string[];
  prefs: Prefs;
}

export interface Evidence {
  platform: "虎扑" | "B站" | "识货" | "抖音";
  title: string;
  date: string;
}

export interface Shoe {
  id: string;
  name: string;
  brand: string;
  price: number;
  score: number;
  subscores: Record<keyof Prefs, number>;
  tags: string[];
  reason: string;
  evidence: Evidence[];
}

export interface Trace {
  totalShoes: number;
  afterHardFilter: number;
  recalled: number;
  clarifyRounds: number;
}
