"""Run with python3 __tests__/deploy-env.test.py; no real credentials or SSH."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
RELEASE_IMAGE = 'openstock:' + 'a' * 40 + '-123-1'


class DeploymentEnvironment(unittest.TestCase):
    def settings(self):
        return {
            'APP_MONGODB_USERNAME': 'fixture-user',
            'APP_MONGODB_PASSWORD': 'fixture-$password@/?',
            'APP_BETTER_AUTH_SECRET': 'fixture-auth',
            'APP_BETTER_AUTH_URL': 'https://example.test',
            'APP_FMP_API_KEY': 'fixture-$key"with\\special\ncharacters',
            'APP_FMP_API_BASE_URL': 'https://financialmodelingprep.com/stable',
            'DEPLOY_SSH_KEY': 'fixture-ssh-private-key-must-not-appear',
        }

    def render(self, settings):
        env = {key: value for key, value in os.environ.items() if not key.startswith('APP_')}
        env.update(settings)
        return subprocess.run(['python3', str(ROOT / 'scripts/render-deploy-env.py')], env=env, text=True, capture_output=True)

    def test_special_characters_and_no_deployment_credentials(self):
        settings = self.settings()
        result = self.render(settings)
        self.assertEqual(result.returncode, 0, result.stderr)
        parsed = {key: json.loads(value).replace('$$', '$') for key, value in (line.split('=', 1) for line in result.stdout.splitlines())}
        self.assertEqual(parsed['FMP_API_KEY'], settings['APP_FMP_API_KEY'])
        self.assertEqual(parsed['FMP_API_BASE_URL'], settings['APP_FMP_API_BASE_URL'])
        self.assertNotIn('fixture-ssh-private-key', result.stdout)
        self.assertNotIn('MONGODB_PASSWORD', parsed)
        self.assertIn('fixture-%24password%40%2F%3F', parsed['MONGODB_URI'])

    def test_only_old_or_unsupported_keys_fail_before_ssh(self):
        for alias in ['FINNHUB_API_KEY', 'FINNHUB_API_KEYS', 'NEXT_PUBLIC_FINNHUB_API_KEY', 'FMP_API_KEYS', 'NEXT_PUBLIC_FMP_API_KEY']:
            settings = self.settings()
            del settings['APP_FMP_API_KEY']
            settings['APP_' + alias] = 'not-supported'
            result = self.render(settings)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('FMP_API_KEY', result.stderr)
            self.assertEqual(result.stdout, '')
        workflow = (ROOT / '.github/workflows/docker-image.yml').read_text()
        self.assertLess(workflow.index('python3 scripts/render-deploy-env.py'), workflow.index('ssh "${ssh_options[@]}"'))
        self.assertIn('APP_FMP_API_KEY: ${{ secrets.FMP_API_KEY }}', workflow)
        self.assertIn('APP_FMP_API_BASE_URL: ${{ vars.FMP_API_BASE_URL }}', workflow)
        self.assertNotIn('APP_DEPLOY_SSH_KEY', workflow)

    def test_compose_parses_the_generated_environment_exactly(self):
        compose = os.environ.get('COMPOSE_TEST_BINARY')
        if not compose:
            self.skipTest('Set COMPOSE_TEST_BINARY to a standalone Docker Compose executable')
        settings = self.settings()
        rendered = self.render(settings)
        self.assertEqual(rendered.returncode, 0, rendered.stderr)
        with tempfile.TemporaryDirectory() as directory:
            env_file = Path(directory) / '.env'
            fd = os.open(env_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, 'w') as out:
                out.write(rendered.stdout)
            shutil.copy(ROOT / 'docker-compose.yml', Path(directory) / 'docker-compose.yml')
            compose_args = [compose, '--project-directory', directory, '--env-file', str(env_file), 'config']
            compose_env = {key: value for key, value in os.environ.items() if key != 'OPENSTOCK_IMAGE'}
            result = subprocess.run([*compose_args, '--format', 'json'], env=compose_env, text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            config = json.loads(result.stdout)['services']['openstock']
            # config escapes dollars for safe re-serialization; --environment exposes decoded values.
            self.assertEqual(config['environment']['FMP_API_KEY'], settings['APP_FMP_API_KEY'].replace('$', '$$'))
            environment = subprocess.run([*compose_args, '--environment'], env=compose_env, text=True, capture_output=True)
            self.assertEqual(environment.returncode, 0)
            self.assertIn('\nFMP_API_KEY=' + settings['APP_FMP_API_KEY'] + '\n', '\n' + environment.stdout)
            self.assertEqual(set(config['build']['args']), {'NEXT_PUBLIC_OPENSTOCK_DATA_MODE'})
            self.assertFalse(config.get('image'))
            self.assertEqual(env_file.stat().st_mode & 0o777, 0o600)
            hosts = config['extra_hosts']
            if isinstance(hosts, dict):
                self.assertEqual(hosts['host.docker.internal'], 'host-gateway')
            else:
                self.assertIn('host.docker.internal=host-gateway', hosts)

            rendered = self.render({**settings, 'APP_OPENSTOCK_IMAGE': RELEASE_IMAGE})
            self.assertEqual(rendered.returncode, 0, rendered.stderr)
            env_file.write_text(rendered.stdout)
            result = subprocess.run([*compose_args, '--images', 'openstock'], env=compose_env, text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout.strip(), RELEASE_IMAGE)
        self.assertIn('.env*', (ROOT / '.dockerignore').read_text())
        self.assertNotIn('ARG FMP_API_KEY', (ROOT / 'Dockerfile').read_text())
        workflow = (ROOT / '.github/workflows/docker-image.yml').read_text()
        self.assertIn('umask 077; cat >', workflow)
        self.assertIn('APP_OPENSTOCK_IMAGE: openstock:${{ github.sha }}-${{ github.run_id }}-${{ github.run_attempt }}', workflow)
        self.assertIn('docker buildx build --platform "$target_platform" --load --tag "$APP_OPENSTOCK_IMAGE"', workflow)
        self.assertLess(workflow.index('docker image save'), workflow.index("bash '$release_path/scripts/deploy-compose.sh'"))
        self.assertIn("'docker image load'", workflow)

    def test_deploy_uses_the_local_image_before_replacing_the_service(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            scripts = root / 'release' / 'scripts'
            scripts.mkdir(parents=True)
            script = scripts / 'deploy-compose.sh'
            shutil.copy(ROOT / 'scripts/deploy-compose.sh', script)
            (scripts.parent / '.env').write_text(f'OPENSTOCK_IMAGE="{RELEASE_IMAGE}"\n')
            docker = root / 'docker'
            docker.write_text(
                '#!/usr/bin/env python3\n'
                'import json, os, sys\n'
                'assert "OPENSTOCK_IMAGE" not in os.environ\n'
                'args = sys.argv[1:]\n'
                'if args[0] == "compose":\n'
                '    args = args[args.index("-f") + 2:]\n'
                'with open(os.environ["DOCKER_LOG"], "a") as log:\n'
                '    log.write(json.dumps(args) + "\\n")\n'
                'if args == ["config", "--images", "openstock"]:\n'
                '    print(os.environ["FIXTURE_RELEASE_IMAGE"])\n'
                'elif args[:2] == ["image", "inspect"]:\n'
                '    sys.exit(int(os.environ["IMAGE_MISSING"]))\n'
                'elif args[:1] not in (["up"], ["exec"], ["ps"]):\n'
                '    sys.exit(2)\n'
            )
            docker.chmod(0o700)
            deploy_path = root / 'deploy'
            deploy_path.mkdir()
            last_success = deploy_path / 'last-successful-release'
            log = root / 'docker-log'
            expected_check = [
                ['config', '--images', 'openstock'],
                ['image', 'inspect', '--format', '{{.Id}}', RELEASE_IMAGE],
            ]
            for missing in (True, False):
                with self.subTest(missing=missing):
                    log.write_text('')
                    last_success.write_text('previous-release\n')
                    env = {
                        **os.environ,
                        'PATH': f'{root}{os.pathsep}{os.environ["PATH"]}',
                        'DOCKER_LOG': str(log),
                        'FIXTURE_RELEASE_IMAGE': RELEASE_IMAGE,
                        'IMAGE_MISSING': str(int(missing)),
                        'OPENSTOCK_IMAGE': 'openstock:stale-shell-tag',
                    }
                    result = subprocess.run(['bash', str(script), str(deploy_path)], env=env, text=True, capture_output=True)
                    calls = [json.loads(line) for line in log.read_text().splitlines()]
                    self.assertEqual(calls[:2], expected_check)
                    if missing:
                        self.assertNotEqual(result.returncode, 0)
                        self.assertIn('not loaded', result.stderr)
                        self.assertEqual(calls, expected_check)
                        self.assertEqual(last_success.read_text(), 'previous-release\n')
                    else:
                        self.assertEqual(result.returncode, 0, result.stderr)
                        self.assertEqual(calls[2], ['up', '--detach', '--no-build', '--pull', 'never', 'openstock'])
                        self.assertEqual(last_success.read_text(), f'{scripts.parent}\n')


if __name__ == '__main__':
    unittest.main()
