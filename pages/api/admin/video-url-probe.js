export const config = { api: { bodyParser: { sizeLimit: "16kb" } } };

export default async function handler(request, response) {
  response.setHeader("X-Robots-Tag", "noindex, nofollow");
  response.setHeader("Cache-Control", "private, no-store");
  // Format probing also runs through the Local Agent now. Keep this legacy
  // route private and unavailable to old server-mode clients.
  return response.status(404).json({ error: "Not found." });
}
