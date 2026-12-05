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
PLAN = REPO / 'scripts/agent-distillation/native-v4/training-plan.json'
PLAN_SHA = '70e0eafdec0bcd4bbe873fcf9ea5259e9103b1cb0cf3a5829f3f26ca0ec774e6'
FROZEN_COMMIT = '57c0b0f66f40a0ed74a3ebbd05c8c8deac31108f'

def write_new(path, value):
    with path.open('x') as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)
        stream.write('\n')
        stream.flush()
        os.fsync(stream.fileno())

def main():
    segment = int(sys.argv[1])
    if segment not in (1, 2):
        raise ValueError('Expected segment 1 or 2')
    ROOT.mkdir(exist_ok=True)
    (ROOT / 'runs').mkdir(exist_ok=True)
    lock = (ROOT / 'active.lock').open('a')
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    raw = PLAN.read_bytes()
    if hashlib.sha256(raw).hexdigest() != PLAN_SHA:
        raise ValueError('Frozen training plan changed')
    plan = json.loads(raw)
    run = ROOT / 'runs' / f'native-v4-r{segment}'
    if run.exists():
        raise FileExistsError(run)
    budget_file = ROOT / 'compute-budget.json'
    if segment == 1:
        started = time.time()
        budget = {'startedEpoch': started, 'deadlineEpoch': started + 3600,
                  'maxTotalSeconds': 3600, 'maxFittingSeconds': 2400,
                  'maxGenerationSeconds': 1100, 'sourceCommit': FROZEN_COMMIT,
                  'trainingPlanSha256': PLAN_SHA}
        write_new(budget_file, budget)
    else:
        budget = json.loads(budget_file.read_text())
    used_fit = 0
    for i in range(1, segment):
        previous = json.loads((ROOT / f'r{i}-execution.json').read_text())
        report = json.loads((ROOT / 'runs' / f'native-v4-r{i}' / 'training_report.json').read_text())
        if previous['returncode'] != 0 or report['status'] != 'completed' or report['completed_steps'] != i * 100:
            raise ValueError('Previous segment did not finish its fixed checkpoint')
        used_fit += previous['wallSeconds']
    available = min(budget['deadlineEpoch'] - time.time(), budget['maxFittingSeconds'] - used_fit)
    if available < 300:
        raise ValueError('Insufficient remaining fitting budget')
    command = plan['commonFitCommand'] + ['--output', str(run)]
    if segment == 2:
        command += ['--resume', str(ROOT / 'runs/native-v4-r1/checkpoints/step-000100')]
    flags = {'PYTHONDONTWRITEBYTECODE': '1', 'HF_HUB_OFFLINE': '1',
             'TRANSFORMERS_OFFLINE': '1', 'MALLOC_ARENA_MAX': '2',
             'MALLOC_TRIM_THRESHOLD_': '131072', 'TOKENIZERS_PARALLELISM': 'false'}
    env = os.environ.copy()
    env.update(flags)
    start = time.time()
    with (ROOT / f'r{segment}.log').open('x') as log:
        child = subprocess.Popen(command, cwd=REPO / 'backend/ai-server', env=env,
                                 stdout=log, stderr=subprocess.STDOUT)
        launch = {'startedEpoch': start, 'startedAt': datetime.datetime.fromtimestamp(start, datetime.timezone.utc).isoformat(),
                  'pid': child.pid, 'segment': segment, 'command': command, 'environmentOverrides': flags,
                  'output': str(run), 'sourceCommit': FROZEN_COMMIT, 'availableWallSeconds': available}
        write_new(ROOT / f'r{segment}-launch.json', launch)
        print(json.dumps({'event': 'fitting-launched', 'segment': segment, 'pid': child.pid,
                          'availableWallSeconds': available, 'output': str(run)}), flush=True)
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
    write_new(ROOT / f'r{segment}-execution.json', record)
    print(json.dumps({'event': 'fitting-exited', 'segment': segment, 'returncode': code,
                      'wallSeconds': record['wallSeconds'], 'budgetTerminationRequested': terminated}), flush=True)
    return code

if __name__ == '__main__':
    raise SystemExit(main())
