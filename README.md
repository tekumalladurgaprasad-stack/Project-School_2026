# CrediGuard

CrediGuard is a loan servicing operations workspace for a loan servicing supervisor. It helps the supervisor review payment exception cases, inspect borrower evidence, record investigations, run the existing credit-default model, and record resolutions.

The project uses a plain HTML, CSS, and JavaScript frontend, a FastAPI backend, MySQL persistence, and the existing deployed Random Forest prediction service.

## Main capabilities

- Create payment exception cases with borrower details, issue type, amount, due date, and evidence.
- Search and filter the case queue.
- Calculate an understandable case priority using overdue days, amount, issue type, and model threshold proximity.
- Filter the master queue by customer repayment-record date and page through 100 matches at a time.
- Record investigation notes and resolution notes in a case timeline.
- Enter the 23 financial features required by the deployed model.
- Save prediction results with the probability, decision threshold, result, timestamp, and exact input values.
- View operational insights through status, outcome, probability-band, routing-workload, and amount-by-issue charts.

## Technology

| Layer | Technology |
| --- | --- |
| Frontend | HTML, CSS, vanilla JavaScript |
| Backend | FastAPI and Uvicorn |
| Database | MySQL 8.0 or later |
| Database driver | `mysql-connector-python` |
| Validation | Pydantic |
| Prediction | Existing deployed Random Forest API |

## Project structure

```text
Project-School_2026/
├── App/
│   ├── backend/
│   │   ├── database.py              # MySQL connection, schema, and CRUD helpers
│   │   ├── main.py                  # FastAPI application and existing API routes
│   │   ├── prediction_service.py    # Deployed model API client and response checks
│   │   ├── schemas.py               # Financial input and prediction schemas
│   │   ├── servicing.py             # Case, investigation, closure, and prediction routes
│   │   ├── .env.example             # MySQL configuration template
│   │   └── requirements.txt         # Backend dependencies
│   └── frontend/
│       ├── index.html               # Servicing workspace markup
│       ├── script.js                # Frontend state and API integration
│       └── style.css                # Responsive interface styling
├── requirements.txt                 # Root installation entry point
└── README.md
```

## Requirements

- Python 3.10 or later
- MySQL Server 8.0 or later
- A MySQL user with permission to create the `CrediGuard` database and its tables
- Internet access when running a prediction because the backend calls the deployed model service

## MySQL setup

Start the MySQL Windows service. The service is commonly named `MySQL80`.

```cmd
net start MySQL80
```

Create `App/backend/.env` using the example file as a template.

```env
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=root
MYSQL_PASSWORD=your_mysql_password
MYSQL_DATABASE=CrediGuard
```

Run the schema setup command below before starting the updated API. It adds customer links and converts legacy unresolved statuses to In Progress. Existing cases without customer IDs remain accessible. The application uses these tables:

- `customers` stores customer registration and demographic fields.
- `customer_records` stores financial snapshots linked to customers.
- `assessments` stores model results linked to customers and financial records.
- `servicing_cases` stores case details, activity history, and prediction snapshots.
- `counters` allocates readable customer IDs such as `CG000001`.
- `customer_requests` stores submissions and supervisor review decisions.
- `case_imports` stores CSV import statistics, row errors, and retry references.

Existing MongoDB data is not migrated automatically. The MySQL database starts with its own tables and records.

## Run the application on Windows

Open the first terminal from the project root.

```cmd
cd /d "C:\Users\Risha\OneDrive\Desktop\psps77\Project-School_2026"
python -m venv .venv
.venv\Scripts\activate
python -m pip install -r requirements.txt
```

Start FastAPI in the same terminal.

```cmd
cd App\backend
python -c "from database import initialize_schema; initialize_schema()"
python -m uvicorn main:app --reload --host 127.0.0.1 --port 8001
```

Open a second terminal from the project root and start the frontend.

```cmd
cd /d "C:\Users\Risha\OneDrive\Desktop\psps77\Project-School_2026"
python -m http.server 3000 --bind 127.0.0.1 --directory App/frontend
```

Open these addresses in a browser:

- Frontend: <http://127.0.0.1:3000>
- FastAPI documentation: <http://127.0.0.1:8001/docs>
- Case API check: <http://127.0.0.1:8001/cases>

Set `window.CREDIGUARD_API_BASE` in `App/frontend/config.js` to the separately deployed FastAPI URL. For local development, explicitly set it to `http://127.0.0.1:8001`. The configuration is currently empty pending the new deployment URL.

