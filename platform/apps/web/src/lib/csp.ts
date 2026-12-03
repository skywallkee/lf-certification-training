import { DEFAULT_DOCS_HOSTS, docsSources } from "@lfct/labs/docs";

/**
 * The Content-Security-Policy for app pages. Scripts run only with this request's nonce ('strict-dynamic' lets
 * them load Next's chunks), so injected markup cannot run script even if a rendering bug let it through. The lab
 * player needs two more origins: the terminal WebSocket (LAB_TERMINAL_URL) and the docs viewer frames
 * (LAB_DOCS_URL, one subdomain per docs site).
 */
export interface CspOptions {
  nonce: string;
  dev: boolean;
  terminalUrl?: string;
  docsUrl?: string;
  /** The allowlisted docs sites (LAB_DOCS_HOSTS), for a LAB_DOCS_URL that lists one URL per site. */
  docsHosts?: readonly string[];
  /** GitHub sign-in on: a sign-in form that posts without JavaScript is redirected to github.com. */
  github: boolean;
}

/** "ws://localhost:4001/x" -> "ws://localhost:4001"; null when it is not a URL. */
function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}


/**
 * Strict-Transport-Security for an app served over HTTPS (a public Tailscale Funnel address, say): browsers then
 * refuse plain HTTP to this host for a year. Null for an http:// base URL such as localhost, where it would do harm.
 * No includeSubDomains: the app owns one host name, not its parent.
 */
export function hstsHeader(baseUrl: string | undefined): string | null {
  return baseUrl?.startsWith("https://") ? "max-age=31536000" : null;
}

export function buildCsp(o: CspOptions): string {
  const terminal = originOf(o.terminalUrl);
  const docs = docsSources(o.docsUrl, o.docsHosts ?? DEFAULT_DOCS_HOSTS);
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${o.nonce}'`, "'strict-dynamic'", ...(o.dev ? ["'unsafe-eval'"] : [])],
    // React and xterm.js set inline styles.
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https:"],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", ...(terminal ? [terminal] : []), ...(o.dev ? ["ws:"] : [])],
    "frame-src": docs.length > 0 ? docs : ["'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'", ...(o.github ? ["https://github.com"] : [])],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(directives)
    .map(([k, v]) => `${k} ${v.join(" ")}`)
    .join("; ");
}
