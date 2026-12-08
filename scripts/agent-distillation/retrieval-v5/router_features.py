"""Reference implementation of the retrieval-v5 tool-router student.

This module is the Python twin of
apps/web/src/lib/nuni/assistantV2/toolRouter.ts. Every function here must stay
behaviourally identical to the TypeScript runtime; `evaluate.mjs parity` checks that
on every training and validation row. The student only suggests read-only tool schemas. It never plans,
authorizes or executes anything.

The two sides run on different Unicode tables. A code point this Python leaves unassigned
is read as U+FFFD on both sides (the artifact carries the list), characters are lowered one
at a time, and `reading_fingerprint` digests how every other code point is read so that the
runtime can be compared with its own tables.
"""
from __future__ import annotations

import base64
import functools
import hashlib
import math
import re
import unicodedata

FEATURE_VERSION = "request_view_cjk_char_1_3_latin_token_tri_binary_l2_v3"
SCHEMA_VERSION = 3

# Sources a teacher may assign. Only ROUTED_LABELS map to tools at runtime. A
# message whose only sources are the remaining ones is a negative example for
# every routed label and for the need head.
SOURCES = (
    "coursework", "materials", "timetable", "calendar", "availability", "overview",
    "food_menu", "food_orders", "dining", "campus_map", "transit",
    "announcements", "events", "lost_found", "clubs",
    "academics", "library", "notifications", "services",
)
ROUTED_LABELS = SOURCES[:15]
# Readers a routed label adds; mirror of TOOL_ROUTER_DOMAINS in toolRouter.ts.
ROUTER_TOOLS = {
    "coursework": ("get_due_work",),
    "materials": ("get_materials",),
    "timetable": ("get_schedule",),
    "calendar": ("get_calendar",),
    "availability": ("find_free_time",),
    "overview": ("get_day_overview",),
    "food_menu": ("get_food_locations", "get_food_menu"),
    "food_orders": ("list_food_orders", "get_food_order"),
    "dining": ("get_dining",),
    "campus_map": ("get_campus_map",),
    "transit": ("get_transit",),
    "announcements": ("get_campus_announcements",),
    "events": ("get_campus_events",),
    "lost_found": ("get_lost_found",),
    "clubs": ("list_clubs", "get_club_feed"),
}
LABEL_OF_TOOL = {name: label for label, names in ROUTER_TOOLS.items() for name in names}
MAX_TOOLS = 8
ACTIONS = ("none", "order_food", "create_event", "study_plan", "open_page", "other_write")

_CONTROL = {"Cc", "Cf", "Zl", "Zp"}
_BREAKS = "\t\n\r"                     # line breaks and tabs separate clauses; other controls abstain
_QUOTED = re.compile(r'「[^「」]*」|『[^『』]*』|“[^“”]*”|"[^"]*"|`[^`]*`')
_QUOTE_CHARS = re.compile(r'[「」『』“”"`]')
_META = re.compile(r"翻譯|這句話|造句|假設|範例|例如")
_META_EN = re.compile(r"\b(?:translate|example)\b", re.I | re.ASCII)
# A single period ends a clause only before a space or the end, so 3.5 stays whole.
_PUNCTUATION = re.compile(r"(?:\.{2,}|\.(?=[ \t\n\r]|$)|[\t\n\r,，;；。!！?？、…~～|/\\()（）\[\]【】<>《》:：])+")
_CJK_SPACE = re.compile(r"(?<=[^\x00-\x7f])[ 　]+|[ 　]+(?=[^\x00-\x7f])")
_CONJUNCTION = re.compile(r"(但是|不過|可是|只是|然後|順便|另外|而是|改成|(?<!不)但(?!書))")
# 別 after one of these is part of a noun or adverb (特別, 系別, 分別 …), not "don't".
_NOT_DONT = "特個分區性類級告離辨識差道系組班科院部梯屆國派各鑑判甄有永臨惜送揮拜職項隊場期餐"
# A-not-A questions (要不要, 用不用, 是不是要 …) ask; they do not decline.
_NEG = (r"(?:(?<!要)不要|(?<!用)不用|(?<!必)不必|(?<!需)不需要|無須|無需|毋須|(?<![" + _NOT_DONT + r"])別"
        r"|(?<!是)不是要|(?<!想)不想要?)")
