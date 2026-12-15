import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
await fs.copyFile(
  path.join(projectRoot, "styles", "globals.css"),
  path.join(projectRoot, "public", "app.css"),
);
