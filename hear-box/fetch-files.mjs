// Fetches what the hearing box (server/hear-box.ts) hears with into a folder: the speech engine, the pause detector,
// their licence, and one model file for each name given.
//
//   node hear-box/fetch-files.mjs <folder> [model file name ...]     (without names: en-ru-uk bn)
//
// Everything comes from one pinned commit of github.com/dkaraush/tinyasr, and a file is kept only when its checksum is
// the one that commit has for it (git's own checksum of the file, as `git hash-object` prints it). A file that is
// already in the folder with the right checksum is not fetched again, so adding a language later fetches one file.
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const COMMIT = "caecfc07cc1ebc5cc13337642ae7641c56455a6d";

/** What the box needs whatever its languages: the name here, the path in the repository, the checksum. */
const ALWAYS = [
  ["tinyasr.wasm", "web/tinyasr.wasm", "6c9551ff018670cd817e98622a7c37583d1b3834"],
  ["silero_vad.onnx.gz", "models/silero_vad.onnx.gz", "a7c248644718ed29544de783889463a292995045"],
  ["LICENSE", "LICENSE", "d645695673349e3947e8e5ae42332d0ac3164cd7"],
];

/**
 * The model files for the languages DeepRead has, with their checksums. Which languages each one hears is in
 * server/hear-box.ts (MODEL_FILES): en-ru-uk English, bn Bangla, hi-mr-ur Hindi and Urdu, ar Arabic,
 * en-es-it-pt Spanish, fr-de French, id-ms Indonesian, tr-az Turkish.
 */
const MODELS = {
  "en-ru-uk": "b3c9fc7d8f0270eaeae847dfb85d43e81450308f",
  bn: "ee34ebaeaf5d2688142e9a1fb9daab21744f19a0",
  "hi-mr-ur": "27176a4e7ca0cb5f1b4fe709a5c60c257c372aeb",
  ar: "e5b5af55e1ffcb6a8810ac80c3f84070c519e02d",
  "en-es-it-pt": "fa7fd4dd5521159511303a93b307cef17dfbd7b7",
  "fr-de": "12ade73014b8d33d2b7b12fa23b8e8fd5e9180e0",
  "id-ms": "e62b09365ba24bfeb475a8704dd6c37104669bf6",
  "tr-az": "1aaa2c366bd33dc6d269f126d5704a2b4aecc2c7",
};

const checksum = (data) => createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex");

/** Puts one file in the folder, unless the right one is there already. Says what it did. */
async function fetchInto(folder, name, path, wanted) {
  const file = join(folder, name);
  const had = await readFile(file).catch(() => null);
  if (had && checksum(had) === wanted) return `${name}: already here`;
  const response = await fetch(`https://raw.githubusercontent.com/dkaraush/tinyasr/${COMMIT}/${path}`);
  if (!response.ok) throw new Error(`${name} could not be fetched: the answer was ${response.status}.`);
  const data = Buffer.from(await response.arrayBuffer());
  const got = checksum(data);
  if (got !== wanted) throw new Error(`${name} is not the file of commit ${COMMIT}: its checksum is ${got}, not ${wanted}. It was not kept.`);
  // Under another name until it is whole, so a fetch that is cut off leaves nothing the box would load.
  await writeFile(`${file}.part`, data);
  await rename(`${file}.part`, file);
  return `${name}: fetched, ${(data.length / 1048576).toFixed(1)} MB`;
}

const [folder, ...asked] = process.argv.slice(2);
const names = asked.length > 0 ? asked : ["en-ru-uk", "bn"];
try {
  if (!folder) throw new Error("Say which folder to fetch into: node hear-box/fetch-files.mjs <folder> [model file name ...]");
  const unknown = names.filter((name) => !Object.hasOwn(MODELS, name));
  if (unknown.length > 0) throw new Error(`No model file is called ${unknown.join(" or ")}. There are: ${Object.keys(MODELS).join(", ")}.`);
  await mkdir(folder, { recursive: true });
  const wanted = [...ALWAYS, ...names.map((name) => [`${name}.tzf.gz`, `models/${name}.tzf.gz`, MODELS[name]])];
  for (const [name, path, sum] of wanted) console.log(await fetchInto(folder, name, path, sum));
} catch (error) {
  if (folder) for (const name of [...ALWAYS.map(([file]) => file), ...names.map((file) => `${file}.tzf.gz`)]) await rm(join(folder, `${name}.part`), { force: true });
  console.error(`The hearing box's files are not complete. ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