_ADV = r"(?:再|先|又|特別|特地|麻煩你?|去|來|一直|每次|現在|馬上)*"
_TAIL = r"(?:啦|吧|喔|哦|囉|唷|耶|謝謝|感謝|感恩|沒關係|[ 　])*$"
_DECLINE = re.compile(
    _NEG + _ADV + r"(?:幫我|替我|幫忙|給我|為我|跟我|和我|叫我|查|看|找|搜|顯示|列|提醒|通知|告訴|講|說|管|理|知道)"
    r"|(?:(?<!用)不用|(?<!必)不必|(?<!需)不需要|(?<!要)不要|(?<![減豁避難以不])免(?=[了啦])"
    r"|(?<![計估結清盤打預換核試精])算了)(?:了|好了)?" + _TAIL
)
# A clause that only declines ("算了", "不用了謝謝") also withdraws the clause before it.
# "還是不用" without 了 is the second half of a question ("要交嗎，還是不用"), not a withdrawal.
_WITHDRAW = re.compile(
    r"^[ 　]*(?:那|就|先|都|也|好|嗯|喔|哦|啊|欸|我看|想想|其實)*"
    r"(?:(?:還是)?(?:不用|不必|不需要|不要|免)(?:了|好了)|不用|不必|不需要|不要|(?:還是)?算了(?:好了)?"
    r"|沒事了?|當我沒說|當我沒問|取消)" + _TAIL
)
_FILLER_EN = r"(?:(?:oh|ok|okay|well|actually|uh|um|ah|just|and|but|so|pls|please) +)*"
# Bare "no need", "never mind", "forget it" and "no thanks" decline only where a clause starts
# or ends, so "did I forget my homework" stays a question.
_DECLINE_EN = re.compile(
    r"\b(?:don['’]?t|do not|needn['’]?t|no need to|stop) +(?:need|want|check|show|look|tell|remind|bother|search"
    r"|find|open|list|get|give|send|pull|worry)"
    r"|^ *" + _FILLER_EN + r"(?:no need|never ?mind|forget (?:about )?(?:it|that|the|my)|no,? thanks?)\b"
    r"|\b(?:no need|never ?mind|forget (?:about )?(?:it|that)|no,? thanks?)(?: +(?:thanks|thank you|thx|pls|please))?[ .!?]*$",
    re.I | re.ASCII)
_WITHDRAW_EN = re.compile(
    r"^ *" + _FILLER_EN + r"(?:never ?mind|no,? thanks?|forget (?:about )?(?:it|that)|no need)"
    r"(?: +(?:thanks|thank you|thx))?[ .!?]*$", re.I | re.ASCII)


def _unassigned() -> str:
    """Code points these Unicode tables leave unassigned, as ascending hexadecimal ranges."""
    ranges, start = [], None
    for code in range(0x110000):
        if unicodedata.category(chr(code)) == "Cn":
            if start is None:
                start = code
        elif start is not None:
            ranges.append((start, code - 1))
            start = None
    if start is not None:
        ranges.append((start, 0x10FFFF))
    return ",".join(f"{first:x}" if first == last else f"{first:x}-{last:x}" for first, last in ranges)


def _ranges(listed: str) -> list[tuple[int, int]]:
    pairs = (part.partition("-") for part in listed.split(","))
    return [(int(first, 16), int(last or first, 16)) for first, _, last in pairs]


UNASSIGNED = _unassigned()
_OUTSIDE = re.compile("[" + "".join(
    f"\\U{first:08x}" + (f"-\\U{last:08x}" if last > first else "") for first, last in _ranges(UNASSIGNED)) + "]")


def utf16_length(text: str) -> int:
    """String length as JavaScript counts it; a lone surrogate is one unit there too."""
    return len(text.encode("utf-16-le", "surrogatepass")) // 2


