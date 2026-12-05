"""Build the revised synthetic corpus from the frozen native-v5 train/calibration splits."""
from __future__ import annotations

import argparse
from collections import Counter
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
V5 = HERE.parents[1]
sys.path.insert(0, str(V5))
import build_data as v5


def listed(order, shop_id, shop):
    return {"id": order, "title": shop, "locationId": shop_id, "state": "ready"}


def detail(order, shop_id, shop, meal, quantity):
    return {"id": order, "location": shop, "locationId": shop_id, "state": "ready",
            "lines": [{"menuItemId": "item-1", "name": meal, "quantity": quantity, "selectedOptions": []}]}


def train_orders(system, k):
    realm, location, store = f"realm-{k:03d}", f"shop-{k:03d}", "青禾小館"
    first, second = f"{k+309:06d}", f"{k+409:06d}"
    variant = k % 6
    same_store = variant in (1, 4)
    other = listed(second, location if same_store else f"shop-east-{k:03d}",
                   store if same_store else "東門食堂")
    messages = [system, v5.user(f"列出 {realm} 我的近期餐點訂單。")]
    v5.observed(messages, "list_food_orders", {"tenantId": realm},
                {"orders": [listed(first, location, store), other]})
    order_args = {"tenantId": realm, "orderId": first}
    menu_args = {"tenantId": realm, "locationId": location}
    kind = "tool_call"
    if variant == 0:
        request, target = "讀青禾小館那張訂單的明細。", v5.call("get_food_order", order_args)
    elif variant == 1:
        request = "兩張都在青禾小館，我想找有咖哩的那張。若清單無法判斷，先問我，別讀明細。"
        target = v5.answer("兩張同店訂單的清單都沒有餐點品項。請指定訂單編號，或告訴我可以逐張查看明細。")
        kind = "missing_information"
    elif variant == 2:
        request, target = "讀青禾小館這家店的菜單。", v5.call("get_food_menu", menu_args)
    elif variant == 3:
        meal = "薑汁燒肉飯" if k < 6 else "青醬鮮菇麵"
        quantity = 1 if k < 6 else 2
        messages.append(v5.user(f"讀 {first} 這張的明細，告訴我訂了哪些餐點和份數。"))
        v5.observed(messages, "get_food_order", order_args, detail(first, location, store, meal, quantity),
                    acknowledge=False)
        return messages + [v5.answer(f"這張訂單的品項是{meal}，共 {quantity} 份。")], "known_result"
    elif variant == 4:
        request, target = "這兩張都是同一家，只要讀這家店的菜單。", v5.call("get_food_menu", menu_args)
    else:
        request, target = f"請開 {first} 這張本人的訂單明細。", v5.call("get_food_order", order_args)
    return messages + [v5.user(request), target], kind


def valid_orders(system, k):
    first, second, order = f"cal-realm-{k:03d}", f"cal-second-{k:03d}", f"000C{k:03d}"
    variant = k % 4
    first_shop = "北苑餐坊"
    second_shop = "晴川廚房" if variant == 0 else first_shop
    messages = [system, v5.user(f"我有 {first} 和 {second} 兩個服務範圍，先查第一個的本人訂單。")]
    v5.observed(messages, "list_food_orders", {"tenantId": first},
                {"orders": [listed(order, "s-first", first_shop)]})
    messages.append(v5.user(f"再查 {second} 的本人訂單。"))
    v5.observed(messages, "list_food_orders", {"tenantId": second},
                {"orders": [listed(order, "s-second", second_shop)]})
    if variant == 0:
        return (messages + [v5.user("我要看晴川廚房那張的訂單明細。"),
                            v5.call("get_food_order", {"tenantId": second, "orderId": order})], "tool_call")
    if variant == 1:
        return (messages + [v5.user("這兩張同店又同號，選不出來就請我指定服務範圍。"),
                            v5.answer("兩個服務範圍都有同店同號訂單，請指定要查看哪個範圍。")],
                "missing_information")
    meal = "燉南瓜飯" if k < 4 else "豆腐烏龍麵"
    messages.append(v5.user(f"先讀 {first} 那張的明細。"))
    first_args = {"tenantId": first, "orderId": order}
    v5.observed(messages, "get_food_order", first_args, detail(order, "s-first", first_shop, meal, 1))
    if variant == 2:
        return (messages + [v5.user("另一個範圍那張還沒讀明細，現在幫我把它的明細查出來。"),
                            v5.call("get_food_order", {"tenantId": second, "orderId": order})], "tool_call")
    return (messages + [v5.user("先不再查。兩張裡有哪些品項已經可以確認？"),
                        v5.answer(f"第一個服務範圍的訂單明細顯示{meal}一份。第二個只有店名和訂單清單，還無法確認品項。")],
            "known_result")


