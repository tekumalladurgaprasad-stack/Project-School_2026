const apiBase = (window.CREDIGUARD_API_BASE || "").replace(/\/$/, "");
let cases = [];
let pending = false;
let requestId;
let acceptedRequest = null;
let customerDirectory = [];
const currency = new Intl.NumberFormat("en-IN", {style: "currency", currency: "INR"});

const noticeObserver = new MutationObserver(records => {
    const targets = new Set();
    for (const record of records) {
        const origin = record.target.nodeType === 1 ? record.target : record.target.parentElement;
        const notice = origin?.closest?.('[role="status"], #message');
        if (notice) targets.add(notice);
        record.addedNodes?.forEach(node => {
            if (node.nodeType !== 1) return;
            if (node.matches?.('[role="status"], #message')) targets.add(node);
            node.querySelectorAll?.('[role="status"], #message').forEach(item => targets.add(item));
        });
    }
    targets.forEach(styleNotice);
});
function styleNotice(target) {
    const value = target.textContent.trim();
    target.classList.remove("notice-success", "notice-error", "notice-info");
    if (!value) return;
    if (/error|failed|failure|cannot|could not|unavailable|invalid|required|not found|denied|unable|enter a reason|request failed/i.test(value)) {
        target.classList.add("notice-error");
    } else if (/loading|saving|importing|contacting|processing|connecting|please wait/i.test(value)) {
        target.classList.add("notice-info");
    } else {
        target.classList.add("notice-success");
    }
}
document.querySelectorAll('[role="status"], #message').forEach(styleNotice);
noticeObserver.observe(document.body, {subtree:true, childList:true, characterData:true});
function caseAge(item) {
    if (item.status === "Resolved") return "Resolved";
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const days = Math.floor((today - new Date(item.due_date + "T00:00:00")) / 86400000);
    return days > 0 ? days + " days overdue" : days === 0 ? "Due today" : "Due " + item.due_date;
}
function daysOverdue(item) {
    if (item.status === "Resolved") return 0;
    const due = new Date(item.due_date + "T00:00:00");
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return Math.max(0, Math.floor((today - due) / 86400000));
}
function latestPrediction(item) {
    return (item.predictions || []).at(-1);
}
function priority(item) {
    return item.priority || "Medium";
}
async function api(path, options) {
    if (!apiBase) throw new Error("Set the FastAPI backend URL in config.js to connect this workspace.");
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
        const [data, records, risk, customerData] = await Promise.all([api("/cases"), api("/cases/portfolio"), api("/assessments"), api("/customers")]);
        portfolio = records;
        assessments = risk.assessments;
        
        cases = data.cases; caseVersion++;
        customerDirectory = customerData.customers || [];
        populateCustomerSelect();
        render();
        await loadRequests();
        byId("connection").textContent = "Connected";
        byId("message").textContent = "";
    } catch (error) {
        byId("connection").textContent = "Connection unavailable";
        byId("message").textContent = error.message;
    } finally {
        byId("refresh").disabled = false;
    }
}
async function saveAction(item, action, note = null, extra = {}) {
    if (pending) return;
    pending = true;
    document.querySelectorAll("#caseDetail button").forEach(button => button.disabled = true);
    try {
        const result = await api("/cases/" + encodeURIComponent(item.id) + "/actions", {
            method: "POST", headers: {"Content-Type": "application/json"},
            body: JSON.stringify({action, note, revision: item.revision, ...extra})
        });
        cases = cases.map(current => current.id === item.id ? result.case : current); caseVersion++;
        render();
        byId("message").textContent = ({resolve:"Case resolved and resolution saved.", note:"Investigation note saved.", status:"Case status updated.", flag:"Case flagged.", unflag:"Flag removed."})[action];
    } catch (error) {
        byId("message").textContent = error.message;
    } finally {
        pending = false;
        document.querySelectorAll("#caseDetail button").forEach(button => button.disabled = false);
    }
}
let view = "overview";
let page = 0;
let queueResult = {cases: [], total: 0};
let queueKey = "";
let queueSequence = 0;
let caseVersion = 0;
let portfolio = {record_dates: {}, latest_records: []};
let assessments = [];
const months = [6, 5, 4, 3, 2, 1];
const labels = {overview:"Overview", queue:"Case Queue", ongoing:"Ongoing Cases", closed:"Resolved Cases", insights:"Insights"};
let selected;
const byId = id => document.getElementById(id);
function node(tag, text, className) {
    const result = document.createElement(tag);
    if (text !== undefined) result.textContent = text;
    if (className) result.className = className;
    return result;
}
function populateCustomerSelect() {
    const options = byId("customerOptions");
    options.replaceChildren();
    customerDirectory.forEach(customer => {
        const label = (customer.name || "Unnamed customer") + " · " + customer.customer_id;
        options.append(new Option(label), new Option(customer.customer_id));
    });
}
function chooseCustomer(customerId) {
    const customer = customerDirectory.find(item => item.customer_id === customerId);
    byId("customerId").value = customerId || "";
    byId("customerPicker").value = customer
        ? (customer.name || "Unnamed customer") + " · " + customer.customer_id
        : "";
}
byId("customerPicker").addEventListener("input", () => {
    const value = byId("customerPicker").value.trim().toLowerCase();
    const match = customerDirectory.find(customer =>
        ((customer.name || "Unnamed customer") + " · " + customer.customer_id).toLowerCase() === value ||
        customer.customer_id.toLowerCase() === value
    );
    byId("customerId").value = match ? match.customer_id : "";
});
function render() {
    const customerPage = byId("customerPage");
    const customerViewActive = window.CREDIGUARD_CUSTOMER_VIEW_ACTIVE === true && customerPage;

    if (customerPage) customerPage.hidden = !customerViewActive;
    if (customerViewActive) {
        document.querySelector(".metrics").hidden = true;
        byId("overviewCharts").hidden = true;
        byId("requestsPanel").hidden = true;
        document.querySelector(".content").hidden = true;
        byId("insights").hidden = true;
        byId("breadcrumb").textContent = byId("title").textContent = "Customers";
        byId("upload").hidden = true;
        byId("newCase").hidden = true;
        document.querySelectorAll("nav button").forEach(button =>
            button.classList.toggle("active", button.classList.contains("customer-nav-button"))
        );
        return;
    }

    byId("upload").hidden = false;
    byId("newCase").hidden = false;
    const overview = view === "overview";
    const queue = view === "queue";
    byId("breadcrumb").textContent = byId("title").textContent = labels[view];
    document.querySelectorAll("nav button").forEach(button => button.classList.toggle("active", button.dataset.view === view));
    document.querySelector(".metrics").hidden = byId("overviewCharts").hidden = byId("requestsPanel").hidden = !overview;
    byId("insights").hidden = view !== "insights";
    document.querySelector(".content").hidden = overview || view === "insights";
    if (overview) {
        const open = cases.filter(item => item.status !== "Resolved");
        byId("openCount").textContent = open.length;
        byId("closedCount").textContent = cases.length - open.length;
        byId("flaggedCount").textContent = cases.filter(item => item.is_flagged).length;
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
    const params = new URLSearchParams({search, issue:byId("category").value, page:page + 1});
    if (from) params.set("start", from);
    if (through) params.set("end", through);
    const key = params.toString() + "|" + caseVersion;
    if (queue && queueKey !== key) {
        fetchQueue(params, key);
        return;
    }
    const filtered = queue ? queueResult.cases : cases.filter(item =>
        view === "closed" ? item.status === "Resolved" : ["Open", "Under Investigation", "Awaiting Follow-up"].includes(item.status));
    const total = queue ? queueResult.total : filtered.length;
    const start = page * 100;
    byId("range").textContent = total ? (start + 1) + "–" + Math.min(total,start + 100) + " of " + total : "0 cases";
    byId("prev").disabled = page === 0;
    byId("next").disabled = start + 100 >= total;
    byId("caseCount").textContent = total + " cases";
    const list = byId("caseList");
    list.classList.toggle("cards", !queue);
    list.replaceChildren();
    for (const item of filtered) {
        const expanded = queue && selected === item.id;
        const button = node("button", undefined, "case" + (expanded ? " selected" : ""));
        if (queue) button.setAttribute("aria-expanded", expanded);
        const top = node("div", undefined, "case-top");
        top.append(node("strong", item.name), node("span", item.issue, "tag"));
        button.append(top, node("p", item.id + " · " + currency.format(item.amount)));
        if (item.status === "Resolved") {
            const resolution = item.events.findLast(event => event.text.startsWith("Resolved — "));
            button.append(node("p", item.closed_at ? "Resolved " + item.closed_at.slice(0,10) + " · " + item.resolution_note : resolution ? "Resolved " + resolution.at.slice(0,10) + " · " + resolution.text.slice("Resolved — ".length) : "Resolved · Resolution unavailable"));
        } else {
            button.append(node("p", item.status + " · Opened " + item.created_at.slice(0,10) + " · " + caseAge(item)));
            if (item.is_flagged) button.append(node("span", "Flagged for review", "tag"));
        }
        button.onclick = () => {
            if (!queue) {
                resetFilters();
                page = Math.floor(cases.findIndex(c => c.id === item.id) / 100);
                view = "queue";
            }
            selected = expanded ? null : item.id;
            render();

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
    return ["Open", "Under Investigation", "Awaiting Follow-up", "Resolved"].map(status => [status, cases.filter(item => item.status === status).length]);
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
    const predictions = [...assessments, ...cases.flatMap(item => item.predictions || [])];
    const count = values => values.reduce((total, value) => total + value, 0);
    const statuses = statusCounts();
    const outcomes = [["No Default", predictions.filter(item => item.prediction === 0).length], ["Default", predictions.filter(item => item.prediction === 1).length]];
    const bands = [["Below 17.79%", predictions.filter(item => item.probability < 0.1779).length], ["17.79–50%", predictions.filter(item => item.probability >= 0.1779 && item.probability < 0.5).length], ["50%+", predictions.filter(item => item.probability >= 0.5).length]];
    const issueAmounts = ["Payment mismatch", "Hardship request", "Missing information"].map(issue => [issue, cases.filter(item => item.status !== "Resolved" && item.issue === issue).reduce((sum, item) => sum + Number(item.amount), 0)]);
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
    if (item.status !== "Resolved") {
        const workflow = node("div", undefined, "case-workflow-editor");
        const statusLabel = node("label", "Case status");
        const statusSelect = document.createElement("select");
        ["Open", "Under Investigation", "Awaiting Follow-up"].forEach(value => statusSelect.add(new Option(value, value)));
        statusSelect.value = item.status;
        const statusButton = node("button", "Update status", "secondary");
        statusButton.onclick = () => saveAction(item, "status", null, {status: statusSelect.value});

        const priorityLabel = node("label", "Priority");
        const prioritySelect = document.createElement("select");
        ["Low", "Medium", "High"].forEach(value => prioritySelect.add(new Option(value, value)));
        prioritySelect.value = item.priority || "Medium";
        const followLabel = node("label", "Follow-up date");
        const followDate = document.createElement("input");
        followDate.type = "date";
        followDate.min = "1000-01-01";
        followDate.value = item.follow_up_date || "";
        const saveDetails = node("button", "Save priority / follow-up", "secondary");
        saveDetails.onclick = async () => {
            saveDetails.disabled = true;
            try {
                const result = await api("/cases/" + encodeURIComponent(item.id), {
                    method: "PUT", headers: {"Content-Type": "application/json"},
                    body: JSON.stringify({revision: item.revision, priority: prioritySelect.value, follow_up_date: followDate.value || null})
                });
                cases = cases.map(current => current.id === item.id ? result.case : current); caseVersion++;
                render();
                byId("message").textContent = "Case details updated.";
            } catch (error) { byId("message").textContent = error.message; }
            finally { saveDetails.disabled = false; }
        };

        const noteLabel = node("label", "Investigation note");
        const note = node("textarea");
        note.placeholder = "Add a dated investigation note…";
        note.maxLength = 1000;
        const saveNote = node("button", "Add investigation note", "primary");
        saveNote.onclick = () => {
            if (!note.value.trim()) { note.focus(); return; }
            saveAction(item, "note", note.value.trim());
        };

        const resolveLabel = node("label", "Resolution category");
        const resolveSelect = document.createElement("select");
        resolveSelect.add(new Option("Choose a category…", ""));
        ["Payment received", "Payment arrangement discussed", "Concern not substantiated", "Customer contacted", "Other"].forEach(value => resolveSelect.add(new Option(value, value)));
        const resolutionNote = node("textarea");
        resolutionNote.placeholder = "Briefly explain how the case was resolved…";
        resolutionNote.maxLength = 1000;
        const resolveButton = node("button", "Resolve case", "primary");
        resolveButton.onclick = () => {
            if (!resolveSelect.value || !resolutionNote.value.trim()) {
                byId("message").textContent = "Choose a resolution category and enter a resolution note.";
                return;
            }
            saveAction(item, "resolve", resolutionNote.value.trim(), {resolution_category: resolveSelect.value});
        };

        const flag = node("button", item.is_flagged ? "Remove case flag" : "Flag case for review", "secondary");
        flag.onclick = () => saveAction(item, item.is_flagged ? "unflag" : "flag", item.is_flagged ? null : note.value.trim());

        workflow.append(statusLabel, statusSelect, statusButton, priorityLabel, prioritySelect,
            followLabel, followDate, saveDetails, noteLabel, note, saveNote,
            resolveLabel, resolveSelect, resolutionNote, resolveButton, flag);
        detail.append(workflow);
    }
    if (item.resolution_note) detail.append(node("p", "Resolution · " + (item.resolution_category || "Other") + " · " + item.resolution_note + " · " + (item.closed_at || "")));
    if (item.is_flagged) detail.append(node("p", "Flag reason · " + item.flag_reason));
    loadHistory(detail, item);
    renderPrediction(detail, item);
    detail.append(node("h3", "Case activity"));
    const timeline = node("ol", undefined, "timeline");
    item.events.forEach(event => timeline.append(node("li", new Date(event.at).toLocaleString() + " · " + event.text)));
    detail.append(timeline);
}
function renderHistory(detail, item, record) {
    detail.append(node("h3", "Customer and repayment history"));
    detail.append(node("p", (item.customer_id || "Legacy case without a customer link") + " · Instalment due " + item.due_date));
    const risk = assessments.find(a => a.customer_id === item.customer_id);
    if (risk) detail.append(node("p", "Customer assessment · " + risk.result + " · Default probability " + (risk.probability * 100).toFixed(2) + "% · " + risk.created_at.slice(0,10)));
    const features = record;
    if (!features) { detail.append(node("p", "No six-month repayment history available.")); return; }
    detail.append(node("p", (record ? "Repayment period " + (record.record_date || "unknown") : "Saved case prediction inputs") + " · Age " + features.AGE + " · Credit limit " + features.LIMIT_BAL));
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
document.querySelector(".brand").addEventListener("click", event => {
    event.preventDefault();
    document.querySelector('[data-view="overview"]').click();
});
document.querySelectorAll("[data-view]").forEach(button => {
    button.onclick = () => {
        window.CREDIGUARD_CUSTOMER_VIEW_ACTIVE = false;
        const customerPage = byId("customerPage");
        if (customerPage) customerPage.hidden = true;
        queueSequence++;
        view = button.dataset.view;
        selected = null;
        page = 0;
        byId("message").textContent = "";
        render();
    };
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
            body:JSON.stringify({request_id:bulkKey, filename:file.name, content:await file.text()})});
        const ids = new Set(result.cases.map(item => item.id));
        cases = [...result.cases.reverse(), ...cases.filter(item => !ids.has(item.id))]; caseVersion++;
        resetFilters(); selected = null; view = "queue"; render();
        byId("bulkMessage").textContent = result.errors.map(error => "Row " + error.row + " — " + error.error).join("\n");
        if (!result.failed_rows) byId("bulkDialog").close();
        byId("message").textContent = result.successful_rows + " imported, " + result.failed_rows + " failed out of " + result.total_rows + " rows.";
    } catch (error) { byId("bulkMessage").textContent = error.message; }
    finally { byId("importCases").disabled = byId("cancelBulk").disabled = input.disabled = false; }
};
byId("refresh").onclick = loadCases;
byId("newCase").onclick = () => {
    acceptedRequest = null;
    byId("customerId").value = "";
    byId("issue").disabled = false;
    requestId = crypto.randomUUID();
    byId("createForm").reset();
    populateCustomerSelect();
    byId("customerPicker").value = "";
    byId("priority").value = "Medium";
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
    data.customer_id = data.customer_id || byId("customerId").value;
    if (!data.customer_id) {
        byId("createMessage").textContent = "Choose a customer from the name / ID suggestions.";
        byId("customerPicker").focus();
        return;
    }
    data.amount = Number(data.amount);
    const selectedCustomer = customerDirectory.find(customer => customer.customer_id === data.customer_id);
    data.name = selectedCustomer?.name || ("Customer " + data.customer_id);
    data.follow_up_date = data.follow_up_date || null;
    data.request_id = requestId;
    if (acceptedRequest) {
        data.customer_request_id = acceptedRequest.request_id;
        data.customer_id = acceptedRequest.customer_id;
        data.issue = acceptedRequest.issue;
        data.name = acceptedRequest.customer_name || ("Customer " + acceptedRequest.customer_id);
    }
    byId("saveCase").disabled = byId("cancelCreate").disabled = true;
    byId("createMessage").textContent = "Saving…";
    try {
        const path = acceptedRequest ? "/requests/" + acceptedRequest.request_id + "/case" : "/cases";
        const result = await api(path, {
            method: "POST", headers: {"Content-Type": "application/json"},
            body: JSON.stringify(data)
        });
        cases = [result.case, ...cases.filter(item => item.id !== result.case.id)]; caseVersion++;
        window.CREDIGUARD_CUSTOMER_VIEW_ACTIVE = false;
        if (byId("customerPage")) byId("customerPage").hidden = true;
        selected = result.case.id;
        view = "queue";
        resetFilters();
        byId("createDialog").close();
        render();
        byId("message").textContent = "Case created.";
        await loadRequests();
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
    if (item.status === "Resolved") return;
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
            cases = cases.map(current => current.id === item.id ? result.case : current); caseVersion++;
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


async function loadHistory(detail, item) {
    const section = node("section");
    detail.append(section);
    section.textContent = "Loading repayment records…";
    const params = new URLSearchParams();
    if (byId("from").value) params.set("start", byId("from").value);
    if (byId("through").value) params.set("end", byId("through").value);
    try {
        const data = await api("/cases/" + encodeURIComponent(item.id) + "?" + params);
        section.replaceChildren();
        if (data.request) section.append(node("h3", "Formal request"),
            node("p", data.request.description), node("p", data.request.evidence || ""));
        if (!data.records.length) section.append(node("p", "No repayment records available for this period."));
        data.records.forEach(record => renderHistory(section, item, record));
    } catch (error) { section.textContent = error.message; }
}

let requestSequence = 0;
async function loadRequests() {
    const sequence = ++requestSequence;
    const list = byId("requestList");
    list.replaceChildren(node("p", "Loading requests…", "empty state-loading"));
    try {
        const data = await api("/requests?status=" + byId("requestStatus").value);
        if (sequence !== requestSequence) return;
        list.replaceChildren();
        for (const request of data.requests) {
            const card = node("article", undefined, "evidence");
            card.append(node("strong", (request.customer_name || request.customer_id) + " · " + request.customer_id + " · " + request.issue),
                node("p", request.description), node("p", request.evidence || ""),
                node("p", request.request_id + " · " + request.status));
            const actions = node("div", undefined, "actions");
            if (request.status === "Pending") {
                for (const status of ["Accepted", "Rejected"]) {
                    const button = node("button", status === "Accepted" ? "Accept" : "Reject", "secondary");
                    button.onclick = async () => {
                        actions.querySelectorAll("button").forEach(b => b.disabled = true);
                        try {
                            await api("/requests/" + request.request_id + "/review", {method:"POST",
                                headers:{"Content-Type":"application/json"}, body:JSON.stringify({status})});
                            await loadRequests();
                        } catch (error) {
                            byId("message").textContent = error.message;
                            actions.querySelectorAll("button").forEach(b => b.disabled = false);
                        }
                    };
                    actions.append(button);
                }
            } else if (request.status === "Accepted" && !request.case_id) {
                const button = node("button", "Create case", "primary");
                button.onclick = () => {
                    byId("newCase").click();
                    acceptedRequest = request;
                    chooseCustomer(request.customer_id);
                    byId("issue").disabled = true;
                    byId("issue").value = request.issue;
                    byId("evidence").value = request.evidence || request.description;
                };
                actions.append(button);
            }
            if (request.case_id) card.append(node("p", "Linked case " + request.case_id));
            card.append(actions); list.append(card);
        }
        if (!data.requests.length) {
            list.replaceChildren(node("p", "No requests in this status.", "empty"));
        }
    } catch (error) { list.replaceChildren(node("p", error.message, "empty state-error")); }
}
byId("requestStatus").onchange = loadRequests;

window.addEventListener("crediguard:new-case", event => {
    byId("newCase").click();
    const customerId = event.detail?.customer_id;
    if (customerId) chooseCustomer(customerId);
});


async function fetchQueue(params, key) {
    const sequence = ++queueSequence;
    byId("caseList").replaceChildren(node("p", "Loading cases…", "empty state-loading"));
    byId("prev").disabled = byId("next").disabled = true;
    try {
        const data = await api("/cases?" + params);
        if (sequence !== queueSequence || view !== "queue") return;
        if (page && !data.cases.length) {
            page = Math.max(0, Math.ceil(data.total / 100) - 1);
            render();
            return;
        }
        queueResult = data;
        queueKey = key;
        render();
    } catch (error) {
        if (sequence === queueSequence) byId("caseList").replaceChildren(node("p", error.message, "empty state-error"));
    }
}
