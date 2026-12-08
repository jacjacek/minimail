// Which messages in Spam the server's filter put there (they go back to the Inbox), and which you did (they stay).
import { expect, test } from "bun:test";
import { filtered } from "../src/core";

const head = (...lines: string[]) => ["Received: from mx.example.net", ...lines, "Subject: Hi", ""].join("\r\n");

test("iCloud's routing to Junk counts as the filter's doing", () => {
  expect(filtered(head("X-Apple-MoveToFolder: Junk", "X-Apple-Action: CLXJUNK/Junk"))).toBe(true);
  expect(filtered(head("X-Apple-Action: DMARCINFO/Junk"))).toBe(true);
  expect(filtered(head("x-apple-movetofolder:  junk "))).toBe(true);
  expect(filtered(head("X-Apple-Movetofolder-Junk: 1"))).toBe(true);
  expect(filtered(head("X-Apple-Action:", " BL/Junk"))).toBe(true); // folded onto a second line
});

test("other servers' spam flag counts too", () => {
  expect(filtered(head("X-Spam-Flag: YES"))).toBe(true);
  expect(filtered(head("X-Spam-Flag: NO"))).toBe(false);
});

test("mail that came to the Inbox and was moved to Spam by hand stays", () => {
  expect(filtered(head("X-Apple-MoveToFolder: INBOX", "X-Apple-Action: MOVE_TO_FOLDER/INBOX"))).toBe(false);
  expect(filtered(head())).toBe(false);
  expect(filtered(head("X-Note: X-Apple-MoveToFolder: Junk"))).toBe(false); // only a header of its own counts
});
