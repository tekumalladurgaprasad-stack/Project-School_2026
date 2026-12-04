"""MySQL persistence for customers, records, assessments, and servicing cases."""
from datetime import datetime, timezone
from pathlib import Path
import os
import uuid

import mysql.connector
from dotenv import load_dotenv

load_dotenv(Path(__file__).with_name(".env"))
MYSQL_CONFIG = {
    "host": os.getenv("MYSQL_HOST", "127.0.0.1"),
    "port": int(os.getenv("MYSQL_PORT", "3306")),
    "user": os.getenv("MYSQL_USER", "root"),
    "password": os.getenv("MYSQL_PASSWORD", ""),
    "database": os.getenv("MYSQL_DATABASE", "CrediGuard"),
    "connection_timeout": 10,
    "ssl_ca": str(Path(__file__).with_name("ca.pem")),
    "ssl_verify_cert": True,
    "ssl_verify_identity": True,
}
FIELD_NAMES = [
    "LIMIT_BAL", "SEX", "EDUCATION", "MARRIAGE", "AGE", "PAY_0", "PAY_2", "PAY_3", "PAY_4", "PAY_5", "PAY_6",
    "BILL_AMT1", "BILL_AMT2", "BILL_AMT3", "BILL_AMT4", "BILL_AMT5", "BILL_AMT6",
    "PAY_AMT1", "PAY_AMT2", "PAY_AMT3", "PAY_AMT4", "PAY_AMT5", "PAY_AMT6",
]


def connect():
    return mysql.connector.connect(**MYSQL_CONFIG)


def initialize_schema():
    try:
        connection = connect()
    except mysql.connector.Error as exc:
        if exc.errno != 1049:  # Unknown database
            raise
        create_database()
        connection = connect()
    try:
        initialize_tables(connection)
    finally:
        connection.close()


def create_database():
    server_config = {key: value for key, value in MYSQL_CONFIG.items() if key != "database"}
    server = mysql.connector.connect(**server_config)
    try:
        cursor = server.cursor()
        cursor.execute(f"CREATE DATABASE IF NOT EXISTS `{MYSQL_CONFIG['database']}`")
        server.commit()
    finally:
        server.close()


def initialize_tables(connection):
    cursor = connection.cursor()
    try:
        cursor.execute("CREATE TABLE IF NOT EXISTS counters (name VARCHAR(40) PRIMARY KEY, sequence_value BIGINT NOT NULL)")
        columns = ", ".join(f"`{name}` BIGINT NOT NULL" for name in FIELD_NAMES)
        cursor.execute(f"""CREATE TABLE IF NOT EXISTS customers (
            customer_id VARCHAR(20) PRIMARY KEY, registration_key CHAR(36) UNIQUE NULL, name VARCHAR(120) NULL, {columns},
            created_at TIMESTAMP(6) NOT NULL)""")
        cursor.execute(f"""CREATE TABLE IF NOT EXISTS customer_records (
            record_id CHAR(36) PRIMARY KEY, customer_id VARCHAR(20) NOT NULL, {columns}, created_at TIMESTAMP(6) NOT NULL,
            CONSTRAINT records_customer_fk FOREIGN KEY (customer_id) REFERENCES customers(customer_id) ON DELETE CASCADE)""")
        cursor.execute("""CREATE TABLE IF NOT EXISTS assessments (
            assessment_id BIGINT AUTO_INCREMENT PRIMARY KEY, customer_id VARCHAR(20) NOT NULL, record_id CHAR(36) NOT NULL,
            prediction TINYINT NOT NULL, probability DOUBLE NOT NULL, threshold DOUBLE NOT NULL, result VARCHAR(20) NOT NULL,
            created_at TIMESTAMP(6) NOT NULL, CONSTRAINT assessments_customer_fk FOREIGN KEY (customer_id) REFERENCES customers(customer_id) ON DELETE CASCADE,
            CONSTRAINT assessments_record_fk FOREIGN KEY (record_id) REFERENCES customer_records(record_id) ON DELETE CASCADE)""")
        cursor.execute("""CREATE TABLE IF NOT EXISTS servicing_cases (
            case_id VARCHAR(80) PRIMARY KEY, request_id CHAR(36) UNIQUE NOT NULL, name VARCHAR(120) NOT NULL,
            issue VARCHAR(40) NOT NULL, amount DECIMAL(15,2) NOT NULL, due_date DATE NOT NULL, evidence TEXT NOT NULL,
            team VARCHAR(40) NOT NULL DEFAULT '', status VARCHAR(20) NOT NULL, revision INT NOT NULL DEFAULT 0,
            predictions JSON NOT NULL, events JSON NOT NULL, created_at TIMESTAMP(6) NOT NULL)""")
        migration_dir = Path(__file__).with_name("migrations")

        for migration in sorted(migration_dir.glob("*.sql")):
            for statement in migration.read_text(encoding="utf-8").split(";"):
                if statement.strip():
                    cursor.execute(statement)
                    if cursor.with_rows:
                        cursor.fetchall()

        connection.commit()
    finally:
        cursor.close()


def values(data):
    return [data[name] for name in FIELD_NAMES]


def generate_customer_id(cursor):
    cursor.execute("SELECT sequence_value FROM counters WHERE name='customer_id' FOR UPDATE")
    row = cursor.fetchone()
    sequence = row["sequence_value"] + 1 if row else 1
    if row:
        cursor.execute("UPDATE counters SET sequence_value=%s WHERE name='customer_id'", (sequence,))
    else:
        cursor.execute("INSERT INTO counters (name, sequence_value) VALUES ('customer_id', %s)", (sequence,))
    return f"CG{sequence:06d}"


