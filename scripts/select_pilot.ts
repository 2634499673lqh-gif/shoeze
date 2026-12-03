/** 选出 Wiki 试点鞋：5 双既有试点 + 40 画像 Top10 频次最高的鞋，凑满 20 双。
 *
 * 用法：npx tsx scripts/select_pilot.ts
 * 产出：data/pilot-shoes.json（可复现的选样口径）
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runAgent } from '../src/lib/agent/graph';
import { loadShoes } from '../src/lib/data/db';

interface Case {
  id: string;
  kind: string;
  text: string;
}

const root = path.resolve(__dirname, '..');
const readProfiles = (file: string) =>
  (JSON.parse(readFileSync(path.join(root, file), 'utf-8')) as { profiles: Case[] }).profiles;

const PILOTS = ['anta-02', 'anta-14', 'li-ning-28', 'li-ning-21', 'li-ning-02'];
const TARGET = 20;

async function main() {
  const profiles = [...readProfiles('evals/profiles.json'), ...readProfiles('evals/heldout.json')];
  const freq = new Map<string, number>();
  const kinds = new Map<string, Set<string>>();

  for (const c of profiles) {
    const state = await runAgent(c.text);
    for (const s of state.result?.top ?? []) {
      freq.set(s.id, (freq.get(s.id) ?? 0) + 1);
      const set = kinds.get(s.id) ?? new Set<string>();
      set.add(c.kind);
      kinds.set(s.id, set);
    }
  }

  const ranking = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const selected = [...PILOTS];
  for (const [id] of ranking) {
    if (selected.length >= TARGET) break;
    if (!selected.includes(id)) selected.push(id);
  }

  const shoes = new Map(loadShoes().map((s) => [s.id, s]));
  const rows = selected.map((id) => {
    const s = shoes.get(id)!;
    return {
      id,
      brand: s.brand,
      model: s.model,
      pilot: PILOTS.includes(id),
      top10_freq: freq.get(id) ?? 0,
      case_kinds: [...(kinds.get(id) ?? [])],
      real_evidence: s.real_evidence_count ?? 0,
      real_sources: s.real_source_count ?? 0,
    };
  });

  const out = {
    generated_at: new Date().toISOString(),
    profiles: profiles.length,
    pilots: PILOTS,
    selected: rows,
    top10_ranking: ranking.slice(0, 40).map(([id, n]) => ({
      id,
      brand: shoes.get(id)?.brand,
      model: shoes.get(id)?.model,
      top10_freq: n,
    })),
  };
  writeFileSync(path.join(root, 'data/pilot-shoes.json'), JSON.stringify(out, null, 2) + '\n');

  console.log('selected', rows.length);
  for (const r of rows) {
    console.log(
      `${r.id.padEnd(12)} ${r.brand}${r.model} freq=${r.top10_freq} ev=${r.real_evidence} src=${r.real_sources}${r.pilot ? ' [pilot]' : ''}`
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
