/** Compile the JSON files in `src/packs` into the LevelDB compendia Foundry VTT reads. */
import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { ClassicLevel } from "classic-level";

const SOURCE = "src/packs";
const TARGET = "packs";

const manifest = JSON.parse(await readFile("module.json", "utf8"));

for (const { name, type } of manifest.packs) {
  const collection = type === "JournalEntry" ? "journal" : "items";
  const target = join(TARGET, name);
  await rm(target, { recursive: true, force: true });

  const db = new ClassicLevel(target, { keyEncoding: "utf8", valueEncoding: "json" });
  await db.open();
  const batch = db.batch();
  const files = (await readdir(join(SOURCE, name))).filter((f) => f.endsWith(".json"));
  const ids = new Set();

  for (const file of files) {
    const document = JSON.parse(await readFile(join(SOURCE, name, file), "utf8"));
    if (ids.has(document._id)) throw new Error(`Duplicate ID ${document._id} in ${file}`);
    ids.add(document._id);

    if (document.pages) {
      for (const page of document.pages) batch.put(`!journal.pages!${document._id}.${page._id}`, page);
      document.pages = document.pages.map((page) => page._id);
    }
    batch.put(`!${collection}!${document._id}`, document);
  }

  await batch.write();
  // Compact, so everything ends up in a table file instead of the log
  await db.compactRange("\u0000", "\uffff");
  await db.close();
  console.log(`${name}: ${files.length} documents`);
}
