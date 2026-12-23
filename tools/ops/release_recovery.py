"""Read-only verification of an interrupted, tagged Web release."""

import re

from tools.ops import release_registry as registry

WEB = "aihohu/hohu-admin-web"
CHANNEL = "first-delivery"
PLAN = ".github/release-recovery.json"
SHA = re.compile(r"[0-9a-f]{40}")
ID = re.compile(r"[1-9][0-9]*")
FAILED = {"failure", "cancelled"}
BUILD = "Build and Push Docker Image"


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def validate(plan):
    require(
        isinstance(plan, dict)
        and set(plan)
        == {
            "repository",
            "tag",
            "source_sha",
            "tag_object",
            "tag_run_id",
            "failed_job_id",
            "delivery_run_number",
            "dockerfile_sha256",
        }
        and type(plan["delivery_run_number"]) is int
        and plan["delivery_run_number"] > 0
        and all(
            isinstance(v, str) for k, v in plan.items() if k != "delivery_run_number"
        )
        and plan["repository"] == WEB
        and re.fullmatch(r"v(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", plan["tag"])
        and SHA.fullmatch(plan["source_sha"])
        and SHA.fullmatch(plan["tag_object"])
        and ID.fullmatch(plan["tag_run_id"])
        and ID.fullmatch(plan["failed_job_id"])
        and re.fullmatch(r"sha256:[a-f0-9]{64}", plan["dockerfile_sha256"]),
        "Invalid first-delivery plan",
    )
    return plan


def proof(plan, controller):
    validate(plan)
    require(
        isinstance(controller, str)
        and SHA.fullmatch(controller)
        and controller != plan["source_sha"],
        "First delivery needs a distinct reviewed controller",
    )
    return {"channel": CHANNEL, "controller_sha": controller, "plan": plan}


def approved_mirror(repository):
    """The official preflight target must not follow mutable workflow variables."""
    return "registry.cn-beijing.aliyuncs.com/hohu/" + repository.split("/")[1]


def validate_identity(value, repository, sha, tag, run_id, target):
    plan = validate(value.get("plan"))
    require(
        value == proof(plan, value.get("controller_sha"))
        and (repository, sha, tag) == (WEB, plan["source_sha"], plan["tag"])
        and run_id != plan["tag_run_id"]
        and target == approved_mirror(WEB),
        "First delivery differs from the reviewed source or original run",
    )
    return value


def verify_files(plan, raw_plan, raw_dockerfile):
    validate(plan)
    require(
        len(raw_plan) <= 16384
        and validate(registry.decode(raw_plan)) == plan
        and registry.digest(raw_dockerfile) == plan["dockerfile_sha256"],
        "Unreviewed recovery plan or Dockerfile",
    )


def verify_tag(plan, get):
    tag, source, oid, owner = (
        plan[k] for k in ("tag", "source_sha", "tag_object", "tag_run_id")
    )
    obj = get(f"git/ref/tags/{tag}")["object"]
    require(obj["type"] == "tag" and obj["sha"] == oid, "Original tag object changed")
    entry = get("git/tags/" + oid)
    message = f"Release {tag}\n\nGitHub Actions run: https://github.com/{WEB}/actions/runs/{owner}"
    require(
        entry["sha"] == oid
        and entry["tag"] == tag
        and entry["object"]["type"] == "commit"
        and entry["object"]["sha"] == source
        and entry["message"].strip() == message,
        "Original release annotation or source changed",
    )


def verify_origin(plan, get):
    """Never use an absent build artifact alone as proof of an interrupted build."""
    validate(plan)
    verify_tag(plan, get)
    base = "actions/runs/" + plan["tag_run_id"]
    run = get(base)
    require(
        str(run["id"]) == plan["tag_run_id"]
        and run["run_attempt"] == 1
        and run["repository"]["full_name"] == WEB
        and run["event"] == "workflow_dispatch"
        and run["path"] == ".github/workflows/release.yml"
        and run["head_branch"] == "main"
        and run["head_sha"] == plan["source_sha"]
        and run["status"] == "completed"
        and run["conclusion"] in FAILED
        and run["run_number"] < plan["delivery_run_number"],
        "Tag owner is not an interrupted original release",
    )
    inv = get(base + "/attempts/1/jobs?per_page=100")
    jobs = inv["jobs"]
    required = {
        "Validate web release request": {"success"},
        "Verify release source / Check and build frontend": {"success"},
        "Create release tag after frontend verification": {"success"},
        BUILD: FAILED,
        "Sync and anonymously verify ACR image": {"skipped"},
        "Publish GitHub Release after image delivery": {"skipped"},
    }
    require(
        inv["total_count"] == len(jobs) == len(required)
        and {j["name"] for j in jobs} == set(required)
        and all(
            j["head_sha"] == plan["source_sha"]
            and str(j["run_id"]) == plan["tag_run_id"]
            and j["run_attempt"] == 1
            and j["status"] == "completed"
            and j["conclusion"] in required[j["name"]]
            for j in jobs
        ),
        "Incomplete or inconsistent original release jobs",
    )
    job = next(j for j in jobs if j["name"] == BUILD)
    require(str(job["id"]) == plan["failed_job_id"], "Wrong interrupted build job")
    for name, allowed in (
        ("Build and push Docker image", FAILED),
        ("Freeze the original build digest and platform evidence", {"skipped"}),
        ("Save the unique original build record", {"skipped"}),
    ):
        steps = [s for s in job["steps"] if s["name"] == name]
        require(
            len(steps) == 1
            and steps[0]["status"] == "completed"
            and steps[0]["conclusion"] in allowed,
            "Original build may already have completed",
        )
    artifacts = get(base + "/artifacts?per_page=100")
    require(
        len(artifacts["artifacts"]) == artifacts["total_count"]
        and not any(
            a["name"].startswith("component-build-") for a in artifacts["artifacts"]
        ),
        "Original build evidence exists or inventory is incomplete",
    )


