
(() => {
    const apiBase = (window.CREDIGUARD_API_BASE || "").replace(/\/$/, "");
    const byId = id => document.getElementById(id);
    const main = document.querySelector("main");
    const heading = document.querySelector(".heading");
    const nav = document.querySelector("nav");

    let customers = [];
    let activeCustomer = null;

    const fields = [
        ["LIMIT_BAL", "Credit limit", "number", 1],
        ["SEX", "Sex", "select", [
            ["1", "Male"],
            ["2", "Female"]
        ]],
        ["EDUCATION", "Education", "select", [
            ["1", "Graduate school"],
            ["2", "University"],
            ["3", "High school"],
            ["4", "Other"],
            ["5", "Unknown / Unspecified"]
        ]],
        ["MARRIAGE", "Marital status", "select", [
            ["1", "Married"],
            ["2", "Single"],
            ["3", "Other"],
            ["0", "Unknown / Unspecified"]
        ]],
        ["AGE", "Age", "number", 18],
        ["PAY_0", "Repayment status — Month 1", "number", -2, 8],
        ["PAY_2", "Repayment status — Month 2", "number", -2, 8],
        ["PAY_3", "Repayment status — Month 3", "number", -2, 8],
        ["PAY_4", "Repayment status — Month 4", "number", -2, 8],
        ["PAY_5", "Repayment status — Month 5", "number", -2, 8],
        ["PAY_6", "Repayment status — Month 6", "number", -2, 8],
        ["BILL_AMT1", "Bill amount — Month 1", "number"],
        ["BILL_AMT2", "Bill amount — Month 2", "number"],
        ["BILL_AMT3", "Bill amount — Month 3", "number"],
        ["BILL_AMT4", "Bill amount — Month 4", "number"],
        ["BILL_AMT5", "Bill amount — Month 5", "number"],
        ["BILL_AMT6", "Bill amount — Month 6", "number"],
        ["PAY_AMT1", "Payment amount — Month 1", "number", 0],
        ["PAY_AMT2", "Payment amount — Month 2", "number", 0],
        ["PAY_AMT3", "Payment amount — Month 3", "number", 0],
        ["PAY_AMT4", "Payment amount — Month 4", "number", 0],
        ["PAY_AMT5", "Payment amount — Month 5", "number", 0],
        ["PAY_AMT6", "Payment amount — Month 6", "number", 0]
    ];

    async function api(path, options = {}) {
        if (!apiBase) {
            throw new Error("Backend URL is missing from config.js.");
        }

        let response;
        try {
            response = await fetch(apiBase + path, options);
        } catch {
            throw new Error("Could not reach the backend. Check your connection.");
        }

        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
            const detail = Array.isArray(data.detail)
                ? data.detail.map(e => e.loc.at(-1) + ": " + e.msg).join(". ")
                : data.detail;

            throw new Error(detail || "Request failed (" + response.status + ")");
        }

        return data;
    }

    function element(tag, text, className) {
        const item = document.createElement(tag);
        if (text !== undefined) item.textContent = text;
        if (className) item.className = className;
        return item;
    }

    function message(text, isError = false) {
        const target = byId("customerMessage");
        if (!target) return;
        target.textContent = text;
        target.classList.toggle("customer-error", isError);
    }

    function renderBarChart(container, title, items, formatter = value => value.toLocaleString("en-IN")) {
        const card = element("article", undefined, "customer-chart-card");
        card.append(element("h4", title));

        if (!items.length) {
            card.append(element("p", "Not enough saved data to display this chart.", "empty"));
            container.append(card);
            return;
        }

        const max = Math.max(...items.map(item => item.value), 1);
        const rows = element("div", undefined, "customer-chart-rows");

        for (const item of items) {
            const row = element("div", undefined, "customer-chart-row");
            const label = element("div", undefined, "customer-chart-label");
            label.append(
                element("span", item.label),
                element("strong", formatter(item.value))
            );

            const track = element("div", undefined, "customer-chart-track");
            const bar = element("span", undefined, "customer-chart-bar");
            bar.style.width = Math.max(item.value > 0 ? 2 : 0, item.value / max * 100) + "%";
            track.append(bar);
            row.append(label, track);
            rows.append(row);
        }

        card.append(rows);
        container.append(card);
    }

    function renderCustomerGraphs(container, records, assessments) {
        container.replaceChildren();

        const sortedRecords = [...records].sort((a, b) =>
            String(a.record_date || a.created_at || "").localeCompare(
                String(b.record_date || b.created_at || "")
            )
        ).slice(-8);

        const recordLabel = (record, index) =>
            String(record.record_date || record.created_at || ("Record " + (index + 1))).slice(0, 10);

        const paymentItems = sortedRecords.map((record, index) => ({
            label: recordLabel(record, index),
            value: Array.from({length: 6}, (_, i) =>
                Number(record["PAY_AMT" + (i + 1)]) || 0
            ).reduce((sum, value) => sum + value, 0)
        }));

        const billItems = sortedRecords.map((record, index) => ({
            label: recordLabel(record, index),
            value: Array.from({length: 6}, (_, i) =>
                Number(record["BILL_AMT" + (i + 1)]) || 0
            ).reduce((sum, value) => sum + value, 0)
        }));

        const sortedAssessments = [...assessments].sort((a, b) =>
            String(a.created_at || "").localeCompare(String(b.created_at || ""))
        ).slice(-8);

        const assessmentItems = sortedAssessments.map((assessment, index) => ({
            label: String(assessment.created_at || ("Assessment " + (index + 1))).slice(0, 10),
            value: Math.max(0, Number(assessment.probability) || 0) * 100
        }));

        renderBarChart(
            container,
            "Total payments across six months · per record",
            paymentItems,
            value => "₹" + value.toLocaleString("en-IN", {maximumFractionDigits: 0})
        );
        renderBarChart(
            container,
            "Total billed amount across six months · per record",
            billItems,
            value => "₹" + value.toLocaleString("en-IN", {maximumFractionDigits: 0})
        );
        renderBarChart(
            container,
            "Default probability · assessment history",
            assessmentItems,
            value => value.toFixed(2) + "%"
        );
    }

    const customerButton = element("button", "Customers");
    customerButton.dataset.view = "customers";
    nav.append(customerButton);

    const customerPage = element("section");
    customerPage.id = "customersPage";
    customerPage.hidden = true;
    customerPage.innerHTML = `
        <section class="panel customer-panel">
            <div class="panel-heading">
                <h2>Customer directory</h2>
                <button id="addCustomer" class="primary">Register customer</button>
            </div>
            <div class="customer-toolbar">
                <input id="customerSearch" type="search"
                    placeholder="Search by customer ID..."
                    aria-label="Search customers">
                <button id="reloadCustomers" class="secondary">Refresh</button>
            </div>
            <div id="customerList"></div>
        </section>
        <section id="customerDetails" class="panel customer-details" hidden></section>
        <p id="customerMessage" role="status" aria-live="polite"></p>
    `;

    heading.after(customerPage);

    const dialog = document.createElement("dialog");
    dialog.id = "customerDialog";
    dialog.innerHTML = `
        <form id="customerForm">
            <h2 id="customerFormTitle">Register customer</h2>
            <p class="customer-help">
                Enter the customer's financial record. All amounts should be
                entered as whole numbers in the dataset's currency units.
            </p>
            <label for="recordDate">Record date</label>
            <input id="recordDate" name="record_date" type="date">
            <div class="feature-grid" id="customerFields"></div>
            <p id="customerFormMessage" role="status"></p>
            <div class="actions">
                <button type="button" id="cancelCustomer" class="secondary">Cancel</button>
                <button type="submit" id="saveCustomer" class="primary">Save record</button>
            </div>
        </form>
    `;
    document.body.append(dialog);

    const flagDialog = document.createElement("dialog");
    flagDialog.id = "customerFlagDialog";
    flagDialog.innerHTML = `
        <form id="customerFlagForm">
            <h2>Flag customer</h2>
            <p class="customer-help">Add an internal reason for flagging this customer. This does not change any case status or model assessment.</p>
            <label for="customerFlagReason">Reason</label>
            <textarea id="customerFlagReason" maxlength="1000" required placeholder="Explain why this customer needs supervisor attention..."></textarea>
            <p id="customerFlagMessage" role="status" aria-live="polite"></p>
            <div class="actions">
                <button type="button" id="cancelCustomerFlag" class="secondary">Cancel</button>
                <button type="submit" id="saveCustomerFlag" class="primary">Flag customer</button>
            </div>
        </form>
    `;
    document.body.append(flagDialog);

    byId("cancelCustomerFlag").addEventListener("click", () => flagDialog.close());

    byId("customerFlagForm").addEventListener("submit", async event => {
        event.preventDefault();
        if (!activeCustomer) return;

        const save = byId("saveCustomerFlag");
        const status = byId("customerFlagMessage");
        const reason = byId("customerFlagReason").value.trim();

        if (!reason) {
            status.textContent = "Please enter a reason.";
            return;
        }

        save.disabled = true;
        status.textContent = "Saving...";

        try {
            await api("/customers/" + encodeURIComponent(activeCustomer) + "/flag", {
                method: "PUT",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify({is_flagged: true, reason})
            });

            const customerId = activeCustomer;
            flagDialog.close();
            message("Customer " + customerId + " flagged successfully.");
            await loadCustomers();
            await openCustomer(customerId);
        } catch (error) {
            status.textContent = error.message;
        } finally {
            save.disabled = false;
        }
    });

    function makeField(field) {
        const [name, label, type, min, max] = field;
        const wrapper = element("label");
        wrapper.append(element("span", label));

        let input;

        if (type === "select") {
            input = document.createElement("select");

            for (const [value, optionLabel] of min) {
                input.add(new Option(optionLabel, value));
            }
        } else {
            input = document.createElement("input");
            input.type = "number";
            input.step = "1";

            if (min !== undefined) input.min = min;
            if (max !== undefined) input.max = max;
        }

        input.name = name;
        input.required = true;

        wrapper.append(input);
        return wrapper;
    }

    function buildFields() {
        const container = byId("customerFields");
        container.replaceChildren();

        for (const field of fields) {
            container.append(makeField(field));
        }
    }

    function showCustomerView() {
        customerPage.hidden = false;

        document.querySelector(".metrics").hidden = true;
        byId("overviewCharts").hidden = true;
        byId("requestsPanel").hidden = true;
        document.querySelector(".content").hidden = true;
        byId("insights").hidden = true;

        byId("title").textContent = "Customers";
        byId("breadcrumb").textContent = "Customers";

        byId("upload").hidden = true;
        byId("newCase").hidden = true;

        customerButton.classList.add("active");

        document.querySelectorAll("nav button").forEach(button => {
            if (button !== customerButton) {
                button.classList.remove("active");
            }
        });

        loadCustomers();
    }

    function hideCustomerView() {
        customerPage.hidden = true;
        customerButton.classList.remove("active");
        byId("upload").hidden = false;
        byId("newCase").hidden = false;
    }

    customerButton.addEventListener("click", showCustomerView);

    document.querySelectorAll("nav button").forEach(button => {
        if (button !== customerButton) {
            button.addEventListener("click", hideCustomerView);
        }
    });

    byId("addCustomer").addEventListener("click", () => openForm("register"));
    byId("reloadCustomers").addEventListener("click", loadCustomers);
    byId("customerSearch").addEventListener("input", renderCustomers);

    byId("cancelCustomer").addEventListener("click", () => dialog.close());

    function openForm(mode, record = null) {
        const form = byId("customerForm");
        form.reset();
        buildFields();

        const isNew = mode === "register";

        byId("customerFormTitle").textContent =
            isNew ? "Register customer" : "Add repayment record";

        byId("saveCustomer").textContent =
            isNew ? "Register customer" : "Save repayment record";

        byId("customerFormMessage").textContent = "";

        if (record) {
            for (const field of fields) {
                const input = form.elements[field[0]];

                if (input) {
                    input.value = record[field[0]] ?? "";
                }
            }
        }

        dialog.dataset.mode = mode;
        dialog.showModal();
    }

    function formData() {
        const form = byId("customerForm");
        const data = {};

        for (const [name] of fields) {
            const input = form.elements[name];
            data[name] = Number(input.value);
        }

        const date = form.elements.record_date.value;

        if (date) {
            data.record_date = date;
        }

        return data;
    }

    byId("customerForm").addEventListener("submit", async event => {
        event.preventDefault();

        const saveButton = byId("saveCustomer");
        const formMessage = byId("customerFormMessage");
        const mode = dialog.dataset.mode;

        saveButton.disabled = true;
        formMessage.textContent = "Saving...";

        try {
            const data = formData();

            const path = mode === "register"
                ? "/customers"
                : "/customers/" + encodeURIComponent(activeCustomer) + "/records";

            const result = await api(path, {
                method: "POST",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify(data)
            });

            dialog.close();

            if (mode === "register") {
                message("Customer registered successfully. ID: " + result.customer_id);
                await loadCustomers();
                await openCustomer(result.customer_id);
            } else {
                message("Repayment record added successfully.");
                await openCustomer(activeCustomer);
            }
        } catch (error) {
            formMessage.textContent = error.message;
        } finally {
            saveButton.disabled = false;
        }
    });

    async function loadCustomers() {
        const list = byId("customerList");
        list.textContent = "Loading customers...";

        try {
            const data = await api("/customers");
            customers = data.customers || [];
            renderCustomers();
        } catch (error) {
            list.textContent = error.message;
        }
    }

    function renderCustomers() {
        const list = byId("customerList");
        const search = byId("customerSearch").value.trim().toLowerCase();

        const filtered = customers.filter(customer =>
            customer.customer_id.toLowerCase().includes(search)
        );

        list.replaceChildren();

        if (!filtered.length) {
            list.append(element("p",
                customers.length
                    ? "No customers match that ID."
                    : "No customers registered yet. Use Register customer to add one.",
                "empty"
            ));
            return;
        }

        for (const customer of filtered) {
            const button = element("button", undefined, "customer-row");
            const info = element("div");

            const customerName = element("strong", customer.customer_id);
            if (customer.is_flagged) {
                customerName.append(" ", element("span", "FLAGGED", "customer-flag-badge"));
            }

            info.append(
                customerName,
                element("small", "Registered " +
                    String(customer.created_at || "").slice(0, 10))
            );

            button.append(info, element("span", "View records →"));

            button.addEventListener("click", () =>
                openCustomer(customer.customer_id)
            );

            list.append(button);
        }
    }

    async function openCustomer(customerId) {
        activeCustomer = customerId;

        const details = byId("customerDetails");
        details.hidden = false;
        details.replaceChildren(element("p", "Loading customer records...", "empty"));

        try {
            const [customerData, recordData, assessmentData] = await Promise.all([
                api("/customers/" + encodeURIComponent(customerId)),
                api("/customers/" + encodeURIComponent(customerId) + "/records"),
                api("/customers/" + encodeURIComponent(customerId) + "/assessments")
            ]);

            renderCustomerDetails(
                customerData.customer,
                recordData.records || [],
                assessmentData.assessments || []
            );
        } catch (error) {
            details.replaceChildren(element("p", error.message, "empty"));
        }
    }

    function renderCustomerDetails(customer, records, assessments) {
        const details = byId("customerDetails");
        details.replaceChildren();

        const top = element("div", undefined, "panel-heading");
        const title = element("div");

        const customerTitle = element("h2", customer.customer_id);
        if (customer.is_flagged) {
            customerTitle.append(" ", element("span", "FLAGGED", "customer-flag-badge"));
        }

        title.append(
            customerTitle,
            element("p", "Customer financial record history", "customer-help")
        );

        const actions = element("div", undefined, "actions");

        const customerActions = document.createElement("select");
        customerActions.className = "customer-action-select";
        customerActions.setAttribute("aria-label", "Customer actions");
        customerActions.add(new Option("Customer actions", ""));
        customerActions.add(new Option("View graphs", "graphs"));
        if (customer.is_flagged) {
            customerActions.add(new Option("Unflag customer", "unflag"));
        } else {
            customerActions.add(new Option("Flag customer", "flag"));
        }
        customerActions.addEventListener("change", async () => {
            const action = customerActions.value;
            customerActions.value = "";
            if (!action) return;

            if (action === "graphs") {
                graphsPanel.hidden = false;
                graphsPanel.scrollIntoView({behavior: "smooth", block: "nearest"});
                return;
            }

            if (action === "flag") {
                byId("customerFlagReason").value = "";
                byId("customerFlagMessage").textContent = "";
                flagDialog.showModal();
                return;
            }

            if (action === "unflag") {
                customerActions.disabled = true;
                try {
                    await api("/customers/" + encodeURIComponent(customer.customer_id) + "/flag", {
                        method: "PUT",
                        headers: {"Content-Type": "application/json"},
                        body: JSON.stringify({is_flagged: false})
                    });
                    message("Customer " + customer.customer_id + " unflagged.");
                    await loadCustomers();
                    await openCustomer(customer.customer_id);
                } catch (error) {
                    message(error.message, true);
                    customerActions.disabled = false;
                }
            }
        });

        const addRecord = element("button", "Add repayment record", "primary");
        addRecord.addEventListener("click", () => openForm("record"));
        actions.append(customerActions, addRecord);

        const back = element("button", "Back to directory", "secondary");
        back.addEventListener("click", () => {
            details.hidden = true;
            activeCustomer = null;
        });

        actions.append(back);
        top.append(title, actions);
        details.append(top);

        const summary = element("div", undefined, "customer-summary");

        summary.append(
            element("p", "Credit limit: " + Number(customer.LIMIT_BAL).toLocaleString("en-IN")),
            element("p", "Age: " + customer.AGE),
            element("p", "Records: " + records.length),
            element("p", "Assessments: " + assessments.length)
        );

        details.append(summary);

        const graphsPanel = element("section", undefined, "customer-graphs");
        graphsPanel.hidden = true;
        const graphsHeader = element("div", undefined, "customer-graphs-header");
        const graphsIntro = element("div");
        graphsIntro.append(
            element("h3", "Customer graphs"),
            element("p", "Trends from this customer's saved repayment records and assessments.")
        );
        const hideGraphs = element("button", "Hide graphs", "secondary");
        hideGraphs.addEventListener("click", () => {
            graphsPanel.hidden = true;
        });
        graphsHeader.append(graphsIntro, hideGraphs);
        const graphGrid = element("div", undefined, "customer-graph-grid");
        renderCustomerGraphs(graphGrid, records, assessments);
        graphsPanel.append(graphsHeader, graphGrid);
        details.append(graphsPanel);

        details.append(element("h3", "Repayment history"));

        if (!records.length) {
            details.append(element("p", "No repayment records found.", "empty"));
        } else {
            const table = document.createElement("table");
            table.className = "customer-table";

            const header = document.createElement("tr");

            for (const label of ["Record date", "Record ID", "Credit limit", "Month 1 payment", "Action"]) {
                header.append(element("th", label));
            }

            table.append(header);

            for (const record of records) {
                const row = document.createElement("tr");

                row.append(
                    element("td", record.record_date || "Not specified"),
                    element("td", record.record_id),
                    element("td", Number(record.LIMIT_BAL).toLocaleString("en-IN")),
                    element("td", Number(record.PAY_AMT1).toLocaleString("en-IN"))
                );

                const actionCell = document.createElement("td");
                const assess = element("button", "Run assessment", "secondary");

                assess.addEventListener("click", () =>
                    runAssessment(customer.customer_id, record.record_id, assess)
                );

                actionCell.append(assess);
                row.append(actionCell);
                table.append(row);
            }

            details.append(table);
        }

        details.append(element("h3", "Assessment history"));

        if (!assessments.length) {
            details.append(element("p", "No assessments saved yet.", "empty"));
        } else {
            const table = document.createElement("table");
            table.className = "customer-table";

            const header = document.createElement("tr");

            for (const label of ["Date", "Result", "Probability", "Threshold"]) {
                header.append(element("th", label));
            }

            table.append(header);

            for (const assessment of assessments) {
                const row = document.createElement("tr");

                row.append(
                    element("td", String(assessment.created_at || "").slice(0, 10)),
                    element("td", assessment.result),
                    element("td", (Number(assessment.probability) * 100).toFixed(2) + "%"),
                    element("td", (Number(assessment.threshold) * 100).toFixed(2) + "%")
                );

                table.append(row);
            }

            details.append(table);
        }
    }

    async function runAssessment(customerId, recordId, button) {
        button.disabled = true;
        button.textContent = "Assessing...";

        try {
            const result = await api(
                "/customers/" + encodeURIComponent(customerId) +
                "/records/" + encodeURIComponent(recordId) + "/assessments",
                {method: "POST"}
            );

            message(
                "Assessment saved: " + result.assessment.result +
                " (" + (result.assessment.probability * 100).toFixed(2) + "% probability)."
            );

            await openCustomer(customerId);
        } catch (error) {
            message(error.message, true);
            button.disabled = false;
            button.textContent = "Run assessment";
        }
    }
})();
