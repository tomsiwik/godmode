/** Authenticated transport for API, schema and MCP requests. */
export async function secureFetch(input: string | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  // Inline specifications make no network connection.
  const inlineData = url.protocol === 'data:';
  if (!inlineData && url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('Remote requests require HTTPS; HTTP is only allowed on loopback.');
  }
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new Error('TLS certificate verification must remain enabled. Unset NODE_TLS_REJECT_UNAUTHORIZED=0.');
  }
  // Do not resend credentials or request bodies to a redirect target. Configure
  // the canonical endpoint instead; the runtime retains its verified TLS defaults.
  return fetch(url.toString(), { ...init, redirect: 'error' });
}
