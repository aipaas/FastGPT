# Spec: conversation-logs-selection

## Purpose

Define the checkbox selection behavior in the Conversation Logs LogList table, allowing users to select individual rows or all rows on the current page for batch operations such as export.

## Requirements

### Requirement: Checkbox column in LogList table
The system SHALL display a Checkbox column as the first column of the ConversationLogs LogList table, allowing users to select individual rows or all rows on the current page.

#### Scenario: Checkbox column rendered in table header
- **WHEN** LogList has loaded data with at least one row
- **THEN** a Checkbox SHALL be displayed in the table header as the first column
- **AND** the header Checkbox SHALL reflect the "select all" state (checked when current page rows are all selected)

#### Scenario: Individual row selection
- **WHEN** user clicks the Checkbox on a specific row
- **THEN** that row SHALL toggle between selected and unselected states

#### Scenario: Select all on current page
- **WHEN** user clicks the header Checkbox when not all rows are selected
- **THEN** all rows on the current page SHALL become selected

#### Scenario: Deselect all on current page
- **WHEN** user clicks the header Checkbox when all rows are selected
- **THEN** all rows on the current page SHALL become deselected

#### Scenario: Selected count reported to parent
- **WHEN** user selects or deselects one or more rows
- **THEN** the selected items array SHALL be passed to the parent component via `onSelectionChange` callback

### Requirement: Row click does not toggle selection
The system SHALL NOT toggle selection when clicking on the row body; selection toggles only via Checkbox.

#### Scenario: Row click opens detail modal
- **WHEN** user clicks anywhere on a table row (outside the Checkbox)
- **THEN** the detail logs modal SHALL open for that conversation
- **AND** the selection state SHALL remain unchanged

#### Scenario: Checkbox click does not open detail modal
- **WHEN** user clicks directly on a row's Checkbox
- **THEN** the click event SHALL NOT propagate to open the detail modal
- **AND** the row's selection state SHALL toggle
