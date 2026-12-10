// FRG1 stores Blender corner normals, positions in metres and a rigid joint/material id.
export function decodeForgeMeshes(buffer) {
  const view = new DataView(buffer);
  if (view.getUint32(0) !== 0x46524731) throw new Error("Invalid forge mesh");
  let offset = 4;
  function readMesh() {
    const count = view.getUint32(offset, true), indexCount = view.getUint32(offset + 4, true);
    offset += 8;
    const verts = new Float32Array(count * 9);
    for (let i = 0; i < count; i++, offset += 14) {
      for (let k = 0; k < 6; k++)
        verts[i*9+k] = view.getInt16(offset + k*2, true) / (k < 3 ? 8192 : 32767);
      verts[i*9+6] = view.getUint8(offset+13);
      verts[i*9+8] = view.getUint8(offset+12);
    }
    const indices = new Uint16Array(buffer, offset, indexCount);
    offset += indexCount * 2;
    return {verts, indices};
  }
  const smith = readMesh(), anvil = readMesh();
  if (offset !== buffer.byteLength) throw new Error("Unexpected forge mesh length");
  return {smith, anvil};
}
