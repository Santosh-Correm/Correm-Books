// Applies the saved theme before the first paint (no flash). UI preference only.
(function () {
  try {
    var t = localStorage.getItem('cb-theme');
    // Dark when nothing is stored (Common UI checklist 2.4); "system" follows the device.
    var dark = t === null || t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (dark) document.documentElement.classList.add('dark');
  } catch (e) {}
})();
