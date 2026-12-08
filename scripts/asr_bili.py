#!/usr/bin/env python3
"""B 站测评视频 ASR 转写（本地 faster-whisper，不产生 API 费用）。

背景：docs/quality-report.md 已确认 B 站 CC 字幕不可用（20 个薄页视频 0 条字幕），
测评正文只在音频里，采集侧只能拿到标题/简介/热评，导致薄页与 known 覆盖偏低。
这里把视频音轨下载下来本地转写，产物写入 data/asr-transcripts.jsonl，
再由 llm_extract.py / wiki_compile.py 以「作者原文（ASR 转写）」的身份并入语料。

转写文本是作者口播的机器转写，存在同音错字（如「拇外翻」→「模外翻」），
因此：
  - 只做逐字转写，不做任何改写/纠错/补全；
  - 语料里显式标注【ASR 转写】，引文校验仍按转写文本逐字比对；
  - 采集侧同一套质量闸门（is_low_quality_source）与衍生款排除规则照常生效。

用法：
  python3 scripts/asr_bili.py --shoes 361-09,nike-29
  python3 scripts/asr_bili.py --shoes nike-29 --max-videos 4 --max-duration 1500
  python3 scripts/asr_bili.py --shoes nike-29 --dry-run     # 只列出候选视频
可断点续跑：已转写的 url 不会重复处理。
"""

from __future__ import annotations

import argparse
import http.cookiejar
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

import av
import numpy as np

from models import ASR_PROMO_MIN_HITS, DATA_DIR, asr_promo_hits, is_low_quality_source

ROOT = DATA_DIR.parent
REVIEW_PATH = DATA_DIR / "review-texts.jsonl"
OUT = DATA_DIR / "asr-transcripts.jsonl"
ALIAS_PATH = DATA_DIR / "sources" / "shoe-aliases.json"
AUDIO_DIR = Path("/tmp/asr-audio")
MODEL_NAME = "small"
ASR_PROMPT = "以下是普通话的句子，使用简体中文。"
# ASR 侧比通用闸门更严的假鞋档口信号：通用闸门只认「star版本/star.s/h12」等写法，
# 这里把裸「star / vf / 双气垫」等批次暗号也排除，避免把档口口播转写进语料。
EXTRA_REPLICA_TERMS = (
    "star", "vf", "h12", "dk made", "莆田", "灭世", "纯原", "公司级", "真标",
    "档口", "货源", "双气垫", "市面两家",
)
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36"
DELAY = 2.0


class Session:
    def __init__(self) -> None:
        self.refresh()

    def refresh(self) -> None:
        jar = http.cookiejar.CookieJar()
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
        self.op.addheaders = [("User-Agent", UA), ("Referer", "https://www.bilibili.com/")]
        self.op.open("https://www.bilibili.com/", timeout=20).read()

    def get_json(self, url: str) -> dict:
        for attempt in range(3):
            try:
                with self.op.open(url, timeout=20) as r:
                    payload = json.load(r)
                if payload.get("code") == 0:
                    return payload["data"]
                raise RuntimeError(f"api code={payload.get('code')} {payload.get('message')}")
            except Exception as e:  # noqa: BLE001
                if attempt == 2:
                    raise
                time.sleep(8 * (attempt + 1))
                try:
                    self.refresh()
                except Exception:  # noqa: BLE001
                    pass
        raise RuntimeError("unreachable")

    def download(self, url: str, dest: Path) -> None:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": "https://www.bilibili.com/"})
        with self.op.open(req, timeout=120) as r, dest.open("wb") as f:
            while True:
                chunk = r.read(1 << 20)
                if not chunk:
                    break
                f.write(chunk)


def decode_audio(path: Path, sr: int = 16000) -> np.ndarray:
    """PyAV 解码成 16k 单声道 float32（faster-whisper 直接吃 ndarray）。"""
    with av.open(str(path)) as container:
        stream = container.streams.audio[0]
        resampler = av.AudioResampler(format="s16", layout="mono", rate=sr)
        parts: list[np.ndarray] = []
        for frame in container.decode(stream):
            for out in resampler.resample(frame):
                parts.append(out.to_ndarray().reshape(-1))
        for out in resampler.resample(None):
            parts.append(out.to_ndarray().reshape(-1))
    if not parts:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(parts).astype(np.float32) / 32768.0


def load_aliases() -> dict:
    if not ALIAS_PATH.exists():
        return {}
    return json.loads(ALIAS_PATH.read_text(encoding="utf-8"))


