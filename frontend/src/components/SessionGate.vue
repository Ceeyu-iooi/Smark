<script setup>
import Wordmark from "./Wordmark.vue";
import { defineAsyncComponent, onMounted, ref } from "vue";
import { request, send } from "../api.js";
import { sessionUser } from "../session.js";
import OrbFace from "./OrbFace.vue";
const App=defineAsyncComponent(()=>import("../App.vue"));
const DeveloperCenter=defineAsyncComponent(()=>import("./DeveloperCenter.vue"));
import logo from "../assets/semanote-logo.png";
const ready = ref(false), username = ref(""), password = ref(""), error = ref(""), busy = ref(false);
const developerPage = location.pathname.startsWith('/developer');
let initialWorkspace;
async function check() {
  try {
    const user = await request("/auth/me");
    // Fetch workspace data in parallel with the signed-in app bundle.
    if (!developerPage) initialWorkspace = request("/workspace").then(data => ({ data }), error => ({ error }));
    sessionUser.value = user;
  }
  catch (failure) { if (failure.status !== 401) error.value = failure.message; }
  finally { ready.value = true; }
}
const issues = ref({});
async function login() {
  if (busy.value) return;
  const name = username.value.trim(), fields = {};
  if (!name) fields.username = "请输入用户名";
  if (!password.value.trim()) fields.password = "请输入密码";
  issues.value = fields;
  error.value = "";
  const first = Object.keys(fields)[0];
  if (first) return document.getElementById("login-"+first)?.focus();
  busy.value = true;
  try {
    await send("/auth/login", {username: name, password: password.value});
    password.value = "";
    await check();
  } catch (failure) {
    error.value = failure.message;
  } finally { busy.value = false; }
}
onMounted(check);
</script>
<template>
  <Suspense v-if="sessionUser">
    <component :is="developerPage ? DeveloperCenter : App" v-bind="developerPage ? {} : { initialWorkspace }"/>
    <template #fallback><Skeleton :layout="developerPage ? 'list' : 'dashboard'"/></template>
  </Suspense>
  <main v-else class="session-page aurora">
    <section v-if="ready" class="entry-card">
      <form novalidate @submit.prevent="login">
        <header><img class="smark-symbol" :src="logo" width="34" height="34" alt=""/></header>
        <h1 aria-label="Smark"><Wordmark width="122" height="36"/></h1>
        <label>用户名<input class="form-control" id="login-username" v-model="username" autocomplete="username" maxlength="64" :aria-invalid="!!issues.username" @input="delete issues.username"/>
          <small role="alert">{{issues.username}}</small></label>
        <label>密码<input class="form-control" id="login-password" type="password" v-model="password" autocomplete="current-password" maxlength="256" :aria-invalid="!!issues.password" @input="delete issues.password"/>
          <small role="alert">{{issues.password}}</small></label>
        <small v-if="error" role="alert">{{error}}</small>
        <button class="entry-submit" :disabled="busy">{{busy?'请稍候…':'登录'}}</button>
        <a href="https://github.com/Ceeyu-iooi/Semanote-Agent" target="_blank" rel="noopener" aria-label="GitHub 项目主页"><svg width="24" viewBox="0 0 16 16"><path fill="currentColor" d="M8 0a8 8 0 0 0-2.5 15.6c.4.1.55-.17.55-.39v-1.5c-2.23.48-2.7-.95-2.7-.95-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.22 1.88.87 2.34.66.07-.52.28-.87.51-1.07-1.78-.2-3.65-.89-3.65-3.96 0-.88.32-1.59.83-2.15-.08-.2-.36-1.02.08-2.12 0 0 .68-.22 2.2.82a7.65 7.65 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.52.56.83 1.27.83 2.15 0 3.08-1.87 3.75-3.66 3.95.29.25.55.74.55 1.5v2.2c0 .22.15.49.55.39A8 8 0 0 0 8 0"/></svg></a>
      </form>
      <aside aria-hidden="true"><div class="entry-face"><OrbFace :state="busy?'busy':error?'failed':'idle'"/></div></aside>
    </section>
    <p v-else role="status">正在连接工作区…</p>
  </main>
</template>
