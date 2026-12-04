const backendPort = new URLSearchParams(location.search).get("apiPort") || "8001";
const apiBase = location.protocol === "file:" ? "http://127.0.0.1:" + backendPort : location.protocol + "//" + location.hostname + ":" + backendPort;
let cases = [];
let pending = false;
let requestId;
const currency = new Intl.NumberFormat("en-IN", {style: "currency", currency: "INR"});
function caseAge(item) {
    if (item.status === "Closed") return "Resolved";
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const days = Math.floor((today - new Date(item.due_date + "T00:00:00")) / 86400000);
    return days > 0 ? days + " days overdue" : days === 0 ? "Due today" : "Due " + item.due_date;
}
function daysOverdue(item) {
    if (item.status === "Closed") return 0;
    const due = new Date(item.due_date + "T00:00:00");
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return Math.max(0, Math.floor((today - due) / 86400000));
}
function latestPrediction(item) {
    return (item.predictions || []).at(-1);
}
function priority(item) {
    const prediction = latestPrediction(item);
    let score = daysOverdue(item) + Math.min(10, Number(item.amount) / 10000);
    if (item.issue === "Hardship request") score += 3;
    if (prediction && Math.abs(prediction.probability - prediction.threshold) < 0.08) score += 4;
    return score >= 12 ? "High" : score >= 6 ? "Watch" : "Routine";
}
async function api(path, options) {
    let response;
    try {
        response = await fetch(apiBase + path, options);
    } catch {
        throw new Error("Cannot reach the backend. Check that FastAPI is running and refresh.");
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const message = Array.isArray(data.detail)
            ? data.detail.map(error => error.loc.at(-1) + " — " + error.msg).join(". ")
            : data.detail;
        throw new Error((message || "Request failed") + " [" + response.status + "]");
    }
    return data;
}
async function loadCases() {
    byId("refresh").disabled = true;
    byId("connection").textContent = "Loading…";
    try {
        const [data, records, risk] = await Promise.all([api("/cases"), api("/cases/portfolio"), api("/assessments")]);
        portfolio = records;
        assessments = risk.assessments;
        byId("customerIds").replaceChildren(...Object.keys(records.record_dates).map(id => new Option(id, id)));
        cases = data.cases;
        render();
        byId("connection").textContent = "Connected";
        byId("message").textContent = "";
    } catch (error) {
        byId("connection").textContent = "Connection unavailable";
        byId("message").textContent = error.message;
    } finally {
        byId("refresh").disabled = false;
    }
}
async function saveAction(item, action, note) {
    if (pending) return;
    pending = true;
    document.querySelectorAll("#caseDetail button").forEach(button => button.disabled = true);
    try {
        const result = await api("/cases/" + encodeURIComponent(item.id) + "/actions", {
            method: "POST", headers: {"Content-Type": "application/json"},
            body: JSON.stringify({action, note, revision: item.revision})
        });
        cases = cases.map(current => current.id === item.id ? result.case : current);
        render();
        byId("message").textContent = action === "close" ? "Case closed and resolution saved." : "Investigation note saved.";
    } catch (error) {
        byId("message").textContent = error.message;
    } finally {
        pending = false;
        document.querySelectorAll("#caseDetail button").forEach(button => button.disabled = false);
    }
}
let view = "overview";
let page = 0;
let portfolio = {record_dates: {}, latest_records: []};
let assessments = [];
const months = [6, 5, 4, 3, 2, 1];
const labels = {overview:"Overview", queue:"Case Queue", ongoing:"Ongoing Cases", closed:"Closed Cases", insights:"Insights"};
let selected;
const byId = id => document.getElementById(id);
function node(tag, text, className) {
    const result = document.createElement(tag);
    if (text !== undefined) result.textContent = text;
    if (className) result.className = className;
    return result;
}
function render() {
    const overview = view === "overview";
    const queue = view === "queue";
    byId("breadcrumb").textContent = byId("title").textContent = labels[view];
    document.querySelectorAll("nav button").forEach(button => button.classList.toggle("active", button.dataset.view === view));
    document.querySelector(".metrics").hidden = byId("overviewCharts").hidden = !overview;
    byId("insights").hidden = view !== "insights";
    document.querySelector(".content").hidden = overview || view === "insights";
    if (overview) {
        const open = cases.filter(item => item.status !== "Closed");
        byId("openCount").textContent = open.length;
        byId("closedCount").textContent = cases.length - open.length;
        byId("flaggedCount").textContent = open.filter(item => priority(item) === "High").length;
        byId("amountUnderReview").textContent = currency.format(open.reduce((sum, item) => sum + Number(item.amount), 0));
        const latest = new Map();
        const include = (customer, prediction) => {
            if (!customer || !prediction) return;
            if (!latest.has(customer) || Date.parse(prediction.created_at) > Date.parse(latest.get(customer).created_at))
                latest.set(customer, prediction);
        };
        assessments.forEach(item => include(item.customer_id, item));
        cases.forEach(item => include(item.customer_id, latestPrediction(item)));
        byId("assessedCount").textContent = latest.size;
        byId("defaultCount").textContent = [...latest.values()].filter(item => item.prediction === 1).length;
        renderBars("activityChart", statusCounts());
        const records = portfolio.latest_records;
        if (records.length) renderBars("repaymentChart", months.map(m => ["Month " + m, records.reduce((sum, r) => sum + r["PAY_AMT" + m], 0)]));
        else byId("repaymentChart").textContent = "No repayment records available.";
        return;
    }
    if (view === "insights") { renderInsights(); return; }
    byId("listTitle").textContent = labels[view];
    document.querySelector(".filters").hidden = byId("pager").hidden = !queue;
    const search = byId("search").value.trim().toLowerCase();
    const from = byId("from").value, through = byId("through").value;
    const filtered = cases.filter(item => {
        if (!queue) return (item.status === "Closed") === (view === "closed");
        const dates = portfolio.record_dates[item.customer_id] || [];
        return (item.id + " " + item.name).toLowerCase().includes(search)
            && (!byId("category").value || byId("category").value === item.issue)
            && ((!from && !through) || dates.some(date => (!from || date >= from) && (!through || date <= through)));
    });
    page = Math.min(page, Math.max(0, Math.ceil(filtered.length / 100) - 1));
    const start = page * 100;
    byId("range").textContent = filtered.length ? (start + 1) + "–" + Math.min(filtered.length,start + 100) + " of " + filtered.length : "0 cases";
    byId("prev").disabled = page === 0;
    byId("next").disabled = start + 100 >= filtered.length;
    byId("caseCount").textContent = filtered.length + " cases";
    const list = byId("caseList");
    list.classList.toggle("cards", !queue);
    list.replaceChildren();
    for (const item of queue ? filtered.slice(start, start + 100) : filtered) {
        const expanded = queue && selected === item.id;
        const button = node("button", undefined, "case" + (expanded ? " selected" : ""));
        if (queue) button.setAttribute("aria-expanded", expanded);
        const top = node("div", undefined, "case-top");
        top.append(node("strong", item.name), node("span", item.issue, "tag"));
        button.append(top, node("p", item.id + " · " + currency.format(item.amount)));
        if (item.status === "Closed") {
            const resolution = item.events.findLast(event => event.text.startsWith("Closed — "));
            button.append(node("p", resolution ? "Closed " + resolution.at.slice(0,10) + " · " + resolution.text.slice("Closed — ".length) : "Closed · Resolution unavailable"));
        } else {
            button.append(node("p", item.status + " · Opened " + item.created_at.slice(0,10) + " · " + caseAge(item)));
            if (priority(item) === "High") button.append(node("span", "Flagged for review", "tag"));
        }
        button.onclick = () => {
            if (!queue) {
                resetFilters();
                page = Math.floor(cases.findIndex(c => c.id === item.id) / 100);
                view = "queue";
            }
            selected = expanded ? null : item.id;
            render();
            if (!queue) byId("caseDetail").scrollIntoView({block:"start"});
        };
        list.append(button);
        if (expanded) {
            const detail = node("section", undefined, "detail");
            detail.id = "caseDetail";
            list.append(detail);
            renderDetail(item);
        }
    }
    if (!filtered.length) list.append(node("p", from && through && from > through && queue ? "The end date must follow the start date." : "No cases match this view.", "empty"));
}
function statusCounts() {
    return ["Open", "Under investigation", "Closed"].map(status => [status, cases.filter(item => item.status === status).length]);
}
function renderBars(targetId, rows) {
    const target = typeof targetId === "string" ? byId(targetId) : targetId;
    target.replaceChildren();
    const maximum = Math.max(1, ...rows.map(([, value]) => Math.abs(value)));
    for (const [label, value] of rows) {
        const row = node("div", undefined, "chart-row");
        const head = node("div", undefined, "chart-label");
        head.append(node("span", label), node("strong", value.toLocaleString("en-IN")));
        const track = node("div", undefined, "chart-track");
        const bar = node("span", undefined, "chart-bar");
        bar.style.width = (Math.abs(value) / maximum * 100) + "%";
        if (value < 0) bar.style.backgroundColor = "#c9893e";
        track.append(bar);
        row.append(head, track);
        target.append(row);
    }
}