def request_view(text: str) -> str | None:
    """Return the clauses that may be read as a request, or None to abstain.

    Quoted spans are data, not requests, so they are removed. Clauses that
    decline help are dropped, and a clause that only declines also withdraws
    the clause before it; the remaining clauses are joined by newlines.
    """
    if not text or utf16_length(text) > 1000:
        return None
    # The runtime replaces the same code points, from the list in the artifact, before anything else.
    text = _OUTSIDE.sub("\ufffd", text)
    if any(unicodedata.category(c) in _CONTROL and c not in _BREAKS for c in text):
        return None
    value = unicodedata.normalize("NFKC", text)
    for _ in range(8):
        stripped = _QUOTED.sub(" ", value)
        if stripped == value:
            break
        value = stripped
    if _QUOTE_CHARS.search(value) or _META.search(value) or _META_EN.search(value):
        return None
    value = _PUNCTUATION.sub("\n", value)
    value = _CJK_SPACE.sub("\n", value)
    value = _CONJUNCTION.sub(lambda match: "\n" + match.group(1), value)
    kept: list[str] = []
    for clause in value.split("\n"):
        if not clause.strip(" "):
            continue
        if _WITHDRAW.search(clause) or _WITHDRAW_EN.search(clause):
            if kept:
                kept.pop()
            continue
        if _DECLINE.search(clause) or _DECLINE_EN.search(clause):
            continue
        kept.append(clause)
    return "\n".join(kept)


def _runs(view: str) -> list[tuple[str, str]]:
    runs: list[tuple[str, str]] = []
    kind, current = "", []
    # Lowered one code point at a time: lower() on the whole view would read Σ by its neighbours.
    for ch in (lowered for original in view for lowered in original.lower()):
        if ("a" <= ch <= "z") or ("0" <= ch <= "9"):
            next_kind = "latin"
        elif unicodedata.category(ch)[0] in "LN":
            next_kind = "cjk"
        else:
            next_kind = ""
        if next_kind != kind and current:
            runs.append((kind, "".join(current)))
            current = []
        kind = next_kind
        if next_kind:
            current.append(ch)
    if current:
        runs.append((kind, "".join(current)))
    return runs


def features(view: str) -> set[str]:
    """Binary features of a request view (see FEATURE_VERSION)."""
    out: set[str] = set()
    for kind, run in _runs(view):
        if kind == "cjk":
            chars = list(run)
            for n in (1, 2, 3):
                for i in range(len(chars) - n + 1):
                    out.add("".join(chars[i:i + n]))
        elif run.isdigit():
            out.add("=#" + str(min(len(run), 4)))
        else:
            if len(run) <= 24:
                out.add("=" + run)
            if len(run) >= 3:
                padded = "<" + run + ">"
                for i in range(len(padded) - 2):
                    out.add(padded[i:i + 3])
    return out


def question_features(text: str) -> set[str] | None:
    view = request_view(text)
    return None if view is None else features(view)


@functools.lru_cache(maxsize=None)
def reading_fingerprint() -> str:
    """Digest of how each code point of the repertoire is read on its own: request view and features.

    One line per code point that is not passed through without a feature. The runtime builds the
    same lines from its own tables (`evaluate.mjs parity` and toolRouterArtifacts.test.ts); equal
    digests mean that no assigned character is a letter, a control or a decomposition on one side only.
    """
    codes = lambda text: ".".join(f"{ord(character):x}" for character in text)
    outside = bytearray(0x110000)
    for first, last in _ranges(UNASSIGNED):
        outside[first:last + 1] = b"\x01" * (last - first + 1)
    digest = hashlib.sha256()
    for code in range(0x110000):
        if 0xD800 <= code <= 0xDFFF or outside[code]:
            continue
        character = chr(code)
        view = request_view(character)
        found = sorted(codes(feature) for feature in features(view)) if view else []
        if view == character and not found:
            continue
        digest.update(f"{code:x} {'-' if view is None else codes(view)} {'|'.join(found)}\n".encode("ascii"))
    return "sha256:" + digest.hexdigest()


def repertoire() -> dict:
    """What an artifact records about the Unicode tables it was trained under."""
    return {"unicodeVersion": unicodedata.unidata_version, "unassigned": UNASSIGNED,
            "fingerprint": reading_fingerprint()}


def active_features(text: str, vocabulary: dict[str, int] | set[str], minimum_coverage: float):
    """Return (sorted active features, scale) or None when the student abstains."""
    all_features = question_features(text)
    if not all_features:
        return None
    active = sorted(f for f in all_features if f in vocabulary)
    if len(active) < 2 or len(active) / len(all_features) < minimum_coverage:
        return None
    return active, 1 / math.sqrt(len(active))


_INDEXES: dict[int, tuple[dict, dict[str, int]]] = {}
_WEIGHTS: dict[int, tuple[dict, memoryview]] = {}


def encode_weights(values) -> str:
    """Signed 8-bit integers, one per vocabulary entry, as base64."""
    return base64.b64encode(bytes(int(value) & 0xFF for value in values)).decode("ascii")


