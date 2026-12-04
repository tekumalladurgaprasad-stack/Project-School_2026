SET @ddl = IF(
    (SELECT COUNT(*) FROM information_schema.columns
     WHERE table_schema = DATABASE()
     AND table_name = 'customers'
     AND column_name = 'is_flagged') = 0,
    'ALTER TABLE customers ADD COLUMN is_flagged BOOLEAN NOT NULL DEFAULT 0',
    'SELECT 1'
);
PREPARE cg_statement FROM @ddl;
EXECUTE cg_statement;
DEALLOCATE PREPARE cg_statement;

SET @ddl = IF(
    (SELECT COUNT(*) FROM information_schema.columns
     WHERE table_schema = DATABASE()
     AND table_name = 'customers'
     AND column_name = 'flag_reason') = 0,
    'ALTER TABLE customers ADD COLUMN flag_reason TEXT NULL',
    'SELECT 1'
);
PREPARE cg_statement FROM @ddl;
EXECUTE cg_statement;
DEALLOCATE PREPARE cg_statement;

SET @ddl = IF(
    (SELECT COUNT(*) FROM information_schema.columns
     WHERE table_schema = DATABASE()
     AND table_name = 'customers'
     AND column_name = 'flagged_at') = 0,
    'ALTER TABLE customers ADD COLUMN flagged_at DATETIME(6) NULL',
    'SELECT 1'
);
PREPARE cg_statement FROM @ddl;
EXECUTE cg_statement;
DEALLOCATE PREPARE cg_statement;