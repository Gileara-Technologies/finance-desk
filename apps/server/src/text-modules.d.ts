// Plain text files bundled as strings (esbuild --loader:.txt=text; Wrangler's default Text rule).
declare module "*.txt" {
  const text: string;
  export default text;
}
