"""LoRA fine-tuning script using MLX-LM on Apple Silicon.

Usage:
    python training/finetune.py                        # defaults
    python training/finetune.py --epochs 5 --rank 32   # custom
"""

from __future__ import annotations

import argparse
import json
import logging
import subprocess
import sys
from pathlib import Path

from config import TRAINING_DIR, LORA_OUTPUT_DIR
from training.distillation_data import export_native_distillation, is_native_dataset, load_training_source
from training.candidate_artifacts import (
    TRAINING_INPUT_MANIFEST, file_sha256, verify_training_inputs, write_training_input_manifest,
)

logger = logging.getLogger(__name__)

DEFAULT_HF_MODEL = "HuggingFaceTB/SmolLM2-1.7B-Instruct"

_ALLOWED_ROLES = frozenset({"system", "user", "assistant"})


def _normalize_chat_messages(raw: list) -> list[dict[str, str]] | None:
    """Legacy text traces only; native calls must use the strict converter."""
    if is_native_dataset([{"messages": raw}]):
        raise ValueError("Native tool fields require the strict distillation converter")
    out: list[dict[str, str]] = []
    for m in raw:
        if not isinstance(m, dict):
            return None
        role = m.get("role")
        content = m.get("content")
        if role not in _ALLOWED_ROLES | {"tool"} or content is None:
            return None
        if role == "tool":
            out.append({"role": "user", "content": str(content)})
        else:
            out.append({"role": str(role), "content": str(content)})
    return out if len(out) >= 2 else None


def _fingerprint_mlx_messages(messages: list[dict]) -> str:
    """穩定指紋：避免同一對話被拆成多行重複訓練。"""
    norm = [{"role": str(m.get("role", "")), "content": str(m.get("content", ""))} for m in messages]
    return json.dumps(norm, ensure_ascii=False)


def _dedupe_mlx_chat_rows(mlx_data: list[dict]) -> list[dict]:
    seen: set[str] = set()
    unique: list[dict] = []
    for row in mlx_data:
        msgs = row.get("messages")
        if not isinstance(msgs, list):
            continue
        fp = _fingerprint_mlx_messages(msgs)
        if fp in seen:
            continue
        seen.add(fp)
        unique.append(row)
    dropped = len(mlx_data) - len(unique)
    if dropped:
        logger.info("MLX 轉檔：移除 %d 筆重複對話（保留 %d 筆）", dropped, len(unique))
    return unique


def _convert_jsonl_to_mlx_format(
    input_path: Path, output_dir: Path, *, records: list[dict] | None = None,
    source_sha256: str | None = None,
) -> tuple[Path, Path, Path]:
    """Convert JSONL into MLX-LM chat format (train/valid/test splits).

    支援舊文字資料與嚴格 native-tool 資料；兩者不得混用：
    - Alpaca：{instruction, input?, output} → 單輪 user/assistant
    - 代理軌跡：{messages:[{role,content}, ...]} → 多輪（含工具往返模擬）
    - Native tools：保留工具定義／呼叫／結果，依情境族群分割，逐 assistant 決策監督
    """
    if records is None:
        data, source_sha256 = load_training_source(input_path)
    else:
        data = records
    if is_native_dataset(data):
        return export_native_distillation(data, output_dir, source_sha256=source_sha256 or file_sha256(input_path))

    output_dir.mkdir(parents=True, exist_ok=True)

    mlx_data: list[dict] = []
    for item in data:
        raw_msgs = item.get("messages")
        if isinstance(raw_msgs, list):
            normalized = _normalize_chat_messages(raw_msgs)
            if normalized:
                mlx_data.append({"messages": normalized})
            continue

        user_msg = item["instruction"]
        if item.get("input"):
            user_msg += f"\n\n{item['input']}"

        mlx_data.append({
            "messages": [
                {"role": "user", "content": user_msg},
                {"role": "assistant", "content": item["output"]},
            ]
        })

    mlx_data = _dedupe_mlx_chat_rows(mlx_data)

    total = len(mlx_data)
    split_train = int(total * 0.85)
    split_valid = int(total * 0.95)

    splits = {
        "train": mlx_data[:split_train],
        "valid": mlx_data[split_train:split_valid],
        "test": mlx_data[split_valid:],
    }

    paths: dict[str, Path] = {}
    for name, records in splits.items():
        p = output_dir / f"{name}.jsonl"
        with open(p, "w", encoding="utf-8") as f:
            for r in records:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
        paths[name] = p
        logger.info("  %s: %d samples -> %s", name, len(records), p)

    return paths["train"], paths["valid"], paths["test"]


_THIS_DIR = Path(__file__).resolve().parent


def _write_mlx_lora_yaml(rank: int, *, directory: Path | None = None) -> Path:
    """mlx_lm>=0.21 以 YAML 設定 LoRA rank（CLI 已無 --lora-rank）。"""
    path = (directory if directory is not None else _THIS_DIR) / "_mlx_lora_runtime.yaml"
    path.write_text(
        "lora_parameters:\n"
        f"  rank: {int(rank)}\n"
        "  dropout: 0.0\n"
        "  scale: 20.0\n",
        encoding="utf-8",
    )
    return path


