// Minimal Three.js r128 SkeletonUtils.clone, vendored for offline use.
// Source: three.js examples/jsm/utils/SkeletonUtils.js (MIT).
// Gives each actor its own skeleton while geometry, materials and textures
// stay shared with the cached GLB template.
export function clone(source) {
  const sourceLookup = new Map();
  const cloneLookup = new Map();
  const target = source.clone();
  parallelTraverse(source, target, (sourceNode, clonedNode) => {
    sourceLookup.set(clonedNode, sourceNode);
    cloneLookup.set(sourceNode, clonedNode);
  });
  target.traverse((node) => {
    if (!node.isSkinnedMesh) return;
    const sourceMesh = sourceLookup.get(node);
    const sourceBones = sourceMesh.skeleton.bones;
    node.skeleton = sourceMesh.skeleton.clone();
    node.bindMatrix.copy(sourceMesh.bindMatrix);
    node.skeleton.bones = sourceBones.map((bone) => cloneLookup.get(bone));
    node.bind(node.skeleton, node.bindMatrix);
  });
  return target;
}

function parallelTraverse(a, b, callback) {
  callback(a, b);
  for (let i = 0; i < a.children.length; i++) {
    parallelTraverse(a.children[i], b.children[i], callback);
  }
}
