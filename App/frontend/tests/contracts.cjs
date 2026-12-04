// Run with node App/frontend/tests/contracts.cjs.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
class Element {
    constructor() { this.children = []; this.value = ""; this.style = {setProperty(){}}; this.classList = {toggle(){}}; }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    setAttribute(key,value) { this[key] = value; }
    add(option) { this.children.push(option); }
    showModal() {} close() {} reset() {} scrollIntoView() {}
    querySelectorAll() { return []; }
}
const elements = {};
for (const [,id] of fs.readFileSync(path.join(root,"index.html"),"utf8").matchAll(/id="([^"]+)"/g)) elements[id] = new Element();
const selectors = {};
const calls = [];
const row = {id:"SV-1",customer_id:"CG000001",name:"Alice",issue:"Payment mismatch",
    amount:10,due_date:"2026-01-01",created_at:"2026-01-01",status:"Open",
    is_flagged:false,events:[],predictions:[],revision:0};
const context = vm.createContext({
    window:{CREDIGUARD_API_BASE:"https://backend.example.test"},
    document:{
        getElementById(id) { assert.ok(elements[id], "Unknown HTML id " + id); return elements[id]; },
        querySelector(selector) { return selectors[selector] ||= new Element(); },
        querySelectorAll(){return [];}, createElement(){return new Element();}
    },
    Option: class { constructor(text,value){this.text=text;this.value=value;} },
    URLSearchParams, Intl, Date, Map, Set, console,
    crypto:{randomUUID(){return "11111111-1111-4111-8111-111111111111";}},
    FormData: class { constructor(){return new Map(Object.entries({
        customer_id:"CG000001",name:"Alice",issue:"Payment mismatch",amount:"10",
        due_date:"2026-01-01",evidence:"Receipt"}));}},
    fetch:async (url,options) => {
        calls.push({url,options});
        const parsed = new URL(url);
        let data;
        if (parsed.pathname === "/cases/portfolio") data = {customer_ids:["CG000001"],record_dates:{},latest_records:[]};
        else if (parsed.pathname === "/assessments") data = {assessments:[]};
        else if (parsed.pathname === "/requests") data = {requests:[]};
        else if (options?.method === "POST") data = {case:{...row,id:"SV-new"}};
        else data = {cases:[row],total:101};
        return {ok:true,json:async()=>data};
    }
});
const evaluate = code => vm.runInContext(code,context);
vm.runInContext(fs.readFileSync(path.join(root,"script.js"),"utf8"),context);
const settle = async () => { for(let i=0;i<15;i++) await Promise.resolve(); };
(async () => {
    await settle();
    assert.equal(elements.customerIds.children[0].value,"CG000001");
    evaluate('cases = [{...cases[0],status:"Open",is_flagged:false},{...cases[0],id:"SV-2",status:"In Progress",is_flagged:true},{...cases[0],id:"SV-3",status:"Closed",is_flagged:false}]; render();');
    assert.equal(elements.flaggedCount.textContent,1);
    evaluate('view="ongoing"; render();');
    assert.equal(elements.caseList.children.length,2);
    evaluate('view="closed"; render();');
    assert.equal(elements.caseList.children.length,1);
    elements.search.value = "Alice";
    elements.category.value = "Payment mismatch";
    elements.from.value = "2026-01-01";
    elements.through.value = "2026-06-30";
    evaluate('view="queue"; selected=null; render();');
    await settle();
    elements.next.onclick();
    await settle();
    const query = new URL(calls.at(-1).url).searchParams;
    assert.equal(query.get("page"),"2");
    assert.equal(query.get("search"),"alice");
    assert.equal(query.get("issue"),"Payment mismatch");
    assert.equal(query.get("start"),"2026-01-01");
    assert.equal(query.get("end"),"2026-06-30");
    elements.newCase.onclick();
    evaluate('acceptedRequest={request_id:"22222222-2222-4222-8222-222222222222",customer_id:"CG000001",issue:"Payment mismatch"};');
    await elements.createForm.onsubmit({preventDefault(){},target:elements.createForm});
    const submitted = calls.find(call => call.url.endsWith("/requests/22222222-2222-4222-8222-222222222222/case"));
    assert.ok(submitted);
    const body = JSON.parse(submitted.options.body);
    assert.equal(body.customer_request_id,"22222222-2222-4222-8222-222222222222");
    assert.equal(body.request_id,"11111111-1111-4111-8111-111111111111");
    assert.ok(calls.every(call => call.url.startsWith("https://backend.example.test/")));
    console.log("Frontend contracts passed: flags, statuses, pagination, request identity, API origin.");
})().catch(error => { console.error(error); process.exitCode=1; });
