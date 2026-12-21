#!/usr/bin/env python3
"""Opt-in forecast recording at the data publisher boundary."""
import argparse
import json
import os
from pathlib import Path
import sys
from urllib import error, request

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts import run_collection_handoff as handoff, run_forecast_delivery as forecast

PHASES = frozenset({"before-publish", "recover-published", "observe-publication"})
HANDOFF_REASONS = frozenset({"invalid_collection_scope", "invalid_collection_clock", "invalid_collection_token",
    "collection_requires_separate_tokens", "collection_publisher_parent_unavailable", "collection_protocol_refused",
    "collection_transport_timeout", "collection_transport_exhausted", "collection_transport_refused",
    "collection_redirect_refused", "collection_intent_not_found", "collection_intent_conflict",
    "collection_http_refused", "collection_retry_exhausted", "collection_original_plan_changed",
    "collection_original_forecast_objects_unavailable"})


SUMMARY_PHASES = {
    "recover-published": "Original publisher attempt",
    "observe-publication": "Publication worker queue",
}


def emit(detail, summary_path):
    print(json.dumps(detail))
    label = SUMMARY_PHASES.get(detail.get("phase"))
    if label is None or not summary_path:
        return
    lines = [f"### SelfLearning · {label}", "", f"The reported status is `{detail['status']}`."]
    for key, caption in (("reason", "Reason"), ("operation", "Operation"), ("http_status", "HTTP status")):
        if key in detail:
            lines.append(f"{caption} · `{detail[key]}`")
    if "recording_complete" in detail:
        lines.append(f"Recording complete · **{'yes' if detail['recording_complete'] else 'no'}**")
        lines.append(f"Public pool receipts verified · **{'yes' if detail['publication_verified'] else 'no'}**")
    if "accepted_receipts" in detail:
        lines.append(f"The worker accepted {detail['accepted_receipts']} pool receipts "
                     f"and rejected {detail['rejected_receipts']}.")
    if detail['phase'] == 'observe-publication':
        lines.append("The worker may be processing a different publisher attempt. Check the original attempt above.")
    lines.append("This phase grants no approval to train or adopt a correction.")
    try:
        with open(summary_path, "a", encoding="utf-8") as output:
            output.write("\n".join(lines) + "\n\n")
    except OSError:
        print("::warning::SelfLearning could not write the GitHub summary.")


def report(status, *, phase=None, summary_path=None, metrics=None):
    detail = {"status": status, "adoption_approved": False}
    if phase in SUMMARY_PHASES:
        detail["phase"] = phase
    if metrics:
        detail.update(metrics)
    emit(detail, summary_path)
    # A technical hold should be visible in the retry job. The daily publisher
    # has its own independent, nonblocking collection step.
    if phase in SUMMARY_PHASES and status not in {"held_publisher_noop", "held_publisher_unchanged"} and (
            status == "held" or status.startswith("held_")):
        return 1
    return 0


def report_hold(phase, failure, *, summary_path=None):
    known_phase = phase if type(phase) is str and phase in PHASES else "unknown"
    detail = {"status": "collection_phase_held", "phase": known_phase,
              "reason": "collection_operation_refused", "adoption_approved": False}
    if isinstance(failure, handoff.HandoffError):
        if str(failure) in HANDOFF_REASONS:
            detail["reason"] = str(failure)
        if type(failure.operation) is str and failure.operation in handoff.TRANSPORT_OPERATIONS:
            detail["operation"] = failure.operation
        status = failure.http_status
        if status == 402 and "operation" in detail:
            detail["reason"] = "collection_provider_restricted"
    elif isinstance(failure, forecast.DeliveryError) and str(failure) in forecast.SAFE_REASONS:
        detail["reason"] = str(failure)
        status = None
    elif isinstance(failure, error.HTTPError):
        status = failure.code
        detail["reason"] = ("collection_provider_restricted" if status == 402
                            else "collection_worker_http_refused")
    else:
        status = None
    if type(status) is int and 300 <= status < 600:
        detail["http_status"] = status
    print("::warning::SelfLearning collection could not complete this phase.")
    emit(detail, summary_path)
    return 1


