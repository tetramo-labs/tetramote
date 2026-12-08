#!/bin/bash
# Installs the machine-wide Apple signing lock (apple-signing-lock.sh) into every GitHub Actions runner on this Mac,
# whatever repository it serves, and gives each one the `apple-signing` label so signing jobs can ask for it:
#
#   scripts/runner/install-signing-lock.sh
#
# Re-run it after adding or re-configuring a runner. Needs gh signed in with admin rights on the runners'
# repositories, and a fine-grained token with only Actions: read on them in ~/.ci/github-token (mode 600) for the
# hooks, which can't use gh's keychain login. Runners pick the hooks up when they restart, which this does for idle
# ones; busy ones are left running and named at the end.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CI_DIR="$HOME/.ci"
HOOK="$CI_DIR/apple-signing-lock.sh"
LABEL="apple-signing"
GH=/opt/homebrew/bin/gh

mkdir -p "$CI_DIR"
install -m 755 "$SCRIPT_DIR/apple-signing-lock.sh" "$HOOK"
printf '#!/bin/bash\nexec "%s" started\n' "$HOOK" >"$CI_DIR/job-started.sh"
printf '#!/bin/bash\nexec "%s" completed\n' "$HOOK" >"$CI_DIR/job-completed.sh"
chmod 755 "$CI_DIR/job-started.sh" "$CI_DIR/job-completed.sh"

set_env() {
  local file="$1" key="$2" value="$3"
  touch "$file"
  if grep -q "^$key=" "$file"; then
    sed -i '' "s|^$key=.*|$key=$value|" "$file"
  else
    printf '%s=%s\n' "$key" "$value" >>"$file"
  fi
}

busy=()
while IFS= read -r registration; do
  dir="$(dirname "$registration")"
  read -r name repo < <(python3 -c 'import json,sys; d=json.loads(open(sys.argv[1],"rb").read().decode("utf-8-sig")); print(d["agentName"], d["gitHubUrl"].split("github.com/")[1])' "$registration")
  set_env "$dir/.env" ACTIONS_RUNNER_HOOK_JOB_STARTED "$CI_DIR/job-started.sh"
  set_env "$dir/.env" ACTIONS_RUNNER_HOOK_JOB_COMPLETED "$CI_DIR/job-completed.sh"
  info="$("$GH" api "repos/$repo/actions/runners" --paginate --jq ".runners[] | select(.name == \"$name\") | \"\(.id) \(.busy) \([.labels[].name] | index(\"$LABEL\") != null)\"")"
  read -r id is_busy labelled <<<"$info"
  if [[ -z "$id" ]]; then
    echo "$name ($repo) isn't registered on GitHub anymore; skipped." >&2
    continue
  fi
  if [[ "$labelled" != "true" ]]; then
    "$GH" api -X POST "repos/$repo/actions/runners/$id/labels" -f "labels[]=$LABEL" >/dev/null
  fi
  service="actions.runner.${repo/\//-}.$name"
  if [[ "$is_busy" == "true" ]]; then
    busy+=("$service")
  else
    launchctl kickstart -k "gui/$(id -u)/$service" 2>/dev/null || echo "Restart $service yourself; launchctl couldn't." >&2
  fi
  echo "$name ($repo): hooks installed, labelled $LABEL"
done < <(find "$HOME" -maxdepth 5 -name .runner -path '*actions-runner*' 2>/dev/null)

if [[ ! -s "$CI_DIR/github-token" ]]; then
  echo "No token in $CI_DIR/github-token yet, so jobs run without the lock. Create a fine-grained token with only"
  echo "Actions: read on these runners' repositories, then: (umask 077; pbpaste > $CI_DIR/github-token)"
fi

if [[ ${#busy[@]} -gt 0 ]]; then
  echo "Busy now, so not restarted (they use the hooks from their next restart): ${busy[*]}"
  echo "Restart each once idle: launchctl kickstart -k gui/$(id -u)/<name>"
fi
