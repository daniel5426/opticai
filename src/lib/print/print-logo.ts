/** The store's logo as printouts carry it: read from its address, embedded in the document, and sized in millimetres. */

export interface PrintLogo {
  /** A PNG data address, so a document never waits for the network while it prints. */
  src: string;
  /** Printed size in millimetres, in the image's own proportions. */
  width: number;
  height: number;
}

/** The largest a logo prints: a wide one fills the width, a square or tall one the height. */
const MAX_MM = { width: 48, height: 18 };
const PX_PER_MM = 400 / 25.4;
/** Electron opens a document as one address of up to 2MB, and an order group repeats the logo on each page. */
const MAX_EMBEDDED_CHARS = 200_000;
const LOAD_TIMEOUT_MS = 5000;

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_STORED_PX = 1200;

/** Fits an image into the largest printed size, keeping its proportions. */
export function logoSizeMm(width: number, height: number) {
  const scale = Math.min(MAX_MM.width / width, MAX_MM.height / height);
  return { width: Math.round(width * scale * 10) / 10, height: Math.round(height * scale * 10) / 10 };
}

async function decodeImage(blob: Blob): Promise<HTMLImageElement> {
  const address = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = address;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("Image has no size");
    return image;
  } finally {
    URL.revokeObjectURL(address);
  }
}

function draw(source: CanvasImageSource, width: number, height: number, crop?: { x: number; y: number; width: number; height: number }) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas unavailable");
  context.imageSmoothingQuality = "high";
  if (crop) context.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
  else context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const loaded = new Map<string, Promise<PrintLogo>>();

async function readLogo(address: string): Promise<PrintLogo> {
  const response = await fetch(address, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const image = await decodeImage(await response.blob());
  const size = logoSizeMm(image.naturalWidth, image.naturalHeight);
  let resolution = PX_PER_MM;
  let src = "";
  do {
    src = draw(image, size.width * resolution, size.height * resolution).toDataURL("image/png");
    resolution *= 0.8;
  } while (src.length > MAX_EMBEDDED_CHARS && resolution > PX_PER_MM / 4);
  return { src, ...size };
}

/** The logo ready to print, or null when there is none or it cannot be read: a missing logo never stops a printout. */
export async function loadPrintLogo(address?: string | null): Promise<PrintLogo | null> {
  if (!address) return null;
  // The same image gets a newly signed address each time; only its path identifies it.
  const key = address.startsWith("data:") ? address : address.split("?")[0];
  let logo = loaded.get(key);
  if (!logo) {
    logo = readLogo(address);
    loaded.set(key, logo);
  }
  try {
    return await logo;
  } catch (error) {
    loaded.delete(key);
    console.error("Failed to load the logo for printing:", error);
    return null;
  }
}

/** The part of the image inside its transparent or white margins, which would print as a tiny logo. */
export function contentBounds({ data, width, height }: Pick<ImageData, "data" | "width" | "height">) {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      if (data[at + 3] < 12 || (data[at] > 246 && data[at + 1] > 246 && data[at + 2] > 246)) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  // Nothing but white: a white logo made for dark backgrounds is kept as it is.
  if (right < 0) return { x: 0, y: 0, width, height };
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export type LogoFileProblem = "type" | "size" | "unreadable";

export class LogoFileError extends Error {
  constructor(readonly problem: LogoFileProblem) {
    super(problem);
  }
}

/** Turns the chosen file into the PNG that is saved: a sensible size, without empty margins, transparency kept. */
export async function prepareLogoFile(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) throw new LogoFileError("type");
  if (file.size > MAX_FILE_BYTES) throw new LogoFileError("size");
  try {
    const image = await decodeImage(file);
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    // A vector drawing stays sharp at any size; a photo is never enlarged.
    const scale = file.type === "image/svg+xml" ? MAX_STORED_PX / longest : Math.min(1, MAX_STORED_PX / longest);
    const canvas = draw(image, image.naturalWidth * scale, image.naturalHeight * scale);
    const bounds = contentBounds(canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height));
    return draw(canvas, bounds.width, bounds.height, bounds).toDataURL("image/png");
  } catch {
    throw new LogoFileError("unreadable");
  }
}
