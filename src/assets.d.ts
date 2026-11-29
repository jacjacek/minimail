// public/_headers, bundled into the Worker as text (the "rules" in wrangler.jsonc).
declare module "*/_headers" {
  const text: string;
  export default text;
}
