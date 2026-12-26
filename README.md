```markdown
# 🌍 TerraGen 3D

A procedural 3D multi-biome terrain generator and landscape editor for the web and Windows desktop. Built with **React + TypeScript + Vite + Three.js**, and packaged as a lightweight native desktop app using **Tauri v2**.

---

## ✨ Features

### 🗺️ Expandable Zone Map (up to 8×8)
* Flexible grid from **1×1 to 8×8** (up to 64 active chunks) with a **Mix Biomes** toggle for randomized layouts.
* **8 distinct biomes** with dedicated assets, rock types, and water features:
  * 🌲 **Sylvan** — mossy clearings, pines, oaks, and mud puddles
  * ❄️ **Winter** — snowy tundra and cracked ice pools
  * 🍂 **Autumn** — autumn woods
  * 🏜️ **Desert** — wind-sculpted dunes, cacti, and quicksand
  * 🪨 **Canyon** — sedimentary strata and canyon walls
  * 🌋 **Volcanic** — basalt columns and glowing magma pools
  * 🪷 **Swamp** — murky bog pools, lilypads, and lotus blossoms
  * 🌸 **Sakura** — cherry blossom groves

### 🖌️ Draw & Sculpt Tools
* Direct 3D terrain editing with interactive brushes:
  * 🎨 **Draw Biome** — paint biomes directly onto the map
  * 🛤️ **Draw Path** — sketch custom trails
  * 🌊 **Draw River** — carve rivers manually (plus auto-river generation and width controls)
  * 💧 **Water / Ice / Mud** — paint custom liquid and surface patches
  * 🪨 **Ponds, Trees & Stones** — manually place environment props
  * ⛰️ **Sculpt Landscape** — raise and shape terrain elevation

### 🏔️ Terrain, Pools & Foliage
* Tune settings globally or per individual chunk (**Pick 3D** / **Multi**): terrain relief, ground detail, path count and width, pool coverage and depth, crater radius, and pool placement.
* Detailed tree generation: pine/broadleaf ratio, tree height, canopy spread, trunk thickness, foliage fullness, density, and spacing.

### 🌅 Lighting & Atmosphere
* Lighting presets: **Golden Hour** ☀️, **Misty Morn** 🌫️, and **Dusk** 🌙.
* Toggles for **Fog**, **Pollen**, wind strength, and preview graphics quality (**Low / Medium / High**).
* Camera presets: **Overview**, **Clearing**, **Canopy**, and **Zone**.

### 💾 Save, Texture Synth & 3D Export
* Save world snapshots, plus full project backup and import via **`.JSON`**.
* Built-in **Synth** tool for generating and tiling custom ground textures.
* Export 3D assets grouped by biome (including 6 stone types, trees, rivers, and ice/mud surfaces):
  * 📦 **`.GLB`**
  * 📦 **`.FBX`**
  * 🖼️ **`Textures .ZIP`**

### ⚙️ Customizable UI
* **Dark** 🌙 and **Light** ☀️ themes.
* Flexible dock positioning (**Left / Bottom / Right**) and a compact **Icons Only** tab mode.

---

## 🚀 Usage & Builds

### 🌐 Web Version
Automatically built and deployed to **GitHub Pages** via GitHub Actions.

### 💻 Windows (.exe)
A portable **Tauri v2** build (no installer required) is generated automatically under **Actions → Build Windows EXE (Tauri) → Artifacts**.

### 🛠️ Local Development
```bash
git clone [https://github.com/fauyds/TerraGen.git](https://github.com/fauyds/TerraGen.git)
cd TerraGen
npm install --legacy-peer-deps
npm run dev

```

```

```
