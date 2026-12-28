#!/usr/bin/env bash
# Called via with-annotation-lease.py: the lock owner is this shell (POSIX exec inheritance).
set -euo pipefail
revision="${1:?release SHA}"; previous="${2-}"; uie="${3:?UIE flag}"
[[ "$PWD" == /opt/semanote/source && "$revision" =~ ^[a-f0-9]{40}$ &&
   "$(git rev-parse HEAD)" == "$revision" && ( "$uie" == true || "$uie" == false ) ]] || exit 2
base=(docker compose --env-file /opt/semanote/environment -f deploy/compose.yaml)
compose=("${base[@]}")
if "$uie"; then compose+=(-f deploy/compose.uie.yaml); fi
. deploy/uie-diagnostics.sh
. deploy/annotation-drain.sh

stop_uie() {
  local owner
  owner="$(docker inspect semanote-uie-1 --format '{{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.docker.compose.service"}}' 2>/dev/null || true)"
  if [[ "$owner" == "semanote uie" ]]; then docker stop --time 5 semanote-uie-1 >/dev/null; fi
}
ready_web() {
  local attempt
  for attempt in {1..60}; do
    if curl --max-time 3 --fail --silent http://127.0.0.1:8090/api/v1/health >/dev/null; then return 0; fi
    sleep 2
  done
  return 1
}
restore_web() {
  stop_uie || true
  if [[ "$previous" == semanote:* ]]; then
    export SEMANOTE_IMAGE_TAG="${previous#semanote:}"
    if "${base[@]}" up -d --no-build web && ready_web; then
      echo 'Restored previous web image without optional UIE; health is ready'
      return 0
    fi
  fi
  echo 'Previous web image recovery could not be verified'
  return 1
}

legacy_stopped=false
running="$("${base[@]}" ps --status running --quiet web)" || exit 1
if [[ -n "$running" ]]; then
  # Same synchronized state that guards new admissions; no poll/read-only SQL race.
  # The old Web AND its NLP service stay in place while accepted jobs finish.
  state="$(admission_state)" || exit 7
  if [[ "$state" == legacy ]]; then
    python3 deploy/legacy-annotation-cutover.py "$running" || exit 7
    legacy_stopped=true
  else
    wait_for_annotation_drain || exit 7
  fi
else
  prior_id="$("${base[@]}" ps --all --quiet web)" || exit 7
  if [[ -n "$prior_id" ]]; then
    [[ "$(docker inspect --format '{{.State.Status}}' "$prior_id")" == exited ]] || { echo 'Existing web not confirmed stopped; deferred'; exit 7; }
    outstanding="$("${base[@]}" exec -T database sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" --batch --skip-column-names' <<<"SELECT COUNT(*) FROM annotationJob WHERE state IN ('queued','running')")" || exit 7
    [[ "$outstanding" == 0 ]] || { echo 'Stopped web has unreconciled open jobs; deferred'; exit 7; }
  fi
fi
if ! stop_uie; then
  # Unlike an ordinary cutover, the one-time bootstrap has already stopped the old web.
  if "$legacy_stopped"; then restore_web || true; fi
  exit 1
fi
if ! "${compose[@]}" up -d --no-build database web || ! ready_web; then
  restore_web || true
  exit 1
fi
# Health-ready is not proof of fenced model admission. Never force a second
# cutover if the new web is unguarded: a newly accepted job could already exist.
if [[ "$(admission_state)" != drained ]]; then
  echo 'Candidate admission gate not verified; no further service restart attempted'
  exit 7
fi
if "$uie"; then
  if "${compose[@]}" up -d --no-build --no-deps --force-recreate uie; then
    if timeout 165 "${compose[@]}" exec -T web node /app/agent/verifyUieWorker.mjs --wait &&
       timeout 20 "${compose[@]}" exec -T web node /app/agent/verifyKeywordWorker.mjs &&
       [[ "$(docker inspect semanote-uie-1 --format '{{.State.OOMKilled}} {{.RestartCount}}')" == 'false 0' ]]; then
      echo "HanLP 2 + UIE Base ready on private loopback for $revision"
      echo "Deployed $revision"
      exit 0
    fi
  fi
  report_uie semanote-uie-1
  echo 'UIE did not pass the production probe; restoring the previous web image'
  restore_web || true
  exit 1
fi
echo "Deployed $revision"
