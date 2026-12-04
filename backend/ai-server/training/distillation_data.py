"""Strict synthetic native-tool traces for MLX supervised fine-tuning.

Only the snapshotted Platform Web V2 read-tool schemas are accepted. This
validates the advertised schema and trace structure, not resource permissions or
the semantic truth of a tool result. No production conversations are collected.
Every assistant decision becomes a prefix ending at that assistant turn, so
MLX's mask_prompt trains the decision rather than the preceding tool result.
"""

from __future__ import annotations

import argparse
from copy import deepcopy
from datetime import date
import hashlib
import json
import math
from pathlib import Path
import re
import unicodedata


SCHEMA_PATH = Path(__file__).with_name("native_read_tools.json")
SYNTHETIC_PROVENANCE = "assistant-authored-synthetic"
_IDENTIFIER = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}\Z")


def _canonical(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _unique_object(pairs):
    output = {}
    for key, value in pairs:
        if key in output:
            raise ValueError("Duplicate JSON key")
        output[key] = value
    return output


def _reject_constant(_value):
    raise ValueError("Non-finite JSON value")


def _finite_float(value: str) -> float:
    number = float(value)
    if not math.isfinite(number):
        raise ValueError("Non-finite JSON value")
    return number


def strict_json_loads(text: str):
    return json.loads(text, object_pairs_hook=_unique_object,
                      parse_constant=_reject_constant, parse_float=_finite_float)


def load_training_source(path: Path) -> tuple[list[dict], str]:
    """Read once so the source digest describes the exact parsed bytes."""
    source = path.read_bytes()
    rows = []
    for number, line in enumerate(source.decode("utf-8").splitlines(), 1):
        if not line.strip():
            continue
        try:
            row = strict_json_loads(line)
        except (ValueError, TypeError) as exc:
            raise ValueError(f"Invalid training JSON on line {number}") from exc
        if not isinstance(row, dict):
            raise ValueError(f"Training line {number} must be an object")
        rows.append(row)
    if not rows:
        raise ValueError("Training data is empty")
    return rows, _sha256(source)


def load_training_rows(path: Path) -> list[dict]:
    return load_training_source(path)[0]


def is_native_dataset(rows: list[dict]) -> bool:
    return any(
        "tools" in row or any(
            isinstance(message, dict) and ("tool_calls" in message or "tool_call_id" in message)
            for message in (row.get("messages", []) if isinstance(row.get("messages", []), list) else [])
        )
        for row in rows if isinstance(row, dict)
    )


def _native_tool_source() -> tuple[dict[str, dict], str]:
    source = SCHEMA_PATH.read_bytes()
    tools = strict_json_loads(source.decode("utf-8"))
    return {tool["function"]["name"]: tool for tool in tools}, _sha256(source)


def native_tool_schemas() -> dict[str, dict]:
    return _native_tool_source()[0]


def _validate_value(value: object, schema: dict) -> None:
    """Validate the JSON-schema subset emitted by the bounded read-tool set."""
    kind = schema.get("type")
    if "enum" in schema and not any(type(value) is type(item) and value == item for item in schema["enum"]):
        raise ValueError("Tool argument is outside its enum")
    if kind == "object":
        if not isinstance(value, dict):
            raise ValueError("Tool arguments must be an object")
        properties = schema.get("properties", {})
        if any(key not in value for key in schema.get("required", [])):
            raise ValueError("Missing required tool argument")
        if schema.get("additionalProperties") is False and set(value) - set(properties):
            raise ValueError("Unknown tool argument")
        for key, item in value.items():
            if key in properties:
                _validate_value(item, properties[key])
    elif kind == "string":
        if not isinstance(value, str):
            raise ValueError("Tool argument must be a string")
        if len(value) < schema.get("minLength", 0):
            raise ValueError("Tool argument is too short")
        if schema.get("format") == "date":
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
                raise ValueError("Tool date must be ISO YYYY-MM-DD")
            date.fromisoformat(value)
    elif kind in {"integer", "number"}:
        if type(value) not in (int, float) or not math.isfinite(value):
            raise ValueError("Tool argument must be a finite number")
        if kind == "integer" and (not isinstance(value, int) or isinstance(value, bool)):
            raise ValueError("Tool argument must be an integer")
        if value < schema.get("minimum", -math.inf) or value > schema.get("maximum", math.inf):
            raise ValueError("Tool argument is outside its range")
    elif kind is not None:
        raise ValueError("Unsupported read-tool schema type")


def _normalize_trajectory(row: dict, trusted_tools: dict[str, dict]) -> dict:
    if set(row) != {"trajectory_id", "scenario_family", "provenance", "messages", "tools"}:
        raise ValueError("Native data requires explicit trajectory metadata; mixed legacy data is not supported")
    if row["provenance"] != SYNTHETIC_PROVENANCE:
        raise ValueError("Native distillation accepts only explicitly synthetic data")
    for key in ("trajectory_id", "scenario_family"):
        if not isinstance(row[key], str) or not _IDENTIFIER.fullmatch(row[key]):
            raise ValueError(f"Invalid {key}")
    raw_tools = row["tools"]
    if not isinstance(raw_tools, list) or not raw_tools:
        raise ValueError("Native trajectory must declare its tools")
    tools = {}
    for tool in raw_tools:
        if not isinstance(tool, dict) or not isinstance(tool.get("function"), dict):
            raise ValueError("Invalid native tool definition")
        name = tool["function"].get("name")
        if not isinstance(name, str) or name in tools or tool != trusted_tools.get(name):
            raise ValueError("Unknown, duplicate or modified read-tool schema")
        tools[name] = deepcopy(tool)

    messages = row["messages"]
    if not isinstance(messages, list) or len(messages) < 2:
        raise ValueError("Native trajectory must contain a conversation")
    normalized = []
    pending = {}
    seen_call_ids = set()
    user_seen = False
    previous = None
    for index, raw in enumerate(messages):
        if not isinstance(raw, dict):
            raise ValueError("Invalid native message")
        role = raw.get("role")
        content = raw.get("content")
        if isinstance(content, str) and ("[EXECUTE:" in content or "[TOOL_RESULT]" in content):
            raise ValueError("Legacy execution markers cannot be mixed into native traces")
        if role in {"system", "user"}:
            if set(raw) != {"role", "content"} or not isinstance(content, str) or not content.strip():
                raise ValueError("System/user messages require plain nonempty text")
            if pending or (role == "system" and index != 0):
                raise ValueError("Message interrupts an unresolved tool call or repeats system instructions")
            if role == "user":
                if previous not in (None, "system", "assistant"):
                    raise ValueError("User message is out of order")
                user_seen = True
            normalized.append(deepcopy(raw))
        elif role == "assistant":
            if set(raw) - {"role", "content", "tool_calls"} or pending or not user_seen or previous not in ("user", "tool"):
                raise ValueError("Assistant decision has an invalid turn boundary")
            if content is not None and not isinstance(content, str):
                raise ValueError("Assistant content must be text or null")
            message = {"role": role}
            if content is not None:
                message["content"] = content
            if "tool_calls" in raw:
                calls = raw["tool_calls"]
                if not isinstance(calls, list) or not calls:
                    raise ValueError("tool_calls must contain native function calls")
                message["tool_calls"] = []
                for call in calls:
                    if not isinstance(call, dict) or set(call) != {"id", "type", "function"} or call["type"] != "function":
                        raise ValueError("Invalid native tool call")
                    call_id = call["id"]
                    function = call["function"]
                    if not isinstance(call_id, str) or not _IDENTIFIER.fullmatch(call_id) or call_id in seen_call_ids:
                        raise ValueError("Tool call IDs must be unique within a trajectory")
                    if not isinstance(function, dict) or set(function) != {"name", "arguments"}:
                        raise ValueError("Tool call requires a name and arguments")
                    name = function["name"]
                    if not isinstance(name, str) or name not in tools:
                        raise ValueError("Tool call is not in the declared read-tool set")
                    arguments = function["arguments"]
                    if isinstance(arguments, str):
                        arguments = strict_json_loads(arguments)
                    _validate_value(arguments, tools[name]["function"]["parameters"])
                    # HF chat templates expect structured arguments. Provider
                    # JSON strings are parsed without dropping the call/ID.
                    message["tool_calls"].append({
                        "id": call_id, "type": "function",
                        "function": {"name": name, "arguments": deepcopy(arguments)},
                    })
                    seen_call_ids.add(call_id)
                    pending[call_id] = name
            elif not isinstance(content, str) or not content.strip():
                raise ValueError("Assistant response is empty")
            normalized.append(message)
        elif role == "tool":
            if set(raw) - {"role", "content", "tool_call_id", "name"} or not isinstance(content, str):
                raise ValueError("Invalid native tool result")
            call_id = raw.get("tool_call_id")
            if not isinstance(call_id, str) or call_id not in pending:
                raise ValueError("Tool result has no matching pending call")
            if "name" in raw and raw["name"] != pending[call_id]:
                raise ValueError("Tool result name does not match its call")
            result = strict_json_loads(content)
            if not isinstance(result, (dict, list)):
                raise ValueError("Tool result must contain a JSON object or array")
            normalized.append(deepcopy(raw))
            del pending[call_id]
        else:
            raise ValueError("Unknown native message role")
        previous = role
    if pending or previous != "assistant":
        raise ValueError("Trajectory must finish after matched tool results and an assistant response")
    return {**row, "messages": normalized, "tools": list(tools.values())}


def _request_key(text: str) -> str:
    normalized = unicodedata.normalize("NFKC", text).casefold()
    return "".join(char for char in normalized if unicodedata.category(char)[0] in "LN")


def export_native_distillation(
    rows: list[dict], output_dir: Path, *, source_sha256: str, seed: int = 17,
) -> tuple[Path, Path, Path]:
    """Validate all input before publishing disjoint, deterministic splits."""
    trusted_tools, tool_schema_sha256 = _native_tool_source()
    unique, seen, ids, requests = [], set(), {}, {}
    for row in rows:
        trajectory = _normalize_trajectory(row, trusted_tools)
        family = trajectory["scenario_family"]
        identity = _canonical({"messages": trajectory["messages"], "tools": trajectory["tools"]})
        current = (family, identity)
        previous = ids.setdefault(trajectory["trajectory_id"], current)
        if previous != current:
            raise ValueError("Trajectory ID is reused with different content or scenario family")
        question = next(message["content"] for message in trajectory["messages"] if message["role"] == "user")
        request = _request_key(question)
        if not request:
            raise ValueError("Initial user request is empty after normalization")
        if requests.setdefault(request, family) != family:
            raise ValueError("Same user request appears in multiple scenario families")
        if identity in seen:
            continue
        seen.add(identity)
        unique.append(trajectory)

    families = sorted({row["scenario_family"] for row in unique},
                      key=lambda family: _sha256(f"{seed}:{family}".encode("utf-8")))
    if len(families) < 3:
        raise ValueError("At least three independent scenario families are required")
    valid_count, test_count = max(1, int(len(families) * 0.10)), max(1, int(len(families) * 0.05))
    train_count = len(families) - valid_count - test_count
    groups = {"train": families[:train_count], "valid": families[train_count:-test_count], "test": families[-test_count:]}
    assignments = {family: split for split, group in groups.items() for family in group}
    splits = {split: [] for split in groups}
    trajectories = {split: [] for split in groups}
    for row in sorted(unique, key=lambda item: item["trajectory_id"]):
        split = assignments[row["scenario_family"]]
        trajectories[split].append(row["trajectory_id"])
        for index, message in enumerate(row["messages"]):
            if message["role"] == "assistant":
                splits[split].append({"messages": row["messages"][:index + 1], "tools": row["tools"]})

    payloads = {split: "".join(_canonical(row) + "\n" for row in records).encode("utf-8")
                for split, records in splits.items()}
    manifest = {
        "format": "nuni-native-distillation-v1",
        "provenance": SYNTHETIC_PROVENANCE,
        "sourceSha256": source_sha256,
        "toolSchemaSha256": tool_schema_sha256,
        "splitStrategy": "scenario-family-sha256",
        "seed": seed,
        "inputTrajectories": len(rows),
        "uniqueTrajectories": len(unique),
        "duplicatesRemoved": len(rows) - len(unique),
        "maskPrompt": True,
        "trainingStarted": False,
        "splits": {split: {
            "sha256": _sha256(payloads[split]),
            "assistantDecisions": len(splits[split]),
            "scenarioFamilies": groups[split],
            "trajectoryIds": trajectories[split],
        } for split in groups},
        "limits": ["synthetic traces", "advertised read-tool schemas only", "no runtime authorization or task-success claim"],
    }
    output_dir.mkdir(parents=True, exist_ok=True)
    for split, payload in payloads.items():
        (output_dir / f"{split}.jsonl").write_bytes(payload)
    (output_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return tuple(output_dir / f"{split}.jsonl" for split in ("train", "valid", "test"))


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate/export synthetic native MLX traces without loading a model")
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        rows, source_sha256 = load_training_source(args.input)
        if not is_native_dataset(rows):
            raise ValueError("Expected native tools/messages data")
        export_native_distillation(rows, args.output, source_sha256=source_sha256)
    except (OSError, ValueError, TypeError) as exc:
        parser.exit(2, f"Native data validation failed: {exc}\n")
    manifest = strict_json_loads((args.output / "manifest.json").read_text(encoding="utf-8"))
    print(json.dumps({
        "output": str(args.output),
        "sourceSha256": source_sha256,
        "uniqueTrajectories": manifest["uniqueTrajectories"],
        "assistantDecisions": {split: data["assistantDecisions"] for split, data in manifest["splits"].items()},
        "trainingStarted": False,
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
