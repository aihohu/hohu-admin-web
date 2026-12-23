"""Exercise release failure gates and retry behavior without publishing anything."""

import json
import re
import unittest
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = (ROOT / ".github/workflows/release.yml").read_text(encoding="utf-8")


def job(name):
    return re.search(rf"^  {name}:\n(.*?)(?=^  [\w-]+:|\Z)", WORKFLOW, re.M | re.S)[1]


def enabled(
    name,
    *,
    event="workflow_dispatch",
    repository="aihohu/hohu-admin-web",
    ref="refs/heads/main",
    mode="release",
    prepare="success",
    tag="success",
    ci="success",
    docker="success",
    acr="success",
    mirror="true",
    cancelled=False,
):
    expression = re.search(r"^    if: >-\n(.*?)(?=^    \w)", job(name), re.M | re.S)[1]
    expression = expression.strip().removeprefix("${{").removesuffix("}}").strip()
    # These jobs must handle skipped ancestors explicitly, rather than implicitly
    # gaining Actions' success() condition and losing the manual/mirror-off paths.
    if not re.search(r"\b(?:always|cancelled|success|failure)\(\)", expression):
        raise AssertionError("Missing explicit Actions status check")
    expression = (
        " ".join(expression.split()).replace("&&", " and ").replace("||", " or ")
    )
    expression = re.sub(r"!(?!=)", "not ", expression)
    ns = SimpleNamespace
    context = {
        "github": ns(
            repository=repository,
            event_name=event,
            ref=ref,
            event=ns(repository=ns(default_branch="main")),
        ),
        "needs": ns(
            prepare=ns(result=prepare, outputs=ns(mode=mode)),
            tag=ns(result=tag),
            ci=ns(result=ci),
            docker=ns(result=docker),
            acr=ns(result=acr),
        ),
        "vars": ns(ACR_MIRROR_ENABLED=mirror),
        "cancelled": lambda: cancelled,
        "always": lambda: True,
        "format": lambda pattern, value: pattern.format(value),
    }
    return bool(eval(expression, {"__builtins__": {}}, context))


