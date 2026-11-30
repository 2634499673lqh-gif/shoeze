"""生成 seed 鞋库（待核验），目标：先覆盖 6–8 品牌的结构，M1 采集阶段再扩充到 80–120 双。"""

from models import BRAND_CODE, DATA_DIR, Shoe, now_iso, save_json, shoes_as_dicts

# (型号, 价格下限, 价格上限) —— 价格为大致区间，标注 unverified，采集阶段以官方/渠道价校准
CATALOG: dict[str, list[tuple[str, int, int]]] = {
    "李宁": [
        ("韦德之道11", 849, 1099),
        ("韦德之道10", 699, 899),
        ("音速12", 399, 499),
        ("音速11", 299, 399),
        ("全城12", 499, 599),
        ("全城11", 399, 499),
        ("闪击11", 459, 559),
        ("闪击10", 359, 459),
        ("驭帅18", 599, 699),
        ("驭帅17", 499, 599),
        ("反伍5", 399, 499),
        ("利刃5", 599, 699),
    ],
    "安踏": [
        ("狂潮5", 349, 429),
        ("狂潮5 Pro", 549, 649),
        ("狂潮4", 279, 349),
        ("KT10", 699, 799),
        ("KT9", 599, 699),
        ("轻狂5", 399, 499),
        ("轻狂4", 299, 399),
        ("水泥泡泡5", 299, 379),
        ("水泥泡泡4", 259, 329),
        ("水花6", 349, 449),
    ],
    "耐克": [
        ("LeBron 21", 999, 1299),
        ("LeBron 22", 1199, 1499),
        ("G.T. Cut 3", 1099, 1399),
        ("G.T. Cut 2", 899, 1199),
        ("G.T. Hustle 2", 799, 999),
        ("G.T. Jump 2", 899, 1099),
        ("Ja 2", 749, 899),
        ("Ja 1", 599, 749),
        ("KD 17", 999, 1199),
        ("KD 16", 799, 999),
        ("Book 1", 899, 1099),
        ("Sabrina 2", 699, 899),
        ("Freak 6", 699, 899),
        ("Tatum 2", 649, 799),
    ],
    "adidas": [
        ("Harden Vol. 8", 749, 999),
        ("Harden Vol. 7", 599, 799),
        ("Dame 9", 699, 899),
        ("Dame 8", 499, 699),
        ("Trae Young 3", 549, 699),
        ("Trae Young 2", 449, 599),
        ("AE 1", 699, 899),
        ("Exhibit Select 2.0", 499, 649),
    ],
    "UA": [
        ("Curry 11", 899, 1099),
        ("Curry 10", 799, 999),
        ("HOVR Splash 4", 449, 599),
        ("HOVR Havoc 5", 549, 699),
    ],
    "匹克": [
        ("态极闪现5", 399, 499),
        ("态极闪现4", 299, 399),
        ("态极大三角4", 449, 599),
        ("闪电9", 299, 399),
        ("速鹰2", 249, 329),
    ],
    "361°": [
        ("AG5", 349, 449),
        ("AG4", 299, 399),
        ("BIG3 5.0 Pro", 499, 649),
        ("BIG3 4.0 Pro", 399, 549),
        ("禅5", 299, 399),
    ],
    "特步": [
        ("游云6", 399, 499),
        ("游云5", 299, 399),
        ("桀骜2", 449, 599),
        ("轻袭4", 299, 399),
    ],
    "中乔体育": [
        ("锋刺8", 349, 449),
        ("磨砺6", 299, 399),
        ("战戟5", 399, 499),
    ],
}


def main() -> None:
    shoes: list[Shoe] = []
    for brand, items in CATALOG.items():
        code = BRAND_CODE[brand]
        for index, (model, low, high) in enumerate(items, start=1):
            shoes.append(
                Shoe(
                    id=f"{code}-{index:02d}",
                    brand=brand,
                    model=model,
                    price_low=low,
                    price_high=high,
                )
            )

    payload = {
        "generated_at": now_iso(),
        "source": "seed (unverified)",
        "target_count": "80–120",
        "count": len(shoes),
        "shoes": shoes_as_dicts(shoes),
    }
    out = DATA_DIR / "shoes.seed.json"
    save_json(out, payload)
    brands = sorted({s.brand for s in shoes})
    print(f"wrote {out.name}: {len(shoes)} shoes / {len(brands)} brands")


if __name__ == "__main__":
    main()
