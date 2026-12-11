# Bookmarks Fixer – changelog

## 1.0.2
### Improved – reaching folders while dragging
- **The bin no longer shrinks the folder list.** "Drop here to delete" now floats over the "New folder" row, so the tree doesn't jump or lose height when a drag starts.
- **Recent stays on one line.** Chips no longer wrap onto 2–3 rows; the row scrolls sideways (wheel/trackpad, or hold a drag near either end). Keys 1–9 still work.
- **Visible "Scroll up / Scroll down" bars while dragging** at the top and bottom of the Move to and Browse trees. Hover one to scroll; each appears only when there's more to see in that direction.
- **Hover to open a folder while dragging.** Hold over a closed folder for about half a second and it opens. Afterwards, folders opened this way close again, except the path to where you dropped.

### Security review
- No changes needed. Strict CSP (no remote code, no network access), no message listeners, other extensions and sites can't connect, only safe link types are opened, imports are parsed inertly with size limits, and user data is never written as HTML. Drops are only accepted from drags started inside the extension.

## 1.0.1
### Fixed
- **Drag and drop: folders lower in the list were unreachable.** While dragging, holding the pointer near the top or bottom of the "Move to" tree (or the Browse tree, or the list when reordering) now scrolls it. The closer to the edge, the faster it scrolls.
- **A different bookmark looked selected after a move.** After moving several bookmarks (or any drag and drop), the bookmark after them was left highlighted. Now nothing stays highlighted; the arrow keys still continue from where you were. Auto-advance after a single click move is unchanged.
- **Stray highlight after switching views or searching.** The first row is no longer highlighted when you didn't pick it.
- **Import ("Same places as the original") failed for bookmarks going into existing folders.** It called a missing function, so those bookmarks were counted as "couldn't be added". Duplicate checking now works, and same-named folders inside one import file are combined.
- **Popup:** pressing Enter with no matching folder no longer saves into a hidden folder; double-click / repeated Enter can't save the page twice; Undo can't run twice.
- A cancelled reorder drag (Esc) no longer leaves a stale drop target behind.

### Added
- About: install guide for Chrome, Brave, Opera and Vivaldi (load from GitHub), contact email, and author credit.
- Settings footer shows the author and contact.
