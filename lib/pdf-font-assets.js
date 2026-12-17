import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const fontDirectories = [
  path.join(packageDirectory, "public", "fonts"),
  path.join(process.cwd(), "public", "fonts"),
];

export async function readBundledPdfFont(asset) {
  let lastError;
  for (const directory of [...new Set(fontDirectories)]) {
    try {
      return await fs.readFile(path.join(directory, asset));
    } catch (error) {
      lastError = error;
      if (error?.code !== "ENOENT") throw error;
    }
  }
  throw lastError || new Error(`Bundled PDF font ${asset} could not be found.`);
}
