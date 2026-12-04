"""Archive recovery and rejection contracts; opaque fixtures never load torch."""
import json
from pathlib import Path
import shutil
import tempfile
import unittest
import zipfile

from training.package_torch import package_run, safe_member
from training.torch_distill import (
    ADAPTER_FILES, CANDIDATE_MANIFEST, INPUT_MANIFEST, atomic_json, canonical,
    identify_base, sha_bytes, sha_file, verify_candidate, verify_fingerprint,
    verify_input_manifest, verify_resume, with_fingerprint,
)


class CheckpointPackageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.base = self.root / 'base'
        self.base.mkdir()
        files = {}
        for name in ('config.json', 'tokenizer.json', 'tokenizer_config.json', 'model.safetensors'):
            payload = (name + ' synthetic fixture').encode()
            (self.base / name).write_bytes(payload)
            files[name] = {'sha256': sha_bytes(payload), 'bytes': len(payload)}
        atomic_json(self.base / 'download_manifest.json', {
            'repository': 'fixture/base', 'revision': 'a' * 40, 'files': files,
        })
        self.identity = identify_base(self.base, 'fixture/base', 'a' * 40)
        self.run = self.root / 'run'
        (self.run / 'inputs').mkdir(parents=True)
        files = {}
        for name in ('train.jsonl', 'valid.jsonl', 'dataset_manifest.json',
                     'torch_distill.py', 'distillation_data.py', 'native_read_tools.json'):
            path = self.run / 'inputs' / name
            path.write_text('synthetic fixture: ' + name)
            files['inputs/' + name] = {'sha256': sha_file(path), 'bytes': path.stat().st_size}
        self.config = {'seed': 17, 'dtype': 'bfloat16'}
        self.versions = {name: '1.0.0' for name in (
            'torch', 'transformers', 'peft', 'tokenizers', 'safetensors',
            'numpy', 'huggingface-hub', 'accelerate',
        )}
        contract = {'base_model': self.identity, 'files': files,
                    'training_config': self.config, 'versions': self.versions}
        self.contract = sha_bytes(canonical(contract))
        atomic_json(self.run / INPUT_MANIFEST, with_fingerprint({
            'format': 'nuni-torch-training-input-v1', **contract,
            'contract_fingerprint': self.contract,
        }))
        self.checkpoint(100, 0.8)
        self.report = {
            'format': 'nuni-torch-training-report-v1', 'status': 'training',
            'contract_fingerprint': self.contract, 'training_config': self.config,
            'versions': self.versions, 'completed_steps': 175,
            'steps_before_run': 0, 'steps_this_run': 175,
            'validation_history': [
                {'step': 0, 'nll': 2.0, 'kind': 'starting_model'},
                {'step': 100, 'nll': 0.8, 'kind': 'trained_checkpoint'},
            ],
            'heldout_read': False, 'production_activated': False,
        }
        atomic_json(self.run / 'training_report.json', self.report)
        self.output = self.root / 'archive.zip'

    def checkpoint(self, step, nll):
        path = self.run / 'checkpoints' / f'step-{step:06d}'
        path.mkdir(parents=True)
        for name in (*ADAPTER_FILES, 'optimizer.pt'):
            (path / name).write_text(f'opaque synthetic fixture {step}: {name}')
        atomic_json(path / 'checkpoint_manifest.json', with_fingerprint({
            'format': 'nuni-torch-checkpoint-v1', 'contract_fingerprint': self.contract,
            'input_manifest_sha256': sha_file(self.run / INPUT_MANIFEST),
            'step': step, 'validation_nll': nll,
            'progress': {'input_tokens_seen': step, 'target_tokens_seen': step,
                         'train_row_indices_seen': list(range(step))},
            'files': {name: sha_file(path / name) for name in (*ADAPTER_FILES, 'optimizer.pt')},
        }))
        return path

    def complete_candidate(self):
        self.checkpoint(200, 1.0)
        selected = self.run / 'checkpoints/step-000100'
        (self.run / 'selected').mkdir()
        for name in ADAPTER_FILES:
            (self.run / 'selected' / name).write_bytes((selected / name).read_bytes())
        self.report.update({
            'status': 'completed', 'steps_before_run': 0, 'steps_this_run': 200,
            'versions': self.versions,
            'completed_steps': 200, 'initial_adapter_sha256': 'a' * 64,
            'final_adapter_sha256': 'b' * 64, 'initial_noop_max_error': 0.0,
            'base_checkpoint_unchanged': True, 'selection_uses_heldout': False,
            'selected_step': 100, 'selected_validation_nll': 0.8,
            'validation_history': [
                {'step': 0, 'nll': 2.0, 'kind': 'starting_model'},
                {'step': 100, 'nll': 0.8, 'kind': 'trained_checkpoint'},
                {'step': 200, 'nll': 1.0, 'kind': 'trained_checkpoint'},
            ],
        })
        atomic_json(self.run / 'training_report.json', self.report)
        atomic_json(self.run / CANDIDATE_MANIFEST, with_fingerprint({
            'format': 'nuni-torch-candidate-v1',
            'inputs_manifest_sha256': sha_file(self.run / INPUT_MANIFEST),
            'contract_fingerprint': self.contract, 'base_model': self.identity,
            'selected_checkpoint': {'step': 100, 'validation_nll': 0.8,
                                    'relative_path': 'checkpoints/step-000100'},
            'adapter_files': {name: sha_file(selected / name) for name in ADAPTER_FILES},
            'report_sha256': sha_file(self.run / 'training_report.json'),
            'evaluation_status': 'awaiting_evaluation', 'production_activated': False,
        }))

    def extend_candidate(self, step, nll, *, select=False, status='completed'):
        checkpoint = self.checkpoint(step, nll)
        self.report.update(status=status, completed_steps=step, steps_this_run=step)
        self.report['validation_history'].append(
            {'step': step, 'nll': nll, 'kind': 'trained_checkpoint'},
        )
        candidate = json.loads((self.run / CANDIDATE_MANIFEST).read_text())
        candidate.pop('fingerprint')
        if select:
            self.report.update(selected_step=step, selected_validation_nll=nll)
            candidate['selected_checkpoint'] = {
                'step': step, 'validation_nll': nll,
                'relative_path': f'checkpoints/step-{step:06d}',
            }
            for name in ADAPTER_FILES:
                (self.run / 'selected' / name).write_bytes((checkpoint / name).read_bytes())
            candidate['adapter_files'] = {name: sha_file(checkpoint / name) for name in ADAPTER_FILES}
        atomic_json(self.run / 'training_report.json', self.report)
        candidate['report_sha256'] = sha_file(self.run / 'training_report.json')
        atomic_json(self.run / CANDIDATE_MANIFEST, with_fingerprint(candidate))

    def inspect_archive(self):
        with zipfile.ZipFile(self.output) as archive:
            members = archive.namelist()
            self.assertEqual(len(members), len(set(members)))
            artifact = json.loads(archive.read('artifact_manifest.json'))
            verify_fingerprint(artifact)
            self.assertEqual(set(members), {*artifact['files'], 'artifact_manifest.json'})
            for name, expected in artifact['files'].items():
                self.assertEqual(safe_member(name), name)
                payload = archive.read(name)
                self.assertEqual(sha_bytes(payload), expected['sha256'])
                self.assertEqual(len(payload), expected['bytes'])
                self.assertEqual(archive.getinfo(name).external_attr >> 16, 0o100600)
            restored = self.root / 'restored'
            archive.extractall(restored)
        return artifact, restored / 'run'

    def test_live_snapshot_preserves_saved_weights_not_later_report_progress(self):
        pending = self.run / 'checkpoints/step-000200.temporary'
        pending.mkdir()
        (pending / 'adapter_model.safetensors').write_text('unfinished')
        (self.run / 'unrelated-secret.txt').write_text('never collect arbitrary files')
        result = package_run(self.run, self.base, self.output)
        artifact, restored = self.inspect_archive()
        self.assertEqual(result['saved_checkpoint_step'], 100)
        self.assertEqual(result['report_snapshot_step'], 175)
        self.assertEqual(artifact['state'], 'checkpoint_snapshot')
        self.assertFalse(result['evaluated'])
        self.assertEqual(artifact['evaluation_status'], 'not_evaluated')
        self.assertFalse(artifact['base_weights_included'])
        self.assertFalse(any('unrelated-secret' in name or 'temporary' in name or
                             name.endswith('/model.safetensors') for name in artifact['files']))
        self.assertFalse((restored / CANDIDATE_MANIFEST).exists())
        inputs = verify_input_manifest(restored)
        saved = verify_resume(restored / 'checkpoints/step-000100', inputs['contract_fingerprint'])
        self.assertEqual(saved['step'], 100)
        self.assertEqual((restored / 'training_report.json').read_bytes(),
                         (self.run / 'training_report.json').read_bytes())

    def test_unfinished_snapshots_preserve_latest_and_earlier_provisional_best(self):
        self.checkpoint(200, 1.0)
        self.report.update(completed_steps=225, steps_this_run=225)
        self.report['validation_history'].append(
            {'step': 200, 'nll': 1.0, 'kind': 'trained_checkpoint'},
        )
        for status in ('training', 'failed'):
            with self.subTest(status=status):
                self.report['status'] = status
                atomic_json(self.run / 'training_report.json', self.report)
                output = self.root / f'{status}.zip'
                result = package_run(self.run, self.base, output)
                with zipfile.ZipFile(output) as archive:
                    artifact = json.loads(archive.read('artifact_manifest.json'))
                    verify_fingerprint(artifact)
                    self.assertEqual(artifact['included_checkpoint_steps'], [100, 200])
                    self.assertEqual(result['saved_checkpoint_step'], 200)
                    self.assertEqual(result['provisional_best_checkpoint_step'], 100)
                    self.assertEqual(result['provisional_best_validation_nll'], 0.8)
                    self.assertEqual(artifact['state'], 'checkpoint_snapshot')
                    self.assertIsNone(artifact['selected_checkpoint_step'])
                    self.assertEqual(artifact['evaluation_status'], 'not_evaluated')
                    self.assertNotIn('run/candidate_manifest.json', archive.namelist())
                    self.assertFalse(any('/selected/' in name for name in archive.namelist()))
                    for step in (100, 200):
                        for name in (*ADAPTER_FILES, 'optimizer.pt', 'checkpoint_manifest.json'):
                            source = self.run / f'checkpoints/step-{step:06d}' / name
                            self.assertEqual(archive.read(f'run/checkpoints/step-{step:06d}/{name}'),
                                             source.read_bytes())

    def test_resumed_starting_checkpoint_is_eligible_as_provisional_best(self):
        self.checkpoint(200, 1.0)
        self.report.update(completed_steps=225, steps_before_run=100, steps_this_run=125,
                           validation_history=[
                               {'step': 100, 'nll': 0.8, 'kind': 'starting_model'},
                               {'step': 200, 'nll': 1.0, 'kind': 'trained_checkpoint'},
                           ])
        atomic_json(self.run / 'training_report.json', self.report)
        result = package_run(self.run, self.base, self.output)
        self.assertEqual(result['provisional_best_checkpoint_step'], 100)
        self.assertEqual(result['included_checkpoint_steps'], [100, 200])

    def test_unfinished_archive_round_trip_preserves_every_calibration_checkpoint(self):
        self.checkpoint(200, 0.9)
        self.checkpoint(300, 1.0)
        self.report.update(completed_steps=325, steps_this_run=325)
        self.report['validation_history'].extend([
            {'step': 200, 'nll': 0.9, 'kind': 'trained_checkpoint'},
            {'step': 300, 'nll': 1.0, 'kind': 'trained_checkpoint'},
        ])
        atomic_json(self.run / 'training_report.json', self.report)
        first = package_run(self.run, self.base, self.output)
        original_artifact, restored = self.inspect_archive()
        second_output = self.root / 'repacked.zip'
        second = package_run(restored, self.base, second_output)
        for result in (first, second):
            self.assertEqual(result['included_checkpoint_steps'], [100, 200, 300])
            self.assertEqual(result['saved_checkpoint_step'], 300)
            self.assertEqual(result['provisional_best_checkpoint_step'], 100)
            self.assertIsNone(result['selected_checkpoint_step'])
        with zipfile.ZipFile(second_output) as archive:
            artifact = json.loads(archive.read('artifact_manifest.json'))
            verify_fingerprint(artifact)
            self.assertEqual(artifact['files'], original_artifact['files'])
            for step in (100, 200, 300):
                prefix = f'run/checkpoints/step-{step:06d}/'
                for name in (*ADAPTER_FILES, 'optimizer.pt', 'checkpoint_manifest.json'):
                    self.assertEqual(archive.read(prefix + name),
                                     (self.run / f'checkpoints/step-{step:06d}' / name).read_bytes())

    def test_durable_checkpoint_nll_rejects_non_numeric_values_before_comparison(self):
        self.report['validation_history'][1]['nll'] = 1.0
        atomic_json(self.run / 'training_report.json', self.report)
        path = self.run / 'checkpoints/step-000100/checkpoint_manifest.json'
        original = json.loads(path.read_text())
        original.pop('fingerprint')
        for invalid in (True, False, None, '1.0', -1.0):
            with self.subTest(nll=invalid):
                atomic_json(path, with_fingerprint({**original, 'validation_nll': invalid}))
                with self.assertRaisesRegex(ValueError, 'invalid validation NLL'):
                    package_run(self.run, self.base, self.output)
                self.assertFalse(self.output.exists())

    def test_validation_record_without_saved_checkpoint_does_not_select_older_weights(self):
        self.report.update(completed_steps=200, steps_this_run=200, status='failed')
        self.report['validation_history'].append(
            {'step': 200, 'nll': 0.5, 'kind': 'trained_checkpoint'},
        )
        atomic_json(self.run / 'training_report.json', self.report)
        original = (self.run / 'checkpoints/step-000100/optimizer.pt').read_bytes()
        with self.assertRaisesRegex(ValueError, 'not durably available'):
            package_run(self.run, self.base, self.output)
        self.assertFalse(self.output.exists())
        self.assertEqual((self.run / 'checkpoints/step-000100/optimizer.pt').read_bytes(), original)

    def test_checkpoint_before_first_validation_has_no_provisional_best(self):
        shutil.rmtree(self.run / 'checkpoints/step-000100')
        self.checkpoint(50, None)
        self.report.update(completed_steps=75, steps_this_run=75,
                           validation_history=[{'step': 0, 'nll': 2.0, 'kind': 'starting_model'}])
        atomic_json(self.run / 'training_report.json', self.report)
        result = package_run(self.run, self.base, self.output)
        self.assertEqual(result['included_checkpoint_steps'], [50])
        self.assertIsNone(result['provisional_best_checkpoint_step'])
        self.assertIsNone(result['provisional_best_validation_nll'])

    def test_unfinished_validation_mismatches_and_report_races_reject_before_publish(self):
        self.checkpoint(200, 1.0)
        self.report.update(completed_steps=225, steps_this_run=225)
        self.report['validation_history'].append(
            {'step': 200, 'nll': 1.0, 'kind': 'trained_checkpoint'},
        )
        original = json.dumps(self.report)
        cases = {
            'best_nll_differs': lambda report: report['validation_history'][1].update(nll=0.7),
            'nonbest_nll_differs': lambda report: report['validation_history'][2].update(nll=0.9),
            'boolean_nll': lambda report: report['validation_history'][1].update(nll=True),
            'missing_history': lambda report: report.pop('validation_history'),
            'duplicate_measurement': lambda report: report['validation_history'].append(
                dict(report['validation_history'][-1])),
            'missing_latest_measurement': lambda report: report['validation_history'].pop(),
            'checkpoint_ahead_of_report': lambda report: report.update(
                completed_steps=175, steps_this_run=175),
            'progress_disagrees': lambda report: report.update(steps_this_run=224),
        }
        for name, mutate in cases.items():
            with self.subTest(name=name):
                report = json.loads(original)
                mutate(report)
                atomic_json(self.run / 'training_report.json', report)
                with self.assertRaises(ValueError):
                    package_run(self.run, self.base, self.output)
                self.assertFalse(self.output.exists())

    def test_missing_or_corrupt_earlier_best_never_falls_back_to_latest(self):
        self.checkpoint(200, 1.0)
        self.report.update(completed_steps=225, steps_this_run=225)
        self.report['validation_history'].append(
            {'step': 200, 'nll': 1.0, 'kind': 'trained_checkpoint'},
        )
        atomic_json(self.run / 'training_report.json', self.report)
        best = self.run / 'checkpoints/step-000100'
        for name in ('optimizer.pt', 'adapter_model.safetensors', 'checkpoint_manifest.json'):
            for delete in (False, True):
                with self.subTest(name=name, delete=delete):
                    source = best / name
                    original = source.read_bytes()
                    if delete:
                        source.unlink()
                    else:
                        source.write_bytes(b'corrupted earlier checkpoint')
                    try:
                        with self.assertRaises((ValueError, OSError)):
                            package_run(self.run, self.base, self.output)
                        self.assertFalse(self.output.exists())
                    finally:
                        source.write_bytes(original)

    def test_candidate_restores_latest_and_selected_with_both_optimizers(self):
        self.complete_candidate()
        package_run(self.run, self.base, self.output)
        artifact, restored = self.inspect_archive()
        self.assertEqual(artifact['state'], 'verified_candidate')
        self.assertEqual(artifact['included_checkpoint_steps'], [100, 200])
        self.assertEqual(artifact['saved_checkpoint_step'], 200)
        self.assertEqual(artifact['selected_checkpoint_step'], 100)
        for step in (100, 200):
            folder = restored / 'checkpoints' / f'step-{step:06d}'
            self.assertTrue((folder / 'optimizer.pt').is_file())
            self.assertEqual(verify_resume(folder, self.contract)['step'], step)
        self.assertEqual(verify_candidate(restored, self.base)['manifest']['selected_checkpoint']['step'], 100)

    def test_bounded_candidate_preserves_available_calibration_points_without_reselecting(self):
        self.complete_candidate()
        self.extend_candidate(260, 0.7, select=True, status='bounded_stop')
        result = package_run(self.run, self.base, self.output)
        artifact, restored = self.inspect_archive()
        self.assertEqual(result['included_checkpoint_steps'], [100, 200, 260])
        self.assertEqual(artifact['saved_checkpoint_step'], 260)
        self.assertEqual(artifact['selected_checkpoint_step'], 260)
        self.assertIsNone(artifact['provisional_best_checkpoint_step'])
        self.assertEqual(verify_candidate(restored, self.base)['manifest']['selected_checkpoint']['step'], 260)
        for filename in ('training_report.json', CANDIDATE_MANIFEST):
            self.assertEqual((restored / filename).read_bytes(), (self.run / filename).read_bytes())
        for step in (100, 200, 260):
            self.assertEqual(verify_resume(restored / f'checkpoints/step-{step:06d}', self.contract)['step'], step)

    def test_legacy_candidate_may_omit_nonwinning_calibration_checkpoint(self):
        self.complete_candidate()
        self.extend_candidate(300, 1.1)
        shutil.rmtree(self.run / 'checkpoints/step-000200')
        result = package_run(self.run, self.base, self.output)
        artifact, restored = self.inspect_archive()
        self.assertEqual(result['included_checkpoint_steps'], [100, 300])
        self.assertEqual(artifact['state'], 'verified_candidate')
        self.assertEqual(artifact['selected_checkpoint_step'], 100)
        self.assertEqual(artifact['saved_checkpoint_step'], 300)
        self.assertEqual(verify_candidate(restored, self.base)['manifest']['selected_checkpoint']['step'], 100)
        self.assertEqual((restored / 'training_report.json').read_bytes(),
                         (self.run / 'training_report.json').read_bytes())

    def test_available_nonwinning_candidate_checkpoint_must_verify(self):
        self.complete_candidate()
        self.extend_candidate(300, 1.1)
        folder = self.run / 'checkpoints/step-000200'
        path = folder / 'checkpoint_manifest.json'
        original_bytes = path.read_bytes()
        manifest = json.loads(original_bytes)
        manifest.pop('fingerprint')
        for nll in (True, 0.9):
            with self.subTest(nll=nll):
                atomic_json(path, with_fingerprint({**manifest, 'validation_nll': nll}))
                with self.assertRaises(ValueError):
                    package_run(self.run, self.base, self.output)
                self.assertFalse(self.output.exists())
                path.write_bytes(original_bytes)
        (folder / 'optimizer.pt').write_bytes(b'corrupted nonwinning optimizer')
        with self.assertRaises(ValueError):
            package_run(self.run, self.base, self.output)
        self.assertFalse(self.output.exists())

    def test_candidate_selected_and_latest_checkpoints_remain_required(self):
        self.complete_candidate()
        self.extend_candidate(300, 1.1)
        for step in (100, 300):
            with self.subTest(step=step):
                folder = self.run / f'checkpoints/step-{step:06d}'
                moved = self.root / 'omitted-required-checkpoint'
                folder.rename(moved)
                try:
                    with self.assertRaises((ValueError, OSError)):
                        package_run(self.run, self.base, self.output)
                    self.assertFalse(self.output.exists())
                finally:
                    moved.rename(folder)

    def test_missing_optimizer_or_corrupt_checkpoint_and_inputs_reject_before_publish(self):
        for relative, delete in (
            ('checkpoints/step-000100/optimizer.pt', True),
            ('checkpoints/step-000100/adapter_model.safetensors', False),
            ('inputs/train.jsonl', False),
        ):
            with self.subTest(relative=relative):
                path = self.run / relative
                original = path.read_bytes()
                if delete:
                    path.unlink()
                else:
                    path.write_bytes(b'corrupted')
                try:
                    with self.assertRaises((OSError, ValueError)):
                        package_run(self.run, self.base, self.output)
                    self.assertFalse(self.output.exists())
                finally:
                    path.write_bytes(original)

    def test_existing_output_and_symlinked_input_are_rejected(self):
        self.output.write_bytes(b'keep original archive')
        with self.assertRaises(FileExistsError):
            package_run(self.run, self.base, self.output)
        self.assertEqual(self.output.read_bytes(), b'keep original archive')
        self.output.unlink()
        source = self.run / 'inputs/train.jsonl'
        external = self.root / 'external.jsonl'
        external.write_bytes(source.read_bytes())
        source.unlink()
        source.symlink_to(external)
        with self.assertRaises(ValueError):
            package_run(self.run, self.base, self.output)
        self.assertFalse(self.output.exists())
        for path in ('../outside', '/absolute', 'run//file', 'run/./file', 'run\\file'):
            with self.subTest(path=path), self.assertRaises(ValueError):
                safe_member(path)


if __name__ == '__main__':
    unittest.main()