def select(plan, env):
    validate(plan)
    require(
        env.get("RELEASE_MODE") == "release"
        and env.get("RELEASE_CHANNEL") == CHANNEL
        and env.get("GITHUB_REPOSITORY") == WEB
        and env.get("RELEASE_TAG") == plan["tag"]
        and env.get("GITHUB_RUN_ATTEMPT") == "1"
        and env.get("GITHUB_RUN_NUMBER") == str(plan["delivery_run_number"])
        and env.get("GITHUB_RUN_ID") != plan["tag_run_id"]
        and ID.fullmatch(env.get("GITHUB_RUN_ID", ""))
        and env.get("GITHUB_REF") == "refs/heads/main"
        and env.get("DEFAULT_BRANCH") == "main"
        and env.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
        and env.get("ACR_MIRROR_ENABLED") == "true"
        and (env.get("ACR_REGISTRY"), env.get("ACR_REPOSITORY"))
        == tuple(approved_mirror(WEB).split("/", 1))
        and env.get("RELEASE_EXCLUSIVE_WRITER_CONFIRMED") == "true"
        and not env.get("RELEASE_SOURCE_SHA")
        and not env.get("RELEASE_PEER_SHA"),
        "First delivery requires its reviewed dispatch and both registries",
    )
    return proof(plan, env["GITHUB_SHA"])


def local_plan(root):
    raw = (root / PLAN).read_bytes()
    plan = validate(registry.decode(raw))
    verify_files(plan, raw, (root / "Dockerfile").read_bytes())
    require(
        "v" + registry.decode((root / "package.json").read_bytes())["version"]
        == plan["tag"],
        "Controller and application versions differ",
    )
    return plan


def pending(plan, get, controller):
    require(get("commits/main")["sha"] == controller, "Controller is stale")
    verify_origin(plan, get)
    releases = get("releases?per_page=100")
    require(
        isinstance(releases, list)
        and len(releases) < 100
        and all(r["tag_name"] != plan["tag"] for r in releases),
        "Target Release exists or its absence is unknown",
    )


def check_dispatch(root, env):
    from tools.ops.release_tag import GitHub

    plan = local_plan(root)
    provenance = select(plan, env)
    api = GitHub(WEB, env["GH_TOKEN"])
    pending(plan, lambda p: api.request("GET", p), env["GITHUB_SHA"])
    return provenance


def main():
    import argparse
    import json
    import os
    from pathlib import Path

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("pr-source", "select", "verify"))
    parser.add_argument("--github-output", type=Path)
    args = parser.parse_args()
    root = Path.cwd()
    try:
        if args.action == "pr-source":
            source = (
                local_plan(root)["source_sha"]
                if (root / PLAN).exists()
                else os.environ["GITHUB_SHA"]
            )
            require(SHA.fullmatch(source), "Invalid PR source")
            output = "source_sha=" + source + "\n"
        else:
            data = check_dispatch(root, os.environ)
            if args.action == "verify":
                return
            output = (
                "source_sha="
                + data["plan"]["source_sha"]
                + "\nprovenance="
                + json.dumps(data, separators=(",", ":"), sort_keys=True)
                + "\n"
            )
        require(args.github_output is not None, "Missing output path")
        with args.github_output.open("a", encoding="utf8") as stream:
            stream.write(output)
    except (KeyError, TypeError, ValueError, OSError, IndexError):
        parser.exit(1, "Release recovery could not be verified.\n")


if __name__ == "__main__":
    main()
