import { createServer } from "node:http";
import { isIP, connect } from "node:net";
const globalDns = globalThis;
function configuredServers() {
  const servers = (process.env.SCRAPER_DNS_SERVERS || "1.1.1.1,1.0.0.1").split(",").map((server) => server.trim());
  if (!servers.length || servers.some((server) => !isIP(server))) throw new Error("DNS servers must be comma-separated IP addresses of JSON DoH resolvers.");
  return servers;
}
function authority(value) {
  if (value.startsWith("[")) {
    const closing = value.indexOf("]");
    return { host: value.slice(1, closing), port: Number(value.slice(closing + 2)) || 443 };
  }
  const separator = value.lastIndexOf(":");
  return { host: separator > 0 ? value.slice(0, separator) : value, port: separator > 0 ? Number(value.slice(separator + 1)) || 443 : 443 };
}
async function resolveHost(state, host) {
  if (host.toLowerCase() === "localhost") return ["127.0.0.1"]
  if (isIP(host)) return [host];
  const key = host.toLowerCase();
  const cached = state.cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.addresses;
  let lastError;
  for (const server of state.resolverServers) {
    try {
      const response = await fetch(`https://${isIP(server) === 6 ? `[${server}]` : server}/dns-query?name=${encodeURIComponent(key)}&type=A`, {
        headers: { accept: "application/dns-json" },
        signal: AbortSignal.timeout(8e3)
      });
      if (!response.ok) throw new Error(`DNS-over-HTTPS returned HTTP ${response.status}`);
      const payload = await response.json();
      if (payload.Status !== 0) throw new Error(`DNS-over-HTTPS returned DNS status ${payload.Status}`);
      const records = (payload.Answer || []).filter((record) => record.type === 1 && record.data && isIP(record.data) === 4);
      if (!records.length) throw new Error(`DNS-over-HTTPS returned no IPv4 addresses for ${host}`);
      const ttl = Math.max(0, Math.min(300, ...records.map((record) => record.TTL ?? 60)));
      const addresses = records.map((record) => record.data);
      state.cache.set(key, { addresses, expiresAt: Date.now() + ttl * 1e3 });
      return addresses;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`Inkrail DNS could not resolve ${host}`);
}
function openTunnel(addresses, port, client, head) {
  let cursor = 0;
  let upstream;
  let settled = false;
  let connecting = false;
  let buffered = head.length ? [head] : [];
  const bufferedLength = () => buffered.reduce((total, chunk) => total + chunk.length, 0);
  const closeUpstream = () => {
    upstream?.removeAllListeners();
    upstream?.destroy();
    upstream = undefined;
  };
  const fail = () => {
    closeUpstream();
    client.destroy(new Error("No resolved address completed the initial connection"));
  };
  const attempt = () => {
    if (settled || connecting || client.destroyed || !bufferedLength()) return;
    const address = addresses[cursor++];
    if (!address) return fail();
    connecting = true;
    const socket = connect({ host: address, port });
    upstream = socket;
    socket.setTimeout(15e3);
    socket.once("connect", () => {
      connecting = false;
      socket.write(Buffer.concat(buffered));
    });
    socket.once("timeout", () => socket.destroy(new Error(`Connection to ${address}:${port} timed out`)));
    socket.once("error", () => {
      if (settled || upstream !== socket) return;
      connecting = false;
      closeUpstream();
      attempt();
    });
    socket.once("close", () => {
      if (settled || upstream !== socket) return;
      connecting = false;
      closeUpstream();
      attempt();
    });
    socket.once("data", (chunk) => {
      if (settled || upstream !== socket) return;
      settled = true;
      socket.setTimeout(0);
      client.off("data", onClientData);
      buffered = [];
      client.write(chunk);
      socket.on("error", () => client.destroy());
      client.on("close", () => socket.destroy());
      socket.pipe(client);
      client.pipe(socket);
    });
  };
  const onClientData = (chunk) => {
    if (settled) return;
    buffered.push(chunk);
    // Keep the replay buffer bounded while waiting for the server's first byte.
    if (bufferedLength() > 1024 * 1024) return fail();
    if (upstream && !connecting && !upstream.destroyed) upstream.write(chunk);
    else attempt();
  };
  client.on("data", onClientData);
  client.once("close", closeUpstream);
  attempt();
}
async function startProxy() {
  const resolverServers = configuredServers();
  const configuredPort = Number(process.env.SCRAPER_DNS_PORT || 15353);
  if (!Number.isInteger(configuredPort) || configuredPort < 1 || configuredPort > 65535) {
    throw new Error("SCRAPER_DNS_PORT must be an integer between 1 and 65535.");
  }
  const cache = /* @__PURE__ */ new Map();
  const server = createServer((_request, response) => {
    response.writeHead(501, { "content-type": "text/plain" });
    response.end("Inkrail DNS proxy accepts HTTPS CONNECT requests only.");
  });
  const state = { server, url: "", port: 0, resolverServers, cache };
  server.on("connect", (request, client, head) => {
    client.on("error", () => void 0);
    const target = authority(request.url || "");
    void resolveHost(state, target.host).then((addresses) => {
      client.write("HTTP/1.1 200 Connection Established\r\nProxy-Agent: Inkrail\r\n\r\n");
      openTunnel(addresses, target.port, client, head);
    }).catch((error) => {
      client.end(`HTTP/1.1 502 Bad Gateway\r
Content-Type: text/plain\r
Connection: close\r
\r
${error instanceof Error ? error.message : String(error)}`);
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(configuredPort, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Inkrail DNS proxy did not receive a TCP port");
  state.port = address.port;
  state.url = `http://127.0.0.1:${address.port}`;
  server.unref();
  return state;
}
async function scraperProxyUrl() {
  if (process.env.SCRAPER_DNS_ENABLED === "false") return null;
  globalDns.inkrailScraperDns ||= startProxy().catch((error) => {
    globalDns.inkrailScraperDns = void 0;
    throw error;
  });
  return (await globalDns.inkrailScraperDns).url;
}
async function scraperDnsStatus() {
  if (process.env.SCRAPER_DNS_ENABLED === "false") return { enabled: false, resolverServers: [], cacheEntries: 0, proxyPort: null };
  globalDns.inkrailScraperDns ||= startProxy().catch((error) => {
    globalDns.inkrailScraperDns = void 0;
    throw error;
  });
  const state = await globalDns.inkrailScraperDns;
  return { enabled: true, mode: "dns-over-https", resolverServers: state.resolverServers, cacheEntries: state.cache.size, proxyPort: state.port };
}
export {
  scraperDnsStatus,
  scraperProxyUrl
};
