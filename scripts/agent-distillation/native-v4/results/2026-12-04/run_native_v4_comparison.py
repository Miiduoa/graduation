"""Execute one frozen comparison within the original, shared experiment budget."""
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time

ROOT = Path('/workspace/scratch/6f9009143bb2/native-v4-training')
REPO = Path('/workspace/scratch/6f9009143bb2/graduation-native-v4')
PYTHON = '/workspace/scratch/7e1da1849b51/training-recovery/torch-venv/bin/python'
FROZEN_COMMIT = '57c0b0f66f40a0ed74a3ebbd05c8c8deac31108f'


def write_new(path, value):
    with path.open('x') as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)
        stream.write('\n')
        stream.flush()
        os.fsync(stream.fileno())


def main():
    if len(sys.argv) != 3:
        raise ValueError('Expected freeze path and its independently recorded SHA-256')
    freeze_file = Path(sys.argv[1])
    expected_sha = sys.argv[2]
    raw = freeze_file.read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected_sha:
        raise ValueError('Comparison freeze changed')
    freeze = json.loads(raw)
    if Path(freeze['outputDirectory']).exists():
        raise FileExistsError('A frozen evaluation attempt already exists; no restart')
    lock = (ROOT / 'active.lock').open('a')
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    budget = json.loads((ROOT / 'compute-budget.json').read_text())
    if budget['sourceCommit'] != FROZEN_COMMIT:
        raise ValueError('Unexpected experiment budget source')
    available = min(budget['maxGenerationSeconds'], budget['deadlineEpoch'] - time.time())
    if available < 60:
        raise ValueError('Insufficient remaining generation budget')
    command = [PYTHON, '-B', str(REPO / 'scripts/agent-distillation/native-v4/evaluate_comparison.py'),
               '--evaluate', '--freeze-file', str(freeze_file), '--expected-freeze-sha256', expected_sha]
    flags = {'PYTHONDONTWRITEBYTECODE': '1', 'HF_HUB_OFFLINE': '1',
             'TRANSFORMERS_OFFLINE': '1', 'MALLOC_ARENA_MAX': '2',
             'MALLOC_TRIM_THRESHOLD_': '131072', 'TOKENIZERS_PARALLELISM': 'false'}
    env = os.environ.copy()
    env.update(flags)
    start = time.time()
    with (ROOT / 'comparison.log').open('x') as log:
        child = subprocess.Popen(command, cwd=REPO / 'backend/ai-server', env=env,
                                 stdout=log, stderr=subprocess.STDOUT)
        launch = {'startedEpoch': start,
                  'startedAt': datetime.datetime.fromtimestamp(start, datetime.timezone.utc).isoformat(),
                  'pid': child.pid, 'command': command, 'environmentOverrides': flags,
                  'sourceCommit': FROZEN_COMMIT, 'freezeSha256': expected_sha,
                  'availableWallSeconds': available, 'outputDirectory': freeze['outputDirectory']}
        write_new(ROOT / 'comparison-launch.json', launch)
        print(json.dumps({'event': 'comparison-launched', 'pid': child.pid,
                          'availableWallSeconds': available, 'freezeSha256': expected_sha}), flush=True)
        terminated = False
        try:
            code = child.wait(timeout=max(1, available - 30))
        except subprocess.TimeoutExpired:
            terminated = True
            child.terminate()
            try:
                code = child.wait(timeout=max(1, available - (time.time() - start)))
            except subprocess.TimeoutExpired:
                child.kill()
                code = child.wait()
    record = {**launch, 'returncode': code, 'wallSeconds': time.time() - start,
              'budgetTerminationRequested': terminated, 'finishedEpoch': time.time()}
    write_new(ROOT / 'comparison-execution.json', record)
    print(json.dumps({'event': 'comparison-exited', 'returncode': code,
                      'wallSeconds': record['wallSeconds'], 'budgetTerminationRequested': terminated}), flush=True)
    return code


if __name__ == '__main__':
    raise SystemExit(main())
