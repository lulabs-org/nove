# Meeting API Guide

This document provides detailed reference for the `meeting` module API endpoints in the `nove_api` project.

## General Information
- **Base Path:** `/meetings`
- **Authentication:** Bearer Token required (`@ApiBearerAuth()`)
- **ID Format:** Uses CUID format (validated by `CuidPipe`).

## Endpoints Documentation

### 1. Get Meeting Records List
- **Method:** `GET`
- **Path:** `/meetings`
- **Query Parameters:** Supports pagination and filtering (e.g., `startDate`, `endDate`).
- **Description:** Retrieves a paginated list of meeting records.
- **Response:** `MeetingRecordListResponseDto` (contains data array, total, page, limit, totalPages).

### 2. Get Meeting Record Details
- **Method:** `GET`
- **Path:** `/meetings/:id`
- **Path Parameters:** `id` (CUID)
- **Description:** Retrieves details of a specific meeting record.
- **Response:** `MeetingRecordResponseDto`

### 3. Create Meeting Record
- **Method:** `POST`
- **Path:** `/meetings`
- **Body:** `CreateMeetingRecordDto` (requires `platformMeetingId` and other details)
- **Description:** Creates a new meeting record.
- **Response:** `MeetingRecordResponseDto`

### 4. Update Meeting Record
- **Method:** `PUT`
- **Path:** `/meetings/:id`
- **Path Parameters:** `id` (CUID)
- **Body:** `UpdateMeetingRecordDto`
- **Description:** Updates an existing meeting record.
- **Response:** `MeetingRecordResponseDto`

### 5. Delete Meeting Record
- **Method:** `DELETE`
- **Path:** `/meetings/:id`
- **Path Parameters:** `id` (CUID)
- **Description:** Deletes a meeting record.
- **Response:** `DeleteMeetingRecordResponseDto` (contains success flag, deleted record data, deletedAt).

### 6. Get Meeting Statistics Summary
- **Method:** `GET`
- **Path:** `/meetings/stats/summary`
- **Query Parameters:** `startDate` (optional), `endDate` (optional)
- **Description:** Retrieves statistical summary of meetings within the specified date range.
- **Response:** `MeetingStatsResponseDto`

### 7. Get Recording Transcript
- **Method:** `GET`
- **Path:** `/minutes/:id/transcript` (structured JSON) and `/minutes/:id/transcript/text` (plain text)
- **Path Parameters:** `id` (Minute CUID)
- **Query Parameters:** `includeLocalUser` (optional boolean on `/minutes/:id/transcript`)
- **Description:** Retrieves the structured transcript JSON or rendered transcript text associated with a minute.

### 8. Import Third-Party / Feishu Minutes Transcript
- **Method:** `POST`
- **Path:** `/minutes/import`
- **Permissions:** `meeting:read` + `minute:create` (and `minute:update` when `onDuplicate` is `'replace'`)
- **Body (`ImportMinuteTranscriptDto`):**
  - `meetingId` (required CUID): Target existing Nove meeting ID (never matched by title).
  - `sourcePlatform` (optional, default `FEISHU`): Must match the target meeting's `platform`.
  - `minuteToken` (optional, 24 chars): Fetches the transcript through the current organization's configured Feishu app. Feishu's approved scope and data access range still apply.
  - `externalRecordId` (required for manual imports, 1–100 chars): External record ID; for a fetched Feishu transcript it defaults to `minuteToken`.
  - Exactly one of `minuteToken`, `segments`, or `rawText`:
    - `segments`: Array of `{ startTimeMs, endTimeMs, text, speakerName?, speakerUnionId?, speakerUserId?, confidence? }` (preferred; preserves exact timestamps and platform speaker identity without auto-binding local Nove users).
    - `rawText`: Feishu exported TXT; strict timestamp parsing by default (`allowPartialTxtParse: true` records line-level `parseWarnings` instead of failing).
  - Optional metadata: `sourceUrl` (query params stripped on persistence), `startAt`, `endAt`, `language` (default `'zh-CN'`), `onDuplicate` (`'skip' | 'replace'`, default `'skip'`), `allowTimeMismatch` (default `false`, enforces a ±6 hour check against meeting time).
- **Feishu access boundary:** `minuteToken` invokes Feishu's transcript export API using the organization's configured app credentials. The tenant app needs the approved “Export text transcriptions from minutes” permission and an appropriate data access range; app identity does not grant access to every meeting in the tenant. Users may also supply an authorized TXT export or structured transcript manually. The caller must be authorized to import that content into Nove.
- **Description:** Idempotently imports a Feishu Minutes (or other third-party) transcript into an existing meeting, deduplicated by `(sourcePlatform, externalRecordId, meetingId)` with `409 Conflict` if the same external record is already linked to another meeting in the organization.
- **Response:** `{ status: 'created' | 'skipped' | 'replaced', minuteId, transcriptId, meetingId, sourcePlatform, externalRecordId, segmentCount, parseWarnings }`.

### 9. Import Feishu Minutes `.txt` File Upload
- **Method:** `POST`
- **Path:** `/minutes/import/file`
- **Content-Type:** `multipart/form-data`
- **Permissions:** `meeting:read` + `minute:create` (and `minute:update` when `onDuplicate` is `'replace'`)
- **Form Fields:** `file` (UTF-8 `.txt` file, max 20MB), `meetingId` (required CUID), `externalRecordId` (required 1–100 chars), plus optional `sourcePlatform`, `startAt`, `endAt`, `sourceUrl`, `language`, `onDuplicate`, `allowPartialTxtParse`, `allowTimeMismatch`.
- **Response:** Same `ImportMinuteTranscriptResponseDto` as `POST /minutes/import`.
