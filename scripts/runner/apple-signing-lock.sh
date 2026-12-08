#!/bin/bash
# The job-started and job-completed hook of every self-hosted Mac runner, whatever repository it serves. A job that
# lists the `apple-signing` label in `runs-on` holds one machine-wide lock from setup to cleanup, so two signing jobs
# never stage or delete keychains at the same time (that left codesign failing with errSecInternalComponent).
# Other jobs pass straight through. install-signing-lock.sh installs it; it runs as `apple-signing-lock.sh started`
# or `completed`. Runner services can't use gh's keychain login, so it reads jobs with the token in ~/.ci/github-token
# (fine-grained, Actions: read on the runners' repositories).
set -uo pipefail

LOCK="$HOME/.ci-locks/apple-signing"
LABEL="apple-signing"
MAX_WAIT=$((3 * 3600))
MAX_AGE=$((6 * 3600))
GH=/opt/homebrew/bin/gh
TOKEN_FILE="$HOME/.ci/github-token"
[[ -r "$TOKEN_FILE" ]] && GH_TOKEN="$(tr -d '[:space:]' <"$TOKEN_FILE")" && export GH_TOKEN
ERRORS="$(mktemp -t apple-signing-lock)"
trap 'rm -f "$ERRORS"' EXIT
ME="${GITHUB_REPOSITORY:-} ${GITHUB_RUN_ID:-} ${GITHUB_RUN_ATTEMPT:-1} ${RUNNER_NAME:-}"

log() { echo "[apple-signing-lock] $*"; }

job_field() {
  local repo="$1" run="$2" attempt="$3" runner="$4" jq="$5"
  "$GH" api --paginate "repos/$repo/actions/runs/$run/attempts/$attempt/jobs" \
    --jq ".jobs[] | select(.runner_name == \"$runner\") | $jq" 2>"$ERRORS"
}

wants_lock() {
  local labels tries
  for tries in 1 2 3; do
    if labels="$(job_field "$GITHUB_REPOSITORY" "$GITHUB_RUN_ID" "${GITHUB_RUN_ATTEMPT:-1}" "$RUNNER_NAME" \
      'select(.status != "completed") | .labels[]')"; then
      grep -qx "$LABEL" <<<"$labels"
      return
    fi
    sleep "$tries"
  done
  log "Couldn't read this job's labels from GitHub ($(tr '\n' ' ' <"$ERRORS")), so it runs without the signing lock."
  return 1
}

holder_gone() {
  local repo run attempt runner status age
  age=$(($(date +%s) - $(stat -f %m "$LOCK" 2>/dev/null || date +%s)))
  [[ "$age" -gt "$MAX_AGE" ]] && return 0
  read -r repo run attempt runner <"$LOCK/owner" 2>/dev/null || return 1
  status="$(job_field "$repo" "$run" "$attempt" "$runner" '.status' | head -1)" || return 1
  [[ -n "$status" && "$status" != "in_progress" && "$status" != "queued" ]]
}

started() {
  wants_lock || return 0
  mkdir -p "$(dirname "$LOCK")"
  local waited=0 holder
  while ! mkdir "$LOCK" 2>/dev/null; do
    if holder_gone; then
      log "Clearing a lock left by a job that has ended: $(cat "$LOCK/owner" 2>/dev/null)"
      rm -rf "$LOCK"
      continue
    fi
    if [[ "$waited" -ge "$MAX_WAIT" ]]; then
      log "Gave up after $((MAX_WAIT / 3600)) h waiting for $(cat "$LOCK/owner" 2>/dev/null). Rerun this job once it finishes."
      exit 1
    fi
    if ((waited % 60 == 0)); then
      holder="$(cat "$LOCK/owner" 2>/dev/null)"
      log "Waiting for the signing lock, held by ${holder:-another job} (${waited}s so far)"
    fi
    sleep 10
    waited=$((waited + 10))
  done
  echo "$ME" >"$LOCK/owner"
  log "Took the signing lock for $ME"
}

completed() {
  [[ "$(cat "$LOCK/owner" 2>/dev/null)" == "$ME" ]] || return 0
  rm -rf "$LOCK"
  log "Released the signing lock"
}

case "${1:-}" in
  started) started ;;
  completed) completed ;;
  *) echo "usage: $0 started|completed" >&2; exit 2 ;;
esac
