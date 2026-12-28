/** Prefer the current deployment namespace. Keep old environment files working unchanged. */
export function smarkEnv(name, env = process.env) {
  return env["SMARK_" + name] ?? env["SEMANOTE_" + name];
}
