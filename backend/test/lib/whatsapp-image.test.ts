import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  MAX_WHATSAPP_IMAGE_BYTES,
  normalizeImageForWhatsApp,
  prepareOutboundMedia,
} from "../../src/features/knowledge/whatsapp-image.js";

async function makeSolidImage(
  format: "jpeg" | "png" | "webp",
  width = 32,
  height = 32,
): Promise<Buffer> {
  const base = sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 30, g: 90, b: 180, alpha: 1 },
    },
  });
  if (format === "jpeg")
    return base.flatten({ background: "#ffffff" }).jpeg().toBuffer();
  if (format === "png") return base.png().toBuffer();
  return base.webp().toBuffer();
}

async function makeNoiseJpeg(width: number, height: number): Promise<Buffer> {
  const raw = randomBytes(width * height * 3);
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 100, chromaSubsampling: "4:4:4" })
    .toBuffer();
}

describe("normalizeImageForWhatsApp", () => {
  it("keeps native JPEG and PNG under 5 MiB unchanged without re-encoding", async () => {
    const jpg = await makeSolidImage("jpeg");
    const jpgResult = await normalizeImageForWhatsApp({
      data: jpg,
      mimeType: "image/jpeg",
      fileName: "Fachada.JPG",
    });
    expect(jpgResult).toEqual({
      data: jpg,
      mimeType: "image/jpeg",
      fileName: "Fachada.JPG",
      compressed: false,
    });

    const png = await makeSolidImage("png");
    const pngResult = await normalizeImageForWhatsApp({
      data: png,
      mimeType: "image/png",
      fileName: "Plano.png",
    });
    expect(pngResult).toEqual({
      data: png,
      mimeType: "image/png",
      fileName: "Plano.png",
      compressed: false,
    });
  });

  it("compresses an oversized JPEG below 5 MiB while preserving the .jpg filename", async () => {
    const oversized = await makeNoiseJpeg(1600, 1600);
    expect(oversized.length).toBeGreaterThan(MAX_WHATSAPP_IMAGE_BYTES);

    const result = await normalizeImageForWhatsApp({
      data: oversized,
      mimeType: "image/jpeg",
      fileName: "Patio.jpg",
    });
    expect(result.compressed).toBe(true);
    expect(result.mimeType).toBe("image/jpeg");
    expect(result.fileName).toBe("Patio.jpg");
    expect(result.data.length).toBeLessThanOrEqual(MAX_WHATSAPP_IMAGE_BYTES);

    const meta = await sharp(result.data).metadata();
    expect(meta.format).toBe("jpeg");
  });

  it("converts WebP to JPEG with a .jpg filename", async () => {
    const webp = await makeSolidImage("webp", 64, 48);
    const result = await normalizeImageForWhatsApp({
      data: webp,
      mimeType: "image/webp",
      fileName: "Render.webp",
    });
    expect(result.compressed).toBe(true);
    expect(result.mimeType).toBe("image/jpeg");
    expect(result.fileName).toBe("Render.jpg");
    const meta = await sharp(result.data).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(64);
    expect(meta.height).toBe(48);
  });

  it("compresses an oversized PNG below the byte budget and falls back to JPEG when PNG stays too large", async () => {
    const solidPng = await makeSolidImage("png", 1200, 1200);
    const solidBudget = Math.max(1024, Math.floor(solidPng.length / 2));
    const pngResult = await normalizeImageForWhatsApp({
      data: solidPng,
      mimeType: "image/png",
      fileName: "Diagrama.png",
      maxBytes: solidBudget,
    });
    expect(pngResult.compressed).toBe(true);
    expect(pngResult.mimeType).toBe("image/png");
    expect(pngResult.fileName).toBe("Diagrama.png");
    expect(pngResult.data.length).toBeLessThanOrEqual(solidBudget);

    const rawRgba = randomBytes(400 * 400 * 4);
    const noisyPng = await sharp(rawRgba, {
      raw: { width: 400, height: 400, channels: 4 },
    })
      .png({ compressionLevel: 1 })
      .toBuffer();
    const palettePng = await sharp(noisyPng)
      .png({ compressionLevel: 9, palette: true })
      .toBuffer();
    const jpegBudget = Math.floor(palettePng.length * 0.8);
    const fallbackResult = await normalizeImageForWhatsApp({
      data: noisyPng,
      mimeType: "image/png",
      fileName: "Planta.png",
      maxBytes: jpegBudget,
    });
    expect(fallbackResult.compressed).toBe(true);
    expect(fallbackResult.mimeType).toBe("image/jpeg");
    expect(fallbackResult.fileName).toBe("Planta.jpg");
    expect(fallbackResult.data.length).toBeLessThanOrEqual(jpegBudget);
    const meta = await sharp(fallbackResult.data).metadata();
    expect(meta.format).toBe("jpeg");
  });

  it("rejects images over the input byte limit before decoding", async () => {
    const tinyJpg = await makeSolidImage("jpeg");
    await expect(
      normalizeImageForWhatsApp({
        data: tinyJpg,
        mimeType: "image/jpeg",
        fileName: "enorme.jpg",
        maxBytes: 10,
        maxInputBytes: 50,
      }),
    ).rejects.toMatchObject({
      name: "WhatsAppImageError",
      code: "image_too_large",
    });
  });

  it("rejects images exceeding the pixel limit", async () => {
    const widePng = await makeSolidImage("png", 100, 100);
    await expect(
      normalizeImageForWhatsApp({
        data: widePng,
        mimeType: "image/png",
        fileName: "gigante.png",
        maxBytes: 10,
        maxInputPixels: 5000,
      }),
    ).rejects.toMatchObject({
      name: "WhatsAppImageError",
      code: "image_too_many_pixels",
    });
  });

  it("rejects corrupt image bytes cleanly", async () => {
    const corruptWebp = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    await expect(
      normalizeImageForWhatsApp({
        data: corruptWebp,
        mimeType: "image/webp",
        fileName: "roto.webp",
      }),
    ).rejects.toMatchObject({
      name: "WhatsAppImageError",
      code: "corrupt_image",
    });
  });

  it("rejects an image that still exceeds maxBytes after all compression steps", async () => {
    const webp = await makeSolidImage("webp", 64, 64);
    await expect(
      normalizeImageForWhatsApp({
        data: webp,
        mimeType: "image/webp",
        fileName: "imposible.webp",
        maxBytes: 10,
      }),
    ).rejects.toMatchObject({
      name: "WhatsAppImageError",
      code: "image_not_compressible",
    });
  });
});

describe("prepareOutboundMedia", () => {
  it("leaves PDFs and other documents untouched as kind document", async () => {
    const bigPdf = Buffer.alloc(6 * 1024 * 1024, 0x25);
    const prepared = await prepareOutboundMedia({
      data: bigPdf,
      mimeType: "application/pdf",
      fileName: "Brochure.pdf",
    });
    expect(prepared.kind).toBe("document");
    expect(prepared.mimeType).toBe("application/pdf");
    expect(prepared.fileName).toBe("Brochure.pdf");
    expect(prepared.data).toBe(bigPdf);
  });

  it("normalizes WebP to a native WhatsApp image", async () => {
    const webp = await makeSolidImage("webp");
    const prepared = await prepareOutboundMedia({
      data: webp,
      mimeType: "image/webp",
      fileName: "Foto.webp",
    });
    expect(prepared.kind).toBe("image");
    expect(prepared.mimeType).toBe("image/jpeg");
    expect(prepared.fileName).toBe("Foto.jpg");
    expect(prepared.data.length).toBeGreaterThan(0);
    expect(prepared.data.length).toBeLessThanOrEqual(MAX_WHATSAPP_IMAGE_BYTES);
  });
});
