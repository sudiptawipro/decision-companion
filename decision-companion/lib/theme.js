// Applies the saved theme before the panel paints. "system" (default) follows the OS.
(function () {
  const KEY = "dc-theme";
  const get = () => { try { return localStorage.getItem(KEY) || "system"; } catch { return "system"; } };
  const apply = (t) => {
    if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
    else delete document.documentElement.dataset.theme;
  };
  const isDark = () => document.documentElement.dataset.theme === "dark" ||
    (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);
  const set = (t) => { try { localStorage.setItem(KEY, t); } catch {} apply(t); };
  apply(get());
  window.DCTheme = { get, set, isDark, toggle: () => set(isDark() ? "light" : "dark") };
})();
