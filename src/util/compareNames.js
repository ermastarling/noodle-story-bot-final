// The one order for names in pickers: alphabetical, ignoring case.
export function compareNames(a, b) {
  return String(a ?? "").localeCompare(String(b ?? ""), "en", { sensitivity: "base" });
}
