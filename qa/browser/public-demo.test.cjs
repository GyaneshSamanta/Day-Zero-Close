// Only local servers started by this test. No shared profiles, real API or cloud calls.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const { createServer } = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const brave = process.env.DZC_BRAVE_PATH || "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";
const site = path.resolve(process.env.DZC_PUBLIC_SITE || "");
const hosted = process.env.DZC_PRIVATE_TEST_BUILD;
const screens = process.env.DZC_DEMO_SCREENSHOTS;
const host = "127.0.0.1";
const tabs = ["home", "reconcile", "batch", "vendors", "analytics", "reports", "users", "settings"];
const getPaths = [
  "/api/workspace/session", "/api/workspace/invoices", "/api/workspace/integrations",
  "/api/evals/report", "/api/evals/pareto", "/api/local-invoices", "/api/local-invoices/sample/image",
  "/api/lenskart-demo", "/api/lenskart-invoices", "/api/signin/start", "/api/signin/callback",
  "/api/invoices", "/api/auth/session", "/.env", "/_next/static/", "/index.html.map",
  "/home", "/reconcile", "/demo", "/batch", "/users", "/settings", "/vendors", "/analytics", "/reports",
];
const postPaths = [
  ...["login", "preview", "import", "extract", "case", "match", "staged", "check-s3", "approve", "reconcile"]
    .map(action => "/api/workspace/" + action),
  "/api/bedrock/analyze", "/api/auth/login", "/api/demo/approve", "/api/workspace/logout",
  ...["preview", "import", "extract", "case", "check-s3", "staged", "match"].map(action => "/api/invoices/" + action),
];
let browser, server, base;

async function freePort() {
  const socket = createServer();
  socket.listen(0, host);
  await once(socket, "listening");
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}

async function start(cmd, args, cwd, port, env = {}) {
  const child = spawn(cmd, args, { cwd, stdio: "ignore", env: { PATH: process.env.PATH, ...env } });
  try {
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) break;
      if (await fetch("http://" + host + ":" + port + "/", {redirect:"error"}).then(r => r.ok).catch(() => false)) return child;
      await new Promise(r => setTimeout(r, 100));
    }
    throw Error("A local test server did not start");
  } catch (e) { child.kill(); throw e; }
}

before(async () => {
  assert.match(path.basename(brave), /brave/i);
  assert.deepEqual(fs.readdirSync(site), ["index.html"]);
  assert(fs.lstatSync(path.join(site, "index.html")).isFile());
  const port = await freePort();
  server = await start("python3", ["-I","-B","-m","http.server",String(port),"--bind",host],site,port);
  base = "http://" + host + ":" + port;
  browser = await chromium.launch({ executablePath: brave });
});
after(async () => { if (server) server.kill(); if (browser) await browser.close(); });