function renderInsights() {
    const predictions = cases.flatMap(item => (item.predictions || []).map(prediction => ({...prediction, case: item})));
    const count = values => values.reduce((total, value) => total + value, 0);
    const statuses = statusCounts();
    const outcomes = [["No Default", predictions.filter(item => item.prediction === 0).length], ["Default", predictions.filter(item => item.prediction === 1).length]];
    const bands = [["Below 17.79%", predictions.filter(item => item.probability < 0.1779).length], ["17.79–50%", predictions.filter(item => item.probability >= 0.1779 && item.probability < 0.5).length], ["50%+", predictions.filter(item => item.probability >= 0.5).length]];
    const issueAmounts = ["Payment mismatch", "Hardship request", "Missing information"].map(issue => [issue, cases.filter(item => item.status !== "Closed" && item.issue === issue).reduce((sum, item) => sum + Number(item.amount), 0)]);
    renderBars("statusChart", statuses);
    renderBars("probabilityChart", bands);
    const issueAmountRows = issueAmounts.map(([label, amount]) => [label, Math.round(amount)]);
    renderBars("issueAmountChart", issueAmountRows);
    const outcome = byId("outcomeChart"); outcome.replaceChildren();
    const total = count(outcomes.map(row => row[1]));
    const noDefault = outcomes[0][1];
    const donut = node("div", undefined, "donut");
    donut.style.setProperty("--no-default", total ? (noDefault / total * 100) + "%" : "0%");
    donut.append(node("strong", String(total)), node("span", "predictions")); outcome.append(donut);
    const legend = node("div", undefined, "legend"); outcomes.forEach(([label, value]) => legend.append(node("p", label + " · " + value))); outcome.append(legend);
    const average = predictions.length ? predictions.reduce((sum, item) => sum + item.probability, 0) / predictions.length : 0;
    byId("insightSummary").textContent = predictions.length ? predictions.length + " prediction" + (predictions.length === 1 ? "" : "s") + " · Average probability " + (average * 100).toFixed(1) + "%" : "No predictions saved yet";
}
function renderDetail(item) {
    const detail = byId("caseDetail");
    detail.replaceChildren();
    if (!item) { detail.append(node("p", "Select another view or change your filters.", "empty")); return; }
    detail.append(node("span", item.id + " · " + item.status + " · " + priority(item) + " priority", "eyebrow"), node("h2", item.name),
        node("p", currency.format(item.amount) + " instalment · " + item.issue, "subtitle"), node("h3", "Evidence to review"));
    const evidenceItems = Array.isArray(item.evidence)
        ? item.evidence
        : [["Borrower statement", item.evidence || ""]];
    for (const entry of evidenceItems) {
        const [title, description] = Array.isArray(entry) ? entry : ["Evidence", String(entry)];
        const evidence = node("div", undefined, "evidence");
        evidence.append(node("strong", title), node("span", description));
        detail.append(evidence);
    }
    if (item.status !== "Closed") {
        const noteLabel = node("label", "Investigation or resolution note");
        noteLabel.htmlFor = "note";
        const note = node("textarea");
        note.id = "note";
        note.placeholder = "Record your findings or explain the resolution.";
        note.maxLength = 1000;
        const actions = node("div", undefined, "actions");
        const save = node("button", "Save investigation note", "primary");
        const close = node("button", "Close case", "secondary");
        save.onclick = () => {
            if (!note.value.trim()) { note.focus(); return; }
            saveAction(item, "note", note.value.trim());
        };
        close.onclick = () => {
            if (!note.value.trim()) { byId("message").textContent = "Add a resolution note before closing the case."; return; }
            saveAction(item, "close", note.value.trim());
        };
        actions.append(save, close);
        detail.append(noteLabel, note, actions);
    }
    renderHistory(detail, item);
    renderPrediction(detail, item);
    detail.append(node("h3", "Case activity"));
    const timeline = node("ol", undefined, "timeline");
    item.events.forEach(event => timeline.append(node("li", new Date(event.at).toLocaleString() + " · " + event.text)));
    detail.append(timeline);
}
function renderHistory(detail, item) {
    detail.append(node("h3", "Customer and repayment history"));
    const record = portfolio.latest_records.find(record => record.customer_id === item.customer_id);
    detail.append(node("p", (item.customer_id || "Legacy case without a customer link") + " · Instalment due " + item.due_date));
    const risk = assessments.find(a => a.customer_id === item.customer_id);
    if (risk) detail.append(node("p", "Customer assessment · " + risk.result + " · Default probability " + (risk.probability * 100).toFixed(2) + "% · " + risk.created_at.slice(0,10)));
    const features = record || latestPrediction(item)?.features;
    if (!features) { detail.append(node("p", "No six-month repayment history available.")); return; }
    detail.append(node("p", (record ? "Customer record dated " + record.created_at.slice(0,10) : "Saved case prediction inputs") + " · Age " + features.AGE + " · Credit limit " + features.LIMIT_BAL));
    const table = node("table");
    const header = table.createTHead().insertRow();
    ["Month (1 = latest)", "Status code", "Payment", "Statement balance"].forEach(label => header.append(node("th", label)));
    const body = table.createTBody();
    for (const m of months) {
        const row = body.insertRow();
        [m, features["PAY_" + (m === 1 ? 0 : m)], features["PAY_AMT" + m], features["BILL_AMT" + m]].forEach(v => row.insertCell().textContent = v);
    }
    detail.append(table);
    for (const [title, key] of [["Repayments","PAY_AMT"],["Outstanding statement balances","BILL_AMT"]]) {
        const chart = node("div", undefined, "bar-chart");
        detail.append(node("h3", title), chart);
        renderBars(chart, months.map(m => ["Month " + m, features[key + m]]));
    }
}
function resetFilters() {
    for (const id of ["search", "category", "from", "through"]) byId(id).value = "";
    page = 0;
}
document.querySelectorAll("[data-view]").forEach(button => {
    button.onclick = () => { view = button.dataset.view; selected = null; page = 0; byId("message").textContent = ""; render(); };
});
for (const id of ["search", "category", "from", "through"]) {
    byId(id).oninput = () => { page = 0; selected = null; render(); };
}
byId("prev").onclick = () => { page--; selected = null; render(); };
byId("next").onclick = () => { page++; selected = null; render(); };
let bulkKey;
byId("upload").onclick = () => {
    byId("bulkForm").reset();
    byId("bulkMessage").textContent = "";
    byId("bulkDialog").showModal();
};
byId("csvFile").onchange = () => { bulkKey = crypto.randomUUID(); };
byId("cancelBulk").onclick = () => byId("bulkDialog").close();
byId("bulkDialog").oncancel = event => { if (byId("importCases").disabled) event.preventDefault(); };
byId("bulkForm").onsubmit = async event => {
    event.preventDefault();
    const input = byId("csvFile");
    const file = input.files[0];
    if (!file || byId("importCases").disabled) return;
    if (file.size > 2000000) { byId("bulkMessage").textContent = "Use a file smaller than 2 MB."; return; }
    byId("importCases").disabled = byId("cancelBulk").disabled = input.disabled = true;
    byId("bulkMessage").textContent = "Importing…";
    try {
        const result = await api("/cases/bulk", {method:"POST", headers:{"Content-Type":"application/json"},
            body:JSON.stringify({request_id:bulkKey, content:await file.text()})});
        const ids = new Set(result.cases.map(item => item.id));
        cases = [...result.cases.reverse(), ...cases.filter(item => !ids.has(item.id))];
        resetFilters(); selected = null; view = "queue"; render();
        byId("bulkDialog").close();
        byId("message").textContent = ids.size + " cases imported.";
    } catch (error) { byId("bulkMessage").textContent = error.message; }
    finally { byId("importCases").disabled = byId("cancelBulk").disabled = input.disabled = false; }
};
byId("refresh").onclick = loadCases;
byId("newCase").onclick = () => {
    requestId = crypto.randomUUID();
    byId("createForm").reset();
    byId("dueDate").value = new Date().toISOString().slice(0, 10);
    byId("createMessage").textContent = "";
    byId("createDialog").showModal();
};
byId("cancelCreate").onclick = () => byId("createDialog").close();
byId("createDialog").oncancel = event => {
    if (byId("saveCase").disabled) event.preventDefault();
};
byId("createForm").onsubmit = async event => {
    event.preventDefault();
    if (byId("saveCase").disabled) return;
    const data = Object.fromEntries(new FormData(event.target));
    if (!data.due_date || data.due_date < "1000-01-01") {
        byId("createMessage").textContent = "Choose a valid due date with a four-digit year.";
        return;
    }
    data.amount = Number(data.amount);
    data.request_id = requestId;
    byId("saveCase").disabled = byId("cancelCreate").disabled = true;
    byId("createMessage").textContent = "Saving…";
    try {
        const result = await api("/cases", {
            method: "POST", headers: {"Content-Type": "application/json"},
            body: JSON.stringify(data)
        });
        cases = [result.case, ...cases.filter(item => item.id !== result.case.id)];
        selected = result.case.id;
        view = "queue";
        resetFilters();
        byId("createDialog").close();
        render();
        byId("message").textContent = "Case created.";
    } catch (error) {
        byId("createMessage").textContent = error.message;
    } finally {
        byId("saveCase").disabled = byId("cancelCreate").disabled = false;
    }
};
render();
loadCases();


