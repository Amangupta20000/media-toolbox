import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { isIP } from "node:net";

function ipv4Parts(address) {
  if (isIP(address) !== 4) return null;
  return address.split(".").map(Number);
}

function isPrivateIpv4(address) {
  const parts = ipv4Parts(address);
  if (!parts) return false;
  const [first, second] = parts;
  const [third] = parts.slice(2);
  return first === 0
    || first === 10
    || first === 127
    || (first === 100 && second >= 64 && second <= 127)
    || (first === 169 && second === 254)
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && ((second === 0 && third <= 2) || (second === 88 && third === 99) || second === 168))
    || (first === 198 && ((second === 18 || second === 19) || (second === 51 && third === 100)))
    || (first === 203 && second === 0 && third === 113)
    || first >= 224;
}

export function isPrivateNetworkAddress(value) {
  const address = String(value || "").replace(/^\[|\]$/g, "").toLowerCase();
  const version = isIP(address);
  if (version === 4) return isPrivateIpv4(address);
  if (version !== 6) return false;
  if (address.startsWith("::ffff:")) {
    const mapped = address.slice("::ffff:".length);
    if (isIP(mapped) === 4) return isPrivateIpv4(mapped);
    const tail = mapped.match(/(?:^|:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    if (tail) return isPrivateIpv4(tail.slice(1).join("."));
  }
  const groups = address.split(":");
  const firstGroup = Number.parseInt(groups[0] || "0", 16);
  const secondGroup = Number.parseInt(groups[1] || "0", 16);
  return firstGroup < 0x2000
    || firstGroup >= 0x4000
    || (firstGroup === 0x2001 && secondGroup <= 0x01ff)
    || (firstGroup === 0x2001 && secondGroup === 0x0db8)
    || firstGroup === 0x2002
    || (firstGroup === 0x3fff && secondGroup < 0x1000);
}

export function isPrivateNetworkHostname(value) {
  const hostname = String(value || "").replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  return !hostname
    || hostname === "localhost"
    || hostname.endsWith(".localhost")
    || hostname.endsWith(".local")
    || hostname.endsWith(".internal")
    || isPrivateNetworkAddress(hostname);
}

export function validatePublicHttpUrl(value, { rejectCustomPort = true } = {}) {
  const rawValue = String(value || "").trim();
  if (!rawValue || rawValue.length > 8192) throw new Error("Enter a valid video URL under 8,192 characters.");
  let parsed;
  try { parsed = new URL(rawValue); } catch { throw new Error("Enter a valid video URL."); }
  if (!new Set(["http:", "https:"]).has(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error("Only public HTTP(S) video URLs are supported.");
  }
  if (isPrivateNetworkHostname(parsed.hostname)) throw new Error("Local and private-network URLs are not supported.");
  if (rejectCustomPort && parsed.port) throw new Error("Only public HTTP(S) URLs on standard ports are supported.");
  return parsed;
}

export async function resolvePublicAddress(hostname, lookup = dns.lookup) {
  const host = String(hostname || "").replace(/^\[|\]$/g, "");
  if (isPrivateNetworkHostname(host)) throw new Error("Local and private-network URLs are not supported.");
  if (isIP(host)) return { address: host, family: isIP(host) };
  const records = await lookup(host, { all: true, verbatim: true });
  if (!Array.isArray(records) || records.length === 0 || records.some((record) => isPrivateNetworkAddress(record.address))) {
    throw new Error("This video URL resolves to a local or private network address.");
  }
  return records[0];
}

function lookupPinned(address, family) {
  return (hostname, options, callback) => {
    const cb = typeof options === "function" ? options : callback;
    const opts = typeof options === "function" ? {} : options || {};
    if (opts.all) cb(null, [{ address, family }]);
    else cb(null, address, family);
  };
}

function safeProxyHeaders(headers, hostname) {
  const result = { ...headers, host: hostname, connection: "close" };
  delete result["proxy-authorization"];
  delete result["proxy-connection"];
  return result;
}

export async function startPublicFetchProxy({ lookup = dns.lookup } = {}) {
  const sockets = new Set();
  const server = http.createServer(async (request, response) => {
    let target;
    let address;
    try {
      target = new URL(request.url);
      if (!["http:", "https:"].includes(target.protocol) || target.username || target.password) throw new Error("Unsupported destination.");
      const defaultPort = target.protocol === "https:" ? "443" : "80";
      if (target.port && target.port !== defaultPort) throw new Error("Unsupported destination port.");
      address = await resolvePublicAddress(target.hostname, lookup);
    } catch {
      response.writeHead(403, { "Content-Type": "text/plain", Connection: "close" });
      response.end("Destination blocked.");
      return;
    }
    const host = target.hostname.replace(/^\[|\]$/g, "");
    const transport = target.protocol === "https:" ? https : http;
    const client = transport.request({
      protocol: target.protocol,
      hostname: host,
      port: target.port || (target.protocol === "https:" ? 443 : 80),
      path: `${target.pathname}${target.search}`,
      method: request.method,
      headers: safeProxyHeaders(request.headers, target.host),
      agent: false,
      ...(transport && !isIP(host) ? { servername: host } : {}),
      lookup: lookupPinned(address.address, address.family),
    }, (upstream) => {
      response.writeHead(upstream.statusCode || 502, upstream.headers);
      upstream.pipe(response);
    });
    client.on("error", () => {
      if (!response.headersSent) response.writeHead(502, { Connection: "close" });
      response.end();
    });
    request.pipe(client);
  });

  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("connect", async (request, clientSocket, head) => {
    let target;
    let address;
    try {
      target = new URL(`https://${request.url}`);
      if (target.username || target.password || (target.port && target.port !== "443")) throw new Error("Unsupported destination.");
      address = await resolvePublicAddress(target.hostname, lookup);
    } catch {
      clientSocket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    const upstream = net.connect({ host: address.address, port: 443 });
    upstream.once("connect", () => {
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head?.length) upstream.write(head);
      clientSocket.pipe(upstream);
      upstream.pipe(clientSocket);
    });
    upstream.on("error", () => clientSocket.destroy());
    clientSocket.on("error", () => upstream.destroy());
    clientSocket.on("close", () => upstream.destroy());
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  let closed = false;
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: async () => {
      if (closed) return;
      closed = true;
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

export function suggestedVideoFilename(value) {
  const safe = path.basename(String(value || "video")).replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.+$/, "");
  return safe || "video";
}
