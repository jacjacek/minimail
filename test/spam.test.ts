// How "Keep mail out of Spam" knows a message again once it has moved: by Message-ID, or by date, sender and subject.
import { expect, test } from "bun:test";
import { spamKey } from "../src/core";

test("a message is known by its Message-ID, or without one by its date, sender and subject", () => {
  const date = new Date("2026-12-09T15:00:00Z"), from = [{ address: "Deals@Shop.example" }];
  expect(spamKey({ messageId: "<a@x>", date, from, subject: "Hi" })).toBe("<a@x>");
  expect(spamKey({ date, from, subject: "Hi" })).toBe(`${date.getTime()}|deals@shop.example|Hi`);
  expect(spamKey({ date: date.toISOString(), from, subject: "Hi" })).toBe(spamKey({ date, from, subject: "Hi" }));
  expect(spamKey({ subject: "Hi" })).toBe("||Hi");
  expect(spamKey({})).toBe("");
  expect(spamKey(undefined)).toBe("");
});
