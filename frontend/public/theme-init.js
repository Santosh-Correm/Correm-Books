// Applies the saved theme before the first paint (no flash). UI preference only.
(function () {
  try {
    var t = localStorage.getItem('cb-theme');
    var dark = t === 'dark' || ((t === null || t === 'system') && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (dark) document.documentElement.classList.add('dark');
  } catch (e) {}
})();
