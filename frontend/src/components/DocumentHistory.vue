<script setup>
import { revisionAvatar, avatars } from "../avatars.js";
import { anchorPanel } from "../floating.js";
import VersionDiff from "./VersionDiff.vue";
import { computed, onUnmounted, ref, watch } from "vue";
import { request } from "../api.js";
const props = defineProps({ documentId: String, externalPreview: Boolean });
function useAvatarFallback(event, entry) {
  const image = event.currentTarget;
  const source = image.getAttribute("src"), preset = revisionAvatar(entry, false);
  if (source !== avatars[0]) image.setAttribute("src", source === preset ? avatars[0] : preset);
}
const emit = defineEmits(["revision", "snapshot"]);
const data = ref(null),
  busy = ref(false),
  error = ref(""),
  selected = ref(null),
  snapshot = ref(null),
  previewBusy = ref(false);
const panel = ref(null);
let stopPositioning;
function stopPreview() {
  stopPositioning?.();
  stopPositioning = undefined;
  previewSequence++;
  selected.value = snapshot.value = null;
  previewBusy.value = false;
}
let sequence = 0;
let previewSequence = 0;
async function load() {
  const current = ++sequence;
  panel.value?.hidePopover();
  stopPreview();
  data.value = null;
  busy.value = true;
  error.value = "";
  try {
    const result = await request(`/documents/${props.documentId}/revisions`);
    if (current === sequence) data.value = result;
  } catch (failure) {
    if (current === sequence) error.value = failure.message;
  } finally {
    if (current === sequence) busy.value = false;
  }
}
watch(() => props.documentId, load, { immediate: true });
onUnmounted(() => {
  sequence++;
  stopPreview();
});
const entries = computed(() =>
  [
    ...(data.value?.revisions || []).map((row) => ({
      ...row,
      kind: "revision",
      label: `原文修订 ${row.revisionNumber}`,
    })),
    ...(data.value?.snapshots || []).map((row) => ({
      ...row,
      kind: "snapshot",
      label: row.producerKind === "manual" ? "人工标注快照" : "自动标注快照",
    })),
  ].toSorted((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))),
);
async function choose(entry, button) {
  if (!props.externalPreview) {
    const el = panel.value;
    stopPositioning?.();
    if (!el.matches(":popover-open")) el.showPopover();
    stopPositioning = anchorPanel(button, el, "bottom-start");
  }
  selected.value = entry;
  snapshot.value = null;
  error.value = "";
  const current = ++previewSequence;
  if (entry.kind === "revision") {
    previewBusy.value = false;
    emit("revision", entry);
    return;
  }
  emit("snapshot", entry.id);
  if (props.externalPreview) return;
  previewBusy.value = true;
  try {
    const result = await request(
      `/documents/${props.documentId}/snapshots/${entry.id}`,
    );
    if (current === previewSequence) snapshot.value = result;
  } catch (failure) {
    if (current === previewSequence) error.value = failure.message;
  } finally {
    if (current === previewSequence) previewBusy.value = false;
  }
}
// A code-point prefix/suffix diff shows the exact changed range without altering source text.
const diff = computed(() => {
  if (selected.value?.kind !== "revision") return null;
  const next = Array.from(selected.value.textBody || ""),
    previous = Array.from(
      data.value.revisions.find(
        (row) => row.revisionNumber === selected.value.revisionNumber - 1,
      )?.textBody || "",
    );
  let start = 0,
    end = 0;
  while (
    start < previous.length &&
    start < next.length &&
    previous[start] === next[start]
  )
    start++;
  while (
    end < previous.length - start &&
    end < next.length - start &&
    previous[previous.length - 1 - end] === next[next.length - 1 - end]
  )
    end++;
  return {
    prefix: next.slice(0, start).join(""),
    removed: previous.slice(start, previous.length - end).join(""),
    added: next.slice(start, next.length - end).join(""),
    suffix: end ? next.slice(-end).join("") : "",
  };
});
</script>
<template>
  <section class="document-history" aria-label="文本更改历史">
    <p v-if="busy" role="status">正在读取历史…</p>
    <p v-if="error" role="alert">
      {{ error }} <button class="text-action" @click="load">重新读取</button>
    </p>
    <ol v-if="data" class="revision-graph">
      <li
        v-for="entry in entries"
        :key="`${entry.kind}-${entry.id}`"
        :data-kind="entry.kind"
      >
        <span class="revision-node" aria-hidden="true"></span
        ><button
          class="revision-entry"
          :aria-pressed="selected?.kind === entry.kind && selected.id === entry.id"
          @click="choose(entry,$event.currentTarget)"
        >
          <strong><small class="saved-pill">✓ 已保存</small>{{ entry.label }}</strong
          >
          <span class="revision-author">
            <img :src="revisionAvatar(entry)" width="22" height="22" alt=""
              :title="entry.authorId ? undefined : '旧记录未绑定账号，使用默认头像'"
              @error="useAvatarFallback($event, entry)" />
            <span>{{ entry.username || "作者未记录" }}</span>
          </span>
          <time>{{
            entry.createdAt
              ? new Date(entry.createdAt).toLocaleString("zh-CN")
              : "时间未提供"
          }}</time>
        </button>
      </li>
    </ol>
    <p v-if="data && !entries.length" class="muted">暂无更改记录</p>
    <div v-if="!externalPreview" ref="panel" popover="auto" class="history-comparison" @toggle="$event.newState==='closed' && !$event.currentTarget.matches(':popover-open') && stopPreview()">
    <button class="float-end text-action" aria-label="关闭对比" @click="panel.hidePopover()">×</button>
    <div v-if="diff" class="revision-diff">
      <h3>{{ selected.label }} · 与上一修订比较</h3>
      <p class="caption muted">
        删除与新增区间按码点比较；首份修订作为新增原文
      </p>
      <pre><span>{{ diff.prefix }}</span><del v-if="diff.removed">{{ diff.removed }}</del><ins v-if="diff.added">{{ diff.added }}</ins><span>{{ diff.suffix }}</span></pre>
    </div>
    <p v-if="previewBusy" role="status">正在读取快照…</p>
    <div v-if="snapshot" class="revision-diff">
      <VersionDiff :document-id="documentId" :snapshot="snapshot"/>
    </div>
    </div>
  </section>
</template>
<style scoped>
.revision-entry .revision-author{display:inline-flex;align-items:center;gap:.4rem;font-size:.8125rem;line-height:1.4}
.revision-author img{width:22px;height:22px;display:block;flex:none;border-radius:50%;object-fit:cover;background:var(--raised)}
.revision-author span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.revision-entry{border-radius:8px}
.revision-entry:hover{background:color-mix(in srgb,var(--text) 4%,var(--raised))}
.revision-entry[aria-pressed="true"]{background:color-mix(in srgb,var(--text) 8%,var(--raised))}
.revision-entry:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}

.history-comparison{position:fixed;inset:auto;margin:0;box-sizing:border-box;width:min(680px,calc(100vw - 20px));max-height:min(510px,var(--available,80dvh));padding:16px;border:1px solid var(--accent-line);border-radius:17px;background:var(--raised);color:var(--text);box-shadow:0 18px 56px #18275229;overflow:auto;overscroll-behavior:contain}
</style>
