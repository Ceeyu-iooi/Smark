<script setup>
import { onBeforeUnmount, ref } from "vue";
import { avatars, avatarSrc, avatarFileError } from "../avatars.js";
import { sessionUser } from "../session.js";
import { send, request } from "../api.js";
const input=ref(null), busy=ref(false), expanded=ref(false), error=ref(""), notice=ref("");
let noticeTimer;
function clearNotice() { clearTimeout(noticeTimer); notice.value=""; }
onBeforeUnmount(clearNotice);
async function change(write) {
  if (busy.value || !sessionUser.value) return;
  const userId=sessionUser.value.id;
  busy.value=true; error.value=""; clearNotice();
  try {
    await write(userId);
    const user=await request("/auth/me");
    if (user.id!==userId || sessionUser.value?.id!==userId) throw new Error("账户已切换，请刷新设置。");
    sessionUser.value=user;
    notice.value="头像已更新";
    noticeTimer=setTimeout(clearNotice,2800);
  } catch (failure) { error.value=failure.message; }
  finally { busy.value=false; }
}
function choose(avatar) {
  return change(userId=>send("/auth/avatar",{avatar,userId}));
}
function upload(event) {
  const file=event.target.files?.[0];
  event.target.value="";
  if (!file) return;
  clearNotice(); error.value=avatarFileError(file);
  if (!error.value) return change(userId=>request("/auth/avatar/upload",{
    method:"POST",headers:{"Content-Type":file.type,"X-Workspace-User":userId},body:file
  }));
}
</script>
<template>
  <section class="profile-portrait" aria-label="头像">
    <div class="portrait-row">
      <div class="portrait-identity">
        <img class="portrait-image" :src="avatarSrc(sessionUser)" alt="当前头像" width="48" height="48"/>
        <div><strong>{{sessionUser?.username || '本机工作区'}}</strong>
          <small>{{!sessionUser?.authEnabled?'本机账户':sessionUser.role==='admin'?'管理员':'普通成员'}}</small></div>
      </div>
      <button class="portrait-action" type="button" :aria-expanded="expanded" aria-controls="avatar-options"
        @click="expanded=!expanded">{{expanded?'收起':'更换头像'}}</button>
    </div>
    <div v-if="expanded" id="avatar-options" class="portrait-options">
      <div class="portrait-presets" role="group" aria-label="预设头像">
        <button v-for="(url,id) in avatars" :key="url" type="button" :disabled="busy"
          :aria-label="'预设头像 '+(id+1)" :aria-pressed="!sessionUser?.avatarRevision && sessionUser?.avatar===id"
          @click="choose(id)"><img :src="url" width="36" height="36" alt=""/></button>
      </div>
      <div class="portrait-upload">
        <button type="button" class="portrait-action" :disabled="busy" aria-describedby="upload-requirements" title="PNG / JPEG · 2 MB 以内 · 自动居中裁剪" @click="input.click()">上传图片</button>
        <span id="upload-requirements" :class="{'portrait-screen-reader':busy||notice}">PNG / JPEG · ≤2 MB</span>
        <span v-if="busy || notice" role="status" class="portrait-notice">{{busy?'正在保存…':notice}}</span>
        <input ref="input" type="file" hidden accept="image/png,image/jpeg" aria-label="选择头像文件" @change="upload"/>
      </div>
    </div>
    <p v-if="error" role="alert" class="inline-error">{{error}}</p>
    <span v-if="!expanded && (busy || notice)" class="portrait-screen-reader" role="status">{{busy?'正在保存…':notice}}</span>
  </section>
</template>
<style scoped>
.profile-portrait{min-width:0}
.portrait-row,.portrait-identity,.portrait-upload{display:flex;align-items:center;gap:12px}
.portrait-row{justify-content:space-between;flex-wrap:wrap;padding:7px 0 9px}
.portrait-identity{min-width:0}
.portrait-identity strong{display:block;font-size:16px;line-height:1.35;overflow-wrap:anywhere}
.portrait-identity small,.portrait-upload span,.portrait-notice{color:var(--color-secondary);font-size:12px}
.portrait-image{border-radius:50%;background:var(--color-page);object-fit:cover}
.portrait-options{display:grid;gap:9px;padding:0 0 9px}
.portrait-presets{display:flex;flex-wrap:wrap;gap:5px}
.portrait-presets button{display:grid;place-items:center;width:42px;height:42px;border:1px solid transparent;background:transparent;border-radius:50%}
.portrait-presets button:hover,.portrait-presets button[aria-pressed=true]{border-color:var(--color-accent,#1669bd);background:var(--color-page)}
.portrait-presets img{border-radius:50%;object-fit:cover}
.portrait-action{background:var(--color-canvas);color:var(--color-primary);border:1px solid var(--color-border);border-radius:999px;min-height:34px;padding:4px 14px;font-size:13px;white-space:nowrap}
.portrait-action:hover{background:var(--color-page)}
.portrait-action:focus-visible,.portrait-presets button:focus-visible{outline:2px solid var(--color-accent,#1669bd);outline-offset:2px}
.portrait-upload{flex-wrap:wrap;gap:8px}
.portrait-notice{color:var(--color-accent,#1669bd);font-weight:550}
.portrait-screen-reader{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;clip-path:inset(50%);border:0}
.inline-error{margin:0 0 7px}
</style>
