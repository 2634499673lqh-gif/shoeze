"""识货社区笔记采集：商品页 → 笔记 ID → 笔记正文 + 评论。

只抓公开 SSR 页面，低频；每双鞋最多 8 篇笔记。正文/评论用于口碑证据，
链接与作者保留；不抓 App 私有接口。
用法：python3 scripts/collect_shihuo.py [--shoes id1,id2] [--max-notes 8]
"""

from __future__ import annotations

import argparse
import json
import re
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from models import is_low_quality_source

DATA = Path(__file__).resolve().parent.parent / "data"
SEEDS = DATA / "sources" / "shihuo-seeds.json"
ALIASES_PATH = DATA / "sources" / "shoe-aliases.json"
NOTES_OUT = DATA / "shihuo-notes.jsonl"
EVIDENCE_OUT = DATA / "evidence.shihuo.jsonl"

UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"
DELAY_S = 1.2


def get(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=25) as r:
        return r.read().decode("utf-8", "ignore")


def next_data(html: str) -> dict:
    m = re.search(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', html, re.S)
    if not m:
        raise ValueError("no __NEXT_DATA__")
    return json.loads(m.group(1))["props"]["pageProps"]


def note_ids_from_goods(html: str) -> list[str]:
    ids = re.findall(r"findCommunityDetail\?id=(\d+)", html)
    # 商品页的 ItemList 也可能用相对路径
    ids += re.findall(r"/page/findCommunityDetail\?id=(\d+)", html)
    return list(dict.fromkeys(ids))


def goods_id_from_note(note_id: str) -> str | None:
    """从笔记 SSR 反查所属商品 goods_id，再据此进入商品页拿关联笔记。"""
    html = get(f"https://m.shihuo.cn/page/findCommunityDetail?id={note_id}")
    pp = next_data(html)
    raw = json.dumps(pp, ensure_ascii=False)
    m = re.search(r'"goods":\s*\[\{[^]]*?"goods_id":\s*"(\d+)"', raw)
    return m.group(1) if m else None


def goods_url(goods_id: str) -> str:
    return f"https://m.shihuo.cn/page/goodsDetail/{goods_id}?goodsId={goods_id}"


def parse_note(note_id: str) -> dict | None:
    html = get(f"https://m.shihuo.cn/page/findCommunityDetail?id={note_id}")
    pp = next_data(html)
    d = (((pp.get("data") or {}).get("data") or {}).get("list") or {}).get("data") or {}
    content = (d.get("content") or "").strip()
    title = (d.get("title") or "").strip()
    # 纯标题/纯图无正文的笔记没有可用观点，跳过
    if not content and not title:
        return None
    if len(content) < 40:
        return None
    user = d.get("user_info") or {}
    author = user.get("hupu_username") or ""
    published = ""
    try:
        published = (pp["data"]["data"]["script_id_json"][0].get("datePublished") or "")[:10]
    except Exception:
        published = (d.get("publish_text") or "")[:10]

    comments = []
    cd = (pp.get("commentData") or {}).get("data") or {}
    for c in cd.get("comment") or []:
        text = (c.get("content") or "").strip()
        if not text or (c.get("user_name") or "").startswith("AI"):
            continue
        comments.append({"text": text, "like": int(str(c.get("praise_text") or "0").split()[0] or 0)})
        # 只取一层人工回复，避免把楼中楼算成独立来源
        for r in c.get("reply") or []:
            rt = (r.get("content") or "").strip()
            if rt and not (r.get("user_name") or "").startswith("AI"):
                comments.append(
                    {"text": rt, "like": int(str(r.get("praise_text") or "0").split()[0] or 0)}
                )
    return {
        "url": f"https://m.shihuo.cn/page/findCommunityDetail?id={note_id}",
        "shoe_id": "",
        "kind": "shihuo",
        "ok": True,
        "title": title,
        "desc": content,
        "up_name": author,
        "published_at": published,
        "comments": comments[:30],
        "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }


def parse_faq(goods_html: str, goods_id: str, base_url: str) -> list[dict]:
    """商品页 SSR 的「识货讨论」区块：只有 3 个置顶问题 + 每题若干回答（App 内才是全量）。

    按现行口径，讨论区问答只能当弱证据（权重 0.45，永不升 known），因此单列平台「识货·讨论」。
    """
    try:
        pp = next_data(goods_html)
    except Exception:
        return []
    faq = (((pp.get("data") or {}).get("data") or {}).get("faq_items")) or {}
    out: list[dict] = []
    for q in (faq.get("question_list") or [])[:3]:
        title = (q.get("title") or "").strip()
        asker = (q.get("nickname") or "").strip()
        answers = []
        for a in (q.get("answer_list") or [])[:10]:
            nick = (a.get("nickname") or "").strip()
            content = (a.get("content") or "").strip()
            if not content or nick.startswith("AI"):
                continue
            answers.append(f"{nick}（{(a.get('pub_time') or '')[:10]}）：{content}")
        if not title or not answers:
            continue
        desc = f"提问（{asker}）：{title}\n回答：\n" + "\n".join(f"- {a}" for a in answers)
        if len(desc) < 40:
            continue
        out.append(
            {
                "url": f"{base_url}{'&' if '?' in base_url else '?'}qa={q.get('id')}",
                "shoe_id": "",
                "kind": "shihuo_qa",
                "ok": True,
                "title": f"识货讨论：{title}"[:80],
                "desc": desc[:1800],
                "up_name": asker,
                "published_at": (q.get("pub_time") or "")[:10],
                "comments": [],
                "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            }
        )
    return out


def rule_extract(text: str) -> tuple[list[str], str]:
    dims = [zh for zh in ("缓震", "包裹", "轻量", "耐磨", "透气", "支撑", "抓地", "颜值") if zh in text]
    pos = sum(w in text for w in ("好", "强", "顶", "稳", "弹", "推荐", "优秀", "舒服"))
    neg = sum(w in text for w in ("差", "拉胯", "不行", "劝退", "闷", "硬", "滑", "不耐磨"))
    sentiment = "positive" if pos > neg else ("negative" if neg > pos else "neutral")
    return dims or ["综合"], sentiment


def load_aliases() -> dict:
    return json.loads(ALIASES_PATH.read_text(encoding="utf-8")) if ALIASES_PATH.exists() else {}


def _norm(s: str) -> str:
    """别名比对归一化：去空格/点/横线/中点并转小写（锋刺 Rise 3 → 锋刺rise3）。"""
    return re.sub(r"[\s.\-·—]", "", s or "").lower()


def matched(sid: str, text: str, aliases: dict) -> bool:
    """只保留确实谈到目标型号的笔记，避免商品页关联笔记串代。"""
    rule = aliases.get(sid)
    if not rule:
        return True
    low = _norm(text)
    if any(_norm(n) and _norm(n) in low for n in rule.get("none", [])):
        return False
    return any(_norm(a) and _norm(a) in low for a in rule.get("any", []))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--shoes", default="")
    ap.add_argument("--max-notes", type=int, default=8)
    args = ap.parse_args()

    seeds = json.loads(SEEDS.read_text(encoding="utf-8"))
    want = set(args.shoes.split(",")) if args.shoes else {s["shoe_id"] for s in seeds}
    notes: list[dict] = []
    evidence: list[dict] = []
    aliases = load_aliases()
    for i, seed in enumerate([s for s in seeds if s["shoe_id"] in want]):
        sid = seed["shoe_id"]
        # 种子可以是商品页，也可以直接给笔记 URL（自动反查商品页拿更多关联笔记）
        direct: list[str] = []
        if seed.get("note_url"):
            direct.append(re.search(r"id=(\d+)", seed["note_url"]).group(1))
        for u in seed.get("note_urls", []):
            direct.append(re.search(r"id=(\d+)", u).group(1))
        gurl = seed.get("goods_url", "")
        if not gurl and direct:
            try:
                gid = goods_id_from_note(direct[0])
                if gid:
                    gurl = goods_url(gid)
            except Exception as e:
                print(f"[{sid}] resolve goods FAIL {e}")
            time.sleep(DELAY_S)
        ids: list[str] = list(direct)
        if gurl:
            try:
                html = get(gurl)
                ids += note_ids_from_goods(html)
                # 讨论区（弱证据）：只取商品页 SSR 暴露的 3 个置顶问题
                gid = re.search(r"goodsDetail/(\d+)", gurl)
                for qa in parse_faq(html, gid.group(1) if gid else "", gurl):
                    qa["shoe_id"] = sid
                    qtext = qa["desc"]
                    # 讨论区在商品页内，天然属于该商品；只做衍生款排除，不要求正文出现型号别名
                    rule = aliases.get(sid) or {}
                    if any(_norm(n) and _norm(n) in _norm(qtext) for n in rule.get("none", [])):
                        continue
                    if is_low_quality_source(qa["title"], qtext, qa["up_name"]):
                        continue
                    notes.append(qa)
                    dims, sentiment = rule_extract(qtext)
                    evidence.append(
                        {
                            "id": f"{sid}-qa{re.search(r'qa=(\d+)', qa['url']).group(1)}",
                            "shoe_id": sid,
                            "platform": "识货·讨论",
                            "url": qa["url"],
                            "published_at": qa["published_at"][:7],
                            "snippet": f"{qa['title']}｜{qtext}"[:240],
                            "dimensions": dims,
                            "sentiment": sentiment,
                            "mock": False,
                        }
                    )
            except Exception as e:
                print(f"[{sid}] goods FAIL {e}")
        ids = list(dict.fromkeys(ids))[: args.max_notes]
        print(f"[{i+1}] {sid}: {len(ids)} notes")
        for nid in ids:
            try:
                note = parse_note(nid)
                if not note:
                    continue
                note["shoe_id"] = sid
                text = (note["title"] + "｜" + note["desc"]).strip()
                if not matched(sid, text + "".join(c["text"] for c in note["comments"]), aliases):
                    print(f"  skip {nid}（型号不匹配）")
                    continue
                notes.append(note)
                dims, sentiment = rule_extract(text + "".join(c["text"] for c in note["comments"]))
                evidence.append(
                    {
                        "id": f"{sid}-sh{nid}",
                        "shoe_id": sid,
                        "platform": "识货",
                        "url": note["url"],
                        "published_at": note["published_at"][:7],
                        "snippet": text[:240],
                        "dimensions": dims,
                        "sentiment": sentiment,
                        "mock": False,
                    }
                )
            except Exception as e:
                print(f"  note {nid} FAIL {e}")
            time.sleep(DELAY_S)
        time.sleep(DELAY_S)

    # 同一商品页可能被多双鞋引用：合并去重
    if NOTES_OUT.exists():
        old = [json.loads(l) for l in NOTES_OUT.read_text(encoding="utf-8").splitlines() if l.strip()]
        seen = {(r["shoe_id"], r["url"]) for r in old}
        notes = [n for n in notes if (n["shoe_id"], n["url"]) not in seen] + old
    if EVIDENCE_OUT.exists():
        old_e = [json.loads(l) for l in EVIDENCE_OUT.read_text(encoding="utf-8").splitlines() if l.strip()]
        seen_e = {(r["shoe_id"], r["url"]) for r in old_e}
        evidence = [e for e in evidence if (e["shoe_id"], e["url"]) not in seen_e] + old_e

    NOTES_OUT.write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in notes), encoding="utf-8"
    )
    EVIDENCE_OUT.write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in evidence), encoding="utf-8"
    )
    print(f"wrote {NOTES_OUT.name}: {len(notes)} notes; {EVIDENCE_OUT.name}: {len(evidence)} evidence")


if __name__ == "__main__":
    main()
