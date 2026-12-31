/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSync } from "vite";

// Run it for one area while translating it:
//   I18N_PATH=src/pages/System npx vitest run src/i18n/catalog.test.ts

const only = process.env.I18N_PATH;

interface Node {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value;

// Props and object keys whose value people read.
const visibleNames = new Set([
  "alt",
  "aria-label",
  "body",
  "cancel",
  "confirm",
  "confirmLabel",
  "description",
  "emptyText",
  "error",
  "header",
  "hint",
  "label",
  "message",
  "placeholder",
  "question",
  "summary",
  "tableStyles",
  "text",
  "title",
  "tooltip",
]);

// Names that are the same in every language.
const properNames =
  /\b(Bazarr|Sonarr|Radarr|Plex|Jellyfin|Lingarr|Autopulse|Autoscan|Apprise|Whisper|Groq|Antigravity|Gemini|OpenAI|LibreTranslate|Google Translate|SignalR|GitHub|Discord|Wiki|TMDB|IMDB|TVDB|LIVE|API|URL|HTTPS?|JSON|ID|IP|SSL|SDH|CC|HI|Lapse|FFsubsync|ALASS)\b/gi;

const looksVisible = (text: string) => {
  const rest = text
    .replace(/https?:\/\/\S+|\{\{\w+\}\}|&\w+;/g, "")
    .replace(properNames, "")
    .trim();
  // Settings keys, icon names and values are lower case without spaces.
  return /\p{L}{2}/u.test(rest) && /[\p{Lu}\s]/u.test(rest);
};

/** Text of a literal, a template without holes, or a sum of them. */
const literal = (node: unknown): string | null => {
  if (!isNode(node)) {
    return null;
  }
  if (node.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (node.type === "TemplateLiteral") {
    const parts = node.quasis as { value: { cooked: string } }[];
    return parts.length === 1 ? parts[0].value.cooked : null;
  }
  if (node.type === "BinaryExpression" && node.operator === "+") {
    const left = literal(node.left);
    const right = literal(node.right);
    return left === null || right === null ? null : left + right;
  }
  return null;
};

interface Scan {
  keys: Map<string, { where: string; plural: boolean }>;
  untranslated: string[];
}

const scan = (file: string, result: Scan) => {
  const source = readFileSync(file, "utf8");
  const lines = source.split("\n");
  const lineOf = (node: Node) => source.slice(0, node.start).split("\n").length;

  const report = (node: Node, text: string) => {
    const line = lineOf(node);
    const isIgnored = [lines[line - 1], lines[line - 2]].some((l) =>
      l?.includes("i18n-ignore"),
    );
    if (!isIgnored && looksVisible(text)) {
      result.untranslated.push(
        `${file}:${line} ${text.replace(/\s+/g, " ").trim().slice(0, 80)}`,
      );
    }
  };

  /** Report the texts an expression can evaluate to. */
  const reportValue = (node: unknown): void => {
    if (!isNode(node)) {
      return;
    }
    const text = literal(node);
    if (text !== null) {
      report(node, text);
    } else if (node.type === "TemplateLiteral") {
      const quasis = node.quasis as { value: { cooked: string } }[];
      report(node, quasis.map((q) => q.value.cooked).join("{{x}}"));
    } else if (node.type === "ConditionalExpression") {
      reportValue(node.consequent);
      reportValue(node.alternate);
    } else if (node.type === "LogicalExpression") {
      reportValue(node.left);
      reportValue(node.right);
    }
  };

  const addKey = (node: Node, key: string, plural: boolean) => {
    result.keys.set(key, { where: `${file}:${lineOf(node)}`, plural });
  };

  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!isNode(value)) {
      return;
    }

    if (value.type === "CallExpression") {
      const callee = value.callee as Node;
      const args = value.arguments as Node[];
      const name = (
        callee.type === "MemberExpression"
          ? (callee.property as Node).name
          : callee.name
      ) as string | undefined;
      const owner = (callee.object as Node | undefined)?.name;

      if (name === "t" || name === "msg") {
        const key = literal(args[0]);
        const options = args[1]?.properties as Node[] | undefined;
        if (key !== null) {
          const plural = !!options?.some(
            (p) => (p.key as Node | undefined)?.name === "count",
          );
          addKey(args[0], key, plural);
        }
      } else if (owner === "notification") {
        args.forEach(reportValue);
      }
    } else if (value.type === "JSXText") {
      report(value, value.value as string);
    } else if (value.type === "JSXExpressionContainer") {
      reportValue(value.expression);
    } else if (value.type === "JSXAttribute") {
      const name = (value.name as Node).name as string;
      const attribute = value.value as Node | null;
      if (name === "i18nKey" && attribute) {
        const key = literal(attribute.expression ?? attribute);
        if (key !== null) {
          addKey(value, key, false);
        }
        return;
      }
      if (attribute?.type === "Literal") {
        if (visibleNames.has(name)) {
          reportValue(attribute);
        }
        return;
      }
      if (
        !visibleNames.has(name) &&
        attribute?.type === "JSXExpressionContainer"
      ) {
        visit(attribute.expression);
        return;
      }
    } else if (value.type === "Property") {
      const key = value.key as Node;
      if (visibleNames.has((key.name ?? key.value) as string)) {
        reportValue(value.value);
      }
    }

    for (const [key, child] of Object.entries(value)) {
      if (key !== "type" && typeof child === "object") {
        visit(child);
      }
    }
  };

