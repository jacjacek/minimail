// splitQuote lives in the page; take it from there so the test checks the real thing.
import { expect, test } from "bun:test";

const page = await Bun.file(new URL("../public/index.html", import.meta.url)).text();
const src = page.slice(page.indexOf("function splitQuote("), page.indexOf("\n}\n", page.indexOf("function splitQuote(")) + 2);
const splitQuote = new Function(`${src}; return splitQuote;`)() as (t: string) => [string, string];

test("the quoted history at the end is split off, with its 'wrote:' line", () => {
  const [main, quoted] = splitQuote("Thanks, works.\n\nOn 3 Nov 2026, Anna <a@x.pl> wrote:\n> Does it work?\n> A.");
  expect(main).toBe("Thanks, works.");
  expect(quoted.trim()).toStartWith("On 3 Nov 2026");
});

test("text without quotes stays whole", () => {
  expect(splitQuote("Hello\nThere")).toEqual(["Hello\nThere", ""]);
});

test("quotes in the middle are not folded", () => {
  const t = "> earlier point\nmy answer";
  expect(splitQuote(t)).toEqual([t, ""]);
});
