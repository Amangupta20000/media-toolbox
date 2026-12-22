import { validSession } from "./session.js";
import { probeVideoUrl } from "../../../lib/video-url-probe.js";

export const config = { api: { bodyParser: { sizeLimit: "16kb" } } };

export default async function handler(request, response) {
  response.setHeader("X-Robots-Tag", "noindex, nofollow");
  response.setHeader("Cache-Control", "private, no-store");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return response.status(405).json({ error: "Method not allowed." });
  }
  if (!validSession(request)) return response.status(404).json({ error: "Not found." });
  try {
    return response.status(200).json(await probeVideoUrl(request.body?.sourceUrl));
  } catch (error) {
    return response.status(Number(error?.statusCode) || 422).json({ error: error instanceof Error ? error.message : "The video formats could not be checked." });
  }
}
