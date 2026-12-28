# Attachments

Files can be attached to any record, such as a case. Servry stores the file in S3-compatible object storage or in a
folder on disk, and keeps only the details in the database: the file name, type, size, SHA-256 checksum and who
added it (the `attachment` table).

## Who may do what

Access follows the record the file is attached to (the parent):

| | Needs on the parent record |
|---|---|
| List the files and download one | read |
| Add a file, remove a file | update |

A user who may not read the parent gets "not found" for its files as well. The `attachment` table cannot be read
directly through `/api/t/attachment`, except by administrators. When a case becomes confidential, customers lose
access to its files at the same moment.

## API

| Request | What it does |
|---|---|
| `GET /api/t/<table>/<id>/attachments` | The files of a record: `{"items": [{"id", "file_name", "content_type", "size", "sha256", "created_at", "created_by", "url"}]}` |
| `POST /api/t/<table>/<id>/attachments?name=<file name>` | Adds a file. The request body is the file itself; `Content-Type` is its type. Answers `201` with the details |
| `GET /api/attachments/<id>` | The details of one file |
| `GET /api/attachments/<id>/content` | Downloads the file |
| `DELETE /api/attachments/<id>` | Removes the file, from storage too |

```sh
curl -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/pdf' \
  --data-binary @quote.pdf 'https://servry.example.org/api/t/case/<case id>/attachments?name=quote.pdf'
```

The case timeline records `attachment_added` and `attachment_removed`, and every new or removed attachment emits the
usual CloudEvent (`io.servry.attachment.created`, `.deleted`), so an external virus scanner or archive can follow
along. The web workspace shows the files on the case page.

**Safe downloads.** A download is always sent with `Content-Disposition: attachment` (never shown inline),
`X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox`, so an uploaded HTML or SVG file cannot run
in Servry's origin. File names lose folders and control characters; a type that is not a plain `type/subtype` is
stored as `application/octet-stream`.

**Size.** The largest upload is 25 MiB by default (`SERVRY_ATTACHMENTS_MAX_BYTES`); a larger one gets `413`.

## Storage

| Installation | Where files go | Setting |
|---|---|---|
| One machine with SQLite (Helm `database.mode: sqlite`, or Servry started directly with `SERVRY_DB`) | an `attachments` folder next to the database file, on the same volume | nothing to set; or `SERVRY_ATTACHMENTS_DIR` |
| PostgreSQL or MySQL, one or more replicas | S3-compatible object storage | the `SERVRY_ATTACHMENTS_S3_*` variables below |
| Neither set | no attachments: uploads and downloads answer `503` | |

### S3-compatible object storage

Servry has its own S3 client (AWS Signature Version 4, path-style addressing), so any S3-compatible service works:
AWS S3, Ceph RGW, SeaweedFS, Garage, Cloudflare R2, MinIO and others.

| Variable | Meaning |
|---|---|
| `SERVRY_ATTACHMENTS_S3_ENDPOINT` | Base URL of the S3 API, for example `https://s3.eu-central-1.amazonaws.com` or `http://seaweedfs:8333` |
| `SERVRY_ATTACHMENTS_S3_BUCKET` | The bucket; create it beforehand |
| `SERVRY_ATTACHMENTS_S3_REGION` | The region for the signature (default `us-east-1`) |
| `SERVRY_ATTACHMENTS_S3_ACCESS_KEY_ID` | Access key, or `..._FILE` with the path of a file that holds it |
| `SERVRY_ATTACHMENTS_S3_SECRET_ACCESS_KEY` | Secret key, or `..._FILE` with the path of a file that holds it |
| `SERVRY_ATTACHMENTS_S3_PREFIX` | Optional prefix for every key, ending in `/`, for example `servry/` |

The key needs `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on the bucket. Keep the bucket private; Servry
checks the permissions and serves the files itself.

In Helm, put the keys in a Secret and pass the variables through `servry.extraEnv`:

```yaml
servry:
  extraEnv:
    - name: SERVRY_ATTACHMENTS_S3_ENDPOINT
      value: https://s3.eu-central-1.amazonaws.com
    - name: SERVRY_ATTACHMENTS_S3_BUCKET
      value: servry-attachments
    - name: SERVRY_ATTACHMENTS_S3_REGION
      value: eu-central-1
    - name: SERVRY_ATTACHMENTS_S3_ACCESS_KEY_ID
      valueFrom: { secretKeyRef: { name: servry-s3, key: access-key-id } }
    - name: SERVRY_ATTACHMENTS_S3_SECRET_ACCESS_KEY
      valueFrom: { secretKeyRef: { name: servry-s3, key: secret-access-key } }
```

## Backups

The database backup ([operations](operations.md)) holds the details, not the files. Back up the attachments folder or
the bucket as well, for example with bucket versioning. The
[restore exercise](operations.md#restore-exercise-with-attachments) shows how to check that both come back. A row whose file is missing gives "The contents of this
attachment are missing" (404) on download. A file without a row (for example after a crash between storing and
recording) is never served and can be removed.
