// These settings existed on this origin before the product adopted the Smark name.
// Copy only known preferences, never credentials; the canonical value always wins.
const preferenceNames = ["theme", "themeMode", "preferences", "sidebar", "sidebarWidth", "pinned", "recent-models"];
export function adoptSmarkPreferences(storage) {
  for (const name of preferenceNames) {
    const target = "smark." + name;
    if (storage.getItem(target) !== null) continue;
    const value = storage.getItem("semanote." + name);
    if (value !== null) storage.setItem(target, value);
  }
}
