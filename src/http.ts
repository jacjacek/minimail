// Small helpers for answering requests, shared by the API, sign-in, push and the mailbox.

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });

/** An error that says which HTTP status to answer with. */
export const fail = (status: number, message: string) => Object.assign(new Error(message), { status });

/** The request's JSON body. Anything else is refused, so a form on another site can't post here. */
export async function jsonBody(req: Request): Promise<any> {
  if (req.headers.get("content-type")?.split(";")[0] != "application/json") throw fail(415, "Expected JSON");
  return req.json();
}

/** What a promise gives, or an error if it takes longer than this. */
export function within<T>(ms: number, p: Promise<T>): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error("no answer")), ms); })]).finally(() => clearTimeout(t));
}