def decode_weights(head: dict, size: int) -> memoryview:
    entry = _WEIGHTS.get(id(head))
    if entry is None or entry[0] is not head:
        raw = base64.b64decode(head["weights"], validate=True)
        if len(raw) != size:
            raise ValueError("a weight vector does not match the vocabulary size")
        entry = _WEIGHTS[id(head)] = (head, memoryview(raw).cast("b"))
    return entry[1]


def _columns(text: str, model: dict):
    entry = _INDEXES.get(id(model))
    if entry is None or entry[0] is not model:
        stated = model.get("repertoire") or {}
        if stated.get("unassigned") != UNASSIGNED:
            raise ValueError("the artifact was trained under other Unicode tables (" +
                             str(stated.get("unicodeVersion")) + "); this Python has " + unicodedata.unidata_version)
        entry = _INDEXES[id(model)] = (model, {feature: i for i, feature in enumerate(model["vocabulary"])})
    index = entry[1]
    selected = active_features(text, index, model["minimumCoverage"])
    if selected is None:
        return None
    active, scale = selected
    return [index[f] for f in active], scale, len(index)


def _logit(head: dict, columns: list[int], scale: float, size: int) -> float:
    weights = decode_weights(head, size)
    total = 0
    for column in columns:
        total += weights[column]
    return head["bias"] + total * head["weightScale"] * scale


def score_labels(text: str, model: dict) -> dict[str, float]:
    """Logit per label for a quantized linear model; {} means the student abstains."""
    selected = _columns(text, model)
    if selected is None:
        return {}
    return {label["id"]: _logit(label, *selected) for label in model["labels"]}


def score_need(text: str, model: dict) -> float | None:
    """Logit of the need head ("does this message ask for any routed reader?").

    None when the student abstains or the model has no need head.
    """
    head = model.get("need")
    selected = _columns(text, model) if head else None
    if selected is None:
        return None
    return _logit(head, *selected)


def sigmoid(logit: float) -> float:
    return 1 / (1 + math.exp(-max(-40.0, min(40.0, logit))))


def predict(text: str, model: dict, skip: tuple[str, ...] = ()) -> list[str]:
    """Routed labels above their decision boundary, most confident first."""
    logits = score_labels(text, model)
    need = score_need(text, model)
    if need is not None and need < model["need"]["thresholdLogit"]:
        return []
    chosen = [(label["id"], logits[label["id"]]) for label in model["labels"]
              if label["id"] in logits and label["id"] in ROUTED_LABELS and label["id"] not in skip
              and logits[label["id"]] >= label["thresholdLogit"]]
    chosen.sort(key=lambda item: (-item[1], item[0]))
    return [label for label, _ in chosen[:model["maxLabels"]]]


def augment(existing: list[str], labels: list[str]) -> list[str]:
    """Add each label's missing readers when all of them fit; never remove or reorder."""
    selected = list(existing)
    for label in labels:
        missing = [name for name in ROUTER_TOOLS[label] if name not in selected]
        if not missing or len(selected) + len(missing) > MAX_TOOLS:
            continue
        selected.extend(missing)
    return selected


def keep_suggestions(existing: list[str], suggested, logits: dict[str, float], floor) -> list[str]:
    """Readers another retriever suggested, appended unless the student scores their label below `floor`.

    Without a score for the label (abstention, a label the model does not carry) the reader is kept.
    """
    selected = list(existing)
    veto = isinstance(floor, (int, float)) and not isinstance(floor, bool) and math.isfinite(floor)
    for name in suggested:
        if name in selected or len(selected) >= MAX_TOOLS:
            continue
        logit = logits.get(LABEL_OF_TOOL.get(name))
        if veto and logit is not None and logit < floor:
            continue
        selected.append(name)
    return selected


def select(text: str, model: dict, existing: list[str], skip: tuple[str, ...] = (), suggested=()) -> list[str]:
    """Reference twin of augmentWithToolRouter(): reviewed suggestions first, then the student's own labels."""
    if len(existing) >= MAX_TOOLS:
        return list(existing)
    known = {label: value for label, value in score_labels(text, model).items() if label in ROUTER_TOOLS}
    selected = keep_suggestions(existing, suggested, known, model.get("suggestionFloorLogit"))
    return augment(selected, predict(text, model, skip))
