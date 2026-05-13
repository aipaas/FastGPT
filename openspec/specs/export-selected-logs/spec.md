# Spec: export-selected-logs

## Purpose

Define the end-to-end behavior for exporting selected conversation records, including frontend confirmation display and backend API support for filtering by explicit chatIds.

## Requirements

### Requirement: Export selected conversation records
The system SHALL support exporting only the user-selected conversation records when selections exist, and fall back to full filtered export when no selections exist.

#### Scenario: Export selected records only
- **WHEN** user has selected one or more rows in LogList and clicks the export button
- **THEN** the export request SHALL include a `chatIds` array containing the chatId of each selected row
- **AND** the backend SHALL export only the conversations matching those chatIds
- **AND** the CSV content SHALL include only the selected records

#### Scenario: Export all when no selection
- **WHEN** user has no rows selected and clicks the export button
- **THEN** the export request SHALL NOT include `chatIds` parameter
- **AND** the backend SHALL export all records matching the current filter conditions (existing behavior)

#### Scenario: Export confirmation shows selected count
- **WHEN** user has selected rows and clicks the export button
- **THEN** the export confirmation popover SHALL display the count of selected items instead of the total count

### Requirement: Backend supports chatIds filter parameter
The export API SHALL accept an optional `chatIds` array parameter and filter exported records accordingly.

#### Scenario: chatIds parameter filters exported records
- **WHEN** the export API receives a request with `chatIds: ["chat1", "chat2"]`
- **THEN** the MongoDB aggregation SHALL include `chatId: { $in: ["chat1", "chat2"] }` in the `$match` stage

#### Scenario: chatIds omitted from request
- **WHEN** the export API receives a request without `chatIds`
- **THEN** the MongoDB aggregation SHALL proceed without `chatId` filtering (existing behavior, fully backward-compatible)

#### Scenario: chatIds parameter in API schema
- **WHEN** the `ExportChatLogsBodySchema` is used for validation
- **THEN** it SHALL include an optional `chatIds` field of type `z.array(z.string()).optional()`
