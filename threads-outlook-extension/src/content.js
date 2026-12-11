(() => {
  'use strict';

  const DEFAULT_SETTINGS = {
    enabled: true,
    blurMedia: true,
    hoverPeek: true,
    externalPrefix: true,
    disguiseTab: true,
    accountEmail: 'work@company.com.tw',
    recipientName: '目前使用者',
    tabTitle: '郵件 - Outlook',
    theme: 'outlook'
  };

  const OUTLOOK_FAVICON_DATA_URI =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect x='9' y='5' width='20' height='22' rx='2' fill='%2328a8ea'/%3E%3Cpath d='M9 11l10 7 10-7v14a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2V11z' fill='%231490df'/%3E%3Cpath d='M9 9l10 7.5L29 9' fill='none' stroke='%230c549c' stroke-width='1.5'/%3E%3Crect x='2' y='7' width='18' height='18' rx='2.5' fill='%230f6cbd'/%3E%3Ccircle cx='11' cy='16' r='4.8' fill='none' stroke='%23ffffff' stroke-width='2.6'/%3E%3C/svg%3E";

  const GMAIL_FAVICON_DATA_URI =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cpath d='M4 9v15a2 2 0 0 0 2 2h4V14z' fill='%234285f4'/%3E%3Cpath d='M22 26h4a2 2 0 0 0 2-2V9l-6 5z' fill='%2334a853'/%3E%3Cpath d='M22 8v6l6-5V8a3 3 0 0 0-4.8-2.4z' fill='%23fbbc04'/%3E%3Cpath d='M10 14V8l6 4.5L22 8v6l-6 4.5z' fill='%23ea4335'/%3E%3Cpath d='M4 8v1l6 5V8L8.8 5.6A3 3 0 0 0 4 8z' fill='%23c5221f'/%3E%3C/svg%3E";
  const OUTLOOK_DEFAULT_TITLE = '郵件 - Outlook';

  let settings = { ...DEFAULT_SETTINGS };
  let ui = null;
  let observer = null;
  let titleObserver = null;
  let scrapeTimer = null;
  let originalTitle = document.title;
  let originalFaviconHrefs = [];
  let lastUrl = location.href;

  function hasChromeStorage() {
    return typeof chrome !== 'undefined' && Boolean(chrome.storage?.sync);
  }

  function loadSettings() {
    return new Promise((resolve) => {
      if (!hasChromeStorage()) {
        resolve({ ...DEFAULT_SETTINGS });
        return;
      }
      chrome.storage.sync.get(Object.keys(DEFAULT_SETTINGS), (data) => {
        resolve({ ...DEFAULT_SETTINGS, ...(data || {}) });
      });
    });
  }

  function saveSettings(partial) {
    settings = { ...settings, ...partial };
    if (hasChromeStorage()) {
      chrome.storage.sync.set(partial);
    }
    syncBootCache();
  }

  // boot.js (document_start) can't wait for async chrome.storage, so mirror the
  // few settings it needs into synchronous localStorage.
  function syncBootCache() {
    try {
      localStorage.setItem(
        'to-outlook-boot',
        JSON.stringify({
          enabled: Boolean(settings.enabled),
          disguiseTab: Boolean(settings.disguiseTab),
          tabTitle: currentTabTitle(),
          theme: isGmail() ? 'gmail' : 'outlook'
        })
      );
    } catch (_) {}
  }

  function isGmail() {
    return settings.theme === 'gmail';
  }

  function applyThemeClass(active) {
    document.documentElement.classList.toggle('to-theme-gmail', Boolean(active) && isGmail());
  }

  function currentTabTitle() {
    const custom = settings.tabTitle || OUTLOOK_DEFAULT_TITLE;
    // Keep a user-customised title; only swap the stock Outlook one.
    if (isGmail() && custom === OUTLOOK_DEFAULT_TITLE) {
      return `Inbox - ${settings.accountEmail || 'work@company.com.tw'} - Gmail`;
    }
    return custom;
  }

  function currentFavicon() {
    return isGmail() ? GMAIL_FAVICON_DATA_URI : OUTLOOK_FAVICON_DATA_URI;
  }

  function enforceTabDisguise() {
    const targetTitle = currentTabTitle();
    if (document.title !== targetTitle) {
      if (!originalTitle || originalTitle === targetTitle) {
        originalTitle = 'Threads';
      }
      document.title = targetTitle;
    }

    const fav = currentFavicon();
    const ourIcons = [OUTLOOK_FAVICON_DATA_URI, GMAIL_FAVICON_DATA_URI];
    const icons = Array.from(document.querySelectorAll('link[rel*="icon"]'));
    for (const el of icons) {
      const href = el.getAttribute('href');
      if (href === fav) continue;
      // Remember the real Threads icon, never one of our own (theme switch).
      if (el.dataset.toDisguise !== '1' && !ourIcons.includes(href) &&
          !originalFaviconHrefs.some((o) => o.el === el)) {
        originalFaviconHrefs.push({ el, href });
      }
      el.setAttribute('href', fav);
    }
    if (!icons.length && document.head) {
      const link = document.createElement('link');
      link.rel = 'icon';
      link.href = fav;
      link.dataset.toDisguise = '1';
      document.head.appendChild(link);
    }
  }

  function applyTabDisguise(active) {
    const shouldDisguise = active && settings.disguiseTab;
    const targetTitle = currentTabTitle();

    if (shouldDisguise) {
      enforceTabDisguise();

      // Watch the whole <head>: Threads (React) replaces the <title> element and
      // re-inserts icon links on SPA navigation, so observing only the original
      // <title> node misses those changes and the real title flashes back.
      if (!titleObserver && document.head) {
        titleObserver = new MutationObserver(() => {
          if (settings.enabled && settings.disguiseTab) enforceTabDisguise();
        });
        titleObserver.observe(document.head, { childList: true, characterData: true, subtree: true });
      }
    } else {
      if (titleObserver) {
        titleObserver.disconnect();
        titleObserver = null;
      }
      if (originalTitle && document.title === targetTitle) {
        document.title = originalTitle;
      }
      if (originalFaviconHrefs.length) {
        originalFaviconHrefs.forEach(({ el, href }) => {
          if (el && href) el.setAttribute('href', href);
        });
      }
      document.querySelectorAll('link[data-to-disguise="1"]').forEach((el) => el.remove());
    }
  }

  function scheduleScrape(delay = 220) {
    if (!settings.enabled || !ui) return;
    clearTimeout(scrapeTimer);
    scrapeTimer = setTimeout(() => {
      if (!settings.enabled || !ui || !window.TO_PARSER) return;
      const scraped = window.TO_PARSER.scrapePage();
      ui.ingestScrapedData(scraped);
    }, delay);
  }

  function startObserver() {
    if (observer) return;
    observer = new MutationObserver((mutations) => {
      if (!settings.enabled) return;
      // React hydration / re-render of <body> can wipe our injected root.
      // Without this the UI silently disappears and Threads shows through.
      if (ui && (!ui.root || !document.contains(ui.root))) {
        ui.root = null;
        ui.mount();
      }
      let relevant = false;
      for (const m of mutations) {
        if (m.target?.closest?.('#to-outlook-root')) continue;
        if (m.addedNodes.length === 0 && m.removedNodes.length === 0) continue;
        relevant = true;
        break;
      }
      if (relevant) scheduleScrape(420);
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true
    });
  }

  function stopObserver() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    clearTimeout(scrapeTimer);
  }

  function syncMessagesView(forceRaw) {
    if (typeof forceRaw === 'boolean') {
      ui?.setRawMessagesMode?.(forceRaw);
    }
    const onMessages = Boolean(settings.enabled) &&
      Boolean(window.TO_PARSER?.isMessagesPage?.());
    const showRaw = onMessages && Boolean(ui?.rawMessagesMode) && !ui?.bossMode;
    document.documentElement.classList.toggle('to-messages-view', showRaw);
    ui?.setMessagesView?.(onMessages, showRaw);
    return showRaw;
  }

  function activate() {
    document.documentElement.classList.add('to-outlook-active');
    document.documentElement.classList.remove('to-outlook-boot');
    applyThemeClass(true);
    if (!ui) {
      ui = new window.TO_OUTLOOK_UI(settings);
    } else {
      ui.updateSettings(settings);
    }
    ui.mount();
    syncMessagesView();
    applyTabDisguise(true);
    startObserver();
    scheduleScrape(50);
    // Secondary passes to catch async React hydration
    setTimeout(() => scheduleScrape(0), 900);
    setTimeout(() => scheduleScrape(0), 2200);
  }

  function deactivate() {
    document.documentElement.classList.remove('to-outlook-active', 'to-outlook-boot', 'to-theme-gmail', 'to-messages-view');
    ui?.setMessagesView?.(false);
    stopObserver();
    if (ui) {
      ui.unmount();
    }
    applyTabDisguise(false);
  }

  function applySettings(nextPartial) {
    const prevEnabled = settings.enabled;
    settings = { ...settings, ...nextPartial };
    syncBootCache();

    if (settings.enabled) {
      if (!prevEnabled || !document.documentElement.classList.contains('to-outlook-active')) {
        activate();
      } else {
        applyThemeClass(true);
        ui?.updateSettings(settings);
        applyTabDisguise(true);
      }
    } else if (prevEnabled || document.documentElement.classList.contains('to-outlook-active')) {
      deactivate();
    }
  }

  // Track SPA URL changes on Threads
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      if (settings.enabled) {
        const showRaw = syncMessagesView();
        if (!showRaw) {
          scheduleScrape(450);
          setTimeout(() => scheduleScrape(0), 1400);
        }
      }
    }
  }, 350);

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg) return;
      if (msg.type === 'SETTINGS_UPDATED') {
        applySettings(msg.settings || {});
        sendResponse?.({ ok: true });
      } else if (msg.type === 'TOGGLE_BOSS_MODE') {
        if (!settings.enabled) {
          saveSettings({ enabled: true });
          activate();
        }
        ui?.toggleBossMode();
        sendResponse?.({ ok: true, bossMode: Boolean(ui?.bossMode) });
      } else if (msg.type === 'GET_STATUS') {
        sendResponse?.({
          enabled: settings.enabled,
          bossMode: Boolean(ui?.bossMode),
          postCount: ui?.feedOrder?.length || 0
        });
      }
    });
  }

  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync') return;
      const patch = {};
      for (const [k, v] of Object.entries(changes)) {
        patch[k] = v.newValue;
      }
      applySettings(patch);
    });
  }

  window.TO_CONTENT = {
    setEnabled(val) {
      saveSettings({ enabled: Boolean(val) });
      applySettings({ enabled: Boolean(val) });
    },
    updateOption(key, val) {
      saveSettings({ [key]: val });
      applySettings({ [key]: val });
    },
    forceRescrape() {
      scheduleScrape(30);
    },
    syncMessagesView(forceRaw) {
      return syncMessagesView(forceRaw);
    },
    getUI() {
      return ui;
    }
  };

  async function init() {
    settings = await loadSettings();
    syncBootCache();
    if (settings.enabled) {
      activate();
    } else {
      document.documentElement.classList.remove('to-outlook-boot', 'to-theme-gmail');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
