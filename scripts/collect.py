"""采集骨架：低频、仅存摘要与链接。真实适配器待实现；--mock 走占位生成。"""

from __future__ import annotations

import argparse


class SourceAdapter:
    name: str = "base"

    def fetch(self, query: str, limit: int = 20) -> list[dict]:
        raise NotImplementedError(f"{self.name} 适配器尚未实现")


class HupuAdapter(SourceAdapter):
    name = "hupu"


class BilibiliAdapter(SourceAdapter):
    name = "bilibili"


class ShihuoAdapter(SourceAdapter):
    name = "shihuo"


ADAPTERS = {a.name: a for a in (HupuAdapter(), BilibiliAdapter(), ShihuoAdapter())}


def main() -> None:
    parser = argparse.ArgumentParser(description="ShoeZe 采集骨架")
    parser.add_argument("--mock", action="store_true", help="生成 Mock 证据（管线自检）")
    parser.add_argument("--source", choices=sorted(ADAPTERS), default="hupu")
    args = parser.parse_args()

    if args.mock:
        from make_mock_evidence import main as mock_main

        mock_main()
        return

    adapter = ADAPTERS[args.source]
    print(f"[{adapter.name}] 真实采集适配器尚未实现（M1 后段）。当前请使用 --mock。")


if __name__ == "__main__":
    main()