def bvid_of(url: str) -> str | None:
    m = re.search(r"(BV[0-9A-Za-z]{10})", url or "")
    return m.group(1) if m else None


def is_derivative(title: str, desc: str, none_terms: list[str]) -> bool:
    """衍生款（Pro/Quick/TD/Low/Lite/ICON 等）不算正代，直接跳过。"""
    hay = re.sub(r"\s+", "", f"{title} {desc}").lower()
    return any(re.sub(r"\s+", "", t).lower() in hay for t in none_terms)


def candidates(shoes: list[str], aliases: dict, done: set[str], max_duration: int) -> list[dict]:
    rows = [json.loads(l) for l in REVIEW_PATH.read_text(encoding="utf-8").splitlines() if l.strip()]
    out: list[dict] = []
    for r in rows:
        sid = r.get("shoe_id")
        if sid not in shoes or r.get("kind") != "video" or not r.get("ok"):
            continue
        url = r.get("url") or ""
        bvid = bvid_of(url)
        if not bvid or url in done:
            continue
        title = r.get("title") or ""
        desc = r.get("desc") or ""
        if is_low_quality_source(title, desc, r.get("up_name") or ""):
            continue
        hay = re.sub(r"\s+", "", f"{title} {desc} {r.get('up_name') or ''}").lower()
        if any(t in hay for t in EXTRA_REPLICA_TERMS):
            continue
        none_terms = (aliases.get(sid) or {}).get("none") or []
        if is_derivative(title, desc, none_terms):
            continue
        out.append(
            {
                "shoe_id": sid,
                "url": url,
                "bvid": bvid,
                "title": title,
                "desc": desc,
                "up_mid": r.get("up_mid"),
                "up_name": r.get("up_name") or "",
                "play": r.get("play") or 0,
            }
        )
    # 播放量高的测评优先（同一鞋内），保证预算内先拿到最有信息量的视频
    out.sort(key=lambda x: (x["shoe_id"], -int(x["play"] or 0)))
    return out


