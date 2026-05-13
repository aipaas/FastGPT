# Spec: conversation-logs-export

## Purpose

Define the behavior of the export action in the Conversation Logs page. The export constructs parameters from the current filter state, with selected rows taking priority over filter-based export.

## Requirements

### Requirement: Export uses current filter state with selection priority
The system SHALL construct export parameters from the current LogFilters state. When conversation rows are selected, the system SHALL export only the selected records. When no rows are selected, the system SHALL export all records matching the current filters.

#### Scenario: Export with selected rows — selected records only
- **WHEN** user has selected one or more rows in the table and clicks export
- **THEN** the export request SHALL include `chatIds` from the selected items
- **AND** the export request SHALL still include `sourcesMap`, `logKeys`, `title`, and other CSV formatting parameters

#### Scenario: Export with no selected rows — all filtered records
- **WHEN** user has no rows selected and clicks export
- **THEN** the export request SHALL include dateStart/dateEnd from `logFilters.dateRange`, sources from `logFilters.chatSources`, tmbIds from `logFilters.selectTmbIds`, chatSearch from `logFilters.chatSearch`, and `feedbackFilter` from `logFilters.feedbackFilters` directly
- **AND** the export request SHALL NOT include `chatIds` parameter

#### Scenario: Export with partial feedback selection
- **WHEN** LogFilters has `feedbackFilters: [good]` only (isSelectAllFeedback = false)
- **THEN** the export request SHALL pass `feedbackFilter: [good]` directly to the backend

#### Scenario: Export with all feedback types selected
- **WHEN** LogFilters has `isSelectAllFeedback: true`
- **THEN** the export request SHALL omit `feedbackFilter` (equivalent to no filter)

#### Scenario: Export with noFeedback selected
- **WHEN** LogFilters has `feedbackFilters: [noFeedback]` only
- **THEN** the export request SHALL pass `feedbackFilter: [noFeedback]` directly to the backend for native handling