async function pageFor(t, origin, width=1370, javaScriptEnabled=true) {
  const context = await browser.newContext({
    serviceWorkers:"block", javaScriptEnabled, viewport:{ width, height: width < 500 ? 812 : 896 },
  });
  const errors = [], requests = [];
  await context.route("**/*", route => {
    const u = new URL(route.request().url());
    if (u.origin !== origin) { errors.push("Non-local request"); return route.abort(); }
    requests.push(u.pathname);
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror", e => errors.push(e.message));
  page.on("download", () => errors.push("unexpected download"));
  t.after(async () => {
    const cookies = await context.cookies();
    await context.close();
    assert.deepEqual(errors, []);
    assert.deepEqual(cookies.map(c => c.name), []);
  });
  return {page, requests, context};
}

for (const [width, js] of [[1370,true], [375,false], [320,true], [768,true]]) {
  test("Brave public preview and eight guided tabs at "+width+"px, JS "+js, async t => {
    const {page, requests, context} = await pageFor(t,base,width,js);
    page.on("console", msg => assert(!/violat.*content security policy/i.test(msg.text())));
    const response = await page.goto(base + "/");
    assert.equal(response.status(), 200);
    assert.equal(response.headers()["set-cookie"], undefined);
    const heading = page.locator(".page:visible h1");
    const guide = page.getByRole("region",{name:"Platform tour"});
    const snap = async name => {
      if (screens && [375,1370].includes(width)) await page.screenshot({path:path.join(screens,name+"-"+width+".png"),fullPage:true});
    };
    async function check(key) {
      assert.equal(await page.locator(".page:visible").count(),1);
      assert.equal(await page.locator(".page:visible").getAttribute("id"),key);
      assert.match(await page.locator("header").innerText(), /Public simulation[\s\S]*Synthetic data only[\s\S]*Payments blocked/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, key);
      assert.equal(await page.locator("script, form, button, input, select, textarea, iframe, object, [contenteditable], [download], [src], a:not([href^='#'])").count(),0);
    }
    assert.equal(await heading.innerText(),"Home");
    await check("home");
    await snap("home");
    await page.getByRole("link",{name:"Start guided tour",exact:true}).click();
    for (const [i,tab] of tabs.entries()) {
      await guide.waitFor();
      await check(tab);
      assert.match((await guide.innerText()).toLowerCase(), new RegExp("step "+(i+1)+" of 8"));
      await guide.getByText("AP Operator", {exact:true}).waitFor();
      await guide.getByText("Finance Controller", {exact:true}).waitFor();
      if (tab === "vendors") {
        assert.match(await guide.innerText(), /81\.2 to 61\.5/);
        await snap("tour-vendors");
      }
      if (tab === "reconcile") await snap("tour-invoice");
      const next = guide.getByRole("link",{name:i===7?"Finish tour":/^Next/});
      const box = await next.boundingBox();
      assert(box.x >= 0 && box.x+box.width <= width && box.y>=0 && box.y+box.height<=page.viewportSize().height,tab);
      await next.click();
    }
    await check("demo");
    await page.locator("#demo .directory a").nth(3).click();
    await guide.getByRole("link",{name:/Back/}).click();
    await check("batch");
    await guide.getByRole("link",{name:/Exit tour/}).click();
    assert.equal(await guide.count(),0);
    const bucket = page.locator("#batch .sample:visible");
    assert.match(await bucket.innerText(),/₹35,000/);
    await page.locator("a.to-fix").click();
    assert.match(await bucket.innerText(),/300 units overbilled/);
    await page.locator("a.to-approved").click();
    assert.match(await bucket.innerText(),/No money moved/);
    await page.locator("a.nav-reconcile").click();
    for (const [index, text] of ["300 units overbilled","Missing receipt","Unit price 8% above PO","Three-way match"].entries()) {
      await page.locator("#reconcile .choice").nth(index).click();
      const block = page.locator("#reconcile .sample:visible");
      assert.match(await block.innerText(),new RegExp(text));
      await block.locator("summary").click();
      assert.match(await block.innerText(),/97% confidence/);
      await block.locator("summary").click();
    }
    for (const tab of [...tabs,"demo"]) {
      await page.locator("a.nav-"+tab).click();
      await check(tab);
    }
    await page.locator("a.nav-analytics").click();
    assert.equal(await page.locator("#analytics details").count(),5);
    assert.deepEqual(requests, ["/"],"No runtime subrequests during the entire tour");
    assert.deepEqual((await context.storageState()).origins,[]);
    await page.goto(base+"/?tour=platform#tour-batch");
    await check("batch");
    await guide.waitFor();
    await page.reload();
    await check("batch");
    await page.goto(base+"/#not-a-tab");
    await check("home");
  });
}

test("Public document delivery exposes no protected pages, API files or mutation endpoints", async t => {
  const {page} = await pageFor(t,base);
  // An ordinary missing document provides a neutral, same-origin test page.
  assert.equal((await page.goto(base+"/unavailable")).status(),404);
  const results = await page.evaluate(async ([gets,posts]) => {
    const statuses = [];
    for (const [paths,method] of [[gets,"GET"],[posts,"POST"]]) {
      for (const endpoint of paths) {
        const response = await fetch(endpoint,{method,redirect:"error",credentials:"omit"});
        statuses.push([endpoint,method,response.status]);
      }
    }
    return statuses;
  },[getPaths,postPaths]);
  for (const [endpoint,method,status] of results) {
    assert((method==="GET" ? [404] : [404,405,501]).includes(status), endpoint+" returned "+status);
  }
  t.diagnostic(getPaths.length+" absent GET routes, "+postPaths.length+" denied POST routes");
});

// Use only a disposable, built copy of the real frontend, never the running user workspace.
for (const configured of [false,true]) {
  test("Separate Next production app denies anonymous access, configured="+configured,{skip:!hosted},async t=>{
    assert(fs.existsSync(path.join(hosted,".next","BUILD_ID")));
    assert(!fs.readdirSync(hosted).some(f=>f.startsWith(".env") && f!==".env.example"));
    const port=await freePort();
    const origin="http://"+host+":"+port;
    const env={NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",DZC_HOSTED:"true",
      DZC_LOCAL_SCANS:"false",DZC_DEMO_AUTH:"false",DZC_ALLOW_INFERENCE:"false"};
    if(configured)Object.assign(env,{DZC_APP_ORIGIN:"https://"+host+":"+port,
      DZC_API_ORIGIN:"https://private.example.invalid",COGNITO_APP_CLIENT_ID:"syntheticclient",
      COGNITO_DOMAIN:"https://synthetic.auth.us-east-1.amazoncognito.com"});
    const proc=await start(process.execPath,["node_modules/next/dist/bin/next","start","-H",host,"-p",String(port)],hosted,port,env);
    t.after(()=>proc.kill());
    const {page}=await pageFor(t,origin);
    for(const entry of ["/demo","/reconcile?tour=platform","/batch","/users"]) {
      await page.goto(origin+entry);
      await page.waitForURL(origin+"/");
      await page.getByRole("link",{name:"Sign in with Cognito"}).waitFor();
      assert.equal(await page.getByText(/Open workspace|Start guided tour|^Upload$/).count(),0);
    }
    const results = await page.evaluate(async actions=>{
      const statuses={};
      for (const action of ["session","invoices","integrations",...actions]) {
        const post=actions.includes(action);
        const res=await fetch("/api/workspace/"+action,post?
          {method:"POST",headers:{"Content-Type":"application/json"},body:"{}",redirect:"error"}:{redirect:"error"});
        statuses[action]=res.status;
        if(res.ok && action==="session")statuses.visitor=await res.json();
      }
      for (const pathname of ["/api/lenskart-invoices","/api/lenskart-demo","/api/evals/report",
                              "/api/evals/pareto","/api/local-invoices/sample/image"]) {
        statuses[pathname] = (await fetch(pathname,{redirect:"error"})).status;
      }
      const scans=await fetch("/api/local-invoices",{redirect:"error"});
      statuses.scans = await scans.json();
      return statuses;
    },postPaths.filter(p=>p.startsWith("/api/workspace/") && !p.endsWith("/logout")).map(p=>p.split("/").pop()));
    assert.equal(results.session,configured?200:503);
    if(configured)assert.deepEqual(results.visitor,{anonymous:true});
    assert.equal(results.invoices,configured?401:503);
    assert.deepEqual(results.scans,{available:false,invoices:[]});
    for(const [key,status] of Object.entries(results)) {
      if (!["session","visitor","scans"].includes(key)) {
        if (key === "/api/local-invoices/sample/image") assert.equal(status,403);
        else assert((configured?[401,403]:[503]).includes(status),key+" returned "+status);
      }
    }
    t.diagnostic(JSON.stringify(results));
  });
}