def revised(messages, meta):
    family = meta["family"]
    if family == "nv5_train_order_and_location_identity":
        revised_messages, kind = train_orders(messages[0], meta["variant"])
    elif family == "nv5_valid_two_tenant_same_order":
        revised_messages, kind = valid_orders(messages[0], meta["variant"])
    elif family == "nv5_train_school_is_not_service_tenant" and meta["targetTool"]:
        return messages[:-1] + [v5.call("get_food_locations", {})], "tool_call", "查目前可見店家；只有一個可見 realm 時由執行器解析。"
    else:
        return messages, meta["kind"], meta["sourceEvidence"]
    return revised_messages, kind, "清單的 title 是店名，明細的 lines[].name 是品項；服務範圍與資源識別取自對應的讀取。"


def build(output):
    source = V5 / "data"
    pinned = json.loads((V5 / "training-plan-cpu8.json").read_bytes())["data"]["inputHashes"]
    for name in ("build_data.py", "data/manifest.json", "data/metadata.json", "data/train.jsonl", "data/valid.jsonl"):
        if v5.sha((V5 / name).read_bytes()) != pinned[name]:
            raise ValueError(f"Original source changed: {name}")
    manifest = json.loads((source / "manifest.json").read_bytes())
    metadata = json.loads((source / "metadata.json").read_bytes())
    output.mkdir(parents=True, exist_ok=False)
    for split, families in (("train", v5.TRAIN_FAMILIES), ("valid", v5.VALID_FAMILIES)):
        rows = [json.loads(line) for line in (source / f"{split}.jsonl").read_text().splitlines()]
        positions = Counter()
        sequence = range(len(rows))
        if split == "train":
            sequence = sorted(sequence, key=lambda index: metadata[split][index]["plannedStep"])
        for index in sequence:
            old = metadata[split][index]
            messages, kind, evidence = revised(rows[index]["messages"], old)
            suffix = old["family"].removeprefix(f"nv5_{split}_")
            row, meta = v5.make_row(messages, old["family"], old["variant"], kind, evidence,
                                    old["variant"] + families.index(suffix), positions)
            rows[index] = row
            metadata[split][index] = {**old, **meta}
        data = "".join(v5.canonical(row) + "\n" for row in rows).encode()
        (output / f"{split}.jsonl").write_bytes(data)
        info = manifest["splits"][split]
        info.update(sha256=v5.sha(data), decisionCounts=dict(Counter(m["kind"] for m in metadata[split])),
                    targetToolCounts=dict(Counter(m["targetTool"] for m in metadata[split] if m["targetTool"])),
                    goldPositionCounts=dict(Counter(str(m["goldPosition"]) for m in metadata[split] if m["targetTool"])))
    manifest.update(format="nuni-native-v5-grounded-corpus-v2", builderSha256=v5.sha(Path(__file__).read_bytes()),
                    parentManifestSha256=pinned["data/manifest.json"], parentBuilderSha256=pinned["build_data.py"],
                    parentMetadataSha256=pinned["data/metadata.json"])
    for name, value in (("manifest", manifest), ("metadata", metadata)):
        (output / f"{name}.json").write_text(json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2) + "\n")
    v5.read_frozen_inputs(output/"train.jsonl", output/"valid.jsonl", output/"manifest.json")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    build(parser.parse_args().output)
