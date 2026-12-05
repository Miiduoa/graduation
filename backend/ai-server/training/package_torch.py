"""Package verified CPU LoRA checkpoints without copying the base model.

Only a fixed artifact inventory is read. An active run yields a checkpoint
snapshot, never a completed/evaluated candidate claim. No torch dependency is
needed: optimizer.pt is preserved as the trainer's hashed optimizer/RNG blob.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path, PurePosixPath
import re
import tempfile
import zipfile

from .distillation_data import strict_json_loads
from .torch_distill import (
    ADAPTER_FILES, CANDIDATE_MANIFEST, INPUT_MANIFEST, canonical, checked_file,
    identify_base, sha_bytes, verify_candidate, verify_fingerprint,
    verify_input_manifest, verify_resume, with_fingerprint,
)

CHECKPOINT_FILES = (*ADAPTER_FILES, 'optimizer.pt', 'checkpoint_manifest.json')
STEP_NAME = re.compile(r'step-([0-9]{6,})\Z')


def unlinked_path(path: Path) -> Path:
    """Reject links in any component, including ancestors above an artifact root."""
    path = Path(os.path.abspath(path))
    for current in (path, *path.parents):
        if current.is_symlink():
            raise ValueError('Package paths cannot use symbolic links')
    return path


def safe_member(name: str) -> str:
    value = PurePosixPath(name)
    if (not name or '\\' in name or value.is_absolute() or
            any(part in ('', '.', '..') for part in name.split('/')) or
            value.as_posix() != name):
        raise ValueError('Archive member must be a canonical relative POSIX path')
    return name


def capture(root: Path, relative: str) -> bytes:
    safe_member(relative)
    return unlinked_path(checked_file(root, relative)).read_bytes()


def checkpoint_snapshot(run: Path, relative: str, inputs: dict, input_sha: str) -> tuple[dict, dict[str, bytes]]:
    safe_member(relative)
    expected_name = STEP_NAME.fullmatch(PurePosixPath(relative).name)
    if not expected_name or PurePosixPath(relative).parent.as_posix() != 'checkpoints':
        raise ValueError('Checkpoint must use checkpoints/step-NNNNNN')
    # First verify the actual run, then independently verify the exact captured
    # bytes so a concurrent manifest update cannot be mixed with other evidence.
    verify_resume(unlinked_path(run / relative), inputs['contract_fingerprint'])
    data = {name: capture(run, f'{relative}/{name}') for name in CHECKPOINT_FILES}
    manifest = strict_json_loads(data['checkpoint_manifest.json'].decode())
    verify_fingerprint(manifest)
    if (manifest.get('format') != 'nuni-torch-checkpoint-v1' or
            manifest.get('contract_fingerprint') != inputs['contract_fingerprint'] or
            manifest.get('input_manifest_sha256') != input_sha or
            type(manifest.get('step')) is not int or manifest['step'] <= 0 or
            manifest['step'] != int(expected_name.group(1)) or
            set(manifest.get('files', {})) != {*ADAPTER_FILES, 'optimizer.pt'}):
        raise ValueError('Captured checkpoint differs from the run contract or step')
    for name in (*ADAPTER_FILES, 'optimizer.pt'):
        if sha_bytes(data[name]) != manifest['files'][name]:
            raise ValueError(f'Captured checkpoint changed: {name}')
    return manifest, {f'run/{relative}/{name}': payload for name, payload in data.items()}


def verify_checkpoint_measurement(checkpoint: dict, expected_nll: float) -> None:
    nll = checkpoint.get('validation_nll')
    if type(nll) not in (int, float) or not math.isfinite(nll) or nll < 0:
        raise ValueError('Durable checkpoint has an invalid validation NLL')
    if nll != expected_nll:
        raise ValueError('Durable checkpoint differs from its validation measurement')


def provisional_best_snapshot(run: Path, report: dict, inputs: dict, input_sha: str,
                              latest_step: int, latest: dict) -> tuple[dict | None, dict[str, bytes], list[int]]:
    """Preserve verified calibration checkpoints and identify their best.

    An unfinished report has no candidate manifest. Its validation history must
    agree with the durable checkpoint manifests before it can identify a
    provisional best. Keep every verified measurement's checkpoint so a
    restored archive can verify the same history and be packaged again. A
    newer checkpoint than the captured report requires a coherent new capture
    instead of silently omitting its measurement.
    """
    before, completed = report.get('steps_before_run'), report['completed_steps']
    if (type(before) is not int or not 0 <= before <= completed or
            type(report.get('steps_this_run')) is not int or
            report['steps_this_run'] != completed - before):
        raise ValueError('Unfinished report lacks consistent optimizer progress')
    if latest_step > completed:
        raise ValueError('Checkpoint advanced beyond the report snapshot; retry packaging')
    history = report.get('validation_history')
    if not isinstance(history, list) or not history:
        raise ValueError('Unfinished report lacks its validation history')
    best, calibration_data, previous = None, {}, None
    measured_steps = set()
    for index, measurement in enumerate(history):
        if (not isinstance(measurement, dict) or type(measurement.get('step')) is not int or
                type(measurement.get('nll')) not in (int, float) or
                not math.isfinite(measurement['nll']) or measurement['nll'] < 0):
            raise ValueError('Invalid unfinished validation measurement')
        step, nll = measurement['step'], measurement['nll']
        if ((index == 0 and (measurement.get('kind') != 'starting_model' or step != before)) or
                (index > 0 and (measurement.get('kind') != 'trained_checkpoint' or
                               not before < step <= completed or step <= previous))):
            raise ValueError('Unfinished validation history is outside its optimizer run')
        previous = step
        if step == 0:
            continue
        if step > latest_step:
            raise ValueError('Recorded validation checkpoint is not durably available in the captured inventory')
        measured_steps.add(step)
        relative = f'checkpoints/step-{step:06d}'
        checkpoint, data = checkpoint_snapshot(run, relative, inputs, input_sha)
        verify_checkpoint_measurement(checkpoint, nll)
        if step == latest_step and canonical(checkpoint) != canonical(latest):
            raise ValueError('Latest checkpoint changed during capture; retry packaging')
        calibration_data.update(data)
        if best is None or nll < best['validation_nll']:
            best = checkpoint
    if latest.get('validation_nll') is not None and latest_step not in measured_steps:
        raise ValueError('Latest validation checkpoint is absent from the report snapshot; retry packaging')
    return best, calibration_data, sorted(measured_steps)


def _requirements(inputs: dict) -> bytes:
    versions = inputs.get('versions', {})
    required = ('torch', 'transformers', 'peft', 'tokenizers', 'safetensors',
                'numpy', 'huggingface-hub', 'accelerate')
    if set(versions) != set(required) or any(
        not isinstance(versions[name], str) or not re.fullmatch(r'[A-Za-z0-9.+_-]+', versions[name])
        for name in required
    ):
        raise ValueError('Cannot reproduce the recorded dependency versions')
    text = '# Exact versions from the frozen training input manifest.\n'
    text += '--extra-index-url https://download.pytorch.org/whl/cpu\n'
    return (text + ''.join(f'{name}=={versions[name]}\n' for name in required)).encode()


def _restore_text(state: str, latest: int, report_step: int, selected: int | None,
                  downloader: bool, provisional_best: int | None = None) -> bytes:
    base_instruction = (
        'From the extracted source/ directory, run:\n\n'
        '    python -m training.download_base --output /absolute/path/to/base\n'
        '    python -m training.download_base --output /absolute/path/to/base --verify-only\n'
        if downloader else
        'Obtain the exact base/tokenizer snapshot recorded in artifact_manifest.json; '
        'this archive intentionally contains no base weights.\n'
    )
    candidate_instruction = (
        '\nThis archive contains a verified inactive candidate. From source/, verify it with:\n\n'
        '    python -c "from pathlib import Path; from training.torch_distill import verify_candidate; '
        'verify_candidate(Path(\'../run\'), Path(\'/absolute/path/to/base\'))"\n'
        if state == 'verified_candidate' else
        '\nThis is an in-progress or failed-run checkpoint snapshot, not a completed, '
        'evaluated or production-activated candidate. candidate_manifest.json and selected/ '
        'are intentionally absent.\n'
    )
    text = f'''# Restore a nuni CPU LoRA checkpoint archive

Package state: {state}
Saved checkpoint step: {latest}
Training report snapshot step: {report_step}
Selected candidate step: {selected if selected is not None else 'not captured'}
Provisional validation-best step: {provisional_best if provisional_best is not None else 'not captured'}

The saved checkpoint is the weight/optimizer recovery boundary. A report may
describe later in-memory steps; those later weights are NOT in this archive.
The original training_report.json is a snapshot, not a claim that the run ended.

1. Before extraction, require only normal relative file members, no links or
   traversal. Extract into a new directory. artifact_manifest.json records every
   other member's SHA-256 and size; its fingerprint covers its own canonical
   content excluding the fingerprint field. Verify all of them before use.
2. Create an isolated environment and install source/requirements.txt. The exact
   package versions, source bytes, dtype and training settings are part of the
   resume contract. A different hardware dtype is a new experiment.
3. Restore the unchanged base separately. It is never included in this ZIP.

{base_instruction}
4. Use the archived source/training package, not a newer checkout. From source/,
   verify the input snapshot and saved checkpoint without loading torch:

    python -c "from pathlib import Path; from training.torch_distill import verify_input_manifest, verify_resume; r=Path('../run'); i=verify_input_manifest(r); verify_resume(r/'checkpoints/step-{latest:06d}', i['contract_fingerprint'])"

5. Resume with a NEW output directory, the archived run/inputs/train.jsonl,
   run/inputs/valid.jsonl and run/inputs/dataset_manifest.json, and --resume pointing
   to run/checkpoints/step-{latest:06d}. Copy the exact training_config values from
   training_input_manifest.json. --steps is additional optimizer steps; only the
   step/time budget and new output location may differ from that contract.

optimizer.pt preserves the trainer's optimizer, Torch RNG state and step in one
hashed file. selected/ has no optimizer and must never be used as --resume.
An unfinished run's provisional validation-best checkpoint is preserved
separately from the latest recovery point. It is not a finalized candidate.
All recorded, verified calibration checkpoints are included so restoring and
repackaging preserves the evidence behind that provisional selection.
Keep it when resuming: the trainer's next run records only that run's validation
history, so final experiment selection must also consider earlier frozen
calibration points rather than discard a better checkpoint from a prior run.
For a finalized candidate, every still-available measured checkpoint is also
preserved. Older archives may omit nonwinning checkpoints; their absence does
not change the recorded candidate selection. This package never promotes a
time-limit boundary checkpoint to an approved experiment calibration point.
The archive adds no credentials, held-out cases, generation outputs or base model.
{candidate_instruction}
'''
    return text.encode()


def package_run(run_dir: Path, model_dir: Path, output: Path) -> dict:
    run, model, output = map(unlinked_path, (run_dir, model_dir, output))
    if output.exists():
        raise FileExistsError('Use a new archive output path')
    if not run.is_dir() or not model.is_dir():
        raise ValueError('Expected existing run and model directories')
    input_bytes = capture(run, INPUT_MANIFEST)
    inputs = verify_input_manifest(run)
    if canonical(inputs) != canonical(strict_json_loads(input_bytes.decode())):
        raise ValueError('Training input manifest changed during capture')
    input_sha = sha_bytes(input_bytes)
    identity = identify_base(model, inputs['base_model']['repository'], inputs['base_model']['revision'])
    if identity != inputs['base_model']:
        raise ValueError('Model differs from the original run base')

    report_bytes = capture(run, 'training_report.json')
    report = strict_json_loads(report_bytes.decode())
    if (report.get('format') != 'nuni-torch-training-report-v1' or
            report.get('contract_fingerprint') != inputs['contract_fingerprint'] or
            report.get('training_config') != inputs['training_config'] or
            report.get('versions') != inputs['versions'] or
            type(report.get('completed_steps')) is not int or report['completed_steps'] < 0 or
            report.get('production_activated') is not False or report.get('heldout_read') is not False):
        raise ValueError('Training report snapshot does not match the run contract')

    files = {f'run/{INPUT_MANIFEST}': input_bytes, 'run/training_report.json': report_bytes}
    for relative, proof in inputs['files'].items():
        data = capture(run, relative)
        if sha_bytes(data) != proof['sha256'] or len(data) != proof['bytes']:
            raise ValueError(f'Captured training input changed: {relative}')
        files[f'run/{relative}'] = data

    checkpoint_root = unlinked_path(run / 'checkpoints')
    if not checkpoint_root.is_dir():
        raise ValueError('No complete checkpoint is available')
    available = []
    for item in checkpoint_root.iterdir():
        match = STEP_NAME.fullmatch(item.name)
        if match:
            if item.is_symlink() or not item.is_dir():
                raise ValueError('Checkpoint inventory contains a link or non-directory')
            available.append((int(match.group(1)), f'checkpoints/{item.name}'))
    if not available:
        raise ValueError('No complete checkpoint is available')
    latest_step, latest_path = max(available)
    latest, data = checkpoint_snapshot(run, latest_path, inputs, input_sha)
    files.update(data)

    candidate_path = run / CANDIDATE_MANIFEST
    state, selected_step, checkpoint_steps = 'checkpoint_snapshot', None, [latest_step]
    provisional_best_step, provisional_best_nll = None, None
    if candidate_path.exists() or candidate_path.is_symlink():
        verified = verify_candidate(run, model)['manifest']
        candidate_bytes = capture(run, CANDIDATE_MANIFEST)
        candidate = strict_json_loads(candidate_bytes.decode())
        if canonical(candidate) != canonical(verified) or candidate['report_sha256'] != sha_bytes(report_bytes):
            raise ValueError('Candidate or report changed during capture; retry packaging')
        if latest_step != report['completed_steps']:
            raise ValueError('Completed run latest checkpoint differs from its report')
        selected = candidate['selected_checkpoint']
        selected_step = selected['step']
        selected_manifest, selected_data = checkpoint_snapshot(run, selected['relative_path'], inputs, input_sha)
        verify_checkpoint_measurement(selected_manifest, selected['validation_nll'])
        if (selected_manifest['step'] != selected_step or
                any(selected_manifest['files'][name] != candidate['adapter_files'][name]
                    for name in ADAPTER_FILES)):
            raise ValueError('Captured selected checkpoint differs from the verified candidate')
        files.update(selected_data)
        for name, expected in candidate['adapter_files'].items():
            data = capture(run, f'selected/{name}')
            if sha_bytes(data) != expected:
                raise ValueError('Selected adapter changed during capture')
            files[f'run/selected/{name}'] = data
        files[f'run/{CANDIDATE_MANIFEST}'] = candidate_bytes
        included_steps = {latest_step, selected_step}
        # A bounded stop can select an off-schedule checkpoint. Preserve earlier
        # measured points for the experiment's predeclared selection policy.
        # Legacy finalized archives intentionally retained only latest/selected;
        # absent nonwinning points are optional, but present evidence must verify.
        for measurement in report['validation_history']:
            step = measurement['step']
            if step == 0:
                continue
            relative = f'checkpoints/step-{step:06d}'
            checkpoint_dir = run / relative
            if not checkpoint_dir.exists() and not checkpoint_dir.is_symlink():
                if step in (latest_step, selected_step):
                    raise ValueError('Required candidate checkpoint disappeared during capture')
                continue
            checkpoint, data = checkpoint_snapshot(run, relative, inputs, input_sha)
            verify_checkpoint_measurement(checkpoint, measurement['nll'])
            if ((step == latest_step and canonical(checkpoint) != canonical(latest)) or
                    (step == selected_step and canonical(checkpoint) != canonical(selected_manifest))):
                raise ValueError('Candidate checkpoint changed during capture; retry packaging')
            files.update(data)
            included_steps.add(step)
        checkpoint_steps = sorted(included_steps)
        state = 'verified_candidate'
    elif report.get('status') in ('completed', 'bounded_stop'):
        raise ValueError('Candidate finalization is incomplete; retry after the manifest is saved')
    elif report.get('status') not in ('training', 'failed'):
        raise ValueError('Unsupported unfinished training status')
    else:
        provisional, calibration_data, calibration_steps = provisional_best_snapshot(
            run, report, inputs, input_sha, latest_step, latest,
        )
        files.update(calibration_data)
        checkpoint_steps = sorted({latest_step, *calibration_steps})
        if provisional is not None:
            provisional_best_step = provisional['step']
            provisional_best_nll = provisional['validation_nll']

    # Runtime code comes from the actual input snapshots, so restoring later
    # does not silently substitute a newer trainer or converter.
    files['source/training/__init__.py'] = b''
    for name in ('torch_distill.py', 'distillation_data.py', 'native_read_tools.json'):
        files[f'source/training/{name}'] = files[f'run/inputs/{name}']
    files['source/requirements.txt'] = _requirements(inputs)
    from . import download_base
    downloader = (identity['repository'], identity['revision']) == (download_base.REPOSITORY, download_base.REVISION)
    if downloader:
        files['source/training/download_base.py'] = unlinked_path(Path(download_base.__file__)).read_bytes()
    files['RESTORE.md'] = _restore_text(
        state, latest_step, report['completed_steps'], selected_step, downloader, provisional_best_step,
    )
    artifact = with_fingerprint({
        'format': 'nuni-torch-checkpoint-package-v1', 'created_at': datetime.now(timezone.utc).isoformat(),
        'state': state, 'evaluation_status': 'not_evaluated', 'production_activated': False,
        'base_model': identity, 'base_weights_included': False,
        'contract_fingerprint': inputs['contract_fingerprint'],
        'saved_checkpoint_step': latest_step, 'report_snapshot_step': report['completed_steps'],
        'report_status_snapshot': report['status'], 'selected_checkpoint_step': selected_step,
        'provisional_best_checkpoint_step': provisional_best_step,
        'provisional_best_validation_nll': provisional_best_nll,
        'included_checkpoint_steps': checkpoint_steps, 'optimizer_rng_storage': 'optimizer.pt',
        'weights_after_saved_checkpoint_included': False,
        'files': {safe_member(name): {'sha256': sha_bytes(data), 'bytes': len(data)}
                  for name, data in sorted(files.items())},
    })
    manifest_bytes = (json.dumps(artifact, ensure_ascii=False, sort_keys=True, indent=2) + '\n').encode()
    files['artifact_manifest.json'] = manifest_bytes

    output.parent.mkdir(parents=True, exist_ok=True)
    unlinked_path(output.parent)
    handle, temporary_name = tempfile.mkstemp(prefix='.nuni-checkpoint-', suffix='.zip', dir=output.parent)
    os.close(handle)
    temporary = Path(temporary_name)
    try:
        with zipfile.ZipFile(temporary, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=1) as archive:
            for name, data in sorted(files.items()):
                info = zipfile.ZipInfo(safe_member(name), date_time=(2020, 1, 1, 0, 0, 0))
                info.compress_type = zipfile.ZIP_DEFLATED
                info.external_attr = 0o100600 << 16
                archive.writestr(info, data)
        # A hard link publishes the complete archive atomically and cannot
        # replace an existing file or link that appeared since the first check.
        os.link(temporary, output)
    finally:
        temporary.unlink(missing_ok=True)
    return {'output': str(output), 'sha256': hashlib.sha256(output.read_bytes()).hexdigest(),
            'bytes': output.stat().st_size, 'manifest_sha256': sha_bytes(manifest_bytes),
            'state': state, 'saved_checkpoint_step': latest_step,
            'report_snapshot_step': report['completed_steps'], 'selected_checkpoint_step': selected_step,
            'provisional_best_checkpoint_step': provisional_best_step,
            'provisional_best_validation_nll': provisional_best_nll,
            'included_checkpoint_steps': checkpoint_steps, 'members': len(files),
            'base_weights_included': False, 'evaluated': False, 'production_activated': False}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run-dir', type=Path, required=True)
    parser.add_argument('--model', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    try:
        result = package_run(args.run_dir, args.model, args.output)
    except (OSError, ValueError, TypeError, KeyError) as exc:
        parser.exit(2, f'Checkpoint package rejected: {exc}\n')
    print(json.dumps(result, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
