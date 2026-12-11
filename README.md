# Bookmarks Fixer

Bookmarks Fixer is a fast, local-only browser extension (Manifest V3) for organizing messy bookmarks, removing duplicates, cleaning up folders, saving pages into the right folder, and migrating bookmarks between browsers with your folder hierarchy and order intact.

## Features

- **Fast Bookmark Sorting:** Click a bookmark, click a destination folder, and auto-advance moves straight to the next bookmark. Supports drag-and-drop (with edge auto-scroll and hover-to-open folders), multi-select (`Ctrl` / `Shift` + click), recent folder shortcuts (`1`–`9`), and folder search (`M`).
- **Import & Export (Backup & Cross-Browser Migration):**
  - **Bookmarks Fixer (`.json`):** Keeps your exact folder hierarchy, subfolders, and bookmark order intact — ideal for backing up or moving bookmarks between Chromium browsers (e.g., Microsoft Edge ↔ Google Chrome ↔ Brave).
  - **Standard Bookmarks (`.html`):** Compatible with any browser's built-in import/export, including Firefox and Safari.
  - Choose to import into the same top-level places as the original (combining same-named folders and skipping links you already have) or inside a new folder.
- **Auto-Sort Rules:** Create rules that match links or titles to suggest the right folder (`Enter` to accept) or apply rules across your list.
- **Duplicate Clean-Up:** Find duplicate links and keep one copy in one click, with options to ignore `http`/`https`, `www.`, and tracking parameters (`utm_*`, `fbclid`, `gclid`, `msclkid`, etc.).
- **Folder Clean-Up:** Find and delete empty folders (including folders that only contain other empty folders), and merge folders that share the same name in the same location.
- **Quick-Save Popup (`Alt+Shift+S`):** Save the current page directly into a suggested, recent, or searched folder from the toolbar — with instant Undo.
- **Search, Reorder & Edit:** Search by title, link, or folder (`/`), edit titles and URLs (`F2`), sort a folder A–Z, drag bookmarks into a custom order, and undo actions with `Ctrl+Z`.
- **Light & Dark Mode:** Follows your system theme or switches manually (`T`).

## Supported Browsers

| Browser | Status |
| --- | --- |
| Microsoft Edge, Google Chrome, Brave (Chromium 116+) | Supported |
| Opera, Vivaldi | Should work (Chromium) |
| Firefox, Safari, mobile browsers | Not supported |

## Install from GitHub (Load Unpacked)

1. Open [https://github.com/builtbyanas18/bookmarks-fixer](https://github.com/builtbyanas18/bookmarks-fixer), click **Code**, then **Download ZIP**.
2. Unzip the file into a permanent folder (do not delete it later, as the browser loads the extension from there).
3. Open your browser's extensions page:
   - **Chrome:** `chrome://extensions`
   - **Edge:** `edge://extensions`
   - **Brave:** `brave://extensions`
   - **Opera:** `opera://extensions`
   - **Vivaldi:** `vivaldi://extensions`
4. Enable **Developer mode**.
5. Click **Load unpacked** and select the unzipped folder (the one containing `manifest.json`).
6. Pin Bookmarks Fixer to your toolbar and press `Alt+Shift+B` to open the organizer.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Alt+Shift+B` | Open Bookmarks Fixer (from any tab) |
| `Alt+Shift+S` | Save the current page into a folder (from any tab) |
| `/` | Focus search |
| `Up` / `Down` | Move through bookmarks (`Shift` extends selection) |
| `Enter` | Accept suggested folder (or find a folder) |
| `M` | Find a folder, then press `Enter` to move |
| `1`–`9` | Move to a recent folder |
| `N` | Create a new folder (moves selected bookmarks into it) |
| `Ctrl+A` / `Space` / `Esc` | Select all / toggle one / clear selection |
| `Ctrl+Z` | Undo |
| `Delete` | Delete selected items |
| `F2` / `O` | Edit title and link / open in background tab |
| `T` | Switch theme (System → Light → Dark) |

## Privacy & Security

- **100% Local:** No external servers, no accounts, no analytics, and no network access (`connect-src 'none'`). Everything stays inside your browser.
- **Minimal Permissions:** Uses `bookmarks`, `storage`, `favicon`, and `activeTab` (reads the active tab's title and URL only when you click the toolbar button or press `Alt+Shift+S`).
- **Hardened Extension:** Strict Content Security Policy (no remote code), `externally_connectable` locked down so websites and other extensions cannot interact with it, inert import parsing with a 25 MB limit, and dangerous link schemes (`javascript:`, `data:`) are never imported, saved, or opened.

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for release notes and version history.

## Contact

- **Author:** Anas
- **Email:** [techtasuku@gmail.com](mailto:techtasuku@gmail.com)
- **Repository:** [https://github.com/builtbyanas18/bookmarks-fixer](https://github.com/builtbyanas18/bookmarks-fixer)
