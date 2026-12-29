<script setup>
import { reactive, ref } from "vue";
import { send } from "../api.js";

const emit = defineEmits(["created"]);
const dialog = ref(null), busy = ref(false), error = ref("");
const initial = () => ({username:"", password:"", role:"member"});
const account = reactive(initial());
function open() {
  if (!dialog.value?.open) { Object.assign(account, initial()); error.value=""; dialog.value.showModal(); }
}
async function create() {
  if (busy.value) return;
  busy.value=true; error.value="";
  try {
    await send("/users", {...account, username:account.username.trim()});
    dialog.value.close();
    emit("created");
  } catch (failure) { error.value=failure.message; }
  finally { busy.value=false; }
}
defineExpose({open});
</script>
<template>
  <dialog ref="dialog" class="workspace-dialog member-create-dialog" aria-labelledby="member-create-title"
    @cancel="busy && $event.preventDefault()" @close="Object.assign(account, initial());error=''">
    <form @submit.prevent="create">
      <header><h2 id="member-create-title">添加成员</h2>
        <button class="close-button" type="button" aria-label="关闭" :disabled="busy" @click="dialog.close()">×</button>
      </header>
      <div class="dialog-body member-create-fields">
        <label>账号<input v-model.trim="account.username" class="form-control" required
          minlength="3" maxlength="64" pattern="[A-Za-z0-9_.\-]{3,64}" autocomplete="off"
          aria-describedby="member-account-rule" autofocus><small id="member-account-rule">3–64 位英文、数字或 ._-</small></label>
        <label>初始密码<input v-model="account.password" class="form-control" type="password"
          required minlength="12" maxlength="256" autocomplete="new-password" aria-describedby="member-password-rule">
          <small id="member-password-rule">至少 12 个字符</small></label>
        <label>角色<select v-model="account.role" class="form-select">
          <option value="member">普通成员</option><option value="admin">管理员</option></select></label>
        <p v-if="error" class="feedback error-feedback" role="alert">{{ error }}</p>
      </div>
      <footer><button type="button" class="btn btn-outline-secondary" :disabled="busy" @click="dialog.close()">取消</button>
        <button class="btn btn-primary" :disabled="busy">{{busy?"正在创建…":"创建成员"}}</button></footer>
    </form>
  </dialog>
</template>
