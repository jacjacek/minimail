import { expect, test } from "bun:test";
import { parseQuery } from "../src/search";

const now = new Date("2026-11-29T12:00:00Z");

test("plain words search subject, sender, recipients and body as one phrase", () => {
  const q = parseQuery("umowa najmu", now);
  expect(q.criteria).toEqual({ or: [{ subject: "umowa najmu" }, { from: "umowa najmu" }, { to: "umowa najmu" }, { body: "umowa najmu" }] });
  expect(q.folder).toBe("");
});

test("filters combine with words", () => {
  const q = parseQuery('from:anna subject:"faktura VAT" is:unread is:starred larger:5M newer:7d', now);
  expect(q.criteria).toMatchObject({ from: "anna", subject: "faktura VAT", seen: false, flagged: true, larger: 5 * 1024 ** 2 });
  expect(+q.criteria!.since!).toBe(+now - 7 * 864e5);
  expect(q.criteria!.or).toBeUndefined();
});

test("dates", () => {
  const q = parseQuery("after:2026-01-01 before:2026-06", now);
  expect(q.criteria!.since).toEqual(new Date("2026-01-01T00:00:00"));
  expect(q.criteria!.before).toEqual(new Date("2026-06-01T00:00:00"));
});

test("has:attachment alone looks through the newest messages", () => {
  expect(parseQuery("has:attachment", now)).toMatchObject({ att: true, criteria: { all: true } });
  expect(parseQuery("has:attachment faktura", now).criteria!.all).toBeUndefined();
});

test("in: picks a folder or every folder", () => {
  expect(parseQuery("in:all faktura", now).folder).toBe("all");
  expect(parseQuery("in:anywhere x", now).folder).toBe("all");
  expect(parseQuery("in:sent", now)).toMatchObject({ folder: "sent", criteria: null });
});

test("unknown filters are searched as text", () => {
  expect(parseQuery("re:hello is:weird", now).text).toBe("re:hello is:weird");
});
