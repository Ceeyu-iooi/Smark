#!/usr/bin/env bash
# Safe to source from the locked cutover shell. No endpoint here can activate a drain.
admission_state() {
  curl --max-time 3 --fail --silent http://127.0.0.1:8090/api/v1/health |
    python3 -c 'import json,sys; h=json.load(sys.stdin); print(h.get("annotationAdmission","legacy") if h.get("status")=="ready" else "unavailable")'
}
wait_for_annotation_drain() {
  local state deadline=$((SECONDS+90))
  while (( SECONDS <= deadline )); do
    state="$(admission_state)" || { echo 'Could not verify live admission; current services left running'; return 1; }
    case "$state" in
      drained) return 0 ;;
      draining) sleep 2 ;;
      legacy) echo 'First protected release: old web has no drain protocol; use a supervised quiescent maintenance window and stop the old web first'; return 1 ;;
      *) echo 'Live server did not acknowledge host lease; current services left running'; return 1 ;;
    esac
  done
  echo 'Annotation jobs still active; release deferred and current services left running'
  return 1
}
