import { afterEach, describe, expect, it } from "vitest";
import { changeLanguage } from "@/i18n";
import {
  localizeInterval,
  localizeTaskName,
  localizeTime,
} from "./backendText";

describe("backend texts", () => {
  afterEach(() => changeLanguage("en"));

  it("stay as they come in English", () => {
    expect(localizeTime("day before")).toBe("day before");
    expect(localizeInterval("every 6 hours")).toBe("every 6 hours");
    expect(localizeTaskName("Check Health")).toBe("Check Health");
  });

  it.each([
    ["now", "ahora"],
    ["yesterday", "ayer"],
    ["day after", "pasado mañana"],
    ["3 weeks ago", "hace 3 semanas"],
    ["in 5 hours", "dentro de 5 horas"],
    ["an hour ago", "hace 1 hora"],
    ["last month", "el mes pasado"],
    ["Never", "Nunca"],
    ["-", "-"],
  ])("words the time %s in Spanish", async (text, expected) => {
    await changeLanguage("es");
    expect(localizeTime(text)).toBe(expected);
  });

  it.each([
    ["every 6 hours", "cada 6 horas"],
    ["every 1 day, 2 hours", "cada 1 día, 2 horas"],
    ["every day at 4:00", "todos los días a las 4:00"],
    ["every Sunday at 3:00", "cada domingo a las 3:00"],
    ["100 Year Interval", "100 Year Interval"],
  ])("words the interval %s in Spanish", async (text, expected) => {
    await changeLanguage("es");
    expect(localizeInterval(text)).toBe(expected);
  });

  it("names the known tasks in Spanish and keeps the others", async () => {
    await changeLanguage("es");
    expect(localizeTaskName("Check Health")).toBe("Comprobar el estado");
    expect(localizeTaskName("Something else")).toBe("Something else");
  });
});
