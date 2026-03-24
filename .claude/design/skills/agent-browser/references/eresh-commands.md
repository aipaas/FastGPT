# Eresh Component Commands

Use Eresh component commands when the UI is built with Eresh components and DOM locators are brittle or the component has hidden structure (tables, selects, cascaders, dialogs).

## When to use

- The app uses Eresh components (SfTable, SfSelect, SfCombo, SfCascader, SfDrawer, SfModal, etc.).
- You need semantic actions (select by value, set page, click row) instead of raw DOM clicks.
- You want structured feedback with verification status.

## Command format

```bash
agent-browser eresh <component>.<method> <selector> [options]
```

Examples:

```bash
agent-browser eresh table.getCellText ".sfis-grid" '[0,"name"]'
agent-browser eresh table.clickRow ".sfis-grid" '{"text":"Username"}'
agent-browser eresh pagination.setPage ".sf-pagination" --page 2
agent-browser eresh select.selectByValue ".sf-select" option-1
```

## Output and parsing

Eresh commands return a value plus a feedback block (success/verification/context). For scripts, always add `--json` and parse `value` and `feedback`.

```bash
agent-browser eresh table.getRowCount ".sfis-grid" --json
```

## Parameter conventions

- `<selector>` is a CSS selector for the component root.
- Structured parameters are JSON strings. Prefer single quotes to avoid shell escaping.
- Numeric options are flags such as `--page` and `--limit`.
- Some commands use `--type` and `--value` to specify lookup mode.

Examples:

```bash
agent-browser eresh table.getCellText ".sfis-grid" '[0,"name"]'
agent-browser eresh table.getRow ".sfis-grid" '{"text":"Alice"}'
agent-browser eresh select.isItemDisabled ".sf-select" --type value --value option-3
```

## Discover available components and methods

Always prefer CLI help for the authoritative list (it can change by version):

```bash
agent-browser help eresh
agent-browser help eresh.table
agent-browser help eresh.select
```

## Common component families (non-exhaustive)

- Form inputs: `input`, `inputNumber`, `search`, `editor`
- Selectors: `select`, `comboSelect`, `cascader`, `treeTableSelect`
- Tables: `table`, `tableForm`, `treeTable`
- Navigation/display: `tab`, `step`, `menu`, `operation`, `breadCrumbs`, `anchor`, `title`, `progress`
- Feedback/overlays: `modal`, `drawer`, `mask`, `popover`, `notify`, `empty`
- Toggles: `checkbox`, `radio`, `switch`
- Date/time: `datePicker`

## High-traffic patterns

### Table and pagination

```bash
agent-browser eresh table.isEmpty ".sfis-grid"
agent-browser eresh table.getRowCount ".sfis-grid"
agent-browser eresh table.getRowByText ".sfis-grid" "Username"
agent-browser eresh table.getCellText ".sfis-grid" '[0,"name"]'
agent-browser eresh table.setPage ".sfis-grid" --page 3
agent-browser eresh table.next ".sfis-grid"
```

Table pagination helpers accept table selectors and locate pagination internally:

```bash
agent-browser eresh table.pagination_getTotal ".sfis-grid"
agent-browser eresh table.pagination_setLimit ".sfis-grid" --limit 50
```

### Select and ComboSelect

```bash
agent-browser eresh select.expand ".sf-select"
agent-browser eresh select.selectByValue ".sf-select" option-1
agent-browser eresh select.haveText ".sf-select" "Option One"

agent-browser eresh comboSelect.selectByText ".sf-combo" "name" "Alice"
agent-browser eresh comboSelect.haveTag ".sf-combo" "Alice"
```

### Cascader

```bash
agent-browser eresh cascader.expand ".sf-cascader"
agent-browser eresh cascader.selectByPath ".sf-cascader" "A" "B" "C"
```

### Modal/Drawer/Mask

```bash
agent-browser eresh modal.isVisible
agent-browser eresh modal.confirm
agent-browser eresh drawer.isVisible ".drawer-root"
agent-browser eresh drawer.close
agent-browser eresh mask.wait "#mask-target"
```

## Selector notes

- Table selector: `.sfis-grid`
- Pagination selector: `.sf-pagination` or `.sfis-grid-bbar`
- Select/ComboSelect usually target the component root (not the dropdown list).

## Troubleshooting and stability tips

- If a command seems to hang, close overlays (modal/drawer) and retry.
- Prefer `expand` before list operations, and `collapse` when done.
- Re-run `agent-browser snapshot -i` after navigation or major UI changes.
- Use `agent-browser wait` or component-specific `isVisible` checks to avoid race conditions.
- Use `--json` for machine-readable output.
