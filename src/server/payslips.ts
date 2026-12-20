import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { unzipSync } from "fflate";
import { extractText, getDocumentProxy } from "unpdf";
import { parsePayslip, type Payslip } from "../core/payslips.ts";
import type { Store } from "./store.ts";

async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdf = await getDocumentProxy(bytes);
  const { text } = await extractText(pdf, { mergePages: true });
  return text;
}

/** Reads payslips from a PDF or from a zip of PDFs. Files that are not payslips are skipped. */
export async function readPayslips(
  name: string,
  bytes: Uint8Array,
  owner = "me",
): Promise<{ found: Payslip[]; skipped: string[] }> {
  const files: [string, Uint8Array][] = /\.zip$/i.test(name)
    ? Object.entries(unzipSync(bytes)).filter(
        ([entry]) => /\.pdf$/i.test(entry) && !entry.startsWith("__MACOSX"),
      )
    : [[name, bytes]];
  const found: Payslip[] = [];
  const skipped: string[] = [];
  for (const [entry, data] of files) {
    try {
      const slip = parsePayslip(await pdfText(data), owner);
      if (slip) found.push(slip);
      else skipped.push(entry);
    } catch {
      skipped.push(entry);
    }
  }
  return { found, skipped };
}

/**
 * Imports payslips dropped into a folder, like `deel/`. Each file is read once; a file that
 * changes is read again. Files in a subfolder named after a person belong to that person.
 */
export async function importPayslipFolder(store: Store, dir: string): Promise<number> {
  if (!existsSync(dir)) return 0;
  const settings = await store.settings();
  const ownerOf = (folder: string) => {
    const key = folder.toLowerCase();
    return (
      settings.people.find((person) => person.id === key || person.name.toLowerCase() === key)
        ?.id ?? settings.me
    );
  };
  const seen = (await store.getMeta<string[]>("payslipFiles")) ?? [];
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(
    (entry) => entry.isFile() && /\.(zip|pdf)$/i.test(entry.name),
  );
  let added = 0;
  const known = new Set(seen);
  for (const entry of files) {
    const path = join(entry.parentPath, entry.name);
    const bytes = new Uint8Array(readFileSync(path));
    const hash = Bun.hash(bytes).toString(36);
    if (known.has(hash)) continue;
    const folder = relative(dir, entry.parentPath).split(/[\\/]/)[0] ?? "";
    const { found } = await readPayslips(entry.name, bytes, folder ? ownerOf(folder) : settings.me);
    await store.savePayslips(found);
    added += found.length;
    known.add(hash);
  }
  if (known.size !== seen.length) {
    await store.setMeta("payslipFiles", [...known]);
    store.changed();
  }
  return added;
}
