"""Name the commits on stdin that were once a batch version of this repository.

A batch branch, infinitary-batch/<id>, moves on: the app combines it again
onto a newer main, the batch's checks push a regenerated commit on top, or it
merges with new hashes and is deleted. A branch built on an earlier version
then holds a commit no batch branch points at any more. GitHub keeps the
record of each version: every push to a batch branch's pull request starts a
batch-pull-request.yml run on that version. So a commit counts as an earlier
batch version only when such a run names it as its head, from a branch of
this repository itself whose name starts with infinitary-batch/, and that
run's batch job started the called batch workflow: its `if` also requires the
pull request to target the default branch, so a run whose job skipped, or
that was cancelled before the called workflow's jobs were listed, is no batch
version. A fork's branch of that name never counts.

Reads the candidate commits, one full id per line, from stdin, and prints
those GitHub recorded as batch versions. Any failure to read, or a search
past its deadline, prints a warning and nothing else, so the branch check
runs every step.
"""

import datetime
import json
import os
import sys
import threading
import urllib.parse
import urllib.request

PREFIX = "infinitary-batch/"
# The batch job's name in batch-pull-request.yml: once it starts the called
# batch workflow, each of that workflow's jobs is listed under this prefix,
# whatever its own conclusion; the job alone, skipped or cancelled, is not.
BATCH_JOBS = "Merge batch · Batch checks / "
# Ten pages of 100 runs bound the reads; a branch whose batch version is
# older than that runs every step.
PAGES = 10
# Every job of the branch check waits on this step, and the approved addition
# adds no time, so the whole search ends within this many seconds, however
# slowly an answer arrives. BATCH_RUNS_DEADLINE_SECONDS shortens it in tests.
DEADLINE_SECONDS = float(os.environ.get("BATCH_RUNS_DEADLINE_SECONDS", "20"))


def reader():
    api = os.environ.get("GITHUB_API_URL", "https://api.github.com")
    repository = os.environ["GITHUB_REPOSITORY"]
    token = os.environ.get("BATCH_RUNS_TOKEN", "")

    def read(path, query):
        request = urllib.request.Request(
            f"{api}/repos/{repository}/{path}?{urllib.parse.urlencode(query)}",
            headers={"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"},
        )
        if token:
            request.add_header("Authorization", f"Bearer {token}")
        with urllib.request.urlopen(request, timeout=DEADLINE_SECONDS) as answer:
            return json.load(answer)

    return read


def runs(read, since):
    for page in range(1, PAGES + 1):
        listed = read(
            "actions/workflows/batch-pull-request.yml/runs",
            {
                "event": "pull_request",
                "created": f">={since}",
                "exclude_pull_requests": "true",
                "per_page": "100",
                "page": str(page),
            },
        )["workflow_runs"]
        yield from listed
        if len(listed) < 100:
            return


def admitted(read, run):
    jobs = read(f"actions/runs/{run['id']}/jobs", {"filter": "all", "per_page": "100"})["jobs"]
    return any((job.get("name") or "").startswith(BATCH_JOBS) for job in jobs)


def search(since, candidates, found):
    read = reader()
    repository = os.environ["GITHUB_REPOSITORY"]
    listed = 0
    named = []
    for run in runs(read, since):
        listed += 1
        if (
            run.get("head_sha") in candidates
            and (run.get("head_branch") or "").startswith(PREFIX)
            and (run.get("head_repository") or {}).get("full_name") == repository
        ):
            named.append(run)
    versions = set()
    for run in named:
        if run["head_sha"] not in versions and admitted(read, run):
            versions.add(run["head_sha"])
    found["versions"] = versions
    found["read"] = (
        f"Read {listed} batch workflow runs since {since}: {len(named)} from a batch branch "
        f"named a commit of this branch, and {len(versions)} of those started the batch's checks."
    )


def main():
    # A batch version holding the commit the branch left main at was pushed
    # after that commit's date; a day earlier allows for clock skew.
    left = datetime.date.fromisoformat(sys.argv[1])
    since = (left - datetime.timedelta(days=1)).isoformat()
    candidates = {line.strip() for line in sys.stdin if line.strip()}
    if not candidates:
        return
    found = {}

    def run():
        try:
            search(since, candidates, found)
        except Exception as error:  # noqa: BLE001 - any failure runs every step
            found["error"] = error

    # A daemon thread, so a read still arriving at the deadline is abandoned
    # when the script exits rather than holding the step open.
    worker = threading.Thread(target=run, daemon=True)
    worker.start()
    worker.join(DEADLINE_SECONDS)
    if "versions" not in found:
        reason = found.get("error") or f"no answer within {DEADLINE_SECONDS:g} seconds"
        print(
            f"::warning title=Batch versions unread::Could not read the batch runs ({reason}), "
            "so this check treats the branch as built on no earlier batch version.",
            file=sys.stderr,
        )
        return
    print(found["read"], file=sys.stderr)
    for commit in sorted(found["versions"]):
        print(commit)


main()
