// Which messages in Spam the spam filter put there (they go back to the Inbox), and which you did (they stay).
import { expect, test } from "bun:test";
import { filtered } from "../src/core";

test("the filter's verdict, not a move by hand", () => {
  const yes = ["X-Apple-MoveToFolder: Junk", "x-apple-movetofolder:  junk ", "X-Apple-Action: CLXJUNK/Junk", "X-Apple-Action:\r\n BL/Junk", "X-Spam-Flag: YES"];
  const no = ["X-Apple-MoveToFolder: INBOX", "X-Apple-Action: MOVE_TO_FOLDER/INBOX", "X-Spam-Flag: NO", "X-Note: X-Apple-MoveToFolder: Junk", ""];
  const head = (line: string) => `Received: from mx.example.net\r\n${line}\r\nSubject: Hi\r\n`;
  expect(yes.filter(l => !filtered(head(l)))).toEqual([]);
  expect(no.filter(l => filtered(head(l)))).toEqual([]);
});
