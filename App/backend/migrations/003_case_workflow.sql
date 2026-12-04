-- Customer names and investigation workflow fields.
SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='customers' AND column_name='name')=0, 'ALTER TABLE customers ADD COLUMN name VARCHAR(120) NULL', 'SELECT 1');
PREPARE cg_statement FROM @ddl;
EXECUTE cg_statement;
DEALLOCATE PREPARE cg_statement;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='servicing_cases' AND column_name='priority')=0, 'ALTER TABLE servicing_cases ADD COLUMN priority VARCHAR(10) NOT NULL DEFAULT ''Medium''', 'SELECT 1');
PREPARE cg_statement FROM @ddl;
EXECUTE cg_statement;
DEALLOCATE PREPARE cg_statement;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='servicing_cases' AND column_name='follow_up_date')=0, 'ALTER TABLE servicing_cases ADD COLUMN follow_up_date DATE NULL', 'SELECT 1');
PREPARE cg_statement FROM @ddl;
EXECUTE cg_statement;
DEALLOCATE PREPARE cg_statement;

SET @ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='servicing_cases' AND column_name='resolution_category')=0, 'ALTER TABLE servicing_cases ADD COLUMN resolution_category VARCHAR(60) NULL', 'SELECT 1');
PREPARE cg_statement FROM @ddl;
EXECUTE cg_statement;
DEALLOCATE PREPARE cg_statement;

UPDATE customers c JOIN (SELECT customer_id, MAX(name) AS customer_name FROM servicing_cases GROUP BY customer_id) x ON x.customer_id=c.customer_id SET c.name=x.customer_name WHERE c.name IS NULL;

UPDATE servicing_cases SET status='Under Investigation' WHERE status='In Progress';
UPDATE servicing_cases SET status='Resolved' WHERE status='Closed';