def punctuate(seg_texts: list[str]) -> str:
    """按 whisper 分段边界补句读：只加分隔用的句号，不改任何字。

    small 模型经常整段不出标点，而下游按句引证（wiki_coverage._split_sentences）需要句读。
    分段边界来自模型自身的 VAD/解码切分，因此只做「断句」，不做纠错或改写；
    原始无标点拼接保留在 text_raw 里可随时核对。
    """
    out: list[str] = []
    for seg in seg_texts:
        out.append(seg if seg[-1] in "。！？!?；;，,、：:" else seg + "。")
    return "".join(out)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--shoes", required=True, help="逗号分隔 shoe_id")
    ap.add_argument("--max-videos", type=int, default=6, help="每双鞋最多转写多少个视频")
    ap.add_argument("--max-duration", type=int, default=1800, help="跳过超过该秒数的视频")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument(
        "--exclude-bvid", default="",
        help="手工排除的 bvid（逗号分隔）：型号身份存疑/纯新闻汇总等不进语料的视频",
    )
    ap.add_argument(
        "--model", default=MODEL_NAME,
        help="faster-whisper 模型名（small/medium/large-v3）；换大模型重转可减少同音错字",
    )
    ap.add_argument(
        "--redo-bvid", default="",
        help="用当前模型重转这些 bvid（逗号分隔）：旧记录会被替换",
    )
    ap.add_argument(
        "--redo-unpunctuated", action="store_true",
        help="重转写已有记录里句读不足（句末标点 <3 个）的视频",
    )
    args = ap.parse_args()

    shoes = [s.strip() for s in args.shoes.split(",") if s.strip()]
    redo_bvids = {b.strip() for b in args.redo_bvid.split(",") if b.strip()}
    done: set[str] = set()
    kept: list[str] = []
    if OUT.exists():
        for line in OUT.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            rec = json.loads(line)
            if redo_bvids and rec.get("bvid") in redo_bvids:
                continue  # 指定重转：旧记录不保留
            unpunctuated = sum(rec.get("text", "").count(c) for c in "。！？!?；;") < 3
            if args.redo_unpunctuated and unpunctuated:
                continue  # 重转写：旧记录不保留
            kept.append(line)
            done.add(rec["url"])
        if args.redo_unpunctuated or redo_bvids:
            OUT.write_text("\n".join(kept) + ("\n" if kept else ""), encoding="utf-8")

    aliases = load_aliases()
    cands = candidates(shoes, aliases, done, args.max_duration)
    if args.exclude_bvid:
        blocked = {b.strip() for b in args.exclude_bvid.split(",") if b.strip()}
        cands = [c for c in cands if c["bvid"] not in blocked]
    per_shoe: dict[str, int] = {}
    picked: list[dict] = []
    for c in cands:
        n = per_shoe.get(c["shoe_id"], 0)
        if n >= args.max_videos:
            continue
        per_shoe[c["shoe_id"]] = n + 1
        picked.append(c)

    print(f"候选视频 {len(picked)} 个（已转写跳过 {len(done)} 条）")
    for c in picked:
        print(f"  {c['shoe_id']} {c['bvid']} play={c['play']} {c['title'][:50]}")
    if args.dry_run:
        return

    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    from faster_whisper import WhisperModel

    sess = Session()
    model = WhisperModel(
        args.model, device="cpu", compute_type="int8", cpu_threads=4,
        download_root="/tmp/whisper-models",
    )
    OUT.parent.mkdir(parents=True, exist_ok=True)
    ok = fail = 0
    with OUT.open("a", encoding="utf-8") as fout:
        for i, c in enumerate(picked, 1):
            try:
                view = sess.get_json(
                    "https://api.bilibili.com/x/web-interface/view?bvid=" + urllib.parse.quote(c["bvid"])
                )
                cid = view.get("cid")
                duration = int(view.get("duration") or 0)
                if not cid:
                    raise RuntimeError("no cid")
                if duration > args.max_duration:
                    print(f"[{i}/{len(picked)}] 跳过（{duration}s 超上限）{c['bvid']}")
                    continue
                play = sess.get_json(
                    "https://api.bilibili.com/x/player/playurl?bvid="
                    + urllib.parse.quote(c["bvid"])
                    + f"&cid={cid}&fnval=16&fourk=0"
                )
                audios = (play.get("dash") or {}).get("audio") or []
                if not audios:
                    raise RuntimeError("no audio stream")
                audios.sort(key=lambda a: -(a.get("bandwidth") or 0))
                audio_path = AUDIO_DIR / f"{c['bvid']}.m4s"
                if not audio_path.exists():
                    sess.download(audios[0]["baseUrl"], audio_path)
                t0 = time.time()
                samples = decode_audio(audio_path)
                # initial_prompt 让模型输出简体中文 + 句读标点（否则整段无标点，无法按句引证）
                segs, _ = model.transcribe(
                    samples, language="zh", beam_size=1, vad_filter=True,
                    vad_parameters={"min_silence_duration_ms": 500},
                    initial_prompt=ASR_PROMPT,
                )
                seg_texts = [s.text.strip() for s in segs if s.text.strip()]
                text_raw = "".join(seg_texts).strip()
                if len(text_raw) < 120:
                    raise RuntimeError(f"转写过短（{len(text_raw)} 字）")
                text = punctuate(seg_texts)
                # 带货口播（转写后同音错字多，通用闸门容易漏）直接丢弃，不进语料
                promo = asr_promo_hits(text)
                if len(promo) >= ASR_PROMO_MIN_HITS:
                    print(f"[{i}/{len(picked)}] SKIP 带货口播 {c['shoe_id']} {c['bvid']} {promo}")
                    audio_path.unlink(missing_ok=True)
                    continue
                rec = {
                    "url": c["url"],
                    "shoe_id": c["shoe_id"],
                    "bvid": c["bvid"],
                    "title": c["title"],
                    "up_mid": c["up_mid"],
                    "up_name": c["up_name"],
                    "duration": duration,
                    "asr_model": f"faster-whisper {args.model} (int8, cpu)",
                    "text": text,
                    "text_raw": text_raw,
                    "fetched_at": time.strftime("%Y-%m-%d %H:%M"),
                }
                fout.write(json.dumps(rec, ensure_ascii=False) + "\n")
                fout.flush()
                ok += 1
                print(
                    f"[{i}/{len(picked)}] OK {c['shoe_id']} {c['bvid']} "
                    f"{duration}s -> {len(text)} 字，用时 {time.time() - t0:.0f}s"
                )
                audio_path.unlink(missing_ok=True)
            except Exception as e:  # noqa: BLE001
                fail += 1
                print(f"[{i}/{len(picked)}] FAIL {c['shoe_id']} {c['bvid']}: {e}", file=sys.stderr)
            time.sleep(DELAY)
    print(f"完成：成功 {ok}，失败 {fail}")


if __name__ == "__main__":
    main()
