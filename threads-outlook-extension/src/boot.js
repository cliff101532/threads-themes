// Runs at document_start, before Threads paints anything.
// Synchronously marks <html> so outlook.css can cover the page immediately,
// instead of waiting for document_idle + async chrome.storage.
(() => {
  'use strict';

  const BOOT_KEY = 'to-outlook-boot';
  const root = document.documentElement;

  let cache = { enabled: true, disguiseTab: true, tabTitle: '郵件 - Outlook' };
  try {
    const raw = localStorage.getItem(BOOT_KEY);
    if (raw) cache = { ...cache, ...JSON.parse(raw) };
  } catch (_) {}

  if (!cache.enabled) return;

  root.classList.add('to-outlook-boot');
  if (cache.theme === 'gmail') root.classList.add('to-theme-gmail');

  // Keep the tab title disguised from the very first frame until content.js takes over.
  if (cache.disguiseTab) {
    const title = cache.tabTitle || '郵件 - Outlook';
    const enforce = () => {
      if (document.title !== title) document.title = title;
    };
    const mo = new MutationObserver(() => {
      if (!root.classList.contains('to-outlook-boot')) {
        mo.disconnect();
        return;
      }
      enforce();
    });
    mo.observe(root, { childList: true, subtree: true, characterData: true });
    enforce();
  }

  // Failsafe: if content.js never activates (error / extension reloaded),
  // don't leave the user staring at a blank overlay forever.
  setTimeout(() => {
    if (!root.classList.contains('to-outlook-active')) {
      root.classList.remove('to-outlook-boot', 'to-theme-gmail', 'to-messages-view');
    }
  }, 10000);
})();
