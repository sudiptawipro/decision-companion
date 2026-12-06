// Service worker: opens the side panel from the toolbar button, and captures pages from
// the right-click menu and the keyboard shortcut. Both of those grant temporary access
// (activeTab) to whatever site the person is on, so capture works beyond the supported stores.
import { extractPage } from "./lib/extract.js";

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((e) => console.warn("setPanelBehavior failed", e));

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "dc-capture",
      title: "Add this page to my decision",
      contexts: ["page"]
    });
  });
});

async function captureTab(tab) {
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractPage
    });
    await chrome.storage.local.set({
      pendingCapture: { status: "ok", raw: res.result, at: Date.now() }
    });
  } catch (e) {
    await chrome.storage.local.set({
      pendingCapture: { status: "error", error: String(e && e.message ? e.message : e), at: Date.now() }
    });
  }
}

function openAndCapture(tab) {
  if (!tab || tab.id === undefined) return;
  // sidePanel.open must be called synchronously inside the user gesture.
  chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  captureTab(tab);
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "dc-capture") openAndCapture(tab);
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "capture-page") openAndCapture(tab);
});
