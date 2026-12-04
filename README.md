# CrediGuard — Loan Servicing Workspace

A workspace for a loan servicing supervisor to open payment exception cases, review intake evidence, assign specialist teams, and record a resolution.

## Run locally

Install Python 3.10 or later and MySQL Server 8.0 or later. Start MySQL, create a user with permission to create the `CrediGuard` database, then run these commands from the project root:

```powershell
python -m pip install -r requirements.txt
cd App/backend
python -m uvicorn main:app --reload --host 127.0.0.1 --port 8001
```

In a second terminal, change to the project root before starting the frontend. In Windows Command Prompt, use `cd /d "C:\path\to\Project-School_2026"`:

```powershell
python -m http.server 3000 --bind 127.0.0.1 --directory App/frontend
```

Open [CrediGuard](http://127.0.0.1:3000) and [API documentation](http://127.0.0.1:8001/docs). The frontend uses backend port 8001 by default. You can use another port by opening the frontend with `?apiPort=8000`.

If port 3000 returns `404 File not found` for `/`, stop the frontend server with Ctrl+C and restart it from the project root. The `--directory App/frontend` argument is relative to the terminal's current folder.

Set `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, and `MYSQL_DATABASE` in the backend environment or in `App/backend/.env`. The defaults are `127.0.0.1`, `3306`, `root`, an empty password, and `CrediGuard`. Startup creates the database and tables if the MySQL user has permission.

## Workflow

1. Select **New case** and enter the borrower name, issue, instalment amount in INR, due date, and evidence or borrower statement.
2. Submit the form. The new case appears in the queue with an **Open** status.
3. Select **Payment investigation**, **Hardship support**, or **Customer support**, enter a handoff note, and save. The case appears under **Team handoffs**.
4. Refresh the page. The saved evidence, assigned team, and activity remain available.
5. Enter a resolution note and select **Close case**. Find the completed case under **Closed cases**.
6. Open a case and expand **Enter financial features and predict**. Enter the 23 financial inputs, then choose **Predict default risk**. The backend sends those values to the existing Random Forest service, displays the probability, threshold, and result, and stores the complete prediction in MySQL.

The database begins with an empty servicing queue. Create cases through the form. Each case stores its activity timestamps in UTC and displays them in the browser's local time.

## Storage and API

Servicing data is stored in the MySQL `servicing_cases` table. Customer data, financial records, and model assessments use the `customers`, `customer_records`, and `assessments` tables. JSON columns preserve prediction snapshots and case activity while relational keys preserve customer and record relationships.

The prediction form uses the existing deployed Random Forest API at `https://crediguard.vercel.app/predict`. The browser calls FastAPI, which validates the model response. Each saved prediction includes the original feature values, probability, decision threshold, result, and timestamp.

| Endpoint | Purpose |
| --- | --- |
| `GET /cases` | Load cases and their activity |
| `POST /cases` | Create a case using a UUID request identifier |
| `POST /cases/{case_id}/actions` | Assign a team or close a case with a required note and current revision |
| `POST /cases/{case_id}/predictions` | Validate the 23 financial inputs, call the model, and save the prediction to the case |

Case creation uses the submitted UUID to recover repeat submissions. Handoffs and closures update the case and append activity in one atomic MySQL transaction. A stale revision receives HTTP 409 so the supervisor can refresh and review the current case.

The existing customer, financial-record, and assessment APIs are also available through the API documentation. Their tables are separate from servicing cases.

## Current scope

The form stores text evidence and manual team assignments. The application assumes a trusted local demonstration environment. Authentication, individual staff accounts, and document uploads are future additions.

The **Insights** view summarizes saved case statuses, model outcomes, probability bands around the decision threshold, and routing workload. It updates after refresh and after each prediction or handoff.
