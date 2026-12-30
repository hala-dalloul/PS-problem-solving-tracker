(() => {
  'use strict';

  const key = 'daily-ac:theme';
  const toggle = document.getElementById('theme-toggle');
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  let preference;

  try {
    preference = localStorage.getItem(key);
  } catch {
    // Theme selection still works until the page is closed.
  }

  function apply() {
    const dark = preference ? preference === 'dark' : system.matches;
    const root = document.documentElement;
    root.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue('--page').trim();
    toggle.setAttribute('aria-pressed', String(dark));
  }

  toggle.addEventListener('click', () => {
    preference = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem(key, preference);
    } catch {
      // Local storage is optional for the current view.
    }
    apply();
  });

  system.addEventListener('change', apply);
  apply();
})();
