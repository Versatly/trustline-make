import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { createServer } from "node:http";
import { after, before, describe, it } from "node:test";
import { makeRuntime } from "./runtime.mjs";

const KEY = process.env.TRUSTLINE_API_KEY;
const BASE = (process.env.TRUSTLINE_BASE_URL || "https://trustline.app").replace(/\/$/, "");
const deliveries = [];
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    deliveries.push({ headers: req.headers, body });
    res.writeHead(200).end("{}");
  });
});
async function waitFor(pred, ms = 90_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hit = deliveries.find(pred);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("no matching webhook delivery");
}

describe(`live against ${BASE}`, { skip: !KEY }, () => {
  const rt = makeRuntime({ baseUrl: BASE });
  let conn;
  let hook;
  let docId;
  let hookUrl = process.env.TRUSTLINE_TEST_HOOK_URL ?? "";
  const signer = process.env.TRUSTLINE_TEST_SIGNER_EMAIL ?? `make-live-${Date.now()}@integrations.example`;

  before(async () => {
    if (!hookUrl) {
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      hookUrl = `http://localhost:${server.address().port}/make`;
    }
  });
  after(() => server.close());

  it("connection verifies the key; a wrong key fails", async () => {
    const out = await rt.connect({ apiKey: KEY });
    assert.match(out.metadata.value, /^Trustline /);
    conn = out.connection;
    await assert.rejects(rt.connect({ apiKey: "tlk_wrong" }), (e) => e.type === "InvalidAccessTokenError");
  });

  it("webhook attaches; a test ping is delivered and filtered out", async () => {
    hook = await rt.attach("documentCompleted", conn, hookUrl);
    assert.match(hook.webhookId, /^whk_/);
    const res = await rt.runModule("makeAnApiCall", conn, { url: `webhooks/${hook.webhookId}/test`, method: "POST" });
    assert.equal(res.statusCode, 200);
    if (hookUrl.includes("localhost")) {
      const d = await waitFor((x) => x.body.includes("\"ping\""));
      assert.deepEqual(rt.receive("documentCompleted", JSON.parse(d.body)), []);
    }
  });

  it("sends a document and reads its status", async () => {
    const sent = await rt.runModule("sendDocument", conn, {
      title: "Make live test",
      source: "text",
      text: "This document tests the Trustline Make app.",
      signers: [{ name: "Live Signer", email: signer }],
      draft: false,
    });
    assert.equal(sent.status, "sent");
    docId = sent.id;
    const doc = await rt.runModule("getDocument", conn, { documentId: docId });
    assert.equal(doc.status, "sent");
    assert.equal(doc.signers[0].email, signer);
  });

  it("the trigger outputs a bundle from the real envelope.completed webhook", { skip: !process.env.TRUSTLINE_E2E_SIGN_CMD, timeout: 240_000 }, async () => {
    execSync(process.env.TRUSTLINE_E2E_SIGN_CMD, { env: { ...process.env, SIGN_EMAIL: signer, SIGN_NAME: "Live Signer" }, stdio: "ignore" });
    const d = await waitFor((x) => x.body.includes("envelope.completed") && x.body.includes(docId), 120_000);
    const [bundle] = rt.receive("documentCompleted", JSON.parse(d.body));
    assert.equal(bundle.documentId, docId);
    assert.equal(bundle.status, "completed");
    const links = await rt.runModule("getDownloadLinks", conn, { documentId: docId });
    assert.match(links.signedPdfUrl, /\/signed/);
    const list = await rt.runModule("listDocuments", conn, { status: "completed", limit: 50 });
    assert.ok(list.some((x) => x.id === docId && x.title === "Make live test"));
  });

  it("webhook detaches", async () => {
    await rt.detach("documentCompleted", conn, hook);
    const res = await rt.runModule("makeAnApiCall", conn, { url: "webhooks", method: "GET" });
    assert.ok(!res.body.some((h) => h.id === hook.webhookId));
  });
});
