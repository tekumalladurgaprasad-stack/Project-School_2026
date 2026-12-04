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
    if (!item.team) score += 3;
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
        const data = await api("/cases");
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
async function saveAction(item, action, team, note) {
    if (pending) return;
    pending = true;
    document.querySelectorAll("#caseDetail button").forEach(button => button.disabled = true);
    try {
        const result = await api("/cases/" + encodeURIComponent(item.id) + "/actions", {
            method: "POST", headers: {"Content-Type": "application/json"},
            body: JSON.stringify({action, team: team || null, note, revision: item.revision})
        });
        cases = cases.map(current => current.id === item.id ? result.case : current);
        render();
        byId("message").textContent = action === "close" ? "Case closed and resolution saved." : "Handoff saved.";
    } catch (error) {
        byId("message").textContent = error.message;
    } finally {
        pending = false;
        document.querySelectorAll("#caseDetail button").forEach(button => button.disabled = false);
    }
}
let view = "queue";
let selected;
const byId = id => document.getElementById(id);
function node(tag, text, className) {
    const result = document.createElement(tag);
    if (text !== undefined) result.textContent = text;
    if (className) result.className = className;
    return result;
}
function render() {
    byId("openCount").textContent = cases.filter(c => c.status !== "Closed").length;
    byId("unassignedCount").textContent = cases.filter(c => c.status === "Open").length;
    byId("handoffCount").textContent = cases.filter(c => c.status === "Assigned").length;
    byId("closedCount").textContent = cases.filter(c => c.status === "Closed").length;
    const openCases = cases.filter(c => c.status !== "Closed");
    byId("amountUnderReview").textContent = currency.format(openCases.reduce((sum, item) => sum + Number(item.amount), 0));
    byId("nearThreshold").textContent = cases.flatMap(item => item.predictions || []).filter(prediction => Math.abs(prediction.probability - prediction.threshold) < 0.08).length;
    const labels = {queue:"Case queue", handoffs:"Team handoffs", closed:"Closed cases", insights:"Insights"};
    byId("breadcrumb").textContent = labels[view];
    byId("title").textContent = view === "insights" ? "Signals behind the queue." : "Every case, a clear next step.";
    document.querySelectorAll("nav button").forEach(button => button.classList.toggle("active", button.dataset.view === view));
    byId("insights").hidden = view !== "insights";
    document.querySelector(".content").hidden = view === "insights";
    if (view === "insights") {
        renderInsights();
        return;
    }
    byId("listTitle").textContent = labels[view];
    const search = byId("search").value.trim().toLowerCase();
    const filtered = cases.filter(c =>
        (view === "closed" ? c.status === "Closed" : view === "handoffs" ? c.status === "Assigned" : c.status !== "Closed") &&
        (!byId("category").value || c.issue === byId("category").value) &&
        (c.id + " " + c.name).toLowerCase().includes(search));
    if (!filtered.some(c => c.id === selected)) selected = filtered[0]?.id;
    byId("caseCount").textContent = filtered.length + " cases";
    const list = byId("caseList");
    list.replaceChildren();
    for (const item of filtered) {
        const button = node("button", undefined, "case" + (item.id === selected ? " selected" : ""));
        button.setAttribute("aria-pressed", item.id === selected);
        const top = node("div", undefined, "case-top");
        top.append(node("strong", item.name), node("span", item.issue, "tag"));
        const bottom = node("div", undefined, "case-bottom");
        bottom.append(node("span", item.id + " · " + caseAge(item)), node("span", priority(item) + " priority · " + (item.team || "Unassigned")));
        button.append(top, node("p", "Instalment " + currency.format(item.amount)), bottom);
        button.onclick = () => { selected = item.id; byId("message").textContent = ""; render(); };
        list.append(button);
    }
    if (!filtered.length) list.append(node("p", "No cases match this view.", "empty"));
    renderDetail(cases.find(c => c.id === selected));
}
function renderInsights() {
    const predictions = cases.flatMap(item => (item.predictions || []).map(prediction => ({...prediction, case: item})));
    const count = values => values.reduce((total, value) => total + value, 0);
    const statuses = ["Open", "Assigned", "Closed"].map(status => [status, cases.filter(item => item.status === status).length]);
    const outcomes = [["No Default", predictions.filter(item => item.prediction === 0).length], ["Default", predictions.filter(item => item.prediction === 1).length]];
    const bands = [["Below 17.79%", predictions.filter(item => item.probability < 0.1779).length], ["17.79–50%", predictions.filter(item => item.probability >= 0.1779 && item.probability < 0.5).length], ["50%+", predictions.filter(item => item.probability >= 0.5).length]];
    const teams = ["Payment investigation", "Hardship support", "Customer support"].map(team => [team, cases.filter(item => item.team === team).length]);
    const issueAmounts = ["Payment mismatch", "Hardship request", "Missing information"].map(issue => [issue, cases.filter(item => item.status !== "Closed" && item.issue === issue).reduce((sum, item) => sum + Number(item.amount), 0)]);
    const renderBars = (targetId, rows) => {
        const target = byId(targetId); target.replaceChildren();
        const maximum = Math.max(1, ...rows.map(row => row[1]));
        rows.forEach(([label, value]) => {
            const row = node("div", undefined, "chart-row");
            const head = node("div", undefined, "chart-label"); head.append(node("span", label), node("strong", String(value)));
            const track = node("div", undefined, "chart-track"); const bar = node("span", undefined, "chart-bar"); bar.style.width = (value / maximum * 100) + "%"; track.append(bar);
            row.append(head, track); target.append(row);
        });
    };
    renderBars("statusChart", statuses);
    renderBars("probabilityChart", bands);
    renderBars("teamChart", teams);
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
    for (const [title, description] of item.evidence) {
        const evidence = node("div", undefined, "evidence");
        evidence.append(node("strong", title), node("span", description));
        detail.append(evidence);
    }
    if (item.status !== "Closed") {
        const label = node("label", "Route to a team");
        label.htmlFor = "team";
        const select = node("select");
        select.id = "team";
        ["", "Payment investigation", "Hardship support", "Customer support"].forEach(team => select.add(new Option(team || "Choose a team", team)));
        select.value = item.team;
        const noteLabel = node("label", "Handoff or resolution note");
        noteLabel.htmlFor = "note";
        const note = node("textarea");
        note.id = "note";
        note.placeholder = "What should the next team check?";
        note.maxLength = 1000;
        const actions = node("div", undefined, "actions");
        const assign = node("button", "Save handoff", "primary");
        const close = node("button", "Close case", "secondary");
        assign.onclick = () => {
            if (!select.value || !note.value.trim()) { byId("message").textContent = "Choose a team and add a handoff note."; return; }
            saveAction(item, "assign", select.value, note.value.trim());
        };
        close.onclick = () => {
            if (!note.value.trim()) { byId("message").textContent = "Add a resolution note before closing the case."; return; }
            saveAction(item, "close", null, note.value.trim());
        };
        actions.append(assign, close);
        detail.append(label, select, noteLabel, note, actions);
    }
    renderPrediction(detail, item);
    detail.append(node("h3", "Case activity"));
    const timeline = node("ol", undefined, "timeline");
    item.events.forEach(event => timeline.append(node("li", new Date(event.at).toLocaleString() + " · " + event.text)));
    detail.append(timeline);
}
document.querySelectorAll("[data-view]").forEach(button => {
    button.onclick = () => { view = button.dataset.view; byId("message").textContent = ""; render(); };
});
byId("search").oninput = render;
byId("category").onchange = render;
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
        byId("search").value = byId("category").value = "";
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
    const saved = previous.at(-1)?.features || {};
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
