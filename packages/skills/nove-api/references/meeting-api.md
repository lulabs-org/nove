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
  - `externalRecordId` (required, 1–100 chars): External record ID (e.g. Feishu `minute_token`).
  - `segments` (required non-empty array): Structured transcript segments `{ startTimeMs, endTimeMs, text, speakerId?, speakerName?, confidence? }`.
    - `speakerId` (optional CUID): Nove `PlatformUser.id` obtained from `GET /meetings/:id/participants`. Validated against `PlatformUser` for `sourcePlatform`; leave omitted when speaker identity is unknown or ambiguous (duplicate names). Never auto-binds local Nove users.
  - Optional metadata: `sourceUrl` (query params stripped on persistence), `startAt`, `endAt`, `language` (default `'zh-CN'`), `onDuplicate` (`'skip' | 'replace'`, default `'skip'`), `allowTimeMismatch` (default `false`, enforces a ±6 hour check against meeting time).
- **Description:** Idempotently imports structured third-party (e.g. Feishu Minutes) transcript segments into an existing meeting, deduplicated by `(sourcePlatform, externalRecordId, meetingId)` with `409 Conflict` if the same external record is already linked to another meeting in the organization. Non-structured sources (such as exported TXT) should be normalized into `segments` JSON by the caller/agent before calling this endpoint.
- **Response:** `{ status: 'created' | 'skipped' | 'replaced', minuteId, transcriptId, meetingId, sourcePlatform, externalRecordId, segmentCount }`.