  visit(parseSync(file, source).program);
};

const sources = readdirSync("src", { recursive: true, encoding: "utf8" })
  .map((file) => join("src", file))
  .filter(
    (file) =>
      /\.tsx?$/.test(file) &&
      !/\.test\.|\.d\.ts$|^src\/(tests|i18n\/locales)\//.test(file),
  );

const readCatalogs = (language: string) => {
  const folder = join("src/i18n/locales", language);
  return readdirSync(folder)
    .filter((file) => file.endsWith(".json"))
    .map((file) => ({
      file,
      entries: JSON.parse(readFileSync(join(folder, file), "utf8")) as Record<
        string,
        string
      >,
    }));
};

const marks = (text: string) =>
  (text.match(/\{\{\s*\w+\s*\}\}|<\/?\w+\s*\/?>/g) ?? []).sort().join(" ");

const base = (key: string) => key.replace(/_(one|many|other)$/, "");

describe("interface translations", () => {
  const result: Scan = { keys: new Map(), untranslated: [] };
  sources
    .filter((file) => !only || file.startsWith(only))
    .forEach((file) => scan(file, result));

  const spanish = readCatalogs("es");
  const es = Object.assign(
    {},
    ...spanish.map((catalog) => catalog.entries),
  ) as Record<string, string>;
  const en = Object.assign(
    {},
    ...readCatalogs("en").map((catalog) => catalog.entries),
  ) as Record<string, string>;

  it("translates every visible text", () => {
    expect(result.untranslated).toEqual([]);
  });

  it("has Spanish text for every key", () => {
    const missing = [...result.keys].flatMap(([key, { where, plural }]) =>
      (plural ? [`${key}_one`, `${key}_other`] : [key])
        .filter((name) => !es[name] || (plural && !en[name]))
        .map((name) => `${where} ${name}`),
    );
    expect(missing).toEqual([]);
  });

  it("keeps placeholders and tags", () => {
    const broken = Object.entries(es)
      .filter(([key, text]) => marks(base(key)) !== marks(text))
      .map(([key]) => key);
    expect(broken).toEqual([]);
  });

  it("gives a text the same translation in every file", () => {
    const conflicts = spanish.flatMap(({ file, entries }) =>
      Object.entries(entries)
        .filter(([key, text]) => es[key] !== text)
        .map(([key]) => `${file}: ${key}`),
    );
    expect(conflicts).toEqual([]);
  });

  it.skipIf(!!only)("has no unused texts", () => {
    const unused = [...Object.keys(es), ...Object.keys(en)].filter(
      (key) => !result.keys.has(key) && !result.keys.has(base(key)),
    );
    expect(unused).toEqual([]);
  });
});
