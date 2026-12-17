// Optimize a source GLB for the offline app. Run from the repo root:
//   node tools/prepare-models.mjs <source.glb> <output.glb> [--color 512] [--orm 512]
// Keeps meshes, skin, clips and material extensions. Resizes embedded PNG
// textures and rebuilds the BIN chunk with 4-byte aligned bufferViews.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, basename, resolve } from 'node:path';
import sharp from 'sharp';

const args = process.argv.slice(2);
if (args.length < 2) {
  console.error('Usage: node tools/prepare-models.mjs <source.glb> <output.glb> [--color 512] [--orm 512]');
  process.exit(2);
}
const [sourceArg, outputArg] = args;
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? Number(args[index + 1]) : fallback;
};
const colorSize = option('--color', 512);
const ormSize = option('--orm', 512);
if (!Number.isInteger(colorSize) || colorSize < 64 || colorSize > 2048) throw new Error('Invalid --color size');
if (!Number.isInteger(ormSize) || ormSize < 64 || ormSize > 2048) throw new Error('Invalid --orm size');

const source = readFileSync(sourceArg);
const sourceHash = createHash('sha256').update(source).digest('hex');
function parseGlb(raw) {
  if (raw.length < 20 || raw.toString('ascii', 0, 4) !== 'glTF') throw new Error('Not a GLB file');
  if (raw.readUInt32LE(4) !== 2) throw new Error('Unsupported GLB version');
  const total = raw.readUInt32LE(8);
  if (total !== raw.length) throw new Error('GLB length mismatch');
  let offset = 12, json = null, bin = null;
  while (offset + 8 <= total) {
    const length = raw.readUInt32LE(offset);
    const type = raw.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (type === 0x4e4f534a) json = JSON.parse(raw.toString('utf8', start, start + length));
    if (type === 0x004e4942) bin = raw.subarray(start, start + length);
    offset = start + length;
  }
  if (!json || !bin) throw new Error('GLB must contain JSON and BIN chunks');
  if (json.buffers?.length !== 1 || json.buffers[0].uri) throw new Error('Expected one embedded buffer');
  if (json.images?.some((image) => image.uri || image.bufferView == null)) throw new Error('All images must be embedded bufferViews');
  if (json.extensionsRequired?.length) throw new Error('Required extensions need review: ' + json.extensionsRequired.join(', '));
  return { json, bin };
}
const { json, bin } = parseGlb(source);

// r128 GLTFLoader ignores KHR_materials_specular and warns on every load.
// The small specular factor is not visible on the globe, so drop it cleanly.
const removedExtensions = [];
if (json.materials?.some((material) => material.extensions?.KHR_materials_specular)) {
  for (const material of json.materials) delete material.extensions?.KHR_materials_specular;
  removedExtensions.push('KHR_materials_specular');
}
json.extensionsUsed = (json.extensionsUsed || []).filter((name) => !removedExtensions.includes(name));
if (!json.extensionsUsed.length) delete json.extensionsUsed;

const imageReports = [];
const replacements = new Map();
for (const [index, image] of (json.images || []).entries()) {
  const view = json.bufferViews[image.bufferView];
  const before = bin.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength);
  if (before.length < 24 || before.toString('ascii', 1, 4) !== 'PNG') {
    throw new Error(`Image ${index} is not a PNG bufferView`);
  }
  if (!image.mimeType) image.mimeType = 'image/png';
  const beforeMeta = await sharp(before).metadata();
  const isOrm = /orm|rough|metal/i.test(image.name || '');
  const limit = isOrm ? ormSize : colorSize;
  const after = await sharp(before)
    .resize({ width: limit, height: limit, fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();
  const afterMeta = await sharp(after).metadata();
  replacements.set(image.bufferView, after);
  imageReports.push({
    image: image.name || String(index),
    before: { width: beforeMeta.width, height: beforeMeta.height, bytes: before.length },
    after: { width: afterMeta.width, height: afterMeta.height, bytes: after.length },
  });
}

// Rebuild the single BIN buffer, keeping every non-image bufferView byte-for-byte.
const chunks = [];
let offset = 0;
for (const view of json.bufferViews) {
  const before = bin.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength);
  const data = replacements.get(json.bufferViews.indexOf(view)) || before;
  const padding = (4 - (offset % 4)) % 4;
  if (padding) { chunks.push(Buffer.alloc(padding)); offset += padding; }
  view.byteOffset = offset;
  view.byteLength = data.length;
  chunks.push(data);
  offset += data.length;
}
const binLength = offset;
const binPadding = (4 - (binLength % 4)) % 4;
if (binPadding) { chunks.push(Buffer.alloc(binPadding)); offset += binPadding; }
const newBin = Buffer.concat(chunks);
json.buffers = [{ byteLength: binLength }];
json.asset = {
  ...(json.asset || {}),
  version: '2.0',
  generator: `${json.asset?.generator || 'glTF'} + Earth3D tools/prepare-models.mjs`,
  extras: {
    ...(json.asset?.extras || {}),
    sourceFile: basename(sourceArg),
    sourceSha256: sourceHash,
    colorMax: colorSize,
    ormMax: ormSize,
  },
};

const jsonBytes = Buffer.from(JSON.stringify(json));
const jsonPadding = (4 - (jsonBytes.length % 4)) % 4;
const paddedJson = Buffer.concat([jsonBytes, Buffer.alloc(jsonPadding, 32)]);
const header = Buffer.alloc(20);
header.write('glTF', 0, 'ascii');
header.writeUInt32LE(2, 4);
header.writeUInt32LE(28 + paddedJson.length + newBin.length, 8);
header.writeUInt32LE(paddedJson.length, 12);
header.write('JSON', 16, 'ascii');
const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(newBin.length, 0);
binHeader.write('BIN', 4, 'ascii');
const output = Buffer.concat([header, paddedJson, binHeader, newBin]);
mkdirSync(dirname(resolve(outputArg)), { recursive: true });
writeFileSync(outputArg, output);

const result = {
  source: basename(sourceArg),
  output: basename(outputArg),
  sourceBytes: source.length,
  sourceSha256: sourceHash,
  outputBytes: output.length,
  outputSha256: createHash('sha256').update(output).digest('hex'),
  savedBytes: source.length - output.length,
  removedExtensions,
  images: imageReports,
};
console.log(JSON.stringify(result, null, 2));