function renderPrediction(detail, item) {
    detail.append(node("h3", "Credit default prediction"));
    const previous = item.predictions || [];
    for (const prediction of [...previous].reverse()) {
        const result = node("details", undefined, "evidence prediction-card");
        const percent = value => (value * 100).toFixed(2) + "%";
        const summary = node("summary");
        summary.append(node("strong", prediction.result), node("span", "Default probability " + percent(prediction.probability)));
        const meter = node("div", undefined, "probability-meter");
        const fill = node("span"); fill.style.width = (prediction.probability * 100) + "%"; meter.append(fill);
        result.append(summary, meter,
            node("p", "Decision threshold " + percent(prediction.threshold) + " · " + new Date(prediction.created_at).toLocaleString()),
            node("p", Object.entries(prediction.features).map(([key, value]) => key + " = " + value).join(" · ")));
        detail.append(result);
    }
    const editor = node("details", undefined, "prediction-editor");
    editor.open = previous.length === 0;
    editor.append(node("summary", "Enter financial features and predict"));
    const form = node("form");
    form.append(node("p", "Enter all six months of credit-card history. Month 1 is the most recent. Use the same monetary units as the model's training data.", "subtitle"));
    const fields = [
        ["LIMIT_BAL", "Credit limit", 1], ["AGE", "Age", 18, 100],
        ["SEX", "Sex", ["1 Male", "2 Female"]],
        ["EDUCATION", "Education", ["0 Unspecified", "1 Graduate school", "2 University", "3 High school", "4 Other", "5 Unknown", "6 Unknown"]],
        ["MARRIAGE", "Marital status", ["0 Unspecified", "1 Married", "2 Single", "3 Other"]]
    ];
    [0, 2, 3, 4, 5, 6].forEach((suffix, index) => {
        fields.push(["PAY_" + suffix, "Month " + (index + 1) + " repayment status (−2 to 8)", -2, 8],
            ["BILL_AMT" + (index + 1), "Month " + (index + 1) + " bill amount"],
            ["PAY_AMT" + (index + 1), "Month " + (index + 1) + " payment amount", 0]);
    });
    const grid = node("div", undefined, "feature-grid");
    const saved = previous.at(-1)?.features || portfolio.latest_records.find(record => record.customer_id === item.customer_id) || {};
    for (const [key, title, min, max] of fields) {
        const label = node("label", title);
        const input = node(Array.isArray(min) ? "select" : "input");
        input.name = key;
        input.required = true;
        if (Array.isArray(min)) {
            input.add(new Option("Select…", ""));
            min.forEach(option => input.add(new Option(option, option.split(" ")[0])));
        } else {
            input.type = "number";
            input.step = "1";
            if (min !== undefined) input.min = min;
            if (max !== undefined) input.max = max;
        }
        if (saved[key] !== undefined) input.value = saved[key];
        label.append(input);
        grid.append(label);
    }
    const status = node("p");
    status.setAttribute("role", "status");
    const button = node("button", "Predict default risk", "primary");
    button.type = "submit";
    form.append(grid, status, button);
    form.onsubmit = async event => {
        event.preventDefault();
        if (button.disabled) return;
        const features = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, Number(value)]));
        button.disabled = true;
        status.textContent = "Contacting the model and saving prediction…";
        try {
            const result = await api("/cases/" + encodeURIComponent(item.id) + "/predictions", {
                method: "POST", headers: {"Content-Type": "application/json"},
                body: JSON.stringify({revision: item.revision, features})
            });
            cases = cases.map(current => current.id === item.id ? result.case : current);
            render();
            byId("message").textContent = "Prediction saved. Expand the result to review its inputs and threshold.";
        } catch (error) {
            status.textContent = error.message;
        } finally {
            button.disabled = false;
        }
    };
    editor.append(form);
    detail.append(editor);
}
