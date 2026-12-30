window.registerCraftEditor({
  id: "solidcraft",
  title: "SolidCraft",
  types: [".solidcraft", ".step", ".stp", ".iges", ".igs", ".stl", ".3mf", ".obj", ".gltf", ".glb", ".dxf"],
  icon: "apps/solidcraft/icon.svg",
  probeRuntime: true,
  // The host transports a single file. Do not silently strand sidecars on this device.
  checkPortableFile(name, bytes) {
    if (!/\.(obj|gltf|glb|dxf)$/i.test(name)) return;
    const decoder = new TextDecoder();
    if (/\.dxf$/i.test(name)) {
      const text = decoder.decode(bytes);
      if (text.startsWith("AutoCAD Binary DXF")) {
        throw new Error("Use an ASCII DXF so linked files can be checked before transfer.");
      }
      // Read group-code/value pairs rather than matching paths in comments or labels.
      const pair = /([^\r\n]*)\r?\n([^\r\n]*)(?:\r?\n|$)/g;
      let entity = "", entry;
      while ((entry = pair.exec(text))) {
        const code = entry[1].trim(), value = entry[2].trim();
        if (code === "0") entity = value.toUpperCase();
        if (value && ((entity === "BLOCK" && code === "1") ||
            (code === "1" && ["IMAGEDEF", "PDFDEFINITION", "DWFDEFINITION", "DGNDEFINITION"].includes(entity)))) {
          throw new Error("This DXF links an external drawing, image or underlay. Bind or remove it before transfer.");
        }
      }
      return;
    }
    if (/\.obj$/i.test(name)) {
      if (/^\s*mtllib\s+\S/im.test(decoder.decode(bytes))) {
        throw new Error("This OBJ needs a separate material library. Export a self-contained GLB first.");
      }
      return;
    }
    let json = bytes;
    if (/\.glb$/i.test(name)) {
      const header = new DataView(bytes);
      if (bytes.byteLength < 20 || header.getUint32(0, true) !== 0x46546c67 ||
          header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== bytes.byteLength || header.getUint32(16, true) !== 0x4e4f534a ||
          header.getUint32(12, true) > bytes.byteLength - 20) {
        throw new Error("Expected a GLB 2.0 model with a JSON header.");
      }
      json = new Uint8Array(bytes, 20, header.getUint32(12, true));
    }
    const model = JSON.parse(decoder.decode(json));
    for (const entries of [model.buffers || [], model.images || []]) {
      if (entries.some(entry => entry.uri != null && !/^data:/i.test(entry.uri))) {
        throw new Error("This model links external buffers or textures. Embed them before transferring the file.");
      }
    }
  }
});
