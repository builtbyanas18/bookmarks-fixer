'use strict';
// Bookmarks Fixer service worker.
// - Toolbar button opens popup.html (save the current page).
// - Alt+Shift+B (command "open-organizer") opens or focuses the organizer tab.
// No message listeners; externally_connectable blocks other extensions and websites.
async function openOrganizer() {
  const url = chrome.runtime.getURL('organizer.html');
  try {
    const ctx = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] });
    if (ctx.length && ctx[0].tabId >= 0) {
      await chrome.tabs.update(ctx[0].tabId, { active: true });
      await chrome.windows.update(ctx[0].windowId, { focused: true });
      return;
    }
  } catch (e) { /* fall through */ }
  chrome.tabs.create({ url });
}
chrome.commands.onCommand.addListener((cmd) => { if (cmd === 'open-organizer') openOrganizer(); });
chrome.runtime.onInstalled.addListener(({ reason }) => { if (reason === 'install') openOrganizer(); });
