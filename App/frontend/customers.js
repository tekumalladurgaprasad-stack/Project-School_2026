
(() => {
    const apiBase = (window.CREDIGUARD_API_BASE || "").replace(/\/$/, "");
    const byId = id => document.getElementById(id);
    const main = document.querySelector("main");
    const heading = document.querySelector(".heading");
    const nav = document.querySelector("nav");

    let customers = [];
    let activeCustomer = null;

    const customerButton = element("button", "Customers");
    customerButton.type = "button";
    customerButton.className = "customer-nav-button";
    nav.append(customerButton);

    const customerPage = element("section", undefined, "customer-page");
    customerPage.id = "customerPage";
    customerPage.hidden = true;
    customerPage.innerHTML = `
        <section class="panel">
            <div class="panel-heading">
                <div>
                    <h2>Customer directory</h2>
                    <p class="customer-help">Register customers and review their repayment records.</p>
                </div>
                <div class="actions">
                    <button type="button" id="reloadCustomers" class="secondary">Refresh</button>
                    <button type="button" id="addCustomer" class="primary">Register customer</button>
                </div>
            </div>
            <input id="customerSearch" type="search" aria-label="Search customers" placeholder="Search by customer ID…">
            <div id="customerList"></div>
            <p id="customerMessage" role="status" aria-live="polite"></p>
        </section>
        <section id="customerDetails" class="panel customer-details" hidden></section>
    `;
    main.insertBefore(customerPage, document.querySelector(".metrics"));

    const dialog = document.createElement("dialog");
    dialog.id = "customerDialog";
    dialog.innerHTML = `
        <form id="customerForm" method="dialog">
            <h2 id="customerFormTitle">Register customer</h2>
            <div id="customerFields" class="customer-form-grid"></div>
            <p id="customerFormMessage" role="status" aria-live="polite"></p>
            <div class="actions">
                <button type="button" id="cancelCustomer" class="secondary">Cancel</button>
                <button type="submit" id="saveCustomer" class="primary">Register customer</button>
            </div>
        </form>
    `;
    document.body.append(dialog);

    const flagDialog = document.createElement("dialog");
    flagDialog.id = "customerFlagDialog";
    flagDialog.innerHTML = `
        <form id="customerFlagForm">
            <h2>Flag customer for review</h2>
            <label for="customerFlagReason">Reason</label>
            <textarea id="customerFlagReason" maxlength="1000" required placeholder="Enter the reason for flagging this customer"></textarea>
            <p id="customerFlagMessage" role="status" aria-live="polite"></p>
            <div class="actions">
                <button type="button" id="cancelCustomerFlag" class="secondary">Cancel</button>
                <button type="submit" id="saveCustomerFlag" class="primary">Flag customer</button>
            </div>
        </form>
    `;
    document.body.append(flagDialog);

    function buildFields() {
        const container = byId("customerFields");
        container.replaceChildren();

        for (const [name, label, type, options, max] of fields) {
            const wrapper = element("label", label, "customer-field");
            let input;

            if (type === "select") {
                input = document.createElement("select");
                for (const [value, text] of options) {
                    input.add(new Option(text, value));
                }
            } else {
                input = document.createElement("input");
                input.type = "number";
                input.step = "any";
                if (options !== undefined) input.min = String(options);
                if (max !== undefined) input.max = String(max);
                if (name === "AGE") {
                    input.min = "18";
                    input.max = "120";
                    input.step = "1";
                }
            }

            input.name = name;
            input.id = "customerField_" + name;
            input.required = true;
            wrapper.append(input);
            container.append(wrapper);
        }

        const dateWrapper = element("label", "Record date", "customer-field");
        const dateInput = document.createElement("input");
        dateInput.type = "date";
        dateInput.name = "record_date";
        dateInput.id = "customerRecordDate";
        dateInput.required = false;
        dateWrapper.append(dateInput);
        container.append(dateWrapper);
    }

    customerButton.addEventListener("click", showCustomerView);
    document.querySelectorAll("nav button[data-view]").forEach(button => {
        button.addEventListener("click", hideCustomerView);
    });

    byId("addCustomer").addEventListener("click", () => openForm("register"));
    byId("reloadCustomers").addEventListener("click", loadCustomers);
    byId("customerSearch").addEventListener("input", renderCustomers);
    byId("cancelCustomer").addEventListener("click", () => dialog.close());
    byId("cancelCustomerFlag").addEventListener("click", () => flagDialog.close());

    byId("customerFlagForm").addEventListener("submit", async event => {
        event.preventDefault();
        const button = byId("saveCustomerFlag");
        const reason = byId("customerFlagReason").value.trim();
        if (!activeCustomer || !reason) {
            byId("customerFlagMessage").textContent = "Enter a reason before flagging.";
            return;
        }

        button.disabled = true;
        byId("customerFlagMessage").textContent = "Saving…";
        try {
            await api("/customers/" + encodeURIComponent(activeCustomer) + "/flag", {
                method: "PUT",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify({is_flagged: true, reason})
            });
            const customerId = activeCustomer;
            flagDialog.close();
            message("Customer " + customerId + " flagged for review.");
            await loadCustomers();
            await openCustomer(customerId);
        } catch (error) {
            byId("customerFlagMessage").textContent = error.message;
        } finally {
            button.disabled = false;
        }
    });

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

    function svgNode(tag, attrs = {}) {
        const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
        for (const [name, value] of Object.entries(attrs)) {
            node.setAttribute(name, String(value));
        }
        return node;
    }

    function renderLineChart(container, title, values, suffix = "") {
        const card = element("article", undefined, "customer-chart-card");
        card.append(element("h4", title));

        if (values.length < 2) {
            card.append(element("p", "At least two data points are needed for a trend line.", "empty"));
            container.append(card);
            return;
        }

        const width = 620, height = 260;
        const pad = {left: 58, right: 20, top: 18, bottom: 42};
        const plotW = width - pad.left - pad.right;
        const plotH = height - pad.top - pad.bottom;
        const max = Math.max(...values.map(point => point.value), 1);
        const min = Math.min(0, ...values.map(point => point.value));
        const range = Math.max(max - min, 1);
        const x = index => pad.left + (values.length === 1 ? plotW / 2 : index * plotW / (values.length - 1));
        const y = value => pad.top + (max - value) / range * plotH;
        const svg = svgNode("svg", {viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": title});

        for (let tick = 0; tick <= 4; tick++) {
            const value = min + range * tick / 4;
            const yy = y(value);
            svg.append(svgNode("line", {x1: pad.left, y1: yy, x2: width - pad.right, y2: yy, class: "chart-gridline"}));
            const label = svgNode("text", {x: pad.left - 9, y: yy + 4, "text-anchor": "end", class: "chart-axis-label"});
            label.textContent = Math.round(value).toLocaleString("en-IN");
            svg.append(label);
        }

        svg.append(svgNode("line", {x1: pad.left, y1: pad.top, x2: pad.left, y2: height - pad.bottom, class: "chart-axis"}));
        svg.append(svgNode("line", {x1: pad.left, y1: height - pad.bottom, x2: width - pad.right, y2: height - pad.bottom, class: "chart-axis"}));

        const points = values.map((point, index) => `${x(index)},${y(point.value)}`).join(" ");
        svg.append(svgNode("polyline", {points, class: "chart-line"}));

        values.forEach((point, index) => {
            const cx = x(index), cy = y(point.value);
            const dot = svgNode("circle", {cx, cy, r: 5, class: "chart-point"});
            const tooltip = svgNode("title");
            tooltip.textContent = point.label + ": " + point.value.toLocaleString("en-IN", {maximumFractionDigits: 2}) + suffix;
            dot.append(tooltip);
            svg.append(dot);

            const label = svgNode("text", {x: cx, y: height - pad.bottom + 22, "text-anchor": "middle", class: "chart-axis-label"});
            label.textContent = point.label;
            svg.append(label);
        });

        card.append(svg);
        container.append(card);
    }

    function renderScatterChart(container, title, points) {
        const card = element("article", undefined, "customer-chart-card");
        card.append(element("h4", title));

        if (points.length < 2) {
            card.append(element("p", "At least two month pairs are needed for a scatter plot.", "empty"));
            container.append(card);
            return;
        }

        const width = 620, height = 280;
        const pad = {left: 64, right: 22, top: 18, bottom: 48};
        const plotW = width - pad.left - pad.right;
        const plotH = height - pad.top - pad.bottom;
        const maxX = Math.max(...points.map(point => point.x), 1);
        const maxY = Math.max(...points.map(point => point.y), 1);
        const x = value => pad.left + value / maxX * plotW;
        const y = value => pad.top + (1 - value / maxY) * plotH;
        const svg = svgNode("svg", {viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": title});

        for (let tick = 0; tick <= 4; tick++) {
            const xv = maxX * tick / 4;
            const yv = maxY * tick / 4;
            const xx = x(xv), yy = y(yv);
            svg.append(svgNode("line", {x1: xx, y1: pad.top, x2: xx, y2: height - pad.bottom, class: "chart-gridline"}));
            svg.append(svgNode("line", {x1: pad.left, y1: yy, x2: width - pad.right, y2: yy, class: "chart-gridline"}));

            const xLabel = svgNode("text", {x: xx, y: height - pad.bottom + 20, "text-anchor": "middle", class: "chart-axis-label"});
            xLabel.textContent = Math.round(xv).toLocaleString("en-IN");
            svg.append(xLabel);

            const yLabel = svgNode("text", {x: pad.left - 9, y: yy + 4, "text-anchor": "end", class: "chart-axis-label"});
            yLabel.textContent = Math.round(yv).toLocaleString("en-IN");
            svg.append(yLabel);
        }

        svg.append(svgNode("line", {x1: pad.left, y1: pad.top, x2: pad.left, y2: height - pad.bottom, class: "chart-axis"}));
        svg.append(svgNode("line", {x1: pad.left, y1: height - pad.bottom, x2: width - pad.right, y2: height - pad.bottom, class: "chart-axis"}));

        points.forEach(point => {
            const dot = svgNode("circle", {cx: x(point.x), cy: y(point.y), r: 6, class: "chart-scatter-point"});
            const tooltip = svgNode("title");
            tooltip.textContent = point.label + " · Billed: " + point.x.toLocaleString("en-IN") + " · Paid: " + point.y.toLocaleString("en-IN");
            dot.append(tooltip);
            svg.append(dot);
        });

        const xTitle = svgNode("text", {x: pad.left + plotW / 2, y: height - 5, "text-anchor": "middle", class: "chart-axis-title"});
        xTitle.textContent = "Billed amount";
        svg.append(xTitle);

        const yTitle = svgNode("text", {x: 15, y: pad.top + plotH / 2, transform: `rotate(-90 15 ${pad.top + plotH / 2})`, "text-anchor": "middle", class: "chart-axis-title"});
        yTitle.textContent = "Payment amount";
        svg.append(yTitle);

        card.append(svg);
        container.append(card);
    }

    function renderCustomerGraphs(container, records, assessments) {
        container.replaceChildren();

        const latestRecord = [...records].sort((a, b) =>
            String(b.record_date || b.created_at || "").localeCompare(
                String(a.record_date || a.created_at || "")
            )
        )[0];

        const months = Array.from({length: 6}, (_, index) => index + 1);

        if (latestRecord) {
            renderLineChart(
                container,
                "Six-month payment trend · latest record",
                months.map(month => ({
                    label: "M" + month,
                    value: Number(latestRecord["PAY_AMT" + month]) || 0
                }))
            );

            renderLineChart(
                container,
                "Six-month billed amount trend · latest record",
                months.map(month => ({
                    label: "M" + month,
                    value: Number(latestRecord["BILL_AMT" + month]) || 0
                }))
            );

            renderScatterChart(
                container,
                "Billed amount vs payment amount · latest record",
                months.map(month => ({
                    label: "Month " + month,
                    x: Math.max(0, Number(latestRecord["BILL_AMT" + month]) || 0),
                    y: Math.max(0, Number(latestRecord["PAY_AMT" + month]) || 0)
                }))
            );
        } else {
            container.append(element("p", "No repayment records are available for graphing.", "empty"));
        }

        const sortedAssessments = [...assessments].sort((a, b) =>
            String(a.created_at || "").localeCompare(String(b.created_at || ""))
        );

        renderLineChart(
            container,
            "Default probability over assessment history",
            sortedAssessments.map((assessment, index) => ({
                label: String(assessment.created_at || ("A" + (index + 1))).slice(0, 10),
                value: (Number(assessment.probability) || 0) * 100
            })),
            "%"
        );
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
