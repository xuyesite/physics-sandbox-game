// BELLFORGE — main.ts
// Hand-in program for the make.fun physics-sandbox bounty.
// Copies game/ and screenshots/ from this repository into the scorer's
// output directory and writes /output/dossier.json via the kit's
// buildDossier (vendor/makefun-game.ts, unchanged).
//
// Contract:
//   - input: only files next to this script (its own repository tree);
//     never reads /input, the kit directory, or absolute dev-machine paths.
//   - output: only MAKEFUN_OUTPUT_DIR, else /output.
//   - Node 22 standard library only; no network, no build step.
//   - deterministic: the same tree writes the same dossier bytes.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const REPO_ROOT = dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';

function fail(message: string): never {
  throw new Error('main.ts: ' + message);
}

function copyTree(srcDir: string, destDir: string): number {
  if (!existsSync(srcDir) || !statSync(srcDir).isDirectory()) {
    fail('missing directory: ' + srcDir);
  }
  mkdirSync(destDir, { recursive: true });
  let files = 0;
  for (const name of readdirSync(srcDir)) {
    const src = join(srcDir, name);
    const dest = join(destDir, name);
    const st = statSync(src);
    if (!st.isFile() && !st.isDirectory()) {
      fail('refusing non-regular entry: ' + src);
    }
    if (st.isDirectory()) {
      files += copyTree(src, dest);
    } else {
      cpSync(src, dest);
      // A short write must never pass silently: the copy has to be
      // byte-for-byte, or the hand-in is corrupt.
      if (statSync(dest).size !== st.size) {
        fail('short copy: ' + src + ' -> ' + dest);
      }
      files += 1;
    }
  }
  return files;
}

function main(): void {
  const gameSrc = join(REPO_ROOT, 'game');
  const shotsSrc = join(REPO_ROOT, 'screenshots');
  if (!existsSync(join(gameSrc, 'index.html'))) {
    fail('game/index.html is missing from the repository');
  }
  mkdirSync(OUTPUT_DIR, { recursive: true });
  // Start clean so a stale file from an earlier run can never leak in.
  for (const name of readdirSync(OUTPUT_DIR)) {
    rmSync(join(OUTPUT_DIR, name), { recursive: true, force: true });
  }
  const gameFiles = copyTree(gameSrc, join(OUTPUT_DIR, 'game'));
  const shotFiles = copyTree(shotsSrc, join(OUTPUT_DIR, 'screenshots'));
  if (gameFiles < 1) fail('game/ copied zero files');
  if (shotFiles < 3 || shotFiles > 4) {
    fail('screenshots/ must hold 3 or 4 images, found ' + shotFiles);
  }
  // Screenshots must be real PNG or JPEG renders, not a stray file with
  // an image name: check the magic bytes before the dossier is built.
  for (const name of readdirSync(join(OUTPUT_DIR, 'screenshots'))) {
    const head = readFileSync(join(OUTPUT_DIR, 'screenshots', name)).subarray(0, 8);
    const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    const isJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    if (!isPng && !isJpeg) fail('screenshot is not PNG/JPEG: ' + name);
  }
  const dossier = buildDossier(OUTPUT_DIR, {
    text_max_bytes: 163840,
    screenshots: { max: 4, max_bytes: 262144 },
    game_max_files: 993,
    game_max_bytes: 50331648,
  });
  writeFileSync(join(OUTPUT_DIR, 'dossier.json'), dossier);
  console.log(
    'main.ts: copied ' + gameFiles + ' game files and ' + shotFiles +
    ' screenshots to ' + OUTPUT_DIR + '; dossier.json written (' +
    dossier.length + ' bytes)'
  );
}

main();
