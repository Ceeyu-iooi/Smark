#!/usr/bin/env bash
# Executed by deploy.sh after checking out the requested revision and locking.
set -euo pipefail
revision="${1:?Expected checked-out revision}"
[[ "$revision" =~ ^[a-f0-9]{40}$ && "$(git rev-parse HEAD)" == "$revision" ]] || exit 2
[[ "$PWD" == /opt/semanote/source ]] || exit 2
if [[ ! -d /opt/semanote/runtime ]]; then install -d -o 10001 -g 10001 -m 700 /opt/semanote/runtime; fi
[[ "$(stat -c %u /opt/semanote/runtime)" == 10001 ]] || { echo 'Runtime directory ownership needs inspection'; exit 4; }
base=(docker compose --env-file /opt/semanote/environment -f deploy/compose.yaml)
compose=("${base[@]}")
previous="$(docker inspect semanote-web-1 --format '{{.Config.Image}}' 2>/dev/null || true)"
export SEMANOTE_IMAGE_TAG="$revision"
export SEMANOTE_UIE_IMAGE_TAG="$revision"
uie=false
min_disk=4194304
if [[ -f deploy/compose.uie.yaml ]]; then
  uie=true
  compose+=(-f deploy/compose.uie.yaml)
  # Fail before touching the running deployment if the optional worker is too large.
  free_kib="$(awk '/^MemAvailable:/ {print $2; exit}' /proc/meminfo)"
  docker_dir="$(docker info --format '{{.DockerRootDir}}')"
  disk_kib="$(df -Pk "$docker_dir" | awk 'NR==2 {print $4}')"
  echo "NLP preflight: available RAM ${free_kib} KiB, Docker space ${disk_kib} KiB"
  if [[ "$(uname -m)" != x86_64 || ! "$free_kib" =~ ^[0-9]+$ || ! "$disk_kib" =~ ^[0-9]+$ ]] ||
     (( free_kib < 1572864 || disk_kib < min_disk )); then
    echo 'UIE preflight needs x86-64, 1.5 GiB available RAM and sufficient Docker disk; current release left unchanged'
    exit 5
  fi
  # Only record the capability relevant to exit 132, never raw host details.
  if grep -qw avx /proc/cpuinfo; then
    echo 'UIE CPU: AVX advertised'
  else
    echo 'UIE CPU: AVX not advertised'
  fi
  echo 'UIE production preflight passed'
fi
# The worker has its own build context. Reuse only the live Compose service's
# exact image, with a known ancestor and unchanged model inputs.
running_uie_tag() {
  local info tag image
  info="$(docker inspect --type container semanote-uie-1 --format \
    '{{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.docker.compose.service"}} {{.State.Running}} {{.Config.Image}} {{.Image}}' 2>/dev/null)" || return 1
  [[ "$info" =~ ^semanote\ uie\ true\ semanote-uie:([0-9a-f]{40})\ (sha256:[0-9a-f]{64})$ ]] || return 1
  tag="${BASH_REMATCH[1]}"
  image="${BASH_REMATCH[2]}"
  git merge-base --is-ancestor "$tag" "$revision" || return 1
  [[ "$(docker image inspect "semanote-uie:$tag" --format '{{.Id}}' 2>/dev/null)" == "$image" ]] || return 1
  printf '%s\n' "$tag"
}

reusable_uie_tag() {
  local tag old_tree new_tree
  tag="$(running_uie_tag)" || return 1
  old_tree="$(git rev-parse --verify "$tag:tools/uie")" || return 1
  new_tree="$(git rev-parse --verify "$revision:tools/uie")" || return 1
  [[ "$old_tree" == "$new_tree" ]] || return 1
  printf '%s\n' "$tag"
}

build_uie="$uie"
if "$uie" && [[ "${SEMANOTE_REBUILD_UIE:-0}" != 1 ]] && existing_tag="$(reusable_uie_tag)"; then
  export SEMANOTE_UIE_IMAGE_TAG="$existing_tag"
  build_uie=false
  echo "Reusing verified running NLP image semanote-uie:$existing_tag; both runtime probes remain required"
fi
"${compose[@]}" config --quiet
"${compose[@]}" build web
if "$build_uie"; then
  if [[ "${SEMANOTE_REBUILD_UIE:-0}" != 1 ]] && existing_tag="$(running_uie_tag)" &&
     python3 deploy/build-uie-overlay.py "$existing_tag" "$revision"; then
    echo "Built worker code on verified live model layers; both runtime probes remain required"
  else
    "${compose[@]}" build uie
  fi
fi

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

preflight_uie_runtime() {
  local smoke_worker="" smoke_probe="semanote-uie-probe-${revision:0:12}" result=1
  # There are no app env variables, ingress ports, volumes, or production data.
  # Capture the container ID we own; never remove an unverified name.
  if ! smoke_worker="$(docker run -d --network none --read-only --init       --cpus 1.25 --memory 1536m --memory-swap 1536m --tmpfs /tmp:rw,size=100m,mode=1777       --cap-drop ALL --security-opt no-new-privileges "semanote-uie:$SEMANOTE_UIE_IMAGE_TAG")"; then
    echo 'UIE isolated worker could not start; current release left unchanged'
    return 1
  fi
  if timeout 165 docker run --rm --name "$smoke_probe" --label "semanote.uie-probe=$revision"       --network "container:$smoke_worker" --read-only --cap-drop ALL --security-opt no-new-privileges       --env SEMANOTE_DUAL_NLP=1 --env SEMANOTE_UIE_HINTS=1 --entrypoint node "semanote:$revision" /app/agent/verifyUieWorker.mjs --wait &&
     timeout 20 docker run --rm --network "container:$smoke_worker" --read-only --cap-drop ALL --security-opt no-new-privileges --entrypoint node "semanote:$revision" /app/agent/verifyKeywordWorker.mjs; then
    result=0
  fi
  report_uie "$smoke_worker"
  if [[ "$(docker inspect "$smoke_probe" --format '{{index .Config.Labels "semanote.uie-probe"}}' 2>/dev/null || true)" == "$revision" ]]; then
    docker rm -f "$smoke_probe" >/dev/null || true
  fi
  docker rm -f "$smoke_worker" >/dev/null || return 1
  if ((result)); then
    echo 'UIE isolated probe failed before Web cutover; current release left unchanged'
    return 1
  fi
  echo 'UIE isolated preflight passed before Web cutover'
}
if "$uie"; then preflight_uie_runtime; fi

# Back up before additive schema initialization; a code rollback never drops tables.
mkdir -p /opt/semanote/backups
if "${compose[@]}" ps --status running database --quiet | grep -q .; then
  "${compose[@]}" exec -T database sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysqldump -u"$MYSQL_USER" --single-transaction --no-tablespaces "$MYSQL_DATABASE"' | gzip > "/opt/semanote/backups/before-$revision.sql.gz"
fi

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

stop_uie
if ! "${compose[@]}" up -d --no-build database web || ! ready_web; then
  restore_web || true
  exit 1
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
