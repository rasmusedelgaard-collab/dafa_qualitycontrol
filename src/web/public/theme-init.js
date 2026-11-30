// Applies the saved theme before the first paint (no flash of the wrong theme). A plain script,
// not inline, so the Content-Security-Policy (script-src 'self') allows it. Default: the device's.
(function () {
  var dark = false;
  try {
    var pref = localStorage.getItem('dafa.theme') || 'system';
    dark = pref === 'dark' || (pref !== 'light' && !!window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  } catch (e) {
    try {
      dark = !!window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch (e2) {
      dark = false;
    }
  }
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  if (dark) {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', '#0f1620');
  }
})();
