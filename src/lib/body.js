// Request bodies are counted as they stream, so a lying or missing Content-Length cannot buffer megabytes.

export class BodyError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Read a request body into one Uint8Array, never holding more than maxBytes.
 * 411 when there is no Content-Length (chunked uploads are refused), 400 when it is not a number,
 * 413 when it, or the bytes that actually arrive, go over the limit.
 */
export async function readBodyLimited(request, maxBytes) {
  const header = request.headers.get("Content-Length");
  if (header === null) throw new BodyError(411, "length required");
  if (!/^\d{1,12}$/.test(header.trim())) throw new BodyError(400, "bad length");
  if (Number(header) > maxBytes) throw new BodyError(413, "too big");
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {}
      throw new BodyError(413, "too big");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** Parse a form (urlencoded or multipart) from bytes already read. */
export async function formFromBytes(bytes, contentType) {
  return new Response(bytes, { headers: { "Content-Type": contentType || "" } }).formData();
}