def invoke_worker(token):
    handoff.token_valid(token)
    export = handoff.export
    url = handoff.ORIGIN + "/api/v1/nfl/publication-worker"
    opener = request.build_opener(request.ProxyHandler({}), export._NoRedirect())
    call = request.Request(url, method="POST", data=b'{"version":1}',
                           headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
    with opener.open(call, timeout=25) as response:
        handoff.need(response.status == 200 and response.geturl() == url)
        raw = response.read(65537)
    handoff.need(len(raw) <= 65536)
    state = export._json(raw)
    return worker_status(state)


def worker_status(state):
    handoff.need(type(state) is dict and type(state["version"]) is int and state["version"] == 1
                 and state["kind"] == "nfl.publication_worker_status.v1")
    status = state["status"]
    handoff.need(type(status) is str and status in {"recording_completed", "idle", "pending", "held"})
    completed, verified = state["recording_complete"], state["publication_verified"]
    handoff.need(completed is (status == "recording_completed") and type(verified) is bool)
    metrics = {"recording_complete": completed, "publication_verified": verified}
    if completed:
        accepted, rejected = state["accepted_receipts"], state["rejected_receipts"]
        handoff.need(type(accepted) is int and accepted >= 0
                     and type(rejected) is int and rejected >= 0 and verified is (accepted > 0))
        metrics.update(accepted_receipts=accepted, rejected_receipts=rejected)
    else:
        handoff.need(verified is False)
    return status, metrics


def publish_original(client, key, receipt_path, *, expected=None, checkout=ROOT):
    # Refuse the local receipt before writes if it belongs to another attempt.
    handoff.queue.publisher_commit(receipt_path, key[1], key[2])
    original = client.recover(*key, expected=expected)
    identity = original["intent"]["intent_id"]
    recorded = original if original["publisher_receipt"] is not None else client.publisher(
        *key, receipt_path, checkout=checkout)
    if original["publisher_receipt"] is not None:
        receipt = handoff.publisher_request(original["intent"], receipt_path, checkout)
        handoff.need(handoff.publisher_record(original["intent"], receipt)["receipt_id"]
                     == original["publisher_receipt"]["receipt_id"])
    if recorded["publication_ready"]:
        return client.publication(*key, expected=identity, enqueue=True)
    return recorded


def recover_published_run(env, temp):
    report_options = {"phase": "recover-published", "summary_path": env.get("GITHUB_STEP_SUMMARY")}
    workflow = {"daily-pipeline": "daily.yml", "gameday": "gameday.yml"}[env["PUBLISHER_WORKFLOW"]]
    key = handoff.scope(workflow, env["PUBLISHER_RUN_ID"], env["PUBLISHER_RUN_ATTEMPT"])
    client = handoff.Client(env.get(handoff.TOKEN_ENV), attempts=1)
    try:
        result = publish_original(client, key, temp / "selflearning-publisher" / "published-data.txt",
                                  checkout=ROOT)
    except handoff.HandoffError as error:
        if str(error) == "collection_intent_not_found":
            return report("no_original_forecast", **report_options)
        raise
    if result["state"] == "awaiting_objects":
        # This runner receives the publisher receipt alone. Upload requires the
        # sender's original forecast objects.
        raise handoff.HandoffError("collection_original_forecast_objects_unavailable")
    metrics = None
    if "job_registered" in result:
        metrics = {key: result[key] for key in ("recording_complete", "publication_verified")}
    return report(result["state"], metrics=metrics, **report_options)


def run(phase, workflow, *, env=os.environ):
    if env.get("NFL_SELFLEARN_COLLECTION_MODE") != "record":
        return report("disabled")
    if env.get("GITHUB_REPOSITORY", "").lower() != handoff.REPOSITORY or env.get("GITHUB_REF") != "refs/heads/main":
        return report("outside_collection_scope")

    try:
        if phase == "recover-published":
            forecast.capture.disabled_config()
            return recover_published_run(env, Path(env["RUNNER_TEMP"]).resolve(strict=True))
        key = handoff.scope(workflow, env["GITHUB_RUN_ID"], env["GITHUB_RUN_ATTEMPT"])
        if phase == "observe-publication":
            forecast.capture.disabled_config()
            status, metrics = invoke_worker(env.get("SELFLEARN_NFL_PUBLICATION_WORKER_TOKEN"))
            return report(status, phase=phase, metrics=metrics, summary_path=env.get("GITHUB_STEP_SUMMARY"))
        temp = Path(env["RUNNER_TEMP"]).resolve(strict=True)
        workspace = temp / "selflearning-forecast"
        forecast.capture.disabled_config()
        if phase == "before-publish":
            client_token = env.get(handoff.TOKEN_ENV)
            ingest_token = env.get("SELFLEARN_NFL_INGEST_TOKEN")
            handoff.token_valid(client_token)
            handoff.token_valid(ingest_token)
            handoff.need(client_token != ingest_token)
            prepared = forecast.prepare(ROOT / "data", workspace, execute=True)
            if not prepared["ok"]:
                return report(prepared["status"])
            client = handoff.Client(client_token, attempts=1)
            state = client.send(workspace, *key, ingest_token)
        else:
            raise ValueError("invalid phase")
        return report(state["state"])
    except Exception as failure:
        return report_hold(phase, failure, summary_path=env.get("GITHUB_STEP_SUMMARY"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=sorted(PHASES))
    parser.add_argument("workflow", choices=sorted(handoff.WORKFLOWS), nargs="?")
    args = parser.parse_args()
    if (args.workflow is None) != (args.phase == "recover-published"):
        parser.error("supply the workflow only for inline phases")
    return run(args.phase, args.workflow)


if __name__ == "__main__":
    raise SystemExit(main())
