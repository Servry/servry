# T22 — Attachments in object storage

status: review
owner: Claude
release: Servry 1.0 · milestone workspace and channels
depends on: T01

## Goal
Attachments on cases and notes, stored in S3-compatible object storage or locally on disk.

## Scope
- An own S3 client with AWS Signature V4 (PUT, GET, DELETE), tested against the specification; local storage on disk for a single machine.
- An `attachment` table (parent record, file name, type, size, sha256, storage key).
- **Permissions:** reading and writing follow the parent record.
- **Safe download:** `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, a maximum size.

## Acceptance criteria
- Tests: the signature with the AWS test vectors; no access to an attachment without read permission on the parent record.
