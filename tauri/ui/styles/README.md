# Styles

`index.html` loads these in order. Each sheet refines the ones before it, so the order
matters: a later rule wins over an earlier one of the same specificity.

| Sheet | What it holds |
|---|---|
| `tokens.css` | Every colour, size and radius, light and dark. Change colours here. |
| `base.css` | Base elements, controls, the Timeline grid, the activity pane, popovers, dialogs, pages, Settings |
| `shell.css` | The 1.1 window shell: source-list sidebar, title bar, caption buttons, sidebar tiles |
| `calendar-panel.css` | Google Calendar side panel (`cal-` classes) |
| `polish.css` | The 2.1 polish pass over the shared look |
| `things-panel.css` | Things side panel (`th-` classes) |
| `pages.css` | Overview, Insights, Month and Range, Weekly Review, and later page fixes |
| `settings.css` | Settings layout |
| `macrotrack-panel.css` | MacroTrack side panel (`mt-` classes) |
| `forced-colors.css` | Windows High Contrast: keeps activity colours, marks state with Highlight |

These were one 13,842-line `app.css`, split at its own section banners without changing a
rule. `node tauri/tests/readme-shots.mjs --all --out <dir>` captures every page, Settings
tab and panel in both themes plus High Contrast; run it before and after a CSS change and
compare the folders to see exactly what moved.

Not done yet: cascade layers (`@layer`). Putting `base.css` in a layer changed Settings ›
Activities and the keyboard shortcuts sheet, because some of its rules win today on
specificity over later, simpler rules. Those need untangling first.
