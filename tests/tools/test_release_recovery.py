"""A failed first build cannot be treated as successful delivery."""

import copy
import json
import os
import sys
import tempfile
import unittest
from contextlib import chdir, redirect_stderr
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from tools.ops import release_build as build
from tools.ops import release_recovery as recovery
from tools.ops import release_registry as registry

ROOT = Path(__file__).resolve().parents[2]
REPO = "aihohu/hohu-admin-web"
MIRROR = "registry.cn-beijing.aliyuncs.com/hohu/hohu-admin-web"
TAG = "v3.8.14"
SOURCE, CONTROLLER, OBJECT = ("a" * 40, "b" * 40, "c" * 40)
PLAN = dict(
    repository=REPO,
    tag=TAG,
    tag_object=OBJECT,
    source_sha=SOURCE,
    tag_run_id="37",
    failed_job_id="49",
    delivery_run_number=19,
    dockerfile_sha256=registry.digest(b"recipe"),
)
PROOF = dict(channel="first-delivery", controller_sha=CONTROLLER, plan=PLAN)


class PullRequestSourceTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(chdir(root))
        self.enterContext(patch.dict(os.environ, {"GITHUB_SHA": CONTROLLER}))
        self.output = root / "output"
        self.enterContext(
            patch.object(
                sys, "argv", ["recovery", "pr-source", "--github-output", str(self.output)]
            )
        )
        self.plan = root / recovery.PLAN
        self.plan.parent.mkdir()
        (root / "package.json").write_text(json.dumps({"version": TAG[1:]}))
        (root / "Dockerfile").write_bytes(b"recipe")

    def test_removing_plan_restores_current_checkout(self):
        self.plan.write_text(json.dumps(PLAN))
        recovery.main()
        self.assertEqual(self.output.read_text(), f"source_sha={SOURCE}\n")
        self.plan.unlink()
        self.output.unlink()
        recovery.main()
        self.assertEqual(self.output.read_text(), f"source_sha={CONTROLLER}\n")

    def test_invalid_plan_cannot_fall_back_to_checkout(self):
        for changed in ({"tag": "v9.9.9"}, {"dockerfile_sha256": registry.digest(b"changed")}):
            with self.subTest(changed=changed), redirect_stderr(StringIO()):
                self.plan.write_text(json.dumps({**PLAN, **changed}))
                with self.assertRaises(SystemExit):
                    recovery.main()
                self.assertFalse(self.output.exists())


def record(**changes):
    args = dict(
        repository=REPO,
        sha=SOURCE,
        tag=TAG,
        run_id="123",
        target=MIRROR,
        provenance=PROOF,
    )
    args.update(changes)
    return build.identity(**args)


