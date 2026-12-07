import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import fx from "./fixtures/trustline-api.json" with { type: "json" };
import { render } from "./iml.mjs";
import { MakeError, makeRuntime, manifest } from "./runtime.mjs";

const DOC = fx.create.id;
const API = "https://trustline.app/api/v1";
const conn = { apiKey: "tlk_unit" };

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    const key = `${init.method} ${url.toString()}`;
    calls.push({ key, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    const hit = routes[key];
    if (!hit) throw new Error(`unexpected request ${key}`);
    return new Response(JSON.stringify(hit[1]), { status: hit[0], headers: { "content-type": "application/json" } });
  };
  return { impl, calls };
}

describe("manifest and files", () => {
  it("every code file referenced by makecomapp.json exists and parses", () => {
    const files = [...Object.values(manifest.generalCodeFiles)];
    for (const group of Object.values(manifest.components)) for (const c of Object.values(group)) files.push(...Object.values(c.codeFiles));
    for (const f of files) {
      const p = join("src", f);
      assert.ok(existsSync(p), `missing ${f}`);
      if (f.endsWith(".json")) JSON.parse(readFileSync(p, "utf8"));
    }
  });

  it("every interface field is present in the module samples", () => {
    for (const [name, m] of Object.entries(manifest.components.module)) {
      if (name === "makeAnApiCall") continue;
      const iface = JSON.parse(readFileSync(join("src", m.codeFiles.interface), "utf8"));
      const sample = JSON.parse(readFileSync(join("src", m.codeFiles.samples), "utf8"));
      for (const f of iface) {
        if (name === "getDownloadLinks" && f.name === "originalUrl") continue;
        assert.ok(f.name in sample, `${name}: sample lacks ${f.name}`);
      }
    }
  });

  it("modules use the API key connection, and the trigger its webhook", () => {
    for (const [name, m] of Object.entries(manifest.components.module)) {
      if (m.moduleType === "instant_trigger") assert.equal(m.webhook, "documentCompleted", name);
      else assert.equal(m.connection, "apiKey", name);
    }
  });
});

describe("IML evaluator", () => {
  it("handles the expressions the app uses", () => {
    assert.equal(render("{{ifempty(a, 'x')}}", { a: "" }), "x");
    assert.equal(render("{{if(p.s = 'text', p.t, undefined)}}", { p: { s: "pdf", t: "y" } }), undefined);
    assert.equal(render("/e/{{encodeURL(trim(id))}}", { id: " a b " }), "/e/a%20b");
    assert.equal(render("{{toString(d, 'base64')}}", { d: Buffer.from("hi") }), "aGk=");
    assert.deepEqual(render({ a: "{{x}}", b: "{{y}}" }, { x: 1 }), { a: 1 });
  });
});

describe("connection", () => {
  it("verifies the key with GET /account and labels the connection with the plan", async () => {
    const f = fakeFetch({ [`GET ${API}/account`]: [200, fx.account] });
    const out = await makeRuntime({ fetchImpl: f.impl }).connect({ apiKey: "tlk_unit" });
    assert.equal(out.metadata.value, "Trustline team");
    assert.equal(f.calls[0].headers.Authorization, "Bearer tlk_unit");
  });

  it("maps 401 to InvalidAccessTokenError", async () => {
    const f = fakeFetch({ [`GET ${API}/account`]: [401, fx.unauthorized] });
    await assert.rejects(makeRuntime({ fetchImpl: f.impl }).connect({ apiKey: "bad" }), (e) => e instanceof MakeError && e.type === "InvalidAccessTokenError");
  });
});

