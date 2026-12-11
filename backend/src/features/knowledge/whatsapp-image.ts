import sharp from "sharp";

// Keep libvips memory bounded on a 512 MB container (avoid retained cache and extra glibc arenas).
sharp.cache(false);
sharp.concurrency(1);

export const MAX_WHATSAPP_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGE_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_IMAGE_INPUT_PIXELS = 64_000_000;

export type WhatsappImageMime = "image/jpeg" | "image/png";

export type WhatsAppImageErrorCode =
  | "image_too_large"
  | "image_too_many_pixels"
  | "corrupt_image"
  | "image_not_compressible";

export class WhatsAppImageError extends Error {
  readonly code: WhatsAppImageErrorCode;

  constructor(code: WhatsAppImageErrorCode, message: string) {
    super(message);
    this.name = "WhatsAppImageError";
    this.code = code;
  }
}

export type NormalizedWhatsappImage = {
  data: Buffer;
  mimeType: WhatsappImageMime;
  fileName: string;
  compressed: boolean;
};

export type PreparedOutboundMedia = {
  kind: "image" | "document";
  data: Buffer;
  mimeType: string;
  fileName: string;
};

const IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

const JPEG_STEPS = [
  { maxDimension: 2048, quality: 82 },
  { maxDimension: 1600, quality: 75 },
  { maxDimension: 1280, quality: 65 },
] as const;

const IMAGE_EXT_RE = /\.(jpe?g|png|webp)$/i;
const JPEG_EXT_RE = /\.jpe?g$/i;

function normalizeMime(mimeType: string): string {
  const base = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  return base === "image/jpg" ? "image/jpeg" : base;
}

function replaceImageExtension(fileName: string, extension: "jpg"): string {
  if (IMAGE_EXT_RE.test(fileName)) {
    return fileName.replace(IMAGE_EXT_RE, `.${extension}`);
  }
  return `${fileName}.${extension}`;
}

function megabytesLabel(bytes: number): string {
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
}

function mapSharpError(error: unknown): WhatsAppImageError {
  const message = error instanceof Error ? error.message : String(error);
  if (/pixel limit/i.test(message)) {
    return new WhatsAppImageError(
      "image_too_many_pixels",
      "La imagen tiene demasiados píxeles para procesarla. Reduce su resolución e inténtalo de nuevo.",
    );
  }
  return new WhatsAppImageError(
    "corrupt_image",
    "No pudimos procesar la imagen. Comprueba que el archivo no esté dañado.",
  );
}

export function isWhatsappImageMime(mimeType: string): boolean {
  return IMAGE_MIMES.has(normalizeMime(mimeType));
}

export async function normalizeImageForWhatsApp(input: {
  data: Buffer;
  mimeType: string;
  fileName: string;
  maxBytes?: number;
  maxInputBytes?: number;
  maxInputPixels?: number;
}): Promise<NormalizedWhatsappImage> {
  const baseMime = normalizeMime(input.mimeType);
  const maxBytes = input.maxBytes ?? MAX_WHATSAPP_IMAGE_BYTES;
  const maxInputBytes = input.maxInputBytes ?? MAX_IMAGE_UPLOAD_BYTES;
  const maxInputPixels = input.maxInputPixels ?? MAX_IMAGE_INPUT_PIXELS;

  if (
    (baseMime === "image/jpeg" || baseMime === "image/png") &&
    input.data.length <= maxBytes
  ) {
    const fileName =
      baseMime === "image/jpeg" && !JPEG_EXT_RE.test(input.fileName)
        ? replaceImageExtension(input.fileName, "jpg")
        : input.fileName;
    return {
      data: input.data,
      mimeType: baseMime,
      fileName,
      compressed: false,
    };
  }

  if (input.data.length > maxInputBytes) {
    throw new WhatsAppImageError(
      "image_too_large",
      `La imagen supera el máximo permitido de ${megabytesLabel(maxInputBytes)}.`,
    );
  }

  const sharpOptions = {
    limitInputPixels: maxInputPixels,
    sequentialRead: true,
  };

  if (baseMime === "image/png") {
    let pngBuffer: Buffer;
    try {
      pngBuffer = await sharp(input.data, sharpOptions)
        .rotate()
        .resize({
          width: 2048,
          height: 2048,
          fit: "inside",
          withoutEnlargement: true,
        })
        .png({ compressionLevel: 9, palette: true })
        .toBuffer();
    } catch (error) {
      throw mapSharpError(error);
    }
    if (pngBuffer.length <= maxBytes) {
      return {
        data: pngBuffer,
        mimeType: "image/png",
        fileName: input.fileName,
        compressed: true,
      };
    }
  }

  for (const step of JPEG_STEPS) {
    let jpegBuffer: Buffer;
    try {
      jpegBuffer = await sharp(input.data, sharpOptions)
        .rotate()
        .resize({
          width: step.maxDimension,
          height: step.maxDimension,
          fit: "inside",
          withoutEnlargement: true,
        })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: step.quality, mozjpeg: true })
        .toBuffer();
    } catch (error) {
      throw mapSharpError(error);
    }
    if (jpegBuffer.length <= maxBytes) {
      return {
        data: jpegBuffer,
        mimeType: "image/jpeg",
        fileName: JPEG_EXT_RE.test(input.fileName)
          ? input.fileName
          : replaceImageExtension(input.fileName, "jpg"),
        compressed: true,
      };
    }
  }

  throw new WhatsAppImageError(
    "image_not_compressible",
    `La imagen supera el límite de ${megabytesLabel(maxBytes)} de WhatsApp incluso después de comprimirla. Sube una versión más liviana.`,
  );
}

export async function prepareOutboundMedia(input: {
  data: Buffer;
  mimeType: string;
  fileName: string;
}): Promise<PreparedOutboundMedia> {
  if (!isWhatsappImageMime(input.mimeType)) {
    return {
      kind: "document",
      data: input.data,
      mimeType: input.mimeType,
      fileName: input.fileName,
    };
  }
  const normalized = await normalizeImageForWhatsApp(input);
  return {
    kind: "image",
    data: normalized.data,
    mimeType: normalized.mimeType,
    fileName: normalized.fileName,
  };
}
