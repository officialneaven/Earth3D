// Inspect GLB files before they enter the release. Run from the repo root:
//   node tools/inspect-models.mjs <file.glb> [more.glb ...]
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';

function readGlb(file) {
  const raw = readFileSync(file);
  if (raw.length < 20 || raw.toString('ascii', 0, 4) !== 'glTF') {
    const head = raw.subarray(0, 80).toString('utf8');
    if (head.startsWith('version https://git-lfs.github.com/')) throw new Error('Git LFS pointer, not a GLB');
    if (/^\s*</.test(head)) throw new Error('HTML document, not a GLB');
    throw new Error('Missing glTF signature');
  }
  const version = raw.readUInt32LE(4);
  if (version !== 2) throw new Error(`Unsupported glTF version ${version}`);
  const total = raw.readUInt32LE(8);
  if (total !== raw.length) throw new Error(`Header length ${total} != file size ${raw.length}`);
  let offset = 12, json = null, bin = null, chunks = [];
  while (offset + 8 <= total) {
    const length = raw.readUInt32LE(offset);
    const type = raw.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + length > total) throw new Error('Chunk extends past file end');
    chunks.push(type === 0x4e4f534a ? 'JSON' : type === 0x004e4942 ? 'BIN' : '0x' + type.toString(16));
    if (type === 0x4e4f534a) json = JSON.parse(raw.toString('utf8', start, start + length));
    if (type === 0x004e4942) bin = raw.subarray(start, start + length);
    offset = start + length;
  }
  if (!json) throw new Error('No JSON chunk');
  if (json.buffers?.length !== 1 || json.buffers[0].uri) throw new Error('Expected one embedded binary buffer');
  if (!bin || bin.length < json.buffers[0].byteLength) throw new Error('BIN chunk is missing or short');
  return { raw, json, bin, chunks, size: raw.length };
}

function pngSize(buffer) {
  if (buffer.length < 24 || buffer.toString('ascii', 1, 4) !== 'PNG') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function triangleCount(json, primitive) {
  const mode = primitive.mode ?? 4;
  if (mode !== 4) return 0;
  const accessor = primitive.indices != null ? json.accessors[primitive.indices] : primitive.attributes.POSITION != null ? json.accessors[primitive.attributes.POSITION] : null;
  return accessor ? Math.floor(accessor.count / 3) : 0;
}

for (const file of process.argv.slice(2)) {
  const info = { file: basename(file), bytes: statSync(file).size };
  try {
    const { json, bin, chunks } = readGlb(file);
    info.chunks = chunks;
    info.generator = json.asset?.generator || '';
    info.extensionsUsed = json.extensionsUsed || [];
    info.extensionsRequired = json.extensionsRequired || [];
    const extensionApis = {
      KHR_draco_mesh_compression: 'draco decoder',
      KHR_texture_basisu: 'KTX2/Basis decoder',
      EXT_texture_webp: 'WebP decoder',
      EXT_meshopt_compression: 'meshopt decoder',
      KHR_mesh_quantization: 'quantized attributes',
    };
    const needed = [...info.extensionsUsed, ...info.extensionsRequired].map((name) => extensionApis[name] || name);
    info.decoders = [...new Set(needed)];

    info.nodes = (json.nodes || []).map((node, index) => ({
      index,
      name: node.name || '',
      mesh: node.mesh,
      skin: node.skin,
      children: node.children?.length || 0,
      translation: node.translation,
      scale: node.scale,
    }));
    info.scenes = (json.scenes || []).map((scene) => ({ name: scene.name || '', nodes: scene.nodes || [] }));
    info.meshes = (json.meshes || []).map((mesh) => {
      const primitives = (mesh.primitives || []).map((p) => ({
        mode: p.mode ?? 4,
        triangles: triangleCount(json, p),
        attributes: Object.fromEntries(Object.entries(p.attributes || {}).map(([key, i]) => [key, json.accessors[i]?.count])),
        material: p.material,
        positionMin: p.attributes.POSITION != null ? json.accessors[p.attributes.POSITION]?.min : undefined,
        positionMax: p.attributes.POSITION != null ? json.accessors[p.attributes.POSITION]?.max : undefined,
      }));
      return {
        name: mesh.name || '',
        primitives,
        triangles: primitives.reduce((sum, p) => sum + p.triangles, 0),
      };
    });
    info.materials = (json.materials || []).map((material) => ({
      name: material.name || '',
      doubleSided: !!material.doubleSided,
      alphaMode: material.alphaMode || 'OPAQUE',
      baseColorTexture: material.pbrMetallicRoughness?.baseColorTexture?.index,
      metallicRoughnessTexture: material.pbrMetallicRoughness?.metallicRoughnessTexture?.index,
      normalTexture: material.normalTexture?.index,
    }));
    info.textures = (json.textures || []).map((texture, index) => ({
      index,
      source: texture.source,
      sampler: texture.sampler,
      extensions: texture.extensions ? Object.keys(texture.extensions) : [],
    }));
    info.images = (json.images || []).map((image, index) => {
      if (image.uri) return { index, uri: image.uri, external: !image.uri.startsWith('data:') };
      const view = json.bufferViews?.[image.bufferView];
      const bytes = view ? bin.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength) : null;
      const size = bytes ? pngSize(bytes) : null;
      return {
        index,
        name: image.name || '',
        mimeType: image.mimeType || '',
        bytes: bytes?.length ?? 0,
        width: size?.width,
        height: size?.height,
        decodedMiB: size ? +((size.width * size.height * 4) / 1048576).toFixed(1) : undefined,
      };
    });
    info.skins = (json.skins || []).map((skin, index) => ({
      index,
      name: skin.name || '',
      joints: skin.joints?.length || 0,
      inverseBindMatrices: skin.inverseBindMatrices,
    }));
    info.animations = (json.animations || []).map((animation) => {
      let duration = 0;
      for (const sampler of animation.samplers || []) {
        const input = json.accessors?.[sampler.input];
        if (input?.max?.[0]) duration = Math.max(duration, input.max[0]);
      }
      return {
        name: animation.name || '',
        duration: +duration.toFixed(3),
        channels: animation.channels?.length || 0,
        samplers: animation.samplers?.length || 0,
      };
    });
    info.accessors = json.accessors?.length || 0;
    info.totalTriangles = info.meshes.reduce((sum, mesh) => sum + mesh.triangles, 0);
    info.meshesByName = Object.fromEntries(info.meshes.filter((m) => m.name).map((m) => [m.name, m.triangles]));
    info.errors = [];
    for (const [index, image] of info.images.entries()) if (image.external) info.errors.push(`image ${index} uses external URI`);
    for (const [index, image] of info.images.entries()) if (image.uri) info.errors.push(`image ${index} uses a data URI; keep textures embedded in BIN`);
    for (const [index, node] of (json.nodes || []).entries()) {
      if (node.mesh != null && !json.meshes?.[node.mesh]) info.errors.push(`node ${index} points to missing mesh`);
      if (node.skin != null && !json.skins?.[node.skin]) info.errors.push(`node ${index} points to missing skin`);
    }
    for (const [index, mesh] of info.meshes.entries()) {
      for (const p of mesh.primitives) {
        if (!p.attributes.POSITION) info.errors.push(`mesh ${index} primitive has no POSITION`);
        if (!p.triangles) info.errors.push(`mesh ${index} primitive is not triangles`);
      }
    }
  } catch (error) {
    info.error = error.message;
  }
  console.log(JSON.stringify(info, null, 2));
  if (info.error) process.exitCode = 1;
}
