"""Bucketed token-level knowledge distillation on the final assistant response."""
from __future__ import annotations

import math
from dataclasses import dataclass


@dataclass
class TeacherTargets:
    top_ids: object
    top_probs: object
    tail_probs: object
    offsets: list[int]
    vocab_size: int
    temperature: float
    weight: float


def load_teacher(manifest_bytes, tensor_bytes, student, train_sha256, encoded, weight, torch):
    from safetensors.torch import load
    from .torch_distill import canonical, sha_bytes, verify_fingerprint
    from .distillation_data import strict_json_loads

    manifest = strict_json_loads(manifest_bytes.decode())
    teacher = manifest["teacher"]
    verify_fingerprint(teacher)
    if (manifest.get("format") != "nuni-assistant-teacher-cache-v1"
            or manifest.get("student") != student or manifest.get("train_sha256") != train_sha256
            or manifest.get("weights_sha256") != sha_bytes(tensor_bytes)
            or manifest.get("temperature") != 2.0 or manifest.get("top_k") != 64
            or not 0 < weight <= 1 or not math.isfinite(weight)):
        raise ValueError("Teacher identity, training inputs or distillation settings differ")
    expected_rows = [sha_bytes(canonical({"input_ids": list(row.input_ids), "prompt_tokens": row.prompt_tokens}))
                     for row in encoded]
    if manifest.get("row_token_sha256") != expected_rows:
        raise ValueError("Teacher rows do not match the tokenized student inputs")
    tensors = load(tensor_bytes)
    if set(tensors) != {"top_ids", "top_probs", "tail_probs", "offsets"}:
        raise ValueError("Unexpected teacher tensor inventory")
    ids, top, tail, offsets = (tensors[key] for key in ("top_ids", "top_probs", "tail_probs", "offsets"))
    vocab = manifest["vocab_size"]
    boundaries = [0]
    for row in encoded:
        boundaries.append(boundaries[-1] + row.target_tokens)
    if (type(vocab) is not int or vocab <= 64 or ids.shape != (boundaries[-1], 64)
            or top.shape != ids.shape or tail.shape != (boundaries[-1],)
            or ids.dtype not in (torch.int32, torch.int64) or top.dtype != torch.float32
            or tail.dtype != torch.float32 or offsets.dtype not in (torch.int32, torch.int64)
            or offsets.tolist() != boundaries):
        raise ValueError("Invalid teacher tensor layout or assistant boundaries")
    sorted_ids = ids.sort(dim=-1).values
    if (ids.min().item() < 0 or ids.max().item() >= vocab or (sorted_ids[:, 1:] == sorted_ids[:, :-1]).any()
            or not torch.isfinite(top).all() or not torch.isfinite(tail).all()
            or (top < 0).any() or (tail < 0).any()
            or not torch.allclose(top.sum(-1) + tail, torch.ones_like(tail), atol=1e-5, rtol=0)):
        raise ValueError("Invalid teacher probability distribution or token IDs")
    config = {
        "teacher_repository": teacher["repository"], "teacher_revision": teacher["revision"],
        "teacher_fingerprint": teacher["fingerprint"], "cache_manifest_sha256": sha_bytes(manifest_bytes),
        "cache_weights_sha256": manifest["weights_sha256"], "top_k": 64, "temperature": 2.0,
        "kd_weight": weight, "objective": "gold_ce_and_bucketed_teacher_kl",
    }
    return TeacherTargets(ids.long(), top, tail, boundaries, vocab, 2.0, weight), config


def bucketed_kl(logits, ids, top_probs, tail_probs, temperature, torch):
    """KL on the teacher's top tokens and one bucket for all remaining legal tokens."""
    scaled = logits.float() / temperature
    normalizer = torch.logsumexp(scaled, dim=-1, keepdim=True)
    top_log_probs = scaled.gather(-1, ids) - normalizer
    tail_log_prob = torch.logsumexp(scaled.scatter(-1, ids, -torch.inf), -1, keepdim=True) - normalizer
    log_student = torch.cat((top_log_probs, tail_log_prob), dim=-1)
    teacher = torch.cat((top_probs, tail_probs.unsqueeze(-1)), dim=-1)
    return (torch.special.xlogy(teacher, teacher) - teacher * log_student).sum(-1).mean()


def loss_for_row(logits, gold, teacher, row_index, torch):
    start, end = teacher.offsets[row_index:row_index + 2]
    if logits.shape[-1] < teacher.vocab_size or end - start != gold.numel():
        raise ValueError("Student vocabulary or assistant span differs from teacher")
    gold_ce = torch.nn.functional.cross_entropy(logits, gold)
    teacher_kl = bucketed_kl(logits[:, :teacher.vocab_size], teacher.top_ids[start:end],
                             teacher.top_probs[start:end], teacher.tail_probs[start:end], teacher.temperature, torch)
    loss = (1 - teacher.weight) * gold_ce + teacher.weight * teacher.temperature ** 2 * teacher_kl
    return loss, {"gold_ce": gold_ce.detach().item(), "teacher_kl": teacher_kl.detach().item()}
