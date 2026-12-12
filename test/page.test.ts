// The page's own logic (public/lib.js): quoting, replies, dates, matching. Dates are built in local time.
import { describe, expect, test } from "bun:test";
import { answer, b64, contrast, cycle, darkBg, day, esc, eventSpan, eventTime, fuzzy, linkify, others, quickTimes, readableOn, rgba, sinks, size, splitQuote, token, when } from "../public/lib.js";

describe("reading", () => {
  test("quoted history at the end folds away, with its 'On …, someone wrote:'", () => {
    const [main, quoted] = splitQuote("Thanks!\n\nOn Mon, 3 Nov 2026, anna@example.org wrote:\n> Hi\n> there\n");
    expect(main).toBe("Thanks!");
    expect(quoted).toBe("\nOn Mon, 3 Nov 2026, anna@example.org wrote:\n> Hi\n> there"); // the blank line before it goes with it
    expect(splitQuote("No quote here")).toEqual(["No quote here", ""]);
    expect(splitQuote("> quoted\nthen an answer below it")[1]).toBe("");
  });

  test("links are made safe and clickable, without the full stop after them", () => {
    expect(linkify("<b> see https://example.com/a?b=1.")).toBe(
      '&#60;b&#62; see <a href="https://example.com/a?b=1" target="_blank" rel="noreferrer">https://example.com/a?b=1</a>.');
    expect(esc(`"'&`)).toBe("&#34;&#39;&#38;");
  });
});

describe("answering", () => {
  const me = { name: "Jacek", address: "me@example.com", me: true };
  const anna = { name: "Anna", address: "anna@example.org", me: false }, ola = { name: "", address: "ola@example.org", me: false };
  const b = {
    as: "me@example.com", from: anna, to: [me, ola], cc: [{ name: "Piotr", address: "piotr@example.org", me: false }], replyTo: undefined,
    subject: "Plan", date: "2026-11-03T10:00:00", mid: "<m2@x>", references: ["<m1@x>"], attachments: [],
  };

  test("reply all goes to the sender, the others in Cc, never to me", () => {
    const a = answer("all", b, "Hi\nthere");
    expect(a).toMatchObject({ title: "Reply all", from: "me@example.com", to: "Anna <anna@example.org>", subject: "Re: Plan", inReplyTo: "<m2@x>", references: "<m1@x> <m2@x>" });
    expect(a.cc).toBe("ola@example.org, Piotr <piotr@example.org>");
    expect(a.text).toEndWith("wrote:\n> Hi\n> there");
  });

  test("undisclosed-recipients isn't someone to reply all to", () => {
    const u = { ...b, to: [{ name: "undisclosed-recipients", address: "" }], cc: [] };
    expect(others(u)).toEqual([]);
    expect(others({ ...u, to: [{ name: "undisclosed-recipients" }] })).toEqual([]);
  });

  test("a reply to my own message goes to its recipients; Re: isn't added twice", () => {
    const a = answer("reply", { ...b, from: me, subject: "Re: Plan" }, "x");
    expect(a.to).toBe("Jacek <me@example.com>, ola@example.org");
    expect(a.cc).toBe("");
    expect(a.subject).toBe("Re: Plan");
  });

  test("forward keeps who wrote it and when", () => {
    const a = answer("fwd", b, "Body");
    expect(a.subject).toBe("Fwd: Plan");
    expect(a.text).toContain("From: Anna <anna@example.org>\n");
    expect(a.text).toEndWith("\n\nBody");
  });
});

