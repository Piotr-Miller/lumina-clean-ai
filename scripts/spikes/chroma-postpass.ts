/**
 * The app's chroma post-pass on a raw RGBA buffer (change `maxim-denoise-spike`, second blind gate).
 *
 *   npx tsx scripts/spikes/chroma-postpass.ts <in.rgba> <out.rgba> <width> <height>
 *
 * Runs `denoiseChroma` with its default parameters and forces alpha opaque, as
 * `processCloudResultBlob` in `src/lib/services/cloud-result-postprocess.client.ts` does on a fetched
 * Bread result. The browser's final JPEG re-encode is left out. No network.
 */
import { readFileSync, writeFileSync } from "node:fs";

import { denoiseChroma } from "../../src/lib/engines/chroma-denoise";

function main(): void {
  const [inPath, outPath, w, h] = process.argv.slice(2);
  if (!inPath || !outPath || !w || !h) {
    console.error("usage: chroma-postpass.ts <in.rgba> <out.rgba> <width> <height>");
    process.exit(2);
  }
  const width = Number(w);
  const height = Number(h);
  const data = new Uint8ClampedArray(readFileSync(inPath));
  if (data.length !== width * height * 4) {
    console.error(`chroma-postpass: ${String(data.length)} bytes is not ${w}x${h} RGBA`);
    process.exit(2);
  }
  denoiseChroma(data, width, height);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  writeFileSync(outPath, data);
}

main();