class ReleaseWorkflowTests(unittest.TestCase):
    def test_web_compiles_once_on_builder_and_ships_target_nginx(self):
        dockerfile = (ROOT / "Dockerfile").read_text(encoding="utf-8")
        stages = re.findall(r"^FROM (.+)$", dockerfile, re.M)
        self.assertEqual(len(stages), 2)
        self.assertRegex(
            stages[0], r"^--platform=\$BUILDPLATFORM node:[\d.]+-alpine AS builder$"
        )
        self.assertRegex(stages[1], r"^nginx:[\d.]+-alpine$")
        builder, runtime = dockerfile.split("FROM nginx:", 1)
        self.assertNotRegex(builder, r"\bTARGET(?:ARCH|PLATFORM|OS|VARIANT)\b")
        self.assertEqual(dockerfile.count("pnpm build"), 1)
        self.assertIn('RUN WEB_SOURCE_SHA="$WEB_SOURCE_SHA" pnpm build', builder)
        self.assertEqual(
            re.findall(r"^COPY --from=builder (.+)$", runtime, re.M),
            ["/app/dist /usr/share/nginx/html"],
        )
        self.assertIn("USER nginx", runtime)
        self.assertIn("platforms: linux/amd64,linux/arm64", job("docker"))

    def test_runtime_checks_base_architecture_before_export(self):
        dockerfile = (ROOT / "Dockerfile").read_text(encoding="utf-8")
        runtime = dockerfile.split("FROM nginx:", 1)[1]
        self.assertIn("ARG TARGETARCH", runtime)
        self.assertIn("apk --print-arch", runtime)
        self.assertIn("amd64:x86_64", runtime)
        self.assertIn("arm64:aarch64", runtime)
        self.assertIn("exit 1", runtime)
        self.assertIn("pull: true", job("docker"))

    def test_release_branch_ci_cannot_publish_even_with_successful_checks(self):
        for event in ("push", "pull_request", "workflow_call", "workflow_dispatch"):
            for mode in ("test", "release"):
                with self.subTest(event=event, mode=mode):
                    self.assertFalse(
                        enabled(
                            "docker",
                            event=event,
                            mode=mode,
                            ref="refs/heads/release/0.1.6",
                        )
                    )
        for event in ("push", "pull_request", "workflow_call", "pull_request_target"):
            docker_status = "success" if enabled("docker", event=event) else "skipped"
            for name in ("docker", "acr", "github-release"):
                with self.subTest(event=event, job=name):
                    self.assertFalse(enabled(name, event=event, docker=docker_status))
        self.assertIn("SELECTED_REF: ${{ github.ref }}", job("prepare"))
        self.assertIn(
            "DEFAULT_BRANCH: ${{ github.event.repository.default_branch }}",
            job("prepare"),
        )
        self.assertIn(
            'if [[ "$SELECTED_REF" != "refs/heads/$DEFAULT_BRANCH" ]]', job("prepare")
        )
        for name in ("tag", "docker", "acr"):
            self.assertIn("environment: docker", job(name))
        self.assertNotIn("secrets:", job("ci"))

    def test_web_release_gates_publication_on_frontend_ci(self):
        self.assertNotIn("\n  release:", WORKFLOW)
        self.assertNotIn("\n  push:", WORKFLOW)
        self.assertIn("default: test", WORKFLOW)
        self.assertIn("needs: prepare", job("ci"))
        self.assertIn("uses: ./.github/workflows/ci.yml", job("ci"))
        self.assertIn("needs: [prepare, ci]", job("tag"))
        self.assertIn("needs: [prepare, ci, tag]", job("docker"))
        self.assertIn("needs: [prepare, docker, acr]", job("github-release"))
        for status in ("failure", "cancelled", "skipped"):
            self.assertFalse(enabled("docker", ci=status))
            self.assertFalse(enabled("docker", tag=status))
            self.assertFalse(enabled("docker", prepare=status))
        self.assertTrue(enabled("docker"))
        self.assertFalse(enabled("docker", cancelled=True))
        self.assertFalse(enabled("docker", repository="someone/fork"))
        self.assertFalse(enabled("docker", event="push"))
        self.assertFalse(enabled("docker", mode="unknown"))
        for ref in ("refs/heads/feature", "refs/tags/v0.1.5"):
            self.assertFalse(enabled("docker", ref=ref))
        self.assertEqual(WORKFLOW.count("value=${{ inputs.version }}"), 0)
        self.assertEqual(WORKFLOW.count("value=${{ needs.prepare.outputs.tag }}"), 1)

    def test_ci_checks_frozen_source_with_the_docker_toolchain(self):
        ci = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        dockerfile = (ROOT / "Dockerfile").read_text(encoding="utf-8")
        self.assertIn("workflow_call:", ci)
        self.assertIn("contents: read", ci)
        self.assertNotIn("contents: write", ci)
        self.assertNotIn("--fix", ci)
        for command in (
            "pnpm exec oxlint",
            "pnpm exec eslint .",
            "pnpm exec oxfmt --check",
            "pnpm typecheck",
            "pnpm test:coverage",
            "pnpm build",
            "git diff --exit-code",
        ):
            self.assertIn(command, ci)
        self.assertIn("pnpm install --frozen-lockfile", ci)
        self.assertIn("pnpm install --frozen-lockfile", dockerfile)
        node_version = re.search(r"\bnode:([\d.]+)-alpine AS builder", dockerfile)[1]
        pnpm_version = re.search(r"corepack prepare pnpm@([\d.]+)", dockerfile)[1]
        self.assertIn(f"node-version: '{node_version}'", ci)
        self.assertIn(f"corepack prepare pnpm@{pnpm_version} --activate", ci)
        for workflow in (ci, WORKFLOW):
            checkouts = re.findall(
                r"uses: actions/checkout@v\d+\n(.*?)(?=\n\s+- |\n  [\w-]+:|\Z)",
                workflow,
                re.S,
            )
            self.assertTrue(checkouts)
            for checkout in checkouts:
                self.assertIn("persist-credentials: false", checkout)
                selected = re.search(r"ref: \$\{\{ (.*?) \}\}", checkout)[1]
                self.assertIn(
                    selected,
                    {
                        "github.sha",
                        "inputs.source_sha || github.sha",
                        "steps.selection.outputs.source_sha",
                        "needs.prepare.outputs.source_sha",
                    },
                )
        package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
        self.assertNotIn("release", package["scripts"])

    def test_manual_test_build_only_accepts_default_branch_and_never_announces(self):
        self.assertTrue(
            enabled(
                "docker",
                event="workflow_dispatch",
                ref="refs/heads/main",
                ci="skipped",
                tag="skipped",
                mode="test",
            )
        )
        for ref in ("refs/heads/feature", "refs/tags/v0.1.5"):
            self.assertFalse(
                enabled(
                    "docker",
                    event="workflow_dispatch",
                    ref=ref,
                    ci="skipped",
                    tag="skipped",
                    mode="test",
                )
            )
        self.assertFalse(enabled("github-release", mode="test"))
        self.assertFalse(enabled("docker", mode="test", prepare="failure"))

    def test_announcement_waits_for_enabled_mirror_and_successful_build(self):
        self.assertTrue(enabled("github-release"))
        self.assertTrue(enabled("github-release", mirror="", acr="skipped"))
        for status in ("failure", "cancelled", "skipped"):
            self.assertFalse(enabled("github-release", acr=status))
            self.assertFalse(enabled("github-release", docker=status))
        self.assertFalse(enabled("github-release", mirror="false", acr="failure"))
        self.assertFalse(enabled("github-release", cancelled=True))
        self.assertFalse(enabled("github-release", repository="someone/fork"))
        self.assertFalse(enabled("github-release", event="push"))

    def test_announcement_uses_verified_record_and_keeps_private_auth_scoped(self):
        publication = job("github-release")
        self.assertIn("run: python3 -B -m tools.ops.release_build publish", publication)
        self.assertIn("actions: read", publication)
        self.assertIn("environment: docker", publication)
        self.assertNotIn("--clobber", publication)
        self.assertNotIn("gh release create", publication)
        self.assertIn("release_build restore", job("acr"))
        self.assertIn("actions: read", job("acr"))


if __name__ == "__main__":
    unittest.main()
