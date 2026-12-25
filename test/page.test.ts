// The page's own logic (public/lib.js): quoting, replies, dates, matching. Dates are built in local time.
import { describe, expect, test } from "bun:test";
import { addDays, addMonths, alertFor, alertText, amount, answer, b64, contrast, cycle, darkBg, day, dayAt, dayBars, dayBlocks, dayKey, dayName, daysFrom, daysName, esc, eventDays, eventHours, eventSpan, eventTime, eventWhen, fuzzy, linkify, monthDays, onDay, others, placesIn, quickTimes, readableOn, rgba, ruleFields, ruleName, ruleQuery, sinks, size, splitQuote, token, when, full, repeatParts, repeatPlain, repeatRule, repeatText } from "../public/lib.js";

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
    // The end gets a date when it's on another day here, not in Greenwich.
    const span2 = (from: Date, to: Date) => eventSpan({ start: { at: from.toISOString() }, end: { at: to.toISOString() } });
    for (const h of [0, 1, 12, 22]) expect(span2(new Date(2026, 11, 1, h, 15), new Date(2026, 11, 1, h + 1, 45))).toEndWith(`${String(h).padStart(2, "0")}:15–${String(h + 1).padStart(2, "0")}:45`);
    for (const h of [18, 23]) expect(span2(new Date(2026, 11, 1, h, 30), new Date(2026, 11, 2, 0, 30))).toEndWith("2 grudnia, 00:30");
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

