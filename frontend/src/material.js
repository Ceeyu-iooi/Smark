// Appearance is a device preference, independent of shared annotations and light/dark mode.
export const materialKey = "smark.material";
export const materialChoices = [
  { value: "classic", label: "经典" },
  { value: "neo", label: "新粗野主义" },
  { value: "glass", label: "液态玻璃" },
];

export function normalizeMaterial(value) {
  return materialChoices.some(choice => choice.value === value) ? value : "classic";
}

export function applyMaterial(root, value) {
  const next = normalizeMaterial(value);
  if (next === "classic") delete root.dataset.material;
  else root.dataset.material = next;
  return next;
}

export function setMaterial(value) {
  const next = applyMaterial(document.documentElement, value);
  try { localStorage.setItem(materialKey, next); } catch { /* This tab stays usable in private mode. */ }
  window.dispatchEvent(new Event("smark:materialchange"));
}

export function initMaterial() {
  const root = document.documentElement;
  try { applyMaterial(root, localStorage.getItem(materialKey)); } catch { applyMaterial(root, null); }
  window.addEventListener("storage", event => {
    if (event.key !== materialKey && event.key !== null) return;
    if (event.storageArea !== localStorage) return;
    applyMaterial(root, event.key === null ? null : event.newValue);
    window.dispatchEvent(new Event("smark:materialchange"));
  });
}
