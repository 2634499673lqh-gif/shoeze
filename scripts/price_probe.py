"""价格探针：百度 SSR 结果中提取型号相关价格句，供人工校准 seed 价格。

用法：python3 scripts/price_probe.py models.json > artifacts/price-probe.jsonl
models.json: [{"id","brand","model","query"(可选别名)}...]
"""

from __future__ import annotations

import html
import http.cookiejar
import json
import re
import sys
import time
import urllib.parse
import urllib.request

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"


def make_opener() -> urllib.request.OpenerDirector:
    cj = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    op.addheaders = [("User-Agent", UA), ("Accept-Language", "zh-CN,zh;q=0.9")]
    op.open("https://www.baidu.com/", timeout=20).read()
    return op


def norm(s: str) -> str:
    return re.sub(r"[\s.\-·—丨|]", "", s).lower()


def keys_for(brand: str, model: str, query: str | None) -> list[str]:
    keys = [norm(model)]
    if query:
        stop = {norm(brand), "篮球鞋", "价格", "测评", "多少钱", "报价"}
        for tok in query.split():
            k = norm(tok)
            if not k or k in stop or k in keys:
                continue
            # 别名 token 需含数字且含字母/汉字（欧文1、哈登9、BIG3），避免 GT/Cut/4 这类泛词
            if re.search(r"\d", k) and re.search(r"[a-z\u4e00-\u9fff]", k) and len(k) >= 2:
                keys.append(k)
    return keys


def probe(op: urllib.request.OpenerDirector, brand: str, model: str, query: str | None) -> list[str]:
    q = query or f"{brand} {model} 篮球鞋 价格"
    url = "https://www.baidu.com/s?wd=" + urllib.parse.quote(q)
    with op.open(url, timeout=20) as r:
        h = r.read().decode("utf-8", "ignore")
    t = re.sub(r"<script.*?</script>", "", h, flags=re.S)
    t = re.sub(r"<style.*?</style>", "", t, flags=re.S)
    t = html.unescape(re.sub(r"<[^>]+>", " ", t))
    t = re.sub(r"\s+", " ", t)
    if "安全验证" in t[:400] or len(h) < 20000:
        return ["ERR captcha"]
    keys = keys_for(brand, model, query)
    out = []
    for m in re.finditer(r"全网价格区间：([\d.]+)元\s*-\s*([\d.]+)元", t):
        ctx = t[max(0, m.start() - 140) : m.start()]
        if any(k in norm(ctx) for k in keys):
            out.append(f"识货区间 {m.group(1)}-{m.group(2)}")
    seen = set()
    for m in re.finditer(r"(?:[¥￥]\s?\d{2,4}(?:\.\d+)?|\d{2,4}(?:\.\d+)?\s?元)", t):
        s = t[max(0, m.start() - 130) : m.end() + 50].strip()
        ns = norm(s)
        if not any(k in ns for k in keys):
            continue
        if "羽毛球" in s or "拖鞋" in s:
            continue
        core = s[-160:]
        if core not in seen:
            seen.add(core)
            out.append(core)
        if len(out) >= 10:
            break
    return out[:10]


def main() -> None:
    models = json.loads(open(sys.argv[1], encoding="utf-8").read())
    op = make_opener()
    time.sleep(2)
    for i, m in enumerate(models):
        try:
            hits = probe(op, m["brand"], m["model"], m.get("query"))
            if hits == ["ERR captcha"]:
                time.sleep(20)
                op = make_opener()
                hits = probe(op, m["brand"], m["model"], m.get("query"))
        except Exception as e:
            hits = [f"ERR {e}"]
        print(json.dumps({"id": m["id"], "model": m["model"], "hits": hits}, ensure_ascii=False), flush=True)
        time.sleep(4.0)


if __name__ == "__main__":
    main()