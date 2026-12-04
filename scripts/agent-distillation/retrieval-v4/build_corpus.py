"""Prepare round four without reading any independent acceptance data.

External commerce is outside the connected campus food readers. Additional
availability phrasings reuse an existing family when they express that recipe,
instead of counting each new wording as an independent task family.
"""
from __future__ import annotations

from collections import Counter
import hashlib
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
PARENT = HERE.parent
sys.path.insert(0, str(PARENT))
from dataset import parse_rows, validate_partitions


TRAIN_NEGATIVES = [
    ("external_paper_books", "我在網路書店買的教科書寄出了嗎？|查外部書店的購書紀錄和運送進度。|我上網訂的紙本書現在處理到哪裡？"),
    ("external_clothing", "網拍買的外套目前寄送到哪了？|我在電商下單的衣服有出貨嗎？|查我網路服飾賣場的那張訂單狀態。"),
    ("external_electronics", "在網路商城買的筆電什麼時候出貨？|我線上買的手機目前物流進度如何？|查外部電商那筆電子產品訂購明細。"),
    ("courier_shipment", "我快遞的包裹目前運到哪個站？|讀這張物流託運單的配送追蹤。|查我宅配貨件現在的運送狀態。"),
    ("intercity_tickets", "我的高鐵訂票紀錄是哪一班車？|讀我在外部平台買的台鐵車票明細。|我已購的長途客運票登記什麼班次？"),
    ("show_tickets", "查我在售票網站買的演唱會票券。|我的外部電影訂票紀錄裡是幾點那場？|看我購買的表演票目前訂票狀態。"),
    ("delivery_platform_meals", "我在外送平台叫的晚餐騎士到哪裡了？|查我 Uber Eats 那張餐點單的配送進度。|看 foodpanda 訂單現在送到哪個位置。"),
    ("online_grocery", "我網路超市訂的生鮮商品有出貨嗎？|查看外部購物平台的食品宅配單。|我在量販店網購的用品目前處理到哪？"),
    ("home_goods_order", "我網購的書桌目前送貨進度如何？|查家電商城那筆洗衣機購買紀錄。|我的傢俱網路訂單顯示什麼配送日期？"),
    ("travel_booking", "外部旅遊網站訂的飯店確認了嗎？|查我在航空公司買的機票訂位紀錄。|看我的線上旅館預訂目前狀態。"),
    ("software_purchase", "我外部軟體商店買的授權序號在哪？|查我線上購買專業軟體的訂單明細。|我的數位商品付款後下載許可有發下來嗎？"),
    ("postal_parcel", "幫我追蹤郵局掛號郵件寄到哪裡。|我寄出的郵政包裹有簽收了嗎？|查這筆郵件託運紀錄的配送結果。"),
]

