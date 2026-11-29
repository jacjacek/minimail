// What the sender card reads from the headers (src/sender.ts).
import { expect, test } from "bun:test";
import { about, checks } from "../src/sender";

const h = (raw: string) => raw.split(/\n(?=\S)/).map(line => ({ key: line.slice(0, line.indexOf(":")).toLowerCase(), line }));

test("checks: each method=result with its properties, comments and the ARC instance skipped", () => {
  expect(checks("mx.icloud.com; dkim=pass (2048-bit key) header.d=example.org header.s=k1; spf=pass (domain of a@example.org) smtp.mailfrom=a@example.org"))
    .toEqual([
      { method: "dkim", result: "pass", props: { "header.d": "example.org", "header.s": "k1" } },
      { method: "spf", result: "pass", props: { "smtp.mailfrom": "a@example.org" } },
    ]);
  expect(checks("i=1; mx.icloud.com; dmarc=fail header.from=bank.test")).toEqual([{ method: "dmarc", result: "fail", props: { "header.from": "bank.test" } }]);
});

test("a newsletter sent through a mailing service", () => {
  const a = about(h(`Return-Path: <bounce-123@mail.sendgrid.test>
Authentication-Results: dmarc.icloud.com; dmarc=pass header.from=news.test
Authentication-Results: dkim-verifier.icloud.com;
	dkim=pass (2048-bit key) header.d=news.test header.i=@news.test;
	dkim=pass header.d=sendgrid.test
Authentication-Results: spf.icloud.com; spf=pass (spf.icloud.com: domain of bounce-123@mail.sendgrid.test designates 1.2.3.4) smtp.mailfrom=bounce-123@mail.sendgrid.test
Sender: Weekly <bounce@sendgrid.test>
List-Id: "Weekly News" <weekly.news.test>
X-Mailer: Mailer 2.0`), { address: "hello@news.test" });
  expect(a).toEqual({
    mailedBy: "mail.sendgrid.test", signedBy: ["news.test", "sendgrid.test"], spf: "pass", dkim: "pass", dmarc: "pass",
    sender: "bounce@sendgrid.test", list: { name: "Weekly News", id: "weekly.news.test" }, mailer: "Mailer 2.0",
  });
});

test("the topmost result wins: one the message brought along can't override the server's", () => {
  const a = about(h(`Authentication-Results: mx.icloud.com; dmarc=fail header.from=bank.test; spf=softfail smtp.mailfrom=x@evil.test
Authentication-Results: bank.test; dmarc=pass; spf=pass smtp.mailfrom=bank.test`));
  expect([a.dmarc, a.spf, a.mailedBy]).toEqual(["fail", "softfail", "evil.test"]);
});

test("plain mail without any of it: nothing to show, and Sender equal to From is left out", () => {
  expect(about(h("Sender: anna@example.org\nSubject: hi"), { address: "Anna@example.org" })).toEqual({ signedBy: [] });
  expect(about(h("List-Id: <dev.lists.test>")).list).toEqual({ name: "", id: "dev.lists.test" });
});
