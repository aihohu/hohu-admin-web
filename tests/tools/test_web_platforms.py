"""Regression tests for the unpublished PR image build."""

import hashlib
import json
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/web-platforms.yml"
REVISION = "a" * 40


class PlatformWorkflowTests(unittest.TestCase):
    def test_only_pull_requests_no_publishing(self):
        self.assertTrue(WORKFLOW.is_file(), "Missing PR platform check")
        workflow = WORKFLOW.read_text("utf-8")
        self.assertIn(
            "on:\n  pull_request:\n    branches: [main, 'release/*']", workflow
        )
        self.assertIn("permissions:\n  contents: read", workflow)
        self.assertIn("ref: ${{ github.sha }}", workflow)
        self.assertIn("persist-credentials: false", workflow)
        self.assertNotRegex(
            workflow,
            r"(?m)^\s*(?:pull_request_target|push|workflow_dispatch|environment|"
            r"continue-on-error|if):|secrets[.\[]|: write|docker/login|--push|"
            r"docker (?:login|push)|type=registry|upload-artifact",
        )
        for step in (
            "docker/setup-qemu-action",
            "docker/setup-buildx-action",
            "docker buildx build",
            "--platform linux/amd64,linux/arm64",
            "--no-cache",
            "--pull",
            "type=local,dest=$RUNNER_TEMP/web-rootfs",
            "python3 -B -m tools.ops.check_web_platforms",
        ):
            self.assertIn(step, workflow)

    def test_build_uses_reviewed_recipe_and_selected_application(self):
        workflow = WORKFLOW.read_text("utf-8")
        self.assertEqual(workflow.count("actions/checkout@"), 2)
        self.assertEqual(workflow.count("persist-credentials: false"), 2)
        self.assertNotRegex(workflow, r"[a-f0-9]{40}|WEB_SOURCE_SHA=\$GITHUB_SHA")
        stages = [
            "ref: ${{ github.sha }}",
            "id: selection",
            'test "$(git rev-parse HEAD)" = "$GITHUB_SHA"',
            'python3 -B -m tools.ops.release_recovery pr-source --github-output "$GITHUB_OUTPUT"',
            "ref: ${{ steps.selection.outputs.source_sha }}",
            "path: .local/release-source",
            "SOURCE_SHA: ${{ steps.selection.outputs.source_sha }}",
            'test "$(git -C .local/release-source rev-parse HEAD)" = "$SOURCE_SHA"',
            "docker buildx build",
            '--file "$GITHUB_WORKSPACE/Dockerfile"',
            '--build-arg "WEB_SOURCE_SHA=$SOURCE_SHA"',
            '--output "type=local,dest=$RUNNER_TEMP/web-rootfs" .local/release-source',
            'python3 -B -m tools.ops.check_web_platforms "$RUNNER_TEMP/web-rootfs" "$SOURCE_SHA"',
        ]
        position = 0
        for stage in stages:
            with self.subTest(stage=stage):
                self.assertIn(stage, workflow[position:])
                position = workflow.index(stage, position) + len(stage)


class PlatformFilesTests(unittest.TestCase):
    def setUp(self):
        from tools.ops.check_web_platforms import verify

        self.verify = verify
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        version = json.loads((ROOT / "package.json").read_text("utf-8"))["version"]
        self.manifest = dict(
            protocol="field-management/2",
            version=version,
            sourceCommit=REVISION,
            files={},
        )
        for platform, machine in [("linux_amd64", 62), ("linux_arm64", 183)]:
            folder = self.root / platform
            for path in ("bin/busybox", "usr/sbin/nginx"):
                binary = folder / path
                binary.parent.mkdir(parents=True, exist_ok=True)
                binary.write_bytes(
                    b"\x7fELF\x02\x01" + bytes(12) + machine.to_bytes(2, "little")
                )
            self.site = folder / "usr/share/nginx/html"
            for path in (
                "index.html",
                "assets/app.js",
                "favicon.ico",
                "licenses/LICENSE",
                "licenses/NOTICE",
                "licenses/THIRD_PARTY_NOTICES.md",
            ):
                content = path.encode()
                (self.site / path).parent.mkdir(parents=True, exist_ok=True)
                (self.site / path).write_bytes(content)
                self.manifest["files"][path] = hashlib.sha256(content).hexdigest()
            self.write_manifest(self.site)

    def write_manifest(self, site):
        (site / "policy-preparation.json").write_text(
            json.dumps(self.manifest), "utf-8"
        )

    def test_verified_pair(self):
        self.verify(self.root, REVISION)

    def test_duplicate_amd64_or_incorrect_binary_is_rejected(self):
        for name in ("bin/busybox", "usr/sbin/nginx"):
            target = self.root / "linux_arm64" / name
            original = target.read_bytes()
            target.write_bytes((self.root / "linux_amd64" / name).read_bytes())
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.verify(self.root, REVISION)
            target.write_bytes(original)

    def test_missing_platform_is_rejected(self):
        (self.root / "linux_arm64").rename(self.root / "linux_arm")
        with self.assertRaises(ValueError):
            self.verify(self.root, REVISION)

    def test_bad_identity_or_protocol_on_both_platforms(self):
        for field, value in (
            ("version", "0.1.6"),
            ("sourceCommit", "b" * 40),
            ("protocol", "old"),
        ):
            original = self.manifest[field]
            self.manifest[field] = value
            for site in self.root.glob("*/usr/share/nginx/html"):
                self.write_manifest(site)
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.verify(self.root, REVISION)
            self.manifest[field] = original

    def test_tampered_or_independently_rebuilt_asset_is_rejected(self):
        (self.site / "assets/app.js").write_bytes(b"different")
        with self.assertRaises(ValueError):
            self.verify(self.root, REVISION)
        self.manifest["files"]["assets/app.js"] = hashlib.sha256(
            b"different"
        ).hexdigest()
        self.write_manifest(self.site)
        with self.assertRaises(ValueError):
            self.verify(self.root, REVISION)

    def test_unregistered_files_outside_assets_are_rejected(self):
        for name in ("policy-prepare.html", "licenses/extra.txt"):
            path = self.site / name
            path.write_bytes(b"unregistered")
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.verify(self.root, REVISION)
            path.unlink()

    def test_registered_asset_must_be_supported_by_backend(self):
        for site in self.root.glob("*/usr/share/nginx/html"):
            (site / "assets/extra.txt").write_bytes(b"unsupported")
            self.manifest["files"]["assets/extra.txt"] = hashlib.sha256(
                b"unsupported"
            ).hexdigest()
            self.write_manifest(site)
        with self.assertRaises(ValueError):
            self.verify(self.root, REVISION)

    def test_outside_path_is_rejected_on_both_platforms(self):
        for site in self.root.glob("*/usr/share/nginx/html"):
            (site.parent / "outside").write_bytes(b"outside")
            self.manifest["files"]["../outside"] = hashlib.sha256(
                b"outside"
            ).hexdigest()
            self.write_manifest(site)
        with self.assertRaises(ValueError):
            self.verify(self.root, REVISION)

    def test_missing_notice_is_rejected_on_both_platforms(self):
        del self.manifest["files"]["licenses/NOTICE"]
        for site in self.root.glob("*/usr/share/nginx/html"):
            self.write_manifest(site)
        with self.assertRaises(ValueError):
            self.verify(self.root, REVISION)
