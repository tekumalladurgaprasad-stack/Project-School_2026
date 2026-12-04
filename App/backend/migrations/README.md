# Servicing migration

Run the migration files in numeric order against the existing database using a MySQL client, or run
`python -c "from database import initialize_schema; initialize_schema()"` from App/backend.
Use a database account allowed to ALTER tables. MySQL DDL commits separately, so take the usual database backup before deployment.
The script checks existing columns and foreign keys and can be rerun after interruption.
No tables or existing records are dropped.

- customer_requests stores external submissions and supervisor decisions.
- case_imports stores filename, a unique SHA-256 content hash, row counts, upload time, row errors and case IDs.
- The customer_records(customer_id, record_date) index supports case-queue period filtering.
- customer_records.record_date is nullable. NULL explicitly means the reporting period is unknown.
  Supply record_date in customer registration or record creation payloads. Older clients may omit it.
  Establish historical dates from source records before setting this field. The migration does not infer dates.
- servicing_cases gains nullable customer_id, nullable unique customer_request_id, is_flagged,
  flag_reason, resolution_note, closed_at and nullable import_id, with foreign keys.
- Existing request_id is retained as the case-creation idempotency key. customer_request_id links an external request.
- 003_case_workflow.sql adds customer names, case priority, optional follow-up dates and resolution categories. It backfills names from existing case records where possible and maps In Progress to Under Investigation and Closed to Resolved. It does not delete records.
- Historical event JSON is preserved.
- Older closed cases retain their recorded resolution in events. New closures also fill the dedicated fields.

CSV uploads accept customer_id,name,issue,amount,due_date,evidence, up to 1,000 rows.
Valid rows are saved and invalid or duplicate rows are reported and tracked. Reuploading identical file content
returns the prior import. Identical normalized rows across files reuse their case. Use a corrected file to retry failed rows. Supervisor request conversion is unique per request. Original zero-based CSV idempotency keys are also recognized on retries.

GET /cases supports search, issue, start, end and page (one-based, 100 results).
Omitting page preserves the existing all-cases contract. Date qualification uses EXISTS on record_date.
GET /cases/{id}?start=...&end=... returns matching financial snapshots and linked request evidence.
POST /requests accepts a UUID request_id, customer_id, issue, description and optional evidence.
GET /requests?status=Pending lists pending requests, with Accepted and Rejected also supported.
POST /requests/{id}/review accepts status Accepted or Rejected.
POST /requests/{id}/case accepts the existing case payload. POST /cases also accepts customer_request_id.
POST /cases/{id}/actions accepts revision and note, status, resolve, flag or unflag actions. Resolution requires a category and note. Resolved cases cannot be reopened.
PUT /cases/{id} updates priority and follow_up_date using the case revision. Investigation notes are appended as timestamped events.

Set window.CREDIGUARD_API_BASE in App/frontend/config.js to the separately deployed FastAPI origin.
The URL is intentionally unset while the deployment address is being updated. Local development can explicitly set
http://127.0.0.1:8001. The ML endpoint remains configured separately in prediction_service.py.
