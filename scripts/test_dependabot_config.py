"""Standalone config regression: python -m unittest discover -s scripts -p test_dependabot_config.py (PyYAML required)."""
from fnmatch import fnmatchcase
from pathlib import Path
import unittest

import yaml


ROOT = Path(__file__).resolve().parents[1]
CONFIG = yaml.safe_load((ROOT / '.github/dependabot.yml').read_text(encoding='utf-8'))
ROOT_NPM = next(entry for entry in CONFIG['updates']
                if entry['package-ecosystem'] == 'npm' and entry['directory'] == '/')


def version_group(name, level):
    for group_name, group in ROOT_NPM['groups'].items():
        if group.get('applies-to', 'version-updates') != 'version-updates':
            continue
        if level not in group.get('update-types', ['major', 'minor', 'patch']):
            continue
        if any(fnmatchcase(name, p) for p in group.get('exclude-patterns', [])):
            continue
        if any(fnmatchcase(name, p) for p in group.get('patterns', [])):
            return group_name
    return None


class DependabotConfigTest(unittest.TestCase):
    def test_sdk_coupled_updates_do_not_escape_group(self):
        # Previously generated separate or incompatible version PRs.
        names = ['expo', 'expo-auth-session', 'expo-av', 'expo-crypto',
                 'expo-document-picker', 'expo-mail-composer', 'expo-notifications',
                 '@react-native-async-storage/async-storage', 'react', 'react-dom',
                 'react-native', 'react-native-web', 'jest-expo', '@expo/metro-runtime',
                 '@react-native-firebase/app', '@react-native-community/netinfo',
                 '@react-navigation/native', '@types/react', '@types/react-dom',
                 'react-test-renderer', '@testing-library/react-native', 'llama.rn',
                 'metro', 'metro-config', 'jest', '@types/jest']
        for name in names:
            for level in ('major', 'minor', 'patch'):
                with self.subTest(name=name, level=level):
                    self.assertEqual(version_group(name, level), 'native-sdk')

    def test_unrelated_updates_keep_existing_behavior(self):
        for name in ('next', 'firebase-admin', '@supabase/supabase-js', 'tar', 'typescript'):
            with self.subTest(name=name):
                self.assertIsNone(version_group(name, 'major'))
                self.assertEqual(version_group(name, 'minor'), 'pnpm-patch-minor')
                self.assertEqual(version_group(name, 'patch'), 'pnpm-patch-minor')

    def test_group_does_not_filter_security_updates(self):
        self.assertEqual(ROOT_NPM['groups']['native-sdk']['applies-to'], 'version-updates')
        self.assertNotIn('ignore', ROOT_NPM)
        self.assertNotIn('allow', ROOT_NPM)
        self.assertEqual(ROOT_NPM['open-pull-requests-limit'], 8)


if __name__ == '__main__':
    unittest.main()
