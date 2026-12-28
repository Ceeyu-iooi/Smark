#!/usr/bin/env bash
report_uie() {
  local container="$1"
  docker inspect "$container" --format 'UIE container: status={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}} restarts={{.RestartCount}}' || true
  # Emit only startup categories and state, not paths, environment, or arbitrary logs.
  docker logs --tail 50 "$container" 2>&1 | awk '
    /^Local NLP loopback worker ready$/ {print; next}
    /Read-only file system/ {print "UIE startup: read-only filesystem"}
    /Permission denied/ {print "UIE startup: permission denied"}
    /cannot open shared object file/ {print "UIE startup: shared library missing"}
    /No space left on device/ {print "UIE startup: disk or tmpfs full"}
    /^([[:alnum:]_.]+Error|[[:alnum:]_.]+Exception):/ {split($0,a,":"); print "UIE startup exception: " a[1]}
  ' || true
}
