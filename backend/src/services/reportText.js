import { createCanvas, loadImage } from "@napi-rs/canvas";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createWorker } from "tesseract.js";
import { ApiError } from "../utils/ApiError.js";

const MAX_DOCUMENT_PAGES = 10;
const MAX_IMAGE_PIXELS = 20_000_000;
const MAX_TEXT_LENGTH = 30_000;

class ReportCanvasFactory {
  create(width, height) {
    const canvas = createCanvas(width, height);
    return { canvas, context: canvas.getContext("2d", { willReadFrequently: true }) };
  }

  reset(canvasAndContext, width, height) {
    canvasAndContext.canvas.width = width;
    canvasAndContext.canvas.height = height;
  }

  destroy(canvasAndContext) {
    canvasAndContext.canvas.width = 0;
    canvasAndContext.canvas.height = 0;
    canvasAndContext.canvas = null;
    canvasAndContext.context = null;
  }
}

async function createOcrWorker() {
  try {
    const cachePath = path.join(os.tmpdir(), "wellora-tesseract");
    await fs.mkdir(cachePath, { recursive: true });
    return await createWorker("eng", 1, { cachePath });
  } catch {
    throw new ApiError(503, "local text recognition could not be initialized; please try again later");
  }
}

async function recognize(worker, image) {
  const { data } = await worker.recognize(image);
  return data.text;
}

async function extractImageText(buffer) {
  let image;
  try {
    image = await loadImage(buffer);
  } catch {
    throw new ApiError(422, "the selected image could not be read");
  }
  if (!image.width || !image.height || image.width * image.height > MAX_IMAGE_PIXELS) {
    throw new ApiError(413, "the selected image has too many pixels to process safely");
  }

  const worker = await createOcrWorker();
  try {
    return await recognize(worker, buffer);
  } catch {
    throw new ApiError(422, "text could not be recognized in the selected image");
  } finally {
    await worker.terminate();
  }
}

async function extractPdfText(buffer) {
  let document;
  let worker;
  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      CanvasFactory: ReportCanvasFactory,
      isEvalSupported: false,
      stopAtErrors: true,
      useSystemFonts: true,
      maxImageSize: MAX_IMAGE_PIXELS,
    });
    document = await loadingTask.promise;
    if (document.numPages > MAX_DOCUMENT_PAGES) {
      throw new ApiError(413, `reports must have ${MAX_DOCUMENT_PAGES} pages or fewer`);
    }

    const pages = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const pageText = content.items.map((item) => item.str).filter(Boolean).join(" ").trim();
      if (pageText.length > 40) {
        pages.push(pageText);
        continue;
      }

      worker ??= await createOcrWorker();
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(1.7, 1800 / Math.max(baseViewport.width, baseViewport.height));
      const viewport = page.getViewport({ scale });
      const canvasFactory = new ReportCanvasFactory();
      const canvasAndContext = canvasFactory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
      try {
        await page.render({
          canvasContext: canvasAndContext.context,
          viewport,
          canvasFactory,
        }).promise;
        pages.push(await recognize(worker, canvasAndContext.canvas.toBuffer("image/png")));
      } finally {
        canvasFactory.destroy(canvasAndContext);
        page.cleanup();
      }
    }
    return pages.join("\n\n").slice(0, MAX_TEXT_LENGTH);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(422, "the selected PDF could not be read; upload a clear PDF or image");
  } finally {
    if (worker) await worker.terminate();
    if (document) await document.destroy();
  }
}

export async function extractReportText(buffer, mimeType) {
  if (mimeType === "application/pdf") return extractPdfText(buffer);
  if (mimeType === "image/png" || mimeType === "image/jpeg") return extractImageText(buffer);
  throw new ApiError(415, "Smart Planner supports PDF, PNG and JPEG reports");
}

export function redactReportIdentifiers(text, { requireReadable = true } = {}) {
  let redactions = 0;
  const redact = () => {
    redactions += 1;
    return "[REDACTED]";
  };
  let sanitized = text
    .replace(/\b(?:patient\s+name|name|date\s+of\s+birth|birth\s+date|dob|medical\s+record(?:\s+number)?|mrn|patient\s+id|telephone|phone|email|address)\s*[:#-]\s*[^\r\n]+/gi, (match) => {
      const label = match.slice(0, match.search(/[:#-]/) + 1);
      return `${label} ${redact()}`;
    })
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, redact)
    .replace(/\b\d{3}[-. \t]?\d{2}[-. \t]?\d{4}\b/g, redact)
    .replace(/(?:\+?\d[\d(). \t-]{7,}\d)/g, (match) => (match.replace(/\D/g, "").length >= 9 ? redact() : match));

  sanitized = sanitized
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, MAX_TEXT_LENGTH);

  if (requireReadable && sanitized.length < 20) throw new ApiError(422, "no readable report text was found");
  return { text: sanitized, redactionCount: redactions };
}
