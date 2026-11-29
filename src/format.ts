// Light formatting typed as plain text: **bold**, [label](https://…) links, "- " or "1. " lists and "> " quotes.
// A message that uses any of it also goes out as HTML; the plain part keeps the text readable.
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const LINK = /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]])/g;
const UL = /^\s*[-*•]\s+/, OL = /^\s*\d+[.)]\s+/;

export const isFormatted = (t = "") => /\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)/.test(t) || t.split("\n").some(l => UL.test(l) || OL.test(l));

const bold = (s: string) => s.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
function inline(s: string) {
  let out = "", last = 0;
  for (const m of s.matchAll(LINK)) {
    const url = m[2] || m[3], label = m[1] || m[3];
    out += bold(esc(s.slice(last, m.index))) + `<a href="${esc(url)}">${bold(esc(label))}</a>`;
    last = m.index! + m[0].length;
  }
  return out + bold(esc(s.slice(last)));
}
function blocks(lines: string[]): string {
  let html = "", i = 0;
  while (i < lines.length) {
    if (lines[i].startsWith(">")) {
      const q: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) q.push(lines[i++].replace(/^> ?/, ""));
      html += `<blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex;color:#555">${blocks(q)}</blockquote>`;
    } else if (UL.test(lines[i]) || OL.test(lines[i])) {
      const re = UL.test(lines[i]) ? UL : OL, items: string[] = [];
      while (i < lines.length && re.test(lines[i])) items.push(lines[i++].replace(re, ""));
      const tag = re == UL ? "ul" : "ol";
      html += `<${tag} style="margin:0;padding-left:1.6em">${items.map(x => `<li>${inline(x)}</li>`).join("")}</${tag}>`;
    } else {
      const p: string[] = [];
      while (i < lines.length && !lines[i].startsWith(">") && !UL.test(lines[i]) && !OL.test(lines[i])) p.push(lines[i++]);
      html += `<div>${p.map(inline).join("<br>")}</div>`;
    }
  }
  return html;
}
export const toHtml = (text: string) =>
  `<div style="font-family:-apple-system,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5">${blocks(text.replace(/\r\n?/g, "\n").split("\n"))}</div>`;
export const toPlain = (text: string) =>
  text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, l, u) => (l == u ? u : `${l} (${u})`)).replace(/\*\*([^*\n]+)\*\*/g, "*$1*");
