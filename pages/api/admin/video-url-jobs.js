export const config = { api: { bodyParser: { sizeLimit: "16kb" } } };

export default async function handler(request, response) {
  response.setHeader("X-Robots-Tag", "noindex, nofollow");
  response.setHeader("Cache-Control", "private, no-store");
  // URL-to-MP4 is a Local Agent-only tool. Keep this legacy route as a hard
  // 404 so an old client cannot accidentally start a server-side job.
  return response.status(404).json({ error: "Not found." });
}
