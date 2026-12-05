"""Cache the teacher's next-token distribution at final assistant positions only."""
import argparse
from contextlib import contextmanager
import fcntl
import importlib.metadata
import json
import os
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
SERVER = HERE.parents[3] / "backend" / "ai-server"
sys.path.insert(0, str(SERVER))
from training import torch_distill as trainer

TRAIN = HERE / "data" / "train.jsonl"
TRAIN_SHA = "70281cda633a29cac722f36b941d2bb20db672c97784edcce0ff9fbd8d107524"
STUDENT = ("Qwen/Qwen3-0.6B", "c1899de289a04d12100db370d81485cdf75e47ca")
STUDENT_FINGERPRINT = "a5c8c6690a74d3526235dccd808f649ec4a2fc670766afa585564e994bbbcad0"
TOP_K = 64
TEMPERATURE = 2.0
MAX_LENGTH = 1536


def aligned_examples(student, teacher, rows):
    vocab = student.get_vocab()
    if (teacher.get_vocab() != vocab or sorted(vocab.values()) != list(range(len(vocab)))
            or teacher.chat_template != student.chat_template):
        raise ValueError("Teacher/student token mapping or chat template differs")
    examples = []
    for i, row in enumerate(rows):
        encoded = trainer.encode_example(student, row, MAX_LENGTH)
        if trainer.encode_example(teacher, row, MAX_LENGTH) != encoded:
            raise ValueError(f"Teacher and student disagree about assistant alignment at row {i}")
        if min(encoded.input_ids) < 0 or max(encoded.input_ids) >= len(vocab):
            raise ValueError(f"Encoded token outside the legal output vocabulary at row {i}")
        examples.append(encoded)
    return examples, len(vocab)


def row_sha(example):
    return trainer.sha_bytes(trainer.canonical({
        "input_ids": list(example.input_ids), "prompt_tokens": example.prompt_tokens,
    }))


def soft_targets(torch, logits, vocab_size):
    # Physical Qwen LM heads include unused IDs above the tokenizer vocabulary.
    if not TOP_K < vocab_size <= logits.shape[-1] or logits.ndim != 2:
        raise ValueError("Output vocabulary does not cover the legal tokenizer IDs")
    # A dominant logit followed by 150k small terms can lose mass in a float32
    # reduction. Normalize in double precision before storing the 65 buckets.
    probabilities = (logits[:, :vocab_size].double() / TEMPERATURE).softmax(-1)
    if not torch.isfinite(probabilities).all():
        raise ValueError("Non-finite teacher probability")
    top_probs, top_ids = probabilities.topk(TOP_K, dim=-1)
    # Sum excluded IDs directly; 1 - sum(top) loses tiny residuals to cancellation.
    probabilities.scatter_(1, top_ids, 0)
    return {"top_ids": top_ids.to(torch.int32), "top_probs": top_probs.float(),
            "tail_probs": probabilities.sum(dim=-1).float()}


def project(torch, model, example, vocab_size):
    # Trimming the final input token preserves every label and omits its unused output.
    prefix = torch.tensor([example.input_ids[:-1]], dtype=torch.long)
    with torch.inference_mode():
        kept = model(input_ids=prefix, use_cache=False, logits_to_keep=example.target_tokens).logits
        if kept.shape[:2] != (1, example.target_tokens):
            raise ValueError("Teacher did not project every requested target position")
        return soft_targets(torch, kept[0], vocab_size)


def tensors_sha(tensors):
    return trainer.sha_bytes(trainer.canonical({
        k: {"shape": list(t.shape), "dtype": str(t.dtype),
            "sha256": trainer.sha_bytes(t.contiguous().numpy().tobytes())}
        for k, t in tensors.items()
    }))


def saved_row(path, binding, example, vocab_size):
    from safetensors import safe_open
    import torch

    with safe_open(trainer.checked_file(path.parent, path.name), framework="pt") as source:
        data = {k: source.get_tensor(k) for k in source.keys()}
        meta = source.metadata()
    if (set(data) != {"top_ids", "top_probs", "tail_probs"} or not meta
            or meta.get("binding") != binding or meta.get("sha256") != tensors_sha(data)):
        raise ValueError(f"Unverified cached teacher row: {path.name}")
    ids, probs, tail = data["top_ids"], data["top_probs"], data["tail_probs"]
    if (ids.shape != (example.target_tokens, TOP_K) or ids.dtype != torch.int32
            or probs.shape != ids.shape or probs.dtype != torch.float32
            or tail.shape != (example.target_tokens,) or tail.dtype != torch.float32
            or torch.any(ids < 0) or torch.any(ids >= vocab_size)
            or torch.any(ids.sort(dim=-1).values.diff(dim=-1) == 0)
            or torch.any(probs < 0) or torch.any(tail < 0)
            or not torch.allclose(probs.sum(-1) + tail, torch.ones_like(tail), atol=2e-6, rtol=0)):
        raise ValueError(f"Invalid cached soft targets: {path.name}")
    return data


