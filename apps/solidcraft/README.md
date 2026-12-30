# SolidCraft for PortfoliOS

The launcher is installed but the editor runtime is absent as of 2026-12-30. These capabilities require a compatible runtime. Do not rely on this adapter to save CAD projects until a native save and reopen test passes.

SolidCraft is an open-source, parametric 3D CAD (Computer-Aided Design) application built entirely in pure Rust, designed for high-performance desktop and WebAssembly (WebGL2/WebGPU) in-browser execution.

- **Upstream Website:** [solidcraft.io](https://solidcraft.io/)
- **Upstream Repository:** [github.com/tangency-labs/solidcraft](https://github.com/tangency-labs/solidcraft)
- **PortfoliOS App ID:** `solidcraft`
- **Category:** Productivity / 3D CAD & Modeling

## Planned engine features

- **Parametric Feature Timeline:** Full history tree supporting 2D sketches with geometric constraints, dimensional expressions, and 3D operations (extrude, revolve, loft, sweep, fillet, chamfer, shell, linear/circular patterns). Changing any dimension automatically triggers a dynamic model rebuild.
- **Pure Rust Engine:** Compiled to WebAssembly for client-side execution in PortfoliOS without requiring external server compute.
- **Model Context Protocol (MCP) Server:** Native agent integration allowing local AI agents (including PortfoliOS Local AI and CLI) to programmatically query geometry, build sketches, modify feature dimensions, and export models.
- **Interoperability & Formats:**
  - Native models: `.solidcraft`
  - CAD interchange: STEP (`.step`, `.stp`), IGES (`.iges`, `.igs`)
  - 3D manufacturing & mesh: 3MF (`.3mf`), STL (`.stl`), OBJ (`.obj`), glTF/GLB (`.gltf`, `.glb`), DXF (`.dxf`)

## Intended PortfoliOS integration

1. **File Explorer (`apps/files`):**
   - Direct double-click launch for all CAD and 3D geometry files (`.solidcraft`, `.step`, `.stp`, `.iges`, `.igs`, `.stl`, `.3mf`, `.obj`, `.gltf`, `.glb`, `.dxf`).
   - Context menu "Open with SolidCraft" with custom 3D cube iconography.
2. **SystemFS & SecurityKernel:**
   - Sandboxed iframe execution with strict postMessage protocol.
   - Saves automatically target `/documents/SolidCraft/` with conflict prevention.
   - All imported and exported files pass through `SecurityKernel` scan verification.
3. **App Store & Desktop Shell:**
   - Cataloged under Productivity in `window.storeApps` and `window.desktopApps`.
   - Desktop and Start Menu launcher support with responsive window geometry.
   - Clean lifecycle management: unsaved change verification on close (`beforeClose`), abort controllers, and background memory cleanup.

## Runtime integration checkpoint, 2026-12-30

The [upstream v0.78.0 release](https://github.com/tangency-labs/solidcraft/releases/tag/v0.78.0) lists a browser build, `solidcraft-web-0.78.0.zip` (132,058,448 bytes). Its [release metadata](https://api.github.com/repos/tangency-labs/solidcraft/releases/tags/v0.78.0) lists SHA-256 `9c2a8c1eb42c49932fe9fa2313230494e6b29f265a5b2d32e5f5fa811887b74e`. Only the published metadata was checked. The archive has not been imported or independently hashed.

The [web entry point](https://github.com/tangency-labs/solidcraft/blob/318a4414547e57c9b0b740f4b11eef6e08ffc9c9/apps/solidcraft-web/index.html) references a compute worker and an offline cache. A PortfoliOS import needs an asset manifest, license and [branding review](https://github.com/tangency-labs/solidcraft/blob/318a4414547e57c9b0b740f4b11eef6e08ffc9c9/LICENSE-BRAND), and a sandbox-compatible host implementing the shared Craft message protocol. Verify that the actual model, including edits, reaches SystemFS and reopens in a fresh private context. Do not enable the runtime from an HTTP success check alone.

The single-file adapter rejects common external glTF/GLB and OBJ dependencies and checks ASCII DXF block references, raster images and underlays. Convert binary DXF to ASCII before attempting transfer. These checks cannot establish complete assembly fidelity. Run `node scripts/check-solidcraft-browser.js` for host fixtures.
