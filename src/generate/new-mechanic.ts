import "dotenv/config";
import { fsIO } from "../content/io.js";
import { mechanicFileContent, mechanicPath } from "../content/templates.js";

// npm run new:mechanic "Horse Riding"  →  lib/mechanics/Horse-Riding.md from the template

const name = process.argv.slice(2).join(" ").trim();
if (!name) {
  console.error('Usage: npm run new:mechanic "Mechanic Name"');
  process.exit(1);
}

const io = fsIO();
const filePath = mechanicPath(name);
if (io.read(filePath) != null) {
  console.error(`Already exists: ${filePath}`);
  process.exit(1);
}

io.write(filePath, mechanicFileContent({ title: name }, io));
console.log(`Wrote ${filePath}`);
