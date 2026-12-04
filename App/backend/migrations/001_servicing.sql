-- Select the existing CrediGuard database before running this migration.

CREATE TABLE IF NOT EXISTS customer_requests (
request_id CHAR(36) PRIMARY KEY, customer_id VARCHAR(20) NOT NULL,
issue VARCHAR(40) NOT NULL, description TEXT NOT NULL, evidence TEXT NULL,
status VARCHAR(20) NOT NULL DEFAULT 'Pending', submitted_at DATETIME(6) NOT NULL,
reviewed_at DATETIME(6) NULL,
FOREIGN KEY (customer_id) REFERENCES customers(customer_id));

CREATE TABLE IF NOT EXISTS case_imports (
import_id CHAR(36) PRIMARY KEY, filename VARCHAR(255) NOT NULL, content_hash CHAR(64) NOT NULL UNIQUE,
total_rows INT NOT NULL, successful_rows INT NOT NULL DEFAULT 0,
failed_rows INT NOT NULL DEFAULT 0, uploaded_at DATETIME(6) NOT NULL);

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='customer_records' AND column_name='record_date')=0, 'ALTER TABLE customer_records ADD COLUMN record_date DATE NULL', 'SELECT 1');

PREPARE cg_statement FROM @ddl;

EXECUTE cg_statement;

DEALLOCATE PREPARE cg_statement;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='servicing_cases' AND column_name='customer_id')=0, 'ALTER TABLE servicing_cases ADD COLUMN customer_id VARCHAR(20) NULL', 'SELECT 1');

PREPARE cg_statement FROM @ddl;

EXECUTE cg_statement;

DEALLOCATE PREPARE cg_statement;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='servicing_cases' AND column_name='customer_request_id')=0, 'ALTER TABLE servicing_cases ADD COLUMN customer_request_id CHAR(36) NULL UNIQUE', 'SELECT 1');

PREPARE cg_statement FROM @ddl;

EXECUTE cg_statement;

DEALLOCATE PREPARE cg_statement;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='servicing_cases' AND column_name='is_flagged')=0, 'ALTER TABLE servicing_cases ADD COLUMN is_flagged BOOLEAN NOT NULL DEFAULT 0', 'SELECT 1');

PREPARE cg_statement FROM @ddl;

EXECUTE cg_statement;

DEALLOCATE PREPARE cg_statement;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='servicing_cases' AND column_name='flag_reason')=0, 'ALTER TABLE servicing_cases ADD COLUMN flag_reason TEXT NULL', 'SELECT 1');

PREPARE cg_statement FROM @ddl;

EXECUTE cg_statement;

DEALLOCATE PREPARE cg_statement;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='servicing_cases' AND column_name='resolution_note')=0, 'ALTER TABLE servicing_cases ADD COLUMN resolution_note TEXT NULL', 'SELECT 1');

PREPARE cg_statement FROM @ddl;

EXECUTE cg_statement;

DEALLOCATE PREPARE cg_statement;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='servicing_cases' AND column_name='closed_at')=0, 'ALTER TABLE servicing_cases ADD COLUMN closed_at DATETIME(6) NULL', 'SELECT 1');

PREPARE cg_statement FROM @ddl;

EXECUTE cg_statement;

DEALLOCATE PREPARE cg_statement;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='servicing_cases' AND column_name='import_id')=0, 'ALTER TABLE servicing_cases ADD COLUMN import_id CHAR(36) NULL', 'SELECT 1');

PREPARE cg_statement FROM @ddl;

EXECUTE cg_statement;

DEALLOCATE PREPARE cg_statement;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.key_column_usage WHERE table_schema=DATABASE() AND table_name='servicing_cases' AND column_name='customer_id' AND referenced_table_name IS NOT NULL)=0, 'ALTER TABLE servicing_cases ADD CONSTRAINT cg_customer_id_fk FOREIGN KEY (customer_id) REFERENCES customers(customer_id)', 'SELECT 1');

PREPARE cg_statement FROM @ddl;

EXECUTE cg_statement;

DEALLOCATE PREPARE cg_statement;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.key_column_usage WHERE table_schema=DATABASE() AND table_name='servicing_cases' AND column_name='customer_request_id' AND referenced_table_name IS NOT NULL)=0, 'ALTER TABLE servicing_cases ADD CONSTRAINT cg_customer_request_id_fk FOREIGN KEY (customer_request_id) REFERENCES customer_requests(request_id)', 'SELECT 1');

PREPARE cg_statement FROM @ddl;

EXECUTE cg_statement;

DEALLOCATE PREPARE cg_statement;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.key_column_usage WHERE table_schema=DATABASE() AND table_name='servicing_cases' AND column_name='import_id' AND referenced_table_name IS NOT NULL)=0, 'ALTER TABLE servicing_cases ADD CONSTRAINT cg_import_id_fk FOREIGN KEY (import_id) REFERENCES case_imports(import_id)', 'SELECT 1');

PREPARE cg_statement FROM @ddl;

EXECUTE cg_statement;

DEALLOCATE PREPARE cg_statement;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='case_imports' AND column_name='errors')=0, 'ALTER TABLE case_imports ADD COLUMN errors JSON NULL', 'SELECT 1');
PREPARE cg_statement FROM @ddl;
EXECUTE cg_statement;
DEALLOCATE PREPARE cg_statement;

UPDATE servicing_cases SET status='In Progress' WHERE status IN ('Assigned','Under investigation');


SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='case_imports' AND column_name='case_ids')=0, 'ALTER TABLE case_imports ADD COLUMN case_ids JSON NULL', 'SELECT 1');
PREPARE cg_statement FROM @ddl;
EXECUTE cg_statement;
DEALLOCATE PREPARE cg_statement;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='servicing_cases' AND column_name='customer_request_id' AND non_unique=0)=0, 'CREATE UNIQUE INDEX cg_request_unique ON servicing_cases(customer_request_id)', 'SELECT 1');
PREPARE cg_statement FROM @ddl;
EXECUTE cg_statement;
DEALLOCATE PREPARE cg_statement;


SET @ddl = IF((SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='customer_records' AND index_name='cg_customer_period')=0, 'CREATE INDEX cg_customer_period ON customer_records(customer_id,record_date)', 'SELECT 1');
PREPARE cg_statement FROM @ddl;
EXECUTE cg_statement;
DEALLOCATE PREPARE cg_statement;
