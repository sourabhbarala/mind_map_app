// Turns a picked image file into a small JPEG data URL, so it can live inside the map file
// (and sync to GitHub) without making maps huge.

import type { IdeaImage } from "./model.js";

const MAX_SIDE = 640;

export async function fileToIdeaImage(file: File): Promise<IdeaImage> {
  if (!file.type.startsWith("image/")) throw new Error("That file isn't an image.");
  const source = await loadImage(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(source.width, source.height));
  const w = Math.max(1, Math.round(source.width * scale));
  const h = Math.max(1, Math.round(source.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff"; // JPEG has no transparency
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(source.image, 0, 0, w, h);
  source.close();
  return { src: canvas.toDataURL("image/jpeg", 0.82), w, h };
}

interface Loaded {
  image: CanvasImageSource;
  width: number;
  height: number;
  close(): void;
}

async function loadImage(file: File): Promise<Loaded> {
  if (typeof createImageBitmap === "function") {
    try {
      // Applies the photo's rotation (EXIF), so phone pictures aren't sideways.
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { image: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      /* fall back below */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { image: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error("That image couldn't be read.");
  }
}