describe("dates", () => {
  const now = new Date(2026, 10, 29, 10, 0); // Sunday 29 Nov 2026, 10:00

  test("invitations show the event's date and times (a regression: they once said Invalid Date)", () => {
    const span = eventSpan({ start: { at: "2026-12-01T09:00:00", tz: "", allDay: false }, end: { at: "2026-12-01T10:00:00", tz: "", allDay: false } });
    expect(span).toEndWith("09:00–10:00");
    expect(span).not.toContain("Invalid");
    expect(eventTime({ at: "2026-12-01", tz: "", allDay: true })).not.toContain(":");
    expect(eventTime({ at: "2026-12-01T09:00:00", tz: "America/New_York", allDay: false }, true, "Europe/Warsaw")).toBe("09:00 (America/New_York)");
  });

  test("times to come and list dates", () => {
    expect(when(new Date(2026, 10, 29, 15, 0), now)).toBe("today 15:00");
    expect(when(new Date(2026, 10, 30, 8, 0), now)).toBe("tomorrow 08:00");
    expect(day(new Date(2026, 10, 29, 8, 5).toISOString(), now)).toBe("08:05");
  });

  test("quick times: no 'Later today' in the evening, and no Monday twice", () => {
    expect(quickTimes(now).map(([label]) => label)).toEqual(["Later today", "Tomorrow morning"]); // tomorrow is Monday
    const evening = quickTimes(new Date(2026, 11, 2, 19, 0)); // a Wednesday
    expect(evening.map(([label]) => label)).toEqual(["Tomorrow morning", "Monday morning"]);
    expect(new Date(evening[1][1]).getDay()).toBe(1);
  });
});

test("small things: matching commands, the address being typed, sizes, arrows, base64", () => {
  expect(fuzzy("Move to…", "mov")).toBe(1000);
  expect(fuzzy("Mark all as read", "mar")).toBeGreaterThan(fuzzy("Mark all as read", "mrd"));
  expect(fuzzy("Archive", "xyz")).toBe(-1);
  expect(token("anna@x, ol", 10)).toEqual({ start: 7, text: "ol" });
  expect([size(900), size(2048), size(1.5 * 1048576)]).toEqual(["900 B", "2 KB", "1.5 MB"]);
  expect([cycle(0, -1, 3), cycle(2, 1, 3), cycle(0, 1, 0)]).toEqual([2, 0, 0]);
  expect(b64.enc(b64.dec("AQID_-8"))).toBe("AQID_-8");
});

describe("mail on the dark page", () => {
  const page = [17, 17, 17, 1];
  test("light backgrounds go dark, white as dark as the page; strong colours and dark ones stay", () => {
    expect(darkBg([255, 255, 255, 1])).toEqual(page);
    expect(darkBg([244, 244, 244, 1])[0]).toBeLessThan(30);
    expect(darkBg([255, 204, 0, 1])).toEqual([255, 204, 0, 1]); // a yellow button
    expect(darkBg([26, 115, 232, 1])).toEqual([26, 115, 232, 1]);
    expect(darkBg([43, 42, 39, 1])).toEqual([43, 42, 39, 1]);
    expect(darkBg([255, 255, 255, 0.5])).toEqual([17, 17, 17, 0.5]);
  });
  test("text that wouldn't read on it turns light, keeping its colour; text that reads stays", () => {
    expect(readableOn([0, 0, 0, 1], page)).toEqual([224, 224, 224, 1]);
    const red = readableOn([204, 0, 0, 1], page);
    expect(contrast(red, page)).toBeGreaterThanOrEqual(4.5);
    expect(red[0]).toBeGreaterThan(red[1]); // still red
    expect(readableOn([224, 224, 224, 1], page)).toEqual([224, 224, 224, 1]);
    expect(readableOn([0, 0, 0, 1], [255, 204, 0, 1])).toEqual([0, 0, 0, 1]); // on a light background it's left alone
  });
  test("a logo whose ink would vanish on the dark is found; one that shows, or has its own backdrop, isn't", () => {
    const px = (...cs: number[][]) => new Uint8ClampedArray(cs.flat());
    const clear = [0, 0, 0, 0], black = [0, 0, 0, 255], white = [255, 255, 255, 255], orange = [255, 120, 0, 255];
    expect(sinks(px(black, black, clear, clear), page)).toBe(true); // a black wordmark on see-through
    expect(sinks(px(black, black, black, white), page)).toBe(false); // a picture with its own backdrop
    expect(sinks(px(orange, orange, black, clear), page)).toBe(false); // mostly colour that shows
    expect(sinks(px(clear, clear), page)).toBe(false);
  });
  test("computed colours are read", () => {
    expect(rgba("rgb(1, 2, 3)")).toEqual([1, 2, 3, 1]);
    expect(rgba("rgba(1, 2, 3, 0.5)")).toEqual([1, 2, 3, 0.5]);
    expect(rgba("color(srgb 1 0 0)")).toBeNull();
  });
});
