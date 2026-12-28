#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
. ./annotation-drain.sh
f="$(mktemp)"
trap 'rm -f "$f"' EXIT
# Files are used as call counts because state probes run in command substitutions.
for scenario in drained draining open legacy unavailable bad; do
  printf 0 >"$f"
  admission_state() {
    n="$(cat "$f")"; printf %s "$((n+1))" >"$f"
    case "$scenario" in
      draining) if ((n<2)); then echo draining; else echo drained; fi ;;
      bad) return 1 ;;
      *) echo "$scenario" ;;
    esac
  }
  sleep() { :; }
  if wait_for_annotation_drain; then
    [[ "$scenario" == draining || "$scenario" == drained ]]
  else
    [[ "$scenario" != draining && "$scenario" != drained ]]
  fi
done
echo '6/6 drain protocol cases passed'
