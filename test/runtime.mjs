import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "./iml.mjs";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const read = (p) => JSON.parse(readFileSync(join(SRC, p), "utf8"));
export const manifest = read("makecomapp.json");
const base = read(manifest.generalCodeFiles.base);

export class MakeError extends Error {
  constructor(type, message, statusCode) {
    super(message);
    this.type = type;
    this.statusCode = statusCode;
  }
}

function errorFor(spec, statusCode, scope) {
  const e = spec?.[String(statusCode)] ?? spec ?? {};
  return new MakeError(render(e.type ?? "RuntimeError", scope), render(e.message ?? `[${statusCode}]`, scope), statusCode);
}

export function makeRuntime({ baseUrl = "https://trustline.app", fetchImpl = fetch } = {}) {
  const apiBase = render(base.baseUrl, {}).replace("https://trustline.app", baseUrl.replace(/\/$/, ""));
  const absolute = (url) => (url.startsWith("http") ? url.replace("https://trustline.app", baseUrl.replace(/\/$/, "")) : `${apiBase}${url}`);

  async function http(req, scope, errorSpec) {
    const url = new URL(absolute(render(req.url, scope)));
    for (const [k, v] of Object.entries(render(req.qs ?? {}, scope))) url.searchParams.set(k, String(v));
    const headers = { ...render(req.useBase === false ? {} : base.headers, scope), ...render(req.headers ?? {}, scope) };
    const body = req.body === undefined ? undefined : render(req.body, scope);
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetchImpl(url, { method: render(req.method ?? "GET", scope), headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    const parsed = text ? JSON.parse(text) : {};
    const s = { ...scope, body: parsed, statusCode: res.status, headers: Object.fromEntries(res.headers) };
    if (res.status >= 400) throw errorFor(req.response?.error ?? base.response.error, res.status, s);
    return s;
  }

  const comp = (type, name) => manifest.components[type][name];
  const code = (type, name, file) => read(comp(type, name).codeFiles[file]);

  return {
    async connect(parameters) {
      const c = code("connection", "apiKey", "communication");
      const s = await http({ ...c, useBase: false }, { parameters }, c.response?.error);
      return { connection: { apiKey: parameters.apiKey }, metadata: render(c.response.metadata, s) };
    },
    async runModule(name, connection, parameters) {
      const c = code("module", name, "communication");
      const s = await http(c, { connection, parameters });
      if (c.response?.iterate) {
        const items = render(c.response.iterate, s);
        const limit = Number(render(c.response.limit, s));
        return items.slice(0, limit).map((item) => render(c.response.output, { ...s, item }));
      }
      return render(c.response?.output ?? "{{body}}", s);
    },
    async attach(webhookName, connection, url) {
      const c = code("webhook", webhookName, "attach");
      const s = await http(c, { connection, webhook: { url }, parameters: {} });
      return { url, ...render(c.response?.data ?? {}, s) };
    },
    async detach(webhookName, connection, webhook) {
      const c = code("webhook", webhookName, "detach");
      await http(c, { connection, webhook, parameters: {} });
    },
    receive(webhookName, payload) {
      const c = code("webhook", webhookName, "communication");
      const scope = { body: payload };
      if (c.condition !== undefined && !render(c.condition, scope)) return [];
      return [render(c.output, scope)];
    },
  };
}