@contextmanager
def writer_lock(stage):
    stage.mkdir(parents=True, exist_ok=True)
    with (stage / "writer.lock").open("a+b") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def cache(args):
    import torch
    from safetensors.torch import save_file
    from transformers import AutoModelForCausalLM, AutoTokenizer
    import teacher_base

    torch.set_num_threads(4)
    torch.set_num_interop_threads(1)
    raw = trainer.checked_file(TRAIN.parent, TRAIN.name).read_bytes()
    if trainer.sha_bytes(raw) != TRAIN_SHA:
        raise ValueError("Corrected training data differs from its pinned digest")
    rows = [trainer.strict_json_loads(line) for line in raw.decode().splitlines()]
    if len(rows) != 240:
        raise ValueError("Expected all 240 corrected training rows")
    student = trainer.identify_base(args.student, *STUDENT)
    if student["fingerprint"] != STUDENT_FINGERPRINT:
        raise ValueError("Student base changed")
    teacher = teacher_base.verify_snapshot(args.teacher)
    options = {"local_files_only": True, "trust_remote_code": False}
    student_tokens = AutoTokenizer.from_pretrained(args.student, **options)
    teacher_tokens = AutoTokenizer.from_pretrained(args.teacher, **options)
    examples, vocab_size = aligned_examples(student_tokens, teacher_tokens, rows)
    contract = {
        "format": "nuni-assistant-teacher-cache-v1", "teacher": teacher, "student": student,
        "train_sha256": TRAIN_SHA, "top_k": TOP_K, "temperature": TEMPERATURE,
        "vocab_size": vocab_size, "rows": len(examples), "row_token_sha256": list(map(row_sha, examples)),
        "input_tokens": sum(len(ex.input_ids) for ex in examples),
        "target_tokens": sum(ex.target_tokens for ex in examples),
        "dtype": "bfloat16", "attention_implementation": "sdpa", "threads": 4,
        "max_seq_length": MAX_LENGTH, "input_truncation": False,
        "sources": {p.name: trainer.sha_file(p) for p in (
            Path(__file__), Path(teacher_base.__file__), Path(trainer.__file__),
            Path(trainer.distillation_data.__file__), SERVER / "training/native_read_tools.json")},
        "versions": {p: importlib.metadata.version(p) for p in ("torch", "transformers", "safetensors", "tokenizers")},
    }
    digest = trainer.sha_bytes(trainer.canonical(contract))
    output = args.output.absolute()
    stage = output.with_name("." + output.name + ".parts")
    with writer_lock(stage):
        if output.exists():
            manifest = trainer.strict_json_loads(trainer.checked_file(output, "teacher_manifest.json").read_text())
            trainer.verify_fingerprint(manifest)
            if (any(manifest.get(k) != v for k, v in contract.items())
                    or manifest["weights_sha256"] != trainer.sha_file(trainer.checked_file(output, "teacher.safetensors"))):
                raise ValueError("Existing cache differs from this experiment")
            return manifest
        parts = stage / digest
        parts.mkdir(exist_ok=True)
        model = None
        collected = []
        offsets = [0]
        for i, ex in enumerate(examples):
            path = parts / f"{i:04}.safetensors"
            binding = trainer.sha_bytes(trainer.canonical([digest, i, contract["row_token_sha256"][i]]))
            if not path.exists():
                if model is None:
                    model = AutoModelForCausalLM.from_pretrained(args.teacher, dtype=torch.bfloat16,
                                                                attn_implementation="sdpa", **options).eval()
                tensors = project(torch, model, ex, vocab_size)
                tmp = path.with_suffix(".tmp")
                save_file(tensors, tmp, metadata={"binding": binding, "sha256": tensors_sha(tensors)})
                os.replace(tmp, path)
            collected.append(saved_row(path, binding, ex, vocab_size))
            offsets.append(offsets[-1] + ex.target_tokens)
            if (i + 1) % 10 == 0:
                print(f"{i + 1}/{len(rows)} rows, {offsets[-1]} targets verified", flush=True)
        packed = {k: torch.cat([r[k] for r in collected]) for k in collected[0]}
        packed["offsets"] = torch.tensor(offsets, dtype=torch.int64)
        publish = parts / "publish"
        publish.mkdir(exist_ok=True)
        weights = publish / "teacher.safetensors"
        save_file(packed, weights)
        manifest = trainer.with_fingerprint({**contract, "weights_sha256": trainer.sha_file(weights)})
        trainer.atomic_json(publish / "teacher_manifest.json", manifest)
        publish.rename(output)
        return manifest


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for name in ("student", "teacher", "output"):
        cli.add_argument(f"--{name}", type=Path, required=True)
    result = cache(cli.parse_args())
    print(json.dumps({k: result[k] for k in ("rows", "target_tokens", "weights_sha256")}))
