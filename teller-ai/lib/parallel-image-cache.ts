import { lookup } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import sharp from "sharp";

const MAX_SOURCE_BYTES = 4 * 1024 * 1024;
export const MAX_CACHED_IMAGE_BYTES = 512 * 1024;
const MAX_IMAGE_PIXELS = 24_000_000;
const MAX_REDIRECTS = 3;
const REQUEST_TIMEOUT_MS = 8_000;
const IMAGE_CONTENT_TYPES = new Set([
  "image/avif",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const IMAGE_FORMATS = new Set(["avif", "gif", "jpeg", "png", "webp"]);

export class ParallelImageCacheError extends Error {
  readonly userFacingMessage: string;

  constructor(
    userFacingMessage = "Web images could not be saved to this chat. Please try again.",
    options?: ErrorOptions,
  ) {
    super("Parallel image search results could not be cached.", options);
    this.name = "ParallelImageCacheError";
    this.userFacingMessage = userFacingMessage;
  }
}

type PublicAddress = {
  address: string;
  family: 4 | 6;
};

function isPublicIPv4(address: string) {
  const parts = address.split(".").map(Number);
  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) return false;
  const [first, second, third] = parts;

  return first !== 0 &&
    first !== 10 &&
    first !== 127 &&
    first < 224 &&
    !(first === 100 && second >= 64 && second <= 127) &&
    !(first === 169 && second === 254) &&
    !(first === 172 && second >= 16 && second <= 31) &&
    !(first === 192 && second === 168) &&
    !(first === 192 && second === 0 && (third === 0 || third === 2)) &&
    !(first === 192 && second === 88 && third === 99) &&
    !(first === 198 && (second === 18 || second === 19)) &&
    !(first === 198 && second === 51 && third === 100) &&
    !(first === 203 && second === 0 && third === 113);
}

function isPublicIPv6(address: string) {
  const normalized = address.toLowerCase();
  return (normalized.startsWith("2") || normalized.startsWith("3")) &&
    !/^2001:(?:0|db8):/i.test(normalized) &&
    !/^2002:/i.test(normalized);
}

function isPublicAddress(address: string, family: number): address is string {
  return family === 4
    ? isPublicIPv4(address)
    : family === 6 && isPublicIPv6(address);
}

async function resolvePublicAddress(hostname: string): Promise<PublicAddress> {
  if (isIP(hostname)) {
    throw new Error("Image search returned a direct IP address, which cannot be cached safely.");
  }
  const addresses = await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address, family }) => !isPublicAddress(address, family))) {
    throw new Error("Image search returned a host that does not resolve exclusively to public addresses.");
  }
  const address = addresses[0];
  if (address.family !== 4 && address.family !== 6) {
    throw new Error("Image search returned an unsupported network address.");
  }
  return { address: address.address, family: address.family };
}

function validateImageUrl(url: URL) {
  if (
    url.protocol !== "https:" ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.port
  ) {
    throw new Error("Only public HTTPS image URLs can be cached.");
  }
}

function requestImage(url: URL, address: PublicAddress, signal?: AbortSignal) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    const request = httpsRequest({
      hostname: address.address,
      family: address.family,
      port: 443,
      path: `${url.pathname}${url.search}`,
      method: "GET",
      servername: url.hostname,
      signal,
      headers: {
        Accept: [...IMAGE_CONTENT_TYPES].join(","),
        Host: url.host,
        "User-Agent": "Craden/1.0 image cache",
      },
    }, resolve);
    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      request.destroy(new Error("Timed out while downloading a searched image."));
    });
    request.once("error", reject);
    request.end();
  });
}

async function readImageResponse(response: IncomingMessage, signal?: AbortSignal) {
  const status = response.statusCode ?? 0;
  if ([301, 302, 303, 307, 308].includes(status)) {
    const location = response.headers.location;
    response.resume();
    if (!location) throw new Error("The searched image redirected without a destination.");
    return { redirect: location } as const;
  }
  if (status !== 200) {
    response.resume();
    throw new Error(`The searched image host returned HTTP ${status}.`);
  }

  const contentType = response.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
  if (!contentType || !IMAGE_CONTENT_TYPES.has(contentType)) {
    response.resume();
    throw new Error("The searched image is not a supported raster image.");
  }
  const contentLength = Number(response.headers["content-length"]);
  if (Number.isFinite(contentLength) && contentLength > MAX_SOURCE_BYTES) {
    response.resume();
    throw new Error("The searched image exceeds the 4 MB source limit.");
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of response) {
    signal?.throwIfAborted();
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += bytes.length;
    if (totalBytes > MAX_SOURCE_BYTES) {
      response.destroy();
      throw new Error("The searched image exceeds the 4 MB source limit.");
    }
    chunks.push(bytes);
  }
  if (!totalBytes) throw new Error("The searched image is empty.");
  return { buffer: Buffer.concat(chunks, totalBytes) } as const;
}

export async function downloadAndNormalizeSearchedImage(
  imageUrl: string,
  signal?: AbortSignal,
) {
  let url: URL;
  try {
    url = new URL(imageUrl);
  } catch {
    throw new Error("Image search returned an invalid image URL.");
  }

  for (let redirectCount = 0; ; redirectCount += 1) {
    signal?.throwIfAborted();
    validateImageUrl(url);
    const address = await resolvePublicAddress(url.hostname);
    const response = await requestImage(url, address, signal);
    const result = await readImageResponse(response, signal);
    if ("redirect" in result) {
      if (redirectCount >= MAX_REDIRECTS) {
        throw new Error("The searched image redirected too many times.");
      }
      try {
        const redirect = result.redirect;
        if (typeof redirect !== "string") throw new Error("Invalid redirect URL.");
        url = new URL(redirect, url);
      } catch {
        throw new Error("The searched image redirected to an invalid URL.");
      }
      continue;
    }

    try {
      const sourceImage = sharp(result.buffer, {
        failOn: "error",
        limitInputPixels: MAX_IMAGE_PIXELS,
      });
      const metadata = await sourceImage.metadata();
      if (!metadata.format || !IMAGE_FORMATS.has(metadata.format)) {
        throw new Error("The searched image has an unsupported file format.");
      }
      const normalizedImage = await sharp(result.buffer, {
        failOn: "error",
        limitInputPixels: MAX_IMAGE_PIXELS,
      })
        .rotate()
        .resize({ width: 768, height: 768, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 76 })
        .toBuffer();
      if (normalizedImage.length > MAX_CACHED_IMAGE_BYTES) {
        throw new Error("The searched image remains too large after optimization.");
      }
      return normalizedImage;
    } catch (error) {
      throw new Error(
        `Could not normalize the searched image: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
