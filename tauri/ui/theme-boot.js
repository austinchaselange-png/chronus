// Applies the last resolved appearance before styles paint, so launch never flashes the wrong theme.
(function () {
  var theme = null;
  try {
    theme = localStorage.getItem('chrono-theme');
  } catch (error) {
    theme = null;
  }
  if (theme !== 'light' && theme !== 'dark')
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
})();