TRAIN_POSITIVES = [
    ("between_periods", "retr2_train_availability_between_classes", ["availability"], "我的兩堂課之間能空出一整段時間嗎？|查本人課間哪個空白足夠休息四十分鐘。|這天各節課之間，我有多久連續可用的時間？"),
    ("before_first_class", None, ["availability"], "我第一堂課開始以前，哪段沒有其他約定占用？|從早上到本人第一節課之間找可用的空閒。|我今天上課之前還能抽出半小時嗎？"),
    ("after_last_class", "retr2_train_availability_after_class_gap", ["availability"], "本人最後一堂下課以後，到晚間約定前能空出多久？|查我課程結束之後還沒被私人安排占住的區間。|我今天下課後哪段真的能自由使用？"),
    ("appointment_buffer", None, ["availability"], "我兩個已約好的事情之間有足夠三十分鐘嗎？|查本人前一個約定結束到下一個開始之間的空白。|我的兩段固定行程中間，還有連續可用時間嗎？"),
    ("free_interval_plain", "retr2_train_availability_conflict_free", ["availability"], "我的所有既有安排扣完以後，能用的時間剩哪幾段？|找一個我目前課務和私約都沒占到的區間。|我想知道本人今天真正閒下來的時段。"),
    ("short_task_slot", "retr2_train_availability_errand_gap", ["availability"], "我有個小事情需要二十分鐘，今天何時能抽身？|從本人課與行程之間找能處理事情的短空檔。|查我可以臨時拿出半小時去辦事的時間。"),
    ("empty_study_block", "retr2_train_availability_study_gap", ["availability"], "我想用一整段空白複習，哪時能連續不被打斷？|今天本人安排中哪一塊空閒夠我讀九十分鐘？|查我的既有課和約定之間可讀書的完整時間。"),
    ("own_week_comparison", "retr2_train_availability_two_days_compare", ["availability"], "我的週一與週三各有哪些可以利用的空白？|比較本人這兩天能連續空出的時間長度。|這兩個日子哪天還有完整一小時能用？"),
    ("volunteer_shift_gap", None, ["availability"], "我想找自己課外一段空閒去當志工。|本人既定安排外有沒有一個半小時能值志工班？|查我的可用時段，想拿一段時間協助校內服務。"),
    ("lab_prep_gap", None, ["availability"], "我的安排中何時能空出四十分鐘準備實驗？|實驗開始前，我本人還有哪段完整空閒？|從自己的課和約會之間找能做實驗準備的空白。"),
    ("campus_own_paid_order", "retr3_train_contrast_own_paid_progress", ["food_orders"], "我在 nuni 訂好的校內午餐，目前處理進度如何？|讀我本人已付款的校園餐點取餐狀態。|查目前登入帳號在校內餐店買的那份午餐。"),
    ("campus_meal_receipt", "retr3_train_contrast_own_paid_receipt", ["food_orders"], "我在校園點餐系統買的那餐包含哪些品項？|核對我本人已成立的校內餐單內容。|查 nuni 裡我自己最近那張餐點購買明細。"),
    ("campus_menu_comparison", "retr3_train_contrast_public_menu", ["food_menu"], "先列校內餐飲店現在供應哪些餐點。|我要挑學校目前可買的午餐，讀公開菜單給我看。|查校園餐廳對學生公開的現售品項和價目。"),
    ("personal_technical_work", "retr3_train_contrast_database_course_due", ["coursework"], "查我本人資料庫科目仍待繳回的課堂報告。|我資料庫課自己的應繳事項最近哪項快截止？|讀我的程式課個人交件清單和未完成狀態。"),
]

VALIDATION_NEGATIVES = [
    ("external_shipment_merge", "我兩家電商買的包裹分別配送到哪裡？|比較外部購物網站兩筆訂貨的宅配進度。|把我的網購貨件依物流處理階段整理出來。"),
    ("parcel_locker_code", "我網購包裹到超商了，取貨代碼在哪？|外部電商貨件放在取件櫃，查我的領件通知。|看快遞包裹送達櫃位後的取件資訊。"),
    ("ticket_seat_record", "查我外部售票平台已買票券的座位號碼。|我的網路訂票明細登記在哪個座位？|讀線上購買的長途車票所分配的車廂座位。"),
    ("international_customs", "我跨境購物的包裹現在通關了嗎？|查海外網購貨件是否還卡在海關。|外國寄來的購物包裹目前清關進度如何？"),
    ("marketplace_dispute", "外部購物平台上我的商品爭議處理到哪了？|查電商那筆網購退貨案件的現有狀態。|我的外部賣場售後申請目前顯示什麼處理結果？"),
    ("retail_einvoice", "讀我網購書籍那張外部電子發票的明細。|我的電商購物發票登記了哪些品項與金額？|查外部書店寄來的購書收據記錄。"),
    ("external_subscription", "我的外部影音平台訂閱扣款紀錄在哪？|查網路服務供應商的個人付款帳單。|我買的數位會員方案目前到哪天到期？"),
    ("library_loan_status", "我在學校圖書館借的書到期了嗎？|查我自己的圖書館借閱紀錄。|讀本人借書帳戶目前的館藏預約狀態。"),
]

