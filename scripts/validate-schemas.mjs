import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import Ajv from "ajv";

const REF = process.env.MAKE_SDK_REF ?? "c8290d1342bbde2384914313e2a604c636832025";
const RAW = `https://raw.githubusercontent.com/integromat/vscode-apps-sdk/${REF}/syntaxes`;
const CACHE = join(process.env.TMPDIR ?? "/tmp", `make-schemas-${REF}`);
const IML = ["api", "sources", "parameters", "samples", "base", "groups", "common", "enums", "response", "epoch", "scope", "scopes", "api-oauth", "endpoint-api"];

async function load(name, path) {
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, name);
  if (!existsSync(file)) {
    const res = await fetch(`${RAW}/${path}`);
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    writeFileSync(file, await res.text());
  }
  return JSON.parse(readFileSync(file, "utf8"));
}

const ajv = new Ajv({ strict: false, allErrors: true, unicodeRegExp: false });
for (const n of IML) {
  const s = await load(`${n}.json`, `imljson/schemas/${n}.json`);
  ajv.addSchema(s, `${n}.json`);
}
const makecomapp = await load("makecomapp.schema.json", "local-development/schemas/makecomapp.schema.json");

const src = (p) => JSON.parse(readFileSync(join("src", p), "utf8"));
const manifest = src("makecomapp.json");
const checks = [["makecomapp.json", ajv.compile(makecomapp), manifest]];
const byType = { communication: "api.json", attach: "api.json", detach: "api.json", params: "parameters.json", mappableParams: "parameters.json", staticParams: "parameters.json", interface: "parameters.json", samples: "samples.json" };
checks.push([manifest.generalCodeFiles.base, ajv.getSchema("base.json"), src(manifest.generalCodeFiles.base)]);
checks.push([manifest.generalCodeFiles.groups, ajv.getSchema("groups.json"), src(manifest.generalCodeFiles.groups)]);
for (const [type, group] of Object.entries(manifest.components)) {
  for (const [name, c] of Object.entries(group)) {
    for (const [codeType, file] of Object.entries(c.codeFiles)) {
      const schema = type === "webhook" && codeType === "communication" ? null : byType[codeType];
      if (!schema) continue;
      checks.push([file, ajv.getSchema(schema), src(file)]);
    }
  }
}
let failed = 0;
for (const [file, validate, data] of checks) {
  if (!validate(data)) {
    failed++;
    console.error(`FAIL ${file}: ${ajv.errorsText(validate.errors)}`);
  }
}
console.log(`${checks.length - failed}/${checks.length} files match the Make Apps SDK schemas (vscode-apps-sdk@${REF})`);
process.exit(failed ? 1 : 0);