describe("rules", () => {
  test("a rule's search fills in its form, and the form makes the same search", () => {
    const q = 'from:news@shop.com to:me subject:"faktura VAT" has:attachment umowa';
    expect(ruleFields(q)).toEqual({ from: "news@shop.com", to: "me", subject: "faktura VAT", rest: "has:attachment umowa" });
    expect(ruleQuery(ruleFields(q))).toBe(q);
    expect(ruleQuery(ruleFields('subject:"x"   FROM:"Anna Nowak"'))).toBe('from:"Anna Nowak" subject:x');
    expect(ruleFields('"umowa najmu" from:a from:b').rest).toBe('"umowa najmu"');
    expect(ruleFields("from:a from:b").from).toBe("b"); // the last one counts, as in a search
    expect(ruleQuery({ from: ' The "Shop" ', to: "", subject: "re:hello", rest: " " })).toBe('from:"The Shop" subject:re:hello');
    expect(ruleQuery(ruleFields(""))).toBe("");
  });
  test("in words", () => {
    expect(["from:shop.com", 'subject:"faktura VAT" from:shop.com', "umowa najmu", "has:attachment", "to:me larger:5M"].map(ruleName)).toEqual([
      "From shop.com", "From shop.com, subject “faktura VAT”", "With “umowa najmu”", "has:attachment", "To me, larger:5M"]);
  });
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

describe("the calendar", () => {
  const at = (d: string) => ({ at: new Date(d).toISOString(), tz: "", allDay: false }), days = (a: string, b: string) => ({ start: { at: a, tz: "", allDay: true }, end: { at: b, tz: "", allDay: true } });
  const e = (summary: string, w: object) => ({ summary, ...w }) as any;

  test("days and months, over a year's end, a leap day and the nights the clock changes", () => {
    expect([addDays("2026-12-31", 1), addDays("2028-03-01", -1), addDays("2026-03-28", 2), addDays("2026-10-24", 2)]).toEqual(["2027-01-01", "2028-02-29", "2026-03-30", "2026-10-26"]);
    expect([addMonths("2026-12-31", 1), addMonths("2026-01-31", -1), addMonths("2026-03-31", 0)]).toEqual(["2027-01-01", "2025-12-01", "2026-03-01"]);
    expect(dayKey(dayAt("2026-01-05"))).toBe("2026-01-05");
  });

  test("a month is whole weeks, from a Monday", () => {
    const dec = monthDays("2026-12-25");
    expect([dec.length, dec[0], dec.at(-1)]).toEqual([35, "2026-11-30", "2027-01-03"]);
    expect([monthDays("2027-02-10").length, monthDays("2027-02-10")[0]]).toEqual([28, "2027-02-01"]); // one that fits exactly
    expect(monthDays("2026-08-01").length).toBe(42);
  });

  test("an event is on the days it's on, not on the one it ends at midnight before", () => {
    expect(eventDays(days("2026-12-29", "2027-01-02"))).toEqual(["2026-12-29", "2027-01-01"]);
    expect(eventDays({ start: at("2026-12-28T22:00"), end: at("2026-12-29T00:00") })).toEqual(["2026-12-28", "2026-12-28"]);
    expect(eventDays({ start: at("2026-12-28T22:00"), end: at("2026-12-29T02:00") })).toEqual(["2026-12-28", "2026-12-29"]);
    expect(eventDays({ start: at("2026-12-28T00:00"), end: at("2026-12-28T00:00") })).toEqual(["2026-12-28", "2026-12-28"]);
  });

  test("a day: what lasts all of it first, then by the hour", () => {
    const list = [e("late", { start: at("2026-12-28T18:00"), end: at("2026-12-28T19:00") }), e("early", { start: at("2026-12-28T09:00"), end: at("2026-12-28T10:00") }), e("trip", days("2026-12-27", "2026-12-30")), e("other", days("2026-12-29", "2026-12-30"))];
    expect(onDay(list, "2026-12-28").map((x: any) => x.summary)).toEqual(["trip", "early", "late"]);
  });

  test("the days side by side: a week from its Monday, or so many from the day picked", () => {
    expect(daysFrom("2026-12-27", 7)).toEqual(["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"]);
    expect(daysFrom("2026-12-31", 3)).toEqual(["2026-12-31", "2027-01-01", "2027-01-02"]);
    expect([daysName(daysFrom("2026-12-25", 7)), daysName(daysFrom("2026-12-31", 7)), daysName(["2026-12-25"])]).toEqual(["21–27 grudnia 2026", "28 grudnia 2026 – 3 stycznia 2027", "piątek, 25 grudnia 2026"]);
  });

  test("by the clock: what's on at the same time shares the width, and only that", () => {
    const list = [["a", "09:00", "11:00"], ["b", "10:00", "10:30"], ["c", "10:30", "12:00"], ["d", "12:00", "13:00"], ["e", "12:50", "14:00"], ["f", "12:55", "13:30"]].map(([s, a, b]) => e(s, { start: at(`2026-12-28T${a}`), end: at(`2026-12-28T${b}`) }));
    expect(dayBlocks(list, "2026-12-28").map((x: any) => [x.e.summary, x.from, x.to, x.lane, x.of])).toEqual([
      ["a", 540, 660, 0, 2], ["b", 600, 630, 1, 2], ["c", 630, 720, 1, 2], ["d", 720, 780, 0, 3], ["e", 770, 840, 1, 3], ["f", 775, 810, 2, 3]]);
  });

  test("something short has room for its name, up to midnight too; a night is on both days", () => {
    const one = (a: string, b: string) => [e("x", { start: at(a), end: at(b) })], where = (list: any, k: string) => dayBlocks(list, k).map((x: any) => [x.from, x.to]);
    expect(where(one("2026-12-28T09:00", "2026-12-28T09:05"), "2026-12-28")).toEqual([[540, 570]]);
    expect(where(one("2026-12-28T23:55", "2026-12-28T23:58"), "2026-12-28")).toEqual([[1410, 1440]]);
    const night = one("2026-12-28T22:00", "2026-12-29T02:00");
    expect([where(night, "2026-12-28"), where(night, "2026-12-29"), where(night, "2026-12-30")]).toEqual([[[1320, 1440]], [[0, 120]], []]);
    expect(where(one("2026-12-28T22:00", "2026-12-29T00:00"), "2026-12-29")).toEqual([]);
  });

  test("what lasts days is a bar over them, in as few rows as it takes", () => {
    const week = daysFrom("2026-12-28", 7), list = [e("late", days("2027-01-01", "2027-01-20")), e("one", days("2026-12-29", "2026-12-30")), e("before", days("2026-12-20", "2026-12-30")), e("gone", days("2026-12-20", "2026-12-28")), e("day and night", { start: at("2026-12-30T10:00"), end: at("2026-12-31T12:00") })];
    expect(dayBars(list, week).map((x: any) => [x.e.summary, x.from, x.to, x.row])).toEqual([["before", 0, 1, 0], ["one", 1, 1, 1], ["day and night", 2, 3, 0], ["late", 4, 6, 0]]);
    expect(dayBlocks(list, "2026-12-30")).toEqual([]);
  });

  test("when it is, in the list and in full", () => {
    const one = { start: at("2026-12-28T09:00"), end: at("2026-12-28T10:30") }, over = { start: at("2026-12-28T22:00"), end: at("2026-12-29T02:00") };
    expect([eventHours(one), eventHours(days("2026-12-28", "2026-12-29")), eventHours(days("2026-12-29", "2027-01-02")), eventHours({ start: one.start, end: one.start })]).toEqual(["09:00–10:30", "all day", "29 gru – 1 sty", "09:00"]);
    expect(eventWhen(one)).toBe("poniedziałek, 28 grudnia 2026, 09:00–10:30");
    expect(eventWhen(over)).toBe("poniedziałek, 28 grudnia 2026, 22:00 – wtorek, 29 grudnia 2026, 02:00");
    expect(eventWhen(days("2026-12-29", "2027-01-02"))).toBe("wtorek, 29 grudnia 2026 – piątek, 1 stycznia 2027");
    const now = new Date("2026-12-25T23:30");
    expect(["2026-12-25", "2026-12-26", "2026-12-28"].map(k => dayName(k, now))).toEqual(["today, 25 grudnia", "tomorrow, 26 grudnia", "poniedziałek, 28 grudnia"]);
  });
});

describe("the form for an event", () => {
  test("how it repeats: into the form's fields and back, whatever the order", () => {
    for (const r of ["FREQ=DAILY", "FREQ=DAILY;INTERVAL=3", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE", "FREQ=MONTHLY;BYMONTHDAY=1,15", "FREQ=MONTHLY;BYDAY=-1FR", "FREQ=MONTHLY;BYDAY=2TU",
      "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1", "FREQ=YEARLY;BYMONTH=1,6", "FREQ=YEARLY;BYMONTH=11;BYDAY=4TH"]) expect(repeatRule(repeatParts(r)!)).toBe(r);
    expect(repeatRule(repeatParts("FREQ=WEEKLY;WKST=SU;BYDAY=WE,MO;INTERVAL=1")!)).toBe("FREQ=WEEKLY;BYDAY=WE,MO");
    for (const r of ["FREQ=WEEKLY;COUNT=5", "FREQ=MONTHLY;BYDAY=MO", "FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=1", "FREQ=YEARLY;BYDAY=20MO", "FREQ=YEARLY;BYDAY=1MO", "FREQ=MONTHLY;BYDAY=1MO,3MO"]) expect(repeatParts(r)).toBeNull(); // more than the form can say
    expect(repeatParts("")).toBeFalsy();
  });

  test("what the start's day says anyway isn't said twice", () => {
    expect(repeatPlain("FREQ=WEEKLY;BYDAY=MO", "2027-01-04")).toBe("FREQ=WEEKLY"); expect(repeatPlain("FREQ=WEEKLY;BYDAY=TU", "2027-01-04")).toBe("FREQ=WEEKLY;BYDAY=TU");
    expect(repeatPlain("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=4", "2027-01-04")).toBe("FREQ=MONTHLY;INTERVAL=2"); expect(repeatPlain("FREQ=MONTHLY;BYDAY=1MO", "2027-01-04")).toBe("FREQ=MONTHLY;BYDAY=1MO");
    expect(repeatPlain("FREQ=WEEKLY;COUNT=5", "2027-01-04")).toBe("FREQ=WEEKLY;COUNT=5"); expect(repeatPlain("", "2027-01-04")).toBe("");
  });

  test("said in words", () => {
    expect(["FREQ=DAILY", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE", "FREQ=MONTHLY;BYDAY=-1FR", "FREQ=MONTHLY;BYDAY=SA,SU;BYSETPOS=1", "FREQ=YEARLY;BYMONTH=6;BYDAY=2SU", "FREQ=WEEKLY;COUNT=5"].map(repeatText))
      .toEqual(["Every day", "Every 2 weeks on pon., śr.", "Every month on the last piątek", "Every month on the first weekend day", "Every year on the second niedziela in cze", "Every week, 5 times"]);
    expect([5, 60, 90, 120, 1440, 10080].map(amount)).toEqual(["5 min", "1 hour", "90 min", "2 hours", "1 day", "1 week"]);
    expect([0, -15, -1440, 5].map(m => alertText(m, false))).toEqual(["When it starts", "15 min before", "1 day before", "5 min after"]);
    expect([540, -900, -9540, -15].map(m => alertText(m, true))).toEqual(["On the day, 09:00", "1 day before, 09:00", "1 week before, 09:00", "1 day before, 23:45"]);
    expect(["go0", "go-10", "go-60"].map(m => alertText(m, false))).toEqual(["When it's time to leave", "10 min before leaving", "1 hour before leaving"]);
  });

  test("a place has its name and whole address; a house is called by its street, or its village", () => {
    const at = (properties: any) => ({ type: "Feature", properties, geometry: { type: "Point", coordinates: [21.006, 52.2318] } }), palace = at({ name: "Pałac Kultury i Nauki", street: "Plac Defilad", housenumber: "1", postcode: "00-901", city: "Warszawa", country: "Polska" });
    expect(placesIn([palace, at({ street: "Złota", housenumber: "44", postcode: "00-120", city: "Warszawa", country: "Polska" }), at({ housenumber: "12", postcode: "05-555", city: "Many", country: "Polska" }), at({ name: "Warszawa", country: "Polska" }), at({})])).toEqual([
      { name: "Pałac Kultury i Nauki", address: "Plac Defilad 1, 00-901 Warszawa, Polska", at: "52.2318,21.006" }, { name: "Złota 44", address: "00-120 Warszawa, Polska", at: "52.2318,21.006" }, { name: "Many 12", address: "05-555 Many, Polska", at: "52.2318,21.006" }, { name: "Warszawa", address: "Polska", at: "52.2318,21.006" }]);
  });

  test("alerts keep their day when hours come and go", () => {
    expect([0, -15, -1440, -2880].map(m => alertFor(m, true))).toEqual([540, 540, -900, -2340]); expect([540, -900].map(m => alertFor(m, false))).toEqual([0, -1440]); expect(["go0", "go-60"].map(m => alertFor(m, true))).toEqual([540, 540]);
  });

  test("an address whose name has a comma stays one address", () => {
    expect([{ name: "Ellis, Nora", address: "n@x.org" }, { name: "Ben", address: "b@x.org" }, { name: "c@x.org", address: "c@x.org" }].map(full)).toEqual(['"Ellis, Nora" <n@x.org>', "Ben <b@x.org>", "c@x.org"]);
  });
});