If port 3000 returns `404 File not found`, stop the frontend server with `Ctrl+C` and restart it from the project root. The `--directory App/frontend` path is relative to the current terminal folder.

If FastAPI cannot start or the frontend reports that the backend is unavailable, check that MySQL is listening on `127.0.0.1:3306` and that `App/backend/.env` contains the correct password.

## Demonstration workflow

1. Open **New case**.
2. Enter the existing customer ID from the reviewed request, a borrower name, issue type, instalment amount, a valid due date, and evidence such as a payment receipt or hardship statement.
3. Save the case and select it from the queue.
4. Review the evidence and case priority.
5. Add your findings and select **Save investigation note**. The case appears under **Ongoing Cases**.
6. Expand **Enter financial features and predict**.
7. Enter all 23 financial inputs. The six repayment fields use `PAY_0`, `PAY_2`, `PAY_3`, `PAY_4`, `PAY_5`, and `PAY_6`, matching the model API contract.
8. Select **Predict default risk**.
9. Review the result, default probability, decision threshold, timestamp, and saved inputs.
10. Open **Insights** to view case status, model outcomes, probability bands, and open amount by issue.
11. Add a resolution note and select **Close case**. The completed case appears under **Closed cases**.

## Prediction model

The backend sends the financial features to the existing deployed service:

```text
https://crediguard.vercel.app/predict
```

The backend validates the response before saving it. The prediction response contains:

- `prediction` as `0` or `1`
- `probability` as the predicted default probability
- `threshold` as the model decision cutoff
- `result` as `Default` or `No Default`

The current model uses the existing Random Forest artifact and preprocessing pipeline. CrediGuard does not retrain or replace the model during normal use.

## API reference

### Servicing cases

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/cases` | Load all servicing cases and activity |
| `POST` | `/cases` | Create a servicing case using a UUID request identifier |
| `POST` | `/cases/bulk` | Import a supervisor CSV in one transaction |
| `GET` | `/cases/portfolio` | Customer record dates and latest six-month snapshots |
| `POST` | `/cases/{case_id}/actions` | Save an investigation note or close a case with a resolution and revision |
| `POST` | `/cases/{case_id}/predictions` | Validate financial inputs, call the model, and save a prediction |

### Existing customer and assessment routes

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/customers` | List registered customers |
| `POST` | `/customers` | Register a customer and first financial record |
| `GET` | `/customers/{customer_id}` | Fetch a customer |
| `GET` | `/customers/{customer_id}/records` | List customer financial records |
| `POST` | `/customers/{customer_id}/records` | Add a financial record |
| `GET` | `/customers/{customer_id}/assessments` | List customer assessments |
| `GET` | `/assessments` | List portfolio assessments |

Case actions use a revision number. If another update happens first, the backend returns HTTP `409` and the frontend asks the supervisor to refresh. This protects investigation notes and prediction history from being silently overwritten.

## Checking MySQL data

In MySQL Workbench, connect to `127.0.0.1:3306` as the configured user and open the `CrediGuard` schema. The servicing records are in `servicing_cases`.

Useful queries:

```sql
USE CrediGuard;

SHOW TABLES;

SELECT * FROM servicing_cases ORDER BY created_at DESC;

SELECT * FROM assessments ORDER BY created_at DESC;

SELECT * FROM customer_records ORDER BY created_at DESC;
```

## Validation completed

- Frontend JavaScript syntax check passed.
- Backend Python syntax check passed.
- MySQL connector dependency is declared in the requirements files.
- Case creation, investigation, closure, and prediction routes use MySQL transactions.
- Prediction responses are validated before being persisted.
- Invalid dates and unavailable backend connections produce visible errors.

## Current scope

CrediGuard is prepared for a local college project demonstration. It assumes a trusted local environment. Authentication, individual staff accounts, file uploads, and automatic MongoDB-to-MySQL migration are outside the current scope.


## Contract checks

Run from the repository root:

```cmd
python -m unittest discover -s App/backend/tests -v
node App/frontend/tests/contracts.cjs
```

The HTTP tests use isolated database responses. The frontend checks exercise the actual script with a minimal DOM.
For an opt-in check against the configured MySQL database after migration, run
`python App/backend/tests/check_mysql_contracts.py`. This checks the request-to-case workflow, imports and date pagination
inside one transaction and rolls back all test fixtures.

The idempotent schema migration is `App/backend/migrations/001_servicing.sql`.
Its fields and API contracts are documented in `App/backend/migrations/README.md`.