def register_customer(data, registration_key=None, name=None):
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        key = str(registration_key) if registration_key else None
        existing = None
        if key:
            cursor.execute("SELECT * FROM customers WHERE registration_key=%s", (key,))
            existing = cursor.fetchone()
        if existing:
            if any(existing[field] != data[field] for field in FIELD_NAMES) or (name and existing.get("name") not in (None, name)):
                raise ValueError("This registration was already submitted with different details.")
            customer_id = existing["customer_id"]
            if name and not existing.get("name"):
                cursor.execute("UPDATE customers SET name=%s WHERE customer_id=%s", (name, customer_id))
        else:
            customer_id = generate_customer_id(cursor)
            columns = ", ".join(["customer_id", "registration_key", "name"] + [f"`{field}`" for field in FIELD_NAMES] + ["created_at"])
            placeholders = ", ".join(["%s"] * (len(FIELD_NAMES) + 4))
            cursor.execute(f"INSERT INTO customers ({columns}) VALUES ({placeholders})", [customer_id, key, name, *values(data), datetime.now(timezone.utc)])
        cursor.execute("SELECT record_id FROM customer_records WHERE customer_id=%s ORDER BY created_at LIMIT 1", (customer_id,))
        record = cursor.fetchone()
        if record:
            record_id = record["record_id"]
        else:
            record_id = str(uuid.uuid4())
            columns = ", ".join(["record_id", "customer_id"] + [f"`{name}`" for name in FIELD_NAMES] + ["created_at", "record_date"])
            placeholders = ", ".join(["%s"] * (len(FIELD_NAMES) + 4))
            cursor.execute(f"INSERT INTO customer_records ({columns}) VALUES ({placeholders})", [record_id, customer_id, *values(data), datetime.now(timezone.utc), data.get("record_date")])
        connection.commit()
        return customer_id, record_id
    finally:
        connection.close()


def get_customers():
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT * FROM customers ORDER BY created_at DESC")
        return cursor.fetchall()
    finally:
        connection.close()


def get_customer(customer_id):
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT * FROM customers WHERE customer_id=%s", (customer_id,))
        return cursor.fetchone()
    finally:
        connection.close()


def add_customer_record(customer_id, data):
    connection = connect()
    try:
        cursor = connection.cursor()
        cursor.execute("SELECT customer_id FROM customers WHERE customer_id=%s", (customer_id,))
        if cursor.fetchone() is None:
            return None
        record_id = str(uuid.uuid4())
        columns = ", ".join(["record_id", "customer_id"] + [f"`{name}`" for name in FIELD_NAMES] + ["created_at", "record_date"])
        placeholders = ", ".join(["%s"] * (len(FIELD_NAMES) + 4))
        cursor.execute(f"INSERT INTO customer_records ({columns}) VALUES ({placeholders})", [record_id, customer_id, *values(data), datetime.now(timezone.utc), data.get("record_date")])
        connection.commit()
        return record_id
    finally:
        connection.close()


def get_customer_records(customer_id):
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT * FROM customer_records WHERE customer_id=%s ORDER BY record_date DESC,created_at DESC,record_id", (customer_id,))
        return cursor.fetchall()
    finally:
        connection.close()


def get_customer_record(customer_id, record_id):
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT * FROM customer_records WHERE customer_id=%s AND record_id=%s", (customer_id, record_id))
        return cursor.fetchone()
    finally:
        connection.close()


def add_assessment(customer_id, record_id, assessment):
    connection = connect()
    try:
        cursor = connection.cursor()
        cursor.execute("SELECT record_id FROM customer_records WHERE customer_id=%s AND record_id=%s", (customer_id, record_id))
        if cursor.fetchone() is None:
            return None
        cursor.execute("INSERT INTO assessments (customer_id,record_id,prediction,probability,threshold,result,created_at) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                       (customer_id, record_id, assessment["prediction"], assessment["probability"], assessment["threshold"], assessment["result"], datetime.now(timezone.utc)))
        connection.commit()
        return str(cursor.lastrowid)
    finally:
        connection.close()


def serialize_assessment(row):
    row = dict(row)
    row["_id"] = str(row.pop("assessment_id"))
    return row


def list_assessments(query=None):
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        sql = "SELECT * FROM assessments"
        args = []
        if query and query.get("customer_id"):
            sql += " WHERE customer_id=%s"
            args.append(query["customer_id"])
        sql += " ORDER BY assessment_id DESC"
        cursor.execute(sql, args)
        return [serialize_assessment(row) for row in cursor.fetchall()]
    finally:
        connection.close()


def get_customer_assessments(customer_id):
    return list_assessments({"customer_id": customer_id})


def get_record_assessments(customer_id, record_id):
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT * FROM assessments WHERE customer_id=%s AND record_id=%s ORDER BY assessment_id DESC", (customer_id, record_id))
        return [serialize_assessment(row) for row in cursor.fetchall()]
    finally:
        connection.close()

def update_customer_flag(customer_id, is_flagged, reason=None):
    connection = connect()
    try:
        cursor = connection.cursor()
        cursor.execute(
            "SELECT customer_id FROM customers WHERE customer_id=%s",
            (customer_id,)
        )
        if cursor.fetchone() is None:
            return None

        flagged_at = datetime.now(timezone.utc) if is_flagged else None

        cursor.execute("""
            UPDATE customers
            SET is_flagged=%s, flag_reason=%s, flagged_at=%s
            WHERE customer_id=%s
        """, (is_flagged, reason if is_flagged else None, flagged_at, customer_id))

        connection.commit()
        return True
    finally:
        connection.close()