class FirstDeliveryTests(unittest.TestCase):
    def test_identity_keeps_two_runs_and_commits_separate(self):
        expected = record()
        self.assertEqual(expected["schema_version"], 3)
        self.assertEqual(expected["source_sha"], SOURCE)
        self.assertEqual(build.controller_commit(expected), CONTROLLER)
        self.assertEqual(expected["provenance"]["plan"]["tag_run_id"], "37")
        self.assertEqual(expected["run_id"], "123")
        self.assertEqual(
            len(
                build.preflight(
                    expected, exclusive_writer="true", probe=lambda *_: None
                )["targets"]
            ),
            2,
        )
        for host in (MIRROR, expected["source_image"]):
            with self.assertRaises(ValueError):
                build.preflight(
                    expected,
                    exclusive_writer="true",
                    probe=lambda image, _: "present" if image == host else None,
                )
        with self.assertRaises(ValueError):
            build.guard("release", "2")

    def test_identity_is_closed(self):
        for change in (
            dict(repository="aihohu/hohu-admin"),
            dict(tag="v3.8.15"),
            dict(target=None),
            dict(target=MIRROR.replace("beijing", "shanghai")),
            dict(target=MIRROR.replace("/hohu/", "/other/")),
            dict(sha=CONTROLLER),
            dict(run_id="37"),
            dict(provenance={**PROOF, "controller_sha": SOURCE}),
            *[
                dict(provenance={**PROOF, "plan": {**PLAN, **extra}})
                for extra in (
                    dict(other=""),
                    dict(repository="fake"),
                    dict(tag_object="x"),
                    dict(tag_run_id="0"),
                    dict(failed_job_id=""),
                    dict(delivery_run_number=True),
                    dict(dockerfile_sha256="wrong"),
                )
            ],
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                record(**change)

    def test_reviewed_files_and_dispatch(self):
        from tools.ops import release_recovery as recovery

        raw = json.dumps(PLAN).encode()
        recovery.verify_files(PLAN, raw, b"recipe")
        for bad, recipe in (
            (b"{}", b"recipe"),
            (raw, b"modified"),
            (raw.replace(b"{", b'{"tag":"bad",', 1), b"recipe"),
        ):
            with self.assertRaises(ValueError):
                recovery.verify_files(PLAN, bad, recipe)
        env = dict(
            RELEASE_MODE="release",
            RELEASE_TAG=TAG,
            GITHUB_REPOSITORY=REPO,
            GITHUB_SHA=CONTROLLER,
            GITHUB_RUN_ID="123",
            GITHUB_RUN_NUMBER="19",
            GITHUB_RUN_ATTEMPT="1",
            GITHUB_REF="refs/heads/main",
            GITHUB_EVENT_NAME="workflow_dispatch",
            DEFAULT_BRANCH="main",
            RELEASE_CHANNEL="first-delivery",
            ACR_MIRROR_ENABLED="true",
            ACR_REGISTRY=MIRROR.split("/")[0],
            ACR_REPOSITORY=MIRROR.split("/", 1)[1],
            RELEASE_EXCLUSIVE_WRITER_CONFIRMED="true",
        )
        self.assertEqual(recovery.select(PLAN, env), PROOF)
        for key, value in dict(
            RELEASE_MODE="test",
            RELEASE_CHANNEL="default",
            RELEASE_TAG="v3.8.13",
            GITHUB_RUN_ID="37",
            GITHUB_RUN_ATTEMPT="2",
            GITHUB_RUN_NUMBER="20",
            DEFAULT_BRANCH="dev",
            GITHUB_REF="refs/heads/dev",
            RELEASE_SOURCE_SHA=SOURCE,
            RELEASE_PEER_SHA=SOURCE,
            ACR_MIRROR_ENABLED="false",
            ACR_REGISTRY="registry.cn-shanghai.aliyuncs.com",
            ACR_REPOSITORY="other/hohu-admin-web",
            RELEASE_EXCLUSIVE_WRITER_CONFIRMED="",
            GITHUB_EVENT_NAME="pull_request",
        ).items():
            with self.subTest(key=key), self.assertRaises(ValueError):
                recovery.select(PLAN, {**env, key: value})

    def test_release_wiring(self):
        y = (ROOT / ".github/workflows/release.yml").read_text()
        self.assertIn("first-delivery", y)
        self.assertIn("tools.ops.release_recovery", y)
        self.assertIn("RELEASE_CHANNEL: " + chr(36) + "{{ inputs.channel }}", y)
        self.assertIn("actions: read", y)
        self.assertIn(
            "source_sha: " + chr(36) + "{{ needs.prepare.outputs.source_sha }}", y
        )
        self.assertIn("tools.ops.release_build preflight", y)
        self.assertIn("tools.ops.release_build guard", y)
        for job in ("acr", "github-release"):
            body = y.split(f"\n  {job}:\n", 1)[1]
            self.assertIn(
                "tools.ops.release_build check-identity",
                body.split("ACR_PASSWORD:", 1)[0],
            )
        self.assertIn(
            "actions: read",
            (ROOT / ".github/workflows/release-preflight.yml").read_text(),
        )

    def original(self):

        run = dict(
            id=37,
            run_number=15,
            run_attempt=1,
            path=".github/workflows/release.yml",
            repository={"full_name": REPO},
            event="workflow_dispatch",
            head_branch="main",
            head_sha=SOURCE,
            status="completed",
            conclusion="cancelled",
        )
        jobs = [
            dict(
                id=idx + 46,
                run_id=37,
                name=name,
                status="completed",
                conclusion=result,
                head_sha=SOURCE,
                run_attempt=1,
            )
            for idx, (name, result) in enumerate(
                [
                    ("Validate web release request", "success"),
                    ("Verify release source / Check and build frontend", "success"),
                    ("Create release tag after frontend verification", "success"),
                    (build.BUILD_JOB, "cancelled"),
                    ("Sync and anonymously verify ACR image", "skipped"),
                    ("Publish GitHub Release after image delivery", "skipped"),
                ]
            )
        ]
        jobs[3]["steps"] = [
            dict(name=name, conclusion=result, status="completed")
            for name, result in [
                ("Build and push Docker image", "cancelled"),
                ("Freeze the original build digest and platform evidence", "skipped"),
                ("Save the unique original build record", "skipped"),
            ]
        ]
        ref = "git/ref/tags/" + TAG
        tag = "git/tags/" + OBJECT
        original = "actions/runs/37"
        inv = original + "/attempts/1/jobs?per_page=100"
        art = original + "/artifacts?per_page=100"
        facts = {
            ref: dict(object=dict(type="tag", sha=OBJECT)),
            tag: dict(
                tag=TAG,
                sha=OBJECT,
                object=dict(type="commit", sha=SOURCE),
                message=f"Release {TAG}\n\nGitHub Actions run: https://github.com/{REPO}/actions/runs/37\n",
            ),
            original: run,
            inv: dict(total_count=6, jobs=jobs),
            art: dict(total_count=0, artifacts=[]),
        }
        return facts

    def test_original_tag_and_workflow_inventory(self):
        from tools.ops import release_recovery as recovery

        facts = self.original()
        ref, tag, original, inv, art = facts
        recovery.verify_origin(PLAN, facts.__getitem__)
        for mutate in (
            lambda d: d[ref]["object"].update(sha=SOURCE),
            lambda d: d[tag].update(message="another run"),
            lambda d: d[tag]["object"].update(sha=CONTROLLER),
            lambda d: d[original].update(run_attempt=2),
            lambda d: d[original].update(status="in_progress"),
            lambda d: d[original].update(conclusion="success"),
            lambda d: d[original].update(head_sha=CONTROLLER),
            lambda d: d[inv].update(total_count=10),
            lambda d: d[inv]["jobs"][1].update(conclusion="failure"),
            lambda d: d[inv]["jobs"][3].update(id=99),
            lambda d: d[inv]["jobs"][3].update(run_id=123),
            lambda d: d[inv]["jobs"][3].update(conclusion="success"),
            lambda d: d[inv]["jobs"][3]["steps"][1].update(conclusion="success"),
            lambda d: d[inv]["jobs"][4].update(conclusion="success"),
            lambda d: d[art].update(
                total_count=1, artifacts=[dict(name="component-build-37-1")]
            ),
        ):
            bad = copy.deepcopy(facts)
            mutate(bad)
            with self.assertRaises(ValueError):
                recovery.verify_origin(PLAN, bad.__getitem__)

    def test_frozen_build_can_resume_without_changing_the_tag(self):
        from tests.tools import test_release_build as fixtures

        sample = fixtures.BuildEvidenceTests()
        self.addCleanup(sample.doCleanups)
        sample.setUp()
        expected = record()
        frozen = build.freeze_build(
            expected,
            sample.digest,
            build.preflight(expected, exclusive_writer="true", probe=lambda *_: None),
            inspect=sample.inspect,
        )
        raw = build.canonical(frozen)
        api = fixtures.GitHubFixture(expected, raw)
        api.run.update(head_sha=CONTROLLER, run_number=19, head_branch="main")
        api.job.update(head_sha=CONTROLLER, run_id=123, run_attempt=1)
        api.artifact["workflow_run"]["head_sha"] = CONTROLLER
        original = self.original()
        fallback = api.request

        def request(method, path, *args, **kwargs):
            if path in original:
                self.assertEqual(method, "GET")
                return original[path]
            self.assertFalse(path.startswith("git/"))
            return fallback(method, path, *args, **kwargs)

        api.request = request
        sample.record_path.write_bytes(raw)
        self.assertEqual(build.restore(api, expected), (raw, frozen))
        api.fail = "upload_ack"
        with self.assertRaises(ValueError):
            build.publish(
                api, expected, sample.record_path, sample.evidence_path, "notes"
            )
        api.fail = None
        self.assertEqual(build.restore(api, expected), (raw, frozen))
        for _ in range(2):
            build.publish(
                api, expected, sample.record_path, sample.evidence_path, "notes"
            )
        self.assertEqual(
            api.uploads, ["component-build.json", "component-delivery.json"]
        )
        self.assertEqual(sample.record_path.read_bytes(), raw)
        self.assertEqual(sum(c[:2] == ("POST", "releases") for c in api.calls), 1)
        self.assertEqual(api.upload_ids, [42, 42])
        for obj, key, bad in (
            (api.job, "run_id", 37),
            (api.job, "run_attempt", 2),
            (api.run, "run_number", 20),
            (api.run, "head_sha", SOURCE),
            (api.artifact, "expired", True),
        ):
            with self.subTest(field=key):
                was = obj[key]
                obj[key] = bad
                with self.assertRaises(ValueError):
                    build.restore(api, expected)
                obj[key] = was
        original["git/ref/tags/" + TAG]["object"]["sha"] = CONTROLLER
        with self.assertRaises(ValueError):
            build.restore(api, expected)
        with self.assertRaises(ValueError):
            build.publish(
                api, expected, sample.record_path, sample.evidence_path, "notes"
            )

    def test_pending_checks_reject_drafts_and_wrong_main(self):
        from tools.ops import release_recovery as recovery

        facts = self.original()
        facts.update({"commits/main": {"sha": CONTROLLER}, "releases?per_page=100": []})
        recovery.pending(PLAN, facts.__getitem__, CONTROLLER)
        with self.assertRaises(ValueError):
            recovery.pending(PLAN, facts.__getitem__, SOURCE)
        facts["releases?per_page=100"] = [{"tag_name": TAG, "draft": True}]
        with self.assertRaises(ValueError):
            recovery.pending(PLAN, facts.__getitem__, CONTROLLER)

    def test_operational_preflight_uses_the_component_version(self):
        y = (ROOT / ".github/workflows/release-preflight.yml").read_text()
        self.assertNotRegex(y, r"RELEASE_TAG: v\d+\.\d+\.\d+")
        self.assertIn("CHECK_FIRST_DELIVERY", y)

    def test_docker_preflight_receives_verified_source_while_selection_refuses_user_sha(
        self,
    ):
        import os
        import tempfile
        from unittest.mock import patch
        from tools.ops import release_recovery as recovery

        facts = self.original()
        facts.update({"commits/main": {"sha": CONTROLLER}, "releases?per_page=100": []})

        def read(method, path):
            self.assertEqual(method, "GET")
            return facts[path]

        env = dict(
            RELEASE_MODE="release",
            RELEASE_CHANNEL="first-delivery",
            RELEASE_TAG=TAG,
            GITHUB_REPOSITORY=REPO,
            GITHUB_SHA=CONTROLLER,
            GITHUB_RUN_ID="123",
            GITHUB_RUN_NUMBER="19",
            GITHUB_RUN_ATTEMPT="1",
            GITHUB_REF="refs/heads/main",
            GITHUB_EVENT_NAME="workflow_dispatch",
            DEFAULT_BRANCH="main",
            ACR_MIRROR_ENABLED="true",
            ACR_REGISTRY=MIRROR.split("/")[0],
            ACR_REPOSITORY=MIRROR.split("/", 1)[1],
            RELEASE_EXCLUSIVE_WRITER_CONFIRMED="true",
            GH_TOKEN="test-only",
            RELEASE_SOURCE_SHA=SOURCE,
            RELEASE_PROVENANCE=json.dumps(PROOF),
        )
        with (
            tempfile.TemporaryDirectory() as home,
            patch.dict(os.environ, env, clear=True),
            patch.object(recovery, "local_plan", return_value=PLAN),
            patch("tools.ops.release_tag.GitHub.request", side_effect=read) as api,
            patch("tools.ops.release_registry.probe_digest", return_value=None),
        ):
            with self.assertRaises(ValueError):
                recovery.select(PLAN, env)
            output = Path(home) / "proof.json"
            real = build.preflight

            def probe(expected, exclusive_writer):
                return real(
                    expected, exclusive_writer=exclusive_writer, probe=lambda *_: None
                )

            with (
                patch(
                    "sys.argv",
                    [
                        "tools.ops.release_build",
                        "preflight",
                        "--preflight",
                        str(output),
                    ],
                ),
                patch.object(build, "preflight", side_effect=probe),
            ):
                build.main()
            self.assertEqual(json.loads(output.read_bytes())["identity"], record())
            self.assertTrue(api.called)
            for key, value in (
                ("ACR_REGISTRY", "registry.cn-shanghai.aliyuncs.com"),
                ("ACR_REPOSITORY", "other/hohu-admin-web"),
            ):
                for attempt in ("1", "2"):
                    with (
                        self.subTest(key=key, attempt=attempt),
                        patch.dict(
                            os.environ, {key: value, "GITHUB_RUN_ATTEMPT": attempt}
                        ),
                        self.assertRaises(ValueError),
                    ):
                        build.environment_identity()
            with (
                patch.dict(os.environ, {"RELEASE_SOURCE_SHA": "e" * 40}),
                self.assertRaises(ValueError),
            ):
                build.environment_identity()
            with (
                patch.dict(os.environ, {"GITHUB_RUN_NUMBER": "20"}),
                self.assertRaises(ValueError),
            ):
                build.environment_identity()

    def test_protected_preflight_with_reviewed_plan(self):
        import os
        from unittest.mock import patch
        from tools.ops import release_preflight as preflight
        from tools.ops import release_recovery as recovery

        expected = build.identity(REPO, CONTROLLER, TAG, "318", MIRROR)
        facts = self.original()
        last = {"status": "completed", "run_number": 18}
        facts.update(
            {
                "commits/main": {"sha": CONTROLLER},
                "releases?per_page=100": [],
                "actions/workflows/release.yml/runs?per_page=1": {
                    "workflow_runs": [last]
                },
            }
        )

        def read(work, *command):
            if command[0] == "git":
                return CONTROLLER.encode()
            self.assertEqual(command[:4], ("gh", "api", "--method", "GET"))
            return json.dumps(
                facts[command[-1].removeprefix("repos/" + REPO + "/")]
            ).encode()

        with (
            patch.dict(os.environ, {"CHECK_FIRST_DELIVERY": "true"}),
            patch.object(recovery, "local_plan", return_value=PLAN),
            patch.object(preflight, "run", side_effect=read),
            patch("pathlib.Path.exists", return_value=True),
        ):
            preflight.check_source(ROOT, expected)
            last["run_number"] = 19
            with self.assertRaises(ValueError):
                preflight.check_source(ROOT, expected)
