/// <reference types="node" />
// Test helper: layout cannot be measured without a browser, so style tests read
// the CSS a module compiles to.
import { resolve } from "node:path";
import { compileString } from "sass";

export const compileModule = (file: string) => {
  const src = resolve(process.cwd(), "src");

  // Same prelude vite.config.ts adds to every module.
  const css = compileString(
    `@use "assets/_mantine" as mantine;\n@import "${file}";`,
    { loadPaths: [src], silenceDeprecations: ["import"] },
  ).css;

  return css.replace(/:global\(([^)]*)\)/g, "$1");
};

const PHONE = "@media not all and (min-width: 48em)";

/** The declarations of every phone rule whose selector list has `selector`. */
export const phoneRule = (css: string, selector: string) =>
  css
    .split(PHONE)
    .slice(1)
    .flatMap((block) => {
      // A media block ends at the first brace that closes no rule.
      const body = block.slice(block.indexOf("{") + 1);
      return Array.from(body.split("\n}")[0].matchAll(/([^{}]+)\{([^{}]*)\}/g));
    })
    .filter(([, selectors]) =>
      selectors.split(",").some((item) => item.trim() === selector),
    )
    .map(([, , declarations]) => declarations)
    .join("");