def run_finetune(
    *,
    model: str = DEFAULT_HF_MODEL,
    data_path: str | Path | None = None,
    output_dir: str | Path | None = None,
    epochs: int = 3,
    iters: int | None = None,
    batch_size: int = 1,
    lora_rank: int = 16,
    learning_rate: float = 2e-5,
    max_seq_length: int = 2048,
    save_every: int | None = None,
    steps_per_eval: int | None = None,
    isolate_data: bool = False,
) -> Path:
    """Launch MLX-LM LoRA fine-tuning."""
    data_path = Path(data_path) if data_path else TRAINING_DIR / "campus_instruct.jsonl"
    output_path = Path(output_dir) if output_dir else LORA_OUTPUT_DIR / "campus_lora"
    if output_path.is_symlink():
        raise ValueError("Training output cannot be a symbolic link")
    output_path.mkdir(parents=True, exist_ok=True)
    input_manifest = output_path / TRAINING_INPUT_MANIFEST
    if input_manifest.exists() or input_manifest.is_symlink():
        raise ValueError("Training output already contains input evidence. Use a new --output directory.")

    records, source_sha256 = load_training_source(data_path)
    native = is_native_dataset(records)
    # Native datasets and configs belong to this candidate; concurrent runs
    # must not overwrite the data associated with another adapter.
    isolated = native or isolate_data
    mlx_data_dir = (
        output_path / ("distillation_data" if native else "mlx_format")
        if isolated else TRAINING_DIR / "mlx_format"
    )
    logger.info("Converting training data to MLX format...")
    _convert_jsonl_to_mlx_format(data_path, mlx_data_dir, records=records, source_sha256=source_sha256)

    lora_cfg = _write_mlx_lora_yaml(lora_rank, directory=output_path if isolated else None)

    train_iters = int(iters) if iters is not None else int(epochs) * 1000

    cmd = [
        sys.executable,
        "-m",
        "mlx_lm",
        "lora",
        "--model",
        model,
        "--data",
        str(mlx_data_dir.resolve()),
        "--adapter-path",
        str(output_path.resolve()),
        "--train",
        "--fine-tune-type",
        "lora",
        "--iters",
        str(train_iters),
        "--batch-size",
        str(batch_size),
        "--learning-rate",
        str(learning_rate),
        "--max-seq-length",
        str(max_seq_length),
        "--num-layers",
        "8",
        "-c",
        str(lora_cfg.resolve()),
    ]
    if native:
        cmd.append("--mask-prompt")
    if save_every is not None:
        cmd.extend(["--save-every", str(int(save_every))])
    if steps_per_eval is not None:
        cmd.extend(["--steps-per-eval", str(int(steps_per_eval))])

    logger.info("Starting MLX-LM LoRA training:\n  %s", " ".join(cmd))
    logger.info(
        "Model: %s | Iters: %d | Rank: %d | LR: %s",
        model,
        train_iters,
        lora_rank,
        learning_rate,
    )

    input_digest = write_training_input_manifest(
        adapter_path=output_path, model=model, source_sha256=source_sha256,
        data_directory=mlx_data_dir, lora_config=lora_cfg, command=cmd,
        native=native, isolated=isolated,
    )
    result = subprocess.run(cmd, capture_output=False, text=True)

    if result.returncode != 0:
        logger.error("Training failed with exit code %d", result.returncode)
        raise RuntimeError(f"MLX-LM training failed (exit code {result.returncode})")

    verify_training_inputs(output_path, expected_manifest_sha256=input_digest)
    logger.info("Training complete. Adapters saved to: %s", output_path)
    return output_path


def create_merged_model(
    base_model: str = DEFAULT_HF_MODEL,
    adapter_path: str | Path | None = None,
) -> None:
    """Fuse LoRA adapters into base model and export for Ollama."""
    adapter_path = Path(adapter_path) if adapter_path else LORA_OUTPUT_DIR / "campus_lora"
    fused_dir = LORA_OUTPUT_DIR / "campus_fused"

    cmd = [
        sys.executable,
        "-m",
        "mlx_lm",
        "fuse",
        "--model",
        base_model,
        "--adapter-path",
        str(adapter_path),
        "--save-path",
        str(fused_dir),
    ]

    logger.info("Fusing LoRA adapters: %s", " ".join(cmd))
    subprocess.run(cmd, check=True)
    logger.info("Fused model saved to: %s", fused_dir)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    parser = argparse.ArgumentParser(description="Fine-tune campus LLM with LoRA")
    parser.add_argument("--model", default=DEFAULT_HF_MODEL)
    parser.add_argument("--data", default=None)
    parser.add_argument("--output", default=None)
    parser.add_argument(
        "--epochs",
        type=int,
        default=3,
        help="若未指定 --iters，則訓練步數 = epochs × 1000（舊版相容參數名）",
    )
    parser.add_argument(
        "--iters",
        type=int,
        default=None,
        help="覆寫訓練迭代次數（優先於 --epochs）",
    )
    parser.add_argument("--batch-size", type=int, default=1)
    parser.add_argument("--rank", type=int, default=16)
    parser.add_argument("--lr", type=float, default=2e-5)
    parser.add_argument("--save-every", type=int, default=None, help="每 N 步儲存 adapter（mlx_lm 預設 100）")
    parser.add_argument(
        "--steps-per-eval",
        type=int,
        default=None,
        help="每 N 步做一次驗證（拉長可省時間）",
    )
    parser.add_argument("--fuse", action="store_true", help="Fuse adapters after training")
    args = parser.parse_args()

    adapter_path = run_finetune(
        model=args.model,
        data_path=args.data,
        output_dir=args.output,
        epochs=args.epochs,
        iters=args.iters,
        batch_size=args.batch_size,
        lora_rank=args.rank,
        learning_rate=args.lr,
        save_every=args.save_every,
        steps_per_eval=args.steps_per_eval,
    )

    if args.fuse:
        create_merged_model(args.model, adapter_path)
