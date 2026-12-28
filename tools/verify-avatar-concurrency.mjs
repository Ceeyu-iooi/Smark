/** Bounded avatar race regression in an explicitly disposable, authenticated test workspace. */
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";

if (process.env.SEMANOTE_ISOLATED_TEST !== "true")
  throw new Error("Run only with an isolated database: SEMANOTE_ISOLATED_TEST=true");
const base = new URL(process.env.SEMANOTE_TEST_URL ?? "http://127.0.0.1:18090");
if (!["localhost", "127.0.0.1", "[::1]"].includes(base.hostname))
  throw new Error("Isolated avatar verification requires a loopback test host.");
const adminPassword = process.env.SEMANOTE_TEST_PASSWORD;
if (!adminPassword) throw new Error("Set the isolated administrator password.");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAABcAAAANCAIAAADNBWIKAAAAH0lEQVR4nGPULDjPQDFgotwIhlFTcIHR0MUOhl+4AAAuSQGCOxs/CQAAAABJRU5ErkJggg==", "base64");
const call = (path, cookie, body, headers={}) => fetch(new URL("/api/v1"+path, base), {
  method:body === undefined ? "GET" : "POST",
  headers:{ ...(cookie ? {Cookie:cookie} : {}), "Content-Type":"application/json", ...headers },
  body:Buffer.isBuffer(body) ? body : body === undefined ? undefined : JSON.stringify(body),
  signal:AbortSignal.timeout(20000)
});
async function ok(response) {
  const result = await response.json();
  assert.equal(response.status, 200, result.error?.code ?? "request failed");
  return result;
}
async function login(username, password) {
  const response = await call("/auth/login", null, {username,password});
  await ok(response);
  return response.headers.get("set-cookie").split(";")[0];
}
const admin = await login("admin", adminPassword);
const username = "avatar_" + randomBytes(6).toString("hex");
const password = randomBytes(18).toString("hex");
const { id } = await ok(await call("/users", admin, {username,password,role:"member"}));
const member = await login(username,password);
try {
  const upload = async () => ok(await call("/auth/avatar/upload", member, png, {
    "Content-Type":"image/png", "X-Workspace-User":id
  }));
  const preset = n => call("/auth/avatar", member, {userId:id,avatar:n % 8}).then(ok);
  // Four small concurrent rounds include both exclusive mutations of the same user row.
  for (let round=0; round<4; round++) {
    await Promise.all(Array.from({length:8}, (_,n) => n % 2 ? upload() : preset(n + round)));
    const profile = await ok(await call("/auth/me", member));
    assert.equal(profile.id,id);
    assert.ok(Number.isInteger(profile.avatar) && profile.avatar>=0 && profile.avatar<8);
    if (profile.avatarRevision) {
      const image = await call("/auth/avatars/"+id+"/"+profile.avatarRevision, admin);
      assert.equal(image.status,200);
      assert.equal(image.headers.get("Content-Type"),"image/png");
      const bytes=Buffer.from(await image.arrayBuffer());
      // PNG IHDR width and height; never retain original uploaded dimensions.
      assert.equal(bytes.readUInt32BE(16),192);
      assert.equal(bytes.readUInt32BE(20),192);
    }
  }
  const uploaded = await upload();
  await preset(3);
  assert.equal((await call("/auth/avatars/"+id+"/"+uploaded.avatarRevision,admin)).status,404);
  const last = await ok(await call("/auth/me",member));
  assert.equal(last.avatar,3);
  assert.equal(last.avatarRevision,undefined);
  console.log("PASS 32 concurrent mutations, consistent settled profile and PNG, obsolete custom avatar removed");
} finally {
  await ok(await call("/users/"+id, admin, {remove:true}));
}