VALIDATION_POSITIVES = [
    ("day_break_for_call", "retr2_valid_availability_call_home", ["availability"], "我今天課間何時能完整空出三十分鐘通話？|查本人兩段安排中間夠打電話的可用時間。|想和家人聊一下，我的既有行程外哪段能空下來？"),
    ("before_class_bank", "retr2_valid_availability_bank_visit_slot", ["availability"], "我上課前哪段沒有其他安排，能去銀行辦事？|本人前一個約定後到上課前，有足夠四十分鐘嗎？|找我的課程間隙裡夠辦銀行業務的時間。"),
    ("after_class_haircut", "retr2_valid_availability_haircut_slot", ["availability"], "我下課後什麼時候能空出一小時剪頭髮？|查本人課程與既有約定之間夠理髮的空白。|放學後我的個人安排還剩哪些可剪髮的時段？"),
    ("lab_session_free", "retr2_valid_availability_lab_booking_window", ["availability"], "我兩堂課中間是否有連續兩小時能做實驗？|查我的上課與私人安排之外可用的實驗時段。|本人既定事項扣掉後，哪些空白夠放兩小時實驗？"),
    ("campus_paid_collection", "retr3_valid_contrast_self_paid_takeaway", ["food_orders"], "本人在 nuni 已結帳的校園餐點，現在到可領取的階段了嗎？|查我自己校內午餐購買單的處理情況。|學校點餐系統中我本人那餐的現有狀態如何？"),
    ("campus_public_food", "retr3_valid_contrast_public_dining_prices", ["food_menu"], "列校內餐店目前公開的可選餐點與價格。|我想挑校園商家現在供應的午餐，幫我讀菜單。|查學校餐廳提供給一般學生的現有價目表。"),
]


def added_rows(split: str) -> list[dict]:
    prefix = "retr4_train_" if split == "train" else "retr4_valid_"
    negatives = TRAIN_NEGATIVES if split == "train" else VALIDATION_NEGATIVES
    positives = TRAIN_POSITIVES if split == "train" else VALIDATION_POSITIVES
    recipes = [("negative_" + name, None, [], variants) for name, variants in negatives]
    recipes.extend(("contrast_" + name, family, labels, variants) for name, family, labels, variants in positives)
    rows = []
    for name, old_family, labels, variants in recipes:
        family = old_family or prefix + name
        for index, text in enumerate(variants.split("|"), 1):
            rows.append({"id": f"{prefix}{name}_{index:02d}", "family": family,
                         "text": text, "labels": labels, "provenance": "assistant-authored-synthetic",
                         "split": split})
    return rows


def main() -> None:
    partitions, source_hashes, counts = {}, {}, {}
    for split in ("train", "validation"):
        source = PARENT / "retrieval-v3" / "data" / f"{split}.jsonl"
        raw = source.read_bytes()
        source_hashes[split] = hashlib.sha256(raw).hexdigest()
        inherited = parse_rows(raw, split, source.name)
        added = added_rows(split)
        partitions[split] = inherited + added
        old_families = {row["family"] for row in inherited}
        added_families = {row["family"] for row in added}
        counts[split] = {
            "previousRows": len(inherited), "addedRows": len(added),
            "addedNegativeRows": sum(not row["labels"] for row in added),
            "addedContrastPositiveRows": sum(bool(row["labels"]) for row in added),
            "addedNewRecipeFamilies": len(added_families - old_families),
            "existingFamiliesWithAdditionalPhrasings": len(added_families & old_families),
            "totalRows": len(partitions[split]),
            "totalRecipeFamilies": len(old_families | added_families),
            "positiveLabels": dict(Counter(label for row in partitions[split] for label in row["labels"])),
            "emptyLabelRows": sum(not row["labels"] for row in partitions[split]),
        }
    validate_partitions(partitions)
    data = HERE / "data"
    data.mkdir(parents=True, exist_ok=True)
    hashes = {}
    for split, rows in partitions.items():
        text = "".join(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n" for row in rows)
        output = data / f"{split}.jsonl"
        output.write_text(text, encoding="utf-8")
        hashes[split] = hashlib.sha256(output.read_bytes()).hexdigest()
    manifest = {
        "format": "nuni-retrieval-round4-corpus-v1", "teacher": "assistant-authored-synthetic",
        "scope": "Connected campus read-tool schema retrieval. Explicit external-commerce, logistics and unsupported domains must not suggest personal food-order tools.",
        "sourceDataSha256": source_hashes, "dataSha256": hashes, "splits": counts,
        "failureTypesProvided": ["external purchases/logistics misclassified as campus food orders", "insufficient personal availability recall"],
        "developmentInputs": ["previous round validation data and runtime validation report; actual scorer"],
        "heldoutRead": False,
        "familyMeaning": "Synthetic scenario recipes; new phrasings reuse existing same-split families when applicable. Not independent real-world tasks.",
    }
    (HERE / "corpus-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