describe("modules", () => {
  it("Send a document for signature: text", async () => {
    const f = fakeFetch({ [`POST ${API}/envelopes`]: [201, fx.create] });
    const out = await makeRuntime({ fetchImpl: f.impl }).runModule("sendDocument", conn, {
      title: "Integration test agreement",
      source: "text",
      text: "Hello",
      signers: [{ name: "Ada Signer", email: "ada@integrations.example" }],
      draft: false,
    });
    assert.deepEqual(f.calls[0].body, {
      title: "Integration test agreement",
      text: "Hello",
      signers: [{ name: "Ada Signer", email: "ada@integrations.example" }],
      send: true,
    });
    assert.equal(f.calls[0].headers.Authorization, "Bearer tlk_unit");
    assert.equal(out.documentUrl, `https://trustline.app/app/e/${DOC}`);
  });

  it("Send a document for signature: PDF buffer as base64, draft, order", async () => {
    const f = fakeFetch({ [`POST ${API}/envelopes`]: [201, { ...fx.create, status: "draft" }] });
    await makeRuntime({ fetchImpl: f.impl }).runModule("sendDocument", conn, {
      title: "T",
      source: "pdf",
      fileName: "a.pdf",
      data: Buffer.from("%PDF-1.4 test"),
      signers: [{ name: "A", email: "a@example.com", order: 1 }],
      message: "Please sign",
      expiresInDays: 7,
      draft: true,
    });
    assert.deepEqual(f.calls[0].body, {
      title: "T",
      pdf: Buffer.from("%PDF-1.4 test").toString("base64"),
      signers: [{ name: "A", email: "a@example.com", order: 1 }],
      message: "Please sign",
      expiresInDays: 7,
      send: false,
    });
  });

  it("surfaces the Trustline message on a 400 and the checkout link on a 402", async () => {
    const f = fakeFetch({ [`POST ${API}/envelopes`]: [400, fx.bad_request] });
    await assert.rejects(makeRuntime({ fetchImpl: f.impl }).runModule("sendDocument", conn, { title: "x", source: "text", text: "y", signers: [] }), /signers: Invalid input/);
    const g = fakeFetch({ [`POST ${API}/envelopes`]: [402, { error: "plan_required", msg: "sending needs a plan", details: { checkoutUrl: "https://trustline.app/checkout/x" } }] });
    await assert.rejects(makeRuntime({ fetchImpl: g.impl }).runModule("sendDocument", conn, { title: "x", source: "text", text: "y", signers: [] }), /checkout\/x/);
  });

  it("Get a document status, Get download links, List documents", async () => {
    const f = fakeFetch({
      [`GET ${API}/envelopes/${DOC}`]: [200, fx.status_completed],
      [`GET ${API}/envelopes/${DOC}/download`]: [200, fx.download_completed],
      [`GET ${API}/envelopes?status=completed&limit=2`]: [200, fx.list_completed],
    });
    const rt = makeRuntime({ fetchImpl: f.impl });
    assert.equal((await rt.runModule("getDocument", conn, { documentId: ` ${DOC}` })).status, "completed");
    assert.equal((await rt.runModule("getDownloadLinks", conn, { documentId: DOC })).signedPdfUrl, fx.download_completed.pdf);
    const list = await rt.runModule("listDocuments", conn, { status: "completed", limit: 2 });
    assert.deepEqual(list[0], { id: DOC, title: "Integration test agreement", status: "completed", documentUrl: `https://trustline.app/app/e/${DOC}` });
  });

  it("Make an API call", async () => {
    const f = fakeFetch({ [`GET ${API}/account`]: [200, fx.account] });
    const out = await makeRuntime({ fetchImpl: f.impl }).runModule("makeAnApiCall", conn, { url: "account", method: "GET" });
    assert.equal(out.statusCode, 200);
    assert.deepEqual(out.body, fx.account);
  });
});

describe("Watch completed documents (instant trigger)", () => {
  it("attaches a webhook for envelope.completed and detaches it", async () => {
    const f = fakeFetch({
      [`POST ${API}/webhooks`]: [201, fx.hook_add],
      [`DELETE ${API}/webhooks/${fx.hook_add.id}`]: [200, { ok: true }],
    });
    const rt = makeRuntime({ fetchImpl: f.impl });
    const hook = await rt.attach("documentCompleted", conn, "https://hook.make.com/abc");
    assert.deepEqual(f.calls[0].body, { url: "https://hook.make.com/abc", events: ["envelope.completed"] });
    assert.equal(hook.webhookId, fx.hook_add.id);
    await rt.detach("documentCompleted", conn, hook);
  });

  it("turns a real envelope.completed delivery into a bundle and ignores pings", () => {
    const rt = makeRuntime();
    const [bundle] = rt.receive("documentCompleted", JSON.parse(fx.delivery_completed.body));
    assert.deepEqual(bundle, {
      eventId: `${DOC}.7`,
      type: "envelope.completed",
      completedAt: "2026-12-07T20:53:18.693Z",
      documentId: DOC,
      status: "completed",
      signedSha256: fx.status_completed.signedSha256,
      documentUrl: `https://trustline.app/app/e/${DOC}`,
    });
    assert.deepEqual(rt.receive("documentCompleted", { id: "ping.x", type: "ping", data: { webhook: "whk_1" } }), []);
  });
});
