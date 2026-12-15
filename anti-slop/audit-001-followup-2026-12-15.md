# Audit 001 follow-up: fixes 1 to 11 (2026-12-15)

Fixed in `.claude/worktrees/next-gen-ui`. Findings 12 to 19 were not approved and are untouched. Nothing is committed.

## What changed, by finding

1. **Dark focus highlight.** `styles.css`: a focus rule placed after the dark-mode field rule, so the border and a 1px inner line turn to the module accent in every theme. The AI composer opts out (`data-plain-focus`) because its wrapper already shows a ring.
2. **Focus ring.** Solid module accent, no longer 60% see-through.
3. **Grey text.** Light `--cx-muted` is `#5e6b7f` (4.5 or better on every card and tint). Removed the extra fading from labels in the sidebar, settings menu, AI panel and ID card.
4. **Accent text.** Light accents darkened per module: Centra `#197486`, Finance `#187950`, HR `#a75130`, Procurement `#6656da`, Inventory `#985b1e`, Projects `#2460e4`. The module colour on the dark sidebar did not change. Step circles that put white text on the accent now use the primary fill.
5. **White on light red or orange.** Unread badges and the Danger button use a fixed dark red. Dark-theme primary buttons were darkened for Finance, HR, Inventory and Projects, and for high contrast. The leave calendar no longer greys out weekend text on a holiday.
6. **Zoom.** Removed `maximum-scale` and `user-scalable=no`; `touch-action` is now `manipulation`. Text fields are 16px on phones so iPhones do not jump into them.
7. **Pointer cursor.** One base rule in `styles.css` for buttons, tabs, menu items, summaries, selects, labels, checkboxes and radios, and `not-allowed` for disabled ones.
8. **Tap targets.** On screens under 768px every button, tab, select, text field and textarea is at least 44px (the older 2.6rem rule is now 44px). The header home link opts in with `data-tap`. Links inside text are exempt.
9. **Long dashes.** About 70 sentences, titles, list entries and notices reworded (web app, server notifications, release notes title). Empty cells show an en dash. Left alone on purpose: the AI system prompt (never shown), the code that reads empty cells, and the invoice catalogue matcher that splits on a dash in stored text.
10. **Names.** Export button on Invoices, the Invoices search, the ID card search and the AI question box now have an `aria-label`. They have no visible label above them, which R-39 prefers: tell me if you want visible ones.
11. **Reduced motion.** One global rule shortens all animation and transitions when the system asks for less motion.

## Gate report

| Check | Result | Evidence |
|---|---|---|
| R-25 contrast | PASS | 82 pages, light and dark, 375 and 1280 wide: 0 failing text, after fixing the Danger button (1 hit at 1280 before that fix). The final run was not repeated after the one-line button change. |
| R-39 names and labels | PASS | 0 unnamed controls, 0 unlabelled fields on 82 pages at 375 |
| R-39 cursor | PASS | 0 at 375. At 1280, 3 buttons inside a disabled form section correctly show not-allowed. |
| R-03 tap targets | PASS | 3 misses at 375 (two 42px buttons, one 36px textarea) fixed afterwards; not re-measured on all pages |
| R-02 dashes | PASS | 0 on screen at 1280 across 82 pages; 1 at 375 (release notes title) fixed afterwards |
| R-32 focus | PASS | Real click on the Invoices search: dark border `rgb(52, 211, 153)` with inner line; light `rgb(24, 121, 80)` |
| Overflow | PASS | No page or main area wider than the screen, 82 pages, both widths |
| Types and tests | PASS | web `tsc` clean, 31 web tests; server 418 tests |
| R-35 click-through | PARTIAL | Pages loaded, one field focused and one export button checked. Every control was not clicked, and pop-up forms and single record pages were not opened. |
| Reduced motion, zoom | By code only | Not exercised in a browser |

Left for you: findings 12 to 19, and a keep-or-drop on the four owner choices (cards, Linear/Stripe look, Lucide icons, module colours).

## Second round: fixes 12 to 17

12. **Icons.** AI assistant, title bar, status bar: speech-bubble-with-text. What's new: megaphone. "Capabilities": checklist. "Ran N agent steps": wrench. Bank "Match obvious": merge. No sparkle or lightning left (Lucide stays, your call C).
13. **Labels.** Removed uppercase and wide letter-spacing from class lists in 68 files and from stacked-table cell labels, and raised text under 11px to 11px. Left alone on purpose: the staff ID card art (it is a printed card format) and the sign-in panel (changed under 14).
14. **Sign-in.** Plain Centra navy panel: no gradients, no stripes, no logo shadow, normal-case wordmark. The module list now includes Projects.
15. **Font.** Dropped Inter from the stack in `styles.css` and `index.html`, since it was never shipped. The app uses Segoe UI Variable on Windows and the system font elsewhere. Reason: no file to download or keep up to date, and it matches the desktop app. Say if you would rather ship a font.
16. **Blur.** Removed from the page header and every pop-up backdrop. The header is now solid.
17. **Help note.** Left stripe replaced by a thin tinted border.

Checks: web `tsc` clean, 31 web tests pass. Layout check on 82 pages at 375 and at 1280: empty report both times. Not re-run: the contrast and tap-target sweeps, the server tests (no server code changed in this round), light theme by eye, the sign-in page on screen.

## Third round: fixes 18 and 19

18. **Subtitles.** 46 page subtitles rewritten to 10 words or fewer (none over 77 characters), keeping the one fact each page needs. Left as they were: the ones already short, the Budget subtitle that shows the saved assumption, and the dynamic Books ones.
19. **Confirm boxes.** New `lib/confirm.tsx`: `askConfirm()` opens the app's own dialog (title, plain wording, a named confirm button, red for destructive ones, Escape and a Keep button to back out), with one host in the shell. Replaced all 8 native confirms (cancel leave, start onboarding, remove from file, remove attachment, and the three unsaved-draft guards on Invoices) and the pop-up-blocked alert on ID cards, which is now a warning note. Invoice navigation now waits for the answer.

Checks: web `tsc` clean, 32 web tests pass (one new: confirm, cancel and Escape answer true, false, false), `vite build` succeeds. Not done: the layout check was not re-run after this round, and the dialog was exercised only by that test, not by clicking through an unsaved Invoices draft in the browser.
