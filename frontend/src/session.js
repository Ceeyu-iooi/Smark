import { ref } from "vue";
import { send } from "./api.js";
export const sessionUser = ref(null);

export async function endSession() {
  try {
    await send("/auth/logout", {});
  } catch (error) {
    // An expired or revoked session is already signed out. Other failures must remain visible.
    if (error.status !== 401) throw error;
  }
}
