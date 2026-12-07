// Minimal IML evaluator for the subset used by this app, so the module JSON can be
// executed against the real Trustline API in tests. Make's runtime is the reference.
const FUNCS = {
  ifempty: (a, b) => (a === undefined || a === null || a === "" ? b : a),
  if: (c, a, b) => (c ? a : b),
  encodeURL: (s) => encodeURIComponent(String(s ?? "")),
  trim: (s) => String(s ?? "").trim(),
  toString: (v, enc) => {
    if (v === undefined || v === null) return undefined;
    if (enc === "base64") return Buffer.from(v).toString("base64");
    return typeof v === "string" ? v : JSON.stringify(v);
  },
  toCollection: (arr, k, v) => Object.fromEntries((arr ?? []).map((x) => [x[k], x[v]])),
};

function tokenize(src) {
  const re = /\s*(?:('(?:[^'\\]|\\.)*')|(-?\d+(?:\.\d+)?)|([A-Za-z_$][\w$]*(?:\.[\w$]+)*)|(.))/gy;
  const out = [];
  let m;
  while ((m = re.exec(src)) && m[0].length) {
    if (m[1]) out.push({ t: "str", v: m[1].slice(1, -1) });
    else if (m[2]) out.push({ t: "num", v: Number(m[2]) });
    else if (m[3]) out.push({ t: "id", v: m[3] });
    else if (m[4]?.trim()) out.push({ t: "op", v: m[4] });
  }
  return out;
}

function evaluate(src, scope) {
  const toks = tokenize(src);
  let i = 0;
  const peek = () => toks[i];
  const take = () => toks[i++];
  const primary = () => {
    const tok = take();
    if (!tok) throw new Error(`unexpected end in ${src}`);
    if (tok.t === "str" || tok.t === "num") return tok.v;
    if (tok.t === "op" && tok.v === "!") return !primary();
    if (tok.t === "id") {
      if (peek()?.v === "(") {
        take();
        const args = [];
        while (peek()?.v !== ")") {
          args.push(expr());
          if (peek()?.v === ",") take();
        }
        take();
        const fn = FUNCS[tok.v];
        if (!fn) throw new Error(`unsupported IML function ${tok.v}`);
        return fn(...args);
      }
      if (tok.v === "undefined") return undefined;
      if (tok.v === "true") return true;
      if (tok.v === "false") return false;
      if (tok.v === "null") return null;
      return tok.v.split(".").reduce((o, k) => (o === undefined || o === null ? undefined : o[k]), scope);
    }
    throw new Error(`unexpected ${tok.v} in ${src}`);
  };
  const expr = () => {
    const left = primary();
    if (peek()?.v === "=") {
      take();
      return left === primary();
    }
    return left;
  };
  return expr();
}

export function render(value, scope) {
  if (typeof value === "string") {
    const whole = /^\{\{([\s\S]*)\}\}$/.exec(value);
    if (whole && !whole[1].includes("{{")) return evaluate(whole[1], scope);
    return value.replace(/\{\{([\s\S]*?)\}\}/g, (_, e) => {
      const v = evaluate(e, scope);
      return v === undefined || v === null ? "" : String(v);
    });
  }
  if (Array.isArray(value)) return value.map((v) => render(v, scope)).filter((v) => v !== undefined);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === "{{...}}") Object.assign(out, render(v, scope));
      else {
        const r = render(v, scope);
        if (r !== undefined) out[k] = r;
      }
    }
    return out;
  }
  return value;
}
