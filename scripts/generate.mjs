// A deliberately small, strict subset of the JSON Schema emitted by our Rust DTOs.
// A new schema shape must be handled explicitly rather than silently falling back to any.
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { format } from "prettier";
const { methods } = JSON.parse(
  execFileSync(
    "cargo",
    ["run", "--locked", "--quiet", "-p", "yanzhou-web", "--", "schema"],
    { encoding: "utf8" },
  ),
);
const types = new Map();
function register(name, def) {
  const text = shape(def);
  if (types.has(name) && types.get(name) !== text)
    throw Error("Conflicting schema for " + name);
  types.set(name, text);
  return name;
}
function shape(def) {
  if (def.$ref) return def.$ref.split("/").pop();
  if ("const" in def) return JSON.stringify(def.const);
  if (def.enum) return def.enum.map((s) => JSON.stringify(s)).join(" | ");
  if (def.oneOf || def.anyOf)
    return (def.oneOf ?? def.anyOf).map(shape).join(" | ");
  if (Array.isArray(def.type))
    return def.type.map((type) => shape({ ...def, type })).join(" | ");
  switch (def.type) {
    case "null":
    case "string":
    case "boolean":
    case "number":
      return def.type;
    case "integer":
      return "number";
    case "array":
      return "Array<" + shape(def.items) + ">";
    case "object":
      if (
        def.additionalProperties &&
        typeof def.additionalProperties === "object"
      )
        return "Record<string, " + shape(def.additionalProperties) + ">";
      if (!Object.keys(def.properties ?? {}).length)
        return "Record<string, never>";
      return (
        "{\n" +
        Object.entries(def.properties)
          .map(
            ([k, v]) =>
              JSON.stringify(k) +
              (def.required?.includes(k) ? "" : "?") +
              ": " +
              shape(v),
          )
          .join(";\n") +
        "\n}"
      );
    default:
      throw Error("Unsupported schema: " + JSON.stringify(def));
  }
}
function ref(def) {
  for (const [name, child] of Object.entries(def.$defs ?? {}))
    register(name, child);
  if (def.type === "array" || def.type === "null") return shape(def);
  return register(def.title, def);
}
const contracts = Object.entries(methods).map(
  ([name, { params, result }]) =>
    JSON.stringify(name) + ":[" + ref(params) + ", " + ref(result) + "]",
);
const lines = [...types.entries()]
  .sort(([a], [b]) => (a < b ? -1 : 1))
  .map(([name, body]) => "export type " + name + " = " + body);
const data = await format(
  [
    "// Generated from Rust. Run npm run generate to update.",
    ...lines,
    "export interface Methods {",
    ...contracts,
    "}",
  ].join("\n"),
  { parser: "typescript" },
);
const path = "web/src/host/protocol.ts";
if (process.argv.includes("--check")) {
  if (data !== (await readFile(path, "utf8")))
    throw Error("The checked-in protocol is out of date");
} else await writeFile(path, data);
