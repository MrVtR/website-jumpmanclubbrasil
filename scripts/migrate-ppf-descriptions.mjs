#!/usr/bin/env node
// One-off migration: the "Descrição" of each PPF patch (post.ppfPatcher.patches[].description)
// changed from plain text to rich text (Portable Text) so it can hold links.
// Converts every description still stored as a string into blocks, one block per
// line, keeping the text as is. Covers published posts and drafts.
//
// Usage (from the project root):
//   node --env-file=.env.local scripts/migrate-ppf-descriptions.mjs           # dry run
//   node --env-file=.env.local scripts/migrate-ppf-descriptions.mjs --apply   # write
//
// Needs SANITY_API_TOKEN (write access), SANITY_STUDIO_PROJECT_ID (or
// NEXT_PUBLIC_SANITY_PROJECT_ID) and NEXT_PUBLIC_SANITY_DATASET.
// Safe to re-run (only touches descriptions that are still strings).
import { randomBytes } from "node:crypto";
import { createClient } from "@sanity/client";

const HELP = `Converts plain-text PPF patch descriptions in Sanity posts to rich text.

  node --env-file=.env.local scripts/migrate-ppf-descriptions.mjs [--apply]

  (no flag)  dry run: only prints which posts would change
  --apply    rewrites the descriptions, one transaction per post
  --help     show this message

Required env: SANITY_API_TOKEN, SANITY_STUDIO_PROJECT_ID (or
NEXT_PUBLIC_SANITY_PROJECT_ID), NEXT_PUBLIC_SANITY_DATASET.`;

const key = () => randomBytes(6).toString("hex");

// "line 1\nline 2" -> two "normal" blocks; blank lines are dropped.
function textToBlocks(text) {
  return text
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => ({
      _type: "block",
      _key: key(),
      style: "normal",
      markDefs: [],
      children: [{ _type: "span", _key: key(), text: line, marks: [] }]
    }));
}

async function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(HELP);
    return 0;
  }
  const apply = argv.includes("--apply");

  const projectId =
    process.env.SANITY_STUDIO_PROJECT_ID || process.env.NEXT_PUBLIC_SANITY_PROJECT_ID;
  const dataset = process.env.NEXT_PUBLIC_SANITY_DATASET;
  const token = process.env.SANITY_API_TOKEN;
  const missing = [
    !projectId && "SANITY_STUDIO_PROJECT_ID (or NEXT_PUBLIC_SANITY_PROJECT_ID)",
    !dataset && "NEXT_PUBLIC_SANITY_DATASET",
    !token && "SANITY_API_TOKEN"
  ].filter(Boolean);
  if (missing.length) {
    console.error(`Missing env: ${missing.join(", ")}\n\n${HELP}`);
    return 1;
  }

  const client = createClient({
    projectId,
    dataset,
    token,
    useCdn: false,
    apiVersion: "2023-01-01",
    perspective: "raw" // include drafts
  });

  // Few posts have patches, so fetch them all and check the type in JS.
  const query = `*[_type == "post" && defined(ppfPatcher.patches)]{
    _id, _rev, title,
    "patches": ppfPatcher.patches[]{ _key, description }
  }`;
  const stillPlain = doc => doc.patches?.some(patch => typeof patch.description === "string");
  const docs = (await client.fetch(query)).filter(stillPlain);

  console.log(`${docs.length} post(s) with plain-text PPF descriptions in ${projectId}/${dataset}.`);
  for (const doc of docs) {
    const count = doc.patches.filter(patch => typeof patch.description === "string").length;
    console.log(`  ${doc._id}  (${count} patch(es))  ${doc.title || ""}`);
  }
  if (!apply) {
    if (docs.length) console.log("Dry run — nothing written. Re-run with --apply to migrate.");
    return 0;
  }

  let migrated = 0;
  for (const doc of docs) {
    const tx = client.transaction();
    tx.patch(doc._id, p => {
      let patch = p.ifRevisionId(doc._rev);
      for (const item of doc.patches) {
        if (typeof item.description !== "string") continue;
        const path = `ppfPatcher.patches[_key=="${item._key}"].description`;
        const blocks = textToBlocks(item.description);
        patch = blocks.length ? patch.set({ [path]: blocks }) : patch.unset([path]);
      }
      return patch;
    });
    await tx.commit();
    migrated++;
  }

  const remaining = (await client.fetch(query)).filter(stillPlain).length;
  console.log(`Done. Migrated ${migrated} post(s); still with plain-text descriptions: ${remaining}.`);
  return remaining ? 1 : 0;
}

main(process.argv.slice(2)).then(
  code => {
    process.exitCode = code;
  },
  error => {
    console.error(`Migration failed: ${error.message}`);
    process.exitCode = 1;
  }
);
