import {
  analyzePdfBase64,
  gracefulTempoMapCard,
  isPdf,
  MAX_PDF_BYTES,
  resolvePublicPdfUrl,
} from '@/lib/tempo-map';
import { preflight, withPayment } from '@/lib/x402';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const OPTIONS = preflight;

export async function POST(request: Request) {
  return withPayment(request, async () => {
    try {
      const input = await readPdfInput(request);
      if (!input.ok) return { body: gracefulTempoMapCard(input.message) };
      return { body: await analyzePdfBase64(input.buffer.toString('base64')) };
    } catch (error) {
      console.error('Tempo Map extraction failed:', error);
      return {
        body: gracefulTempoMapCard(
          'Could not extract tempo data from this PDF. Try a clearer scan.'
        ),
      };
    }
  });
}

async function readPdfInput(
  request: Request
): Promise<{ ok: true; buffer: Buffer } | { ok: false; message: string }> {
  const contentType = request.headers.get('content-type') || '';
  if (contentType.includes('multipart/form-data')) {
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File))
      return {
        ok: false,
        message: 'Upload a PDF file using multipart field "file".',
      };
    if (file.size > MAX_PDF_BYTES)
      return { ok: false, message: 'PDF is too large. Maximum size is 12 MB.' };
    const buffer = Buffer.from(await file.arrayBuffer());
    return isPdf(buffer)
      ? { ok: true, buffer }
      : { ok: false, message: 'Uploaded file is not a PDF.' };
  }

  const body = (await request.json().catch(() => ({}))) as {
    pdfUrl?: string;
    pdfBase64?: string;
  };
  if (body.pdfBase64) {
    const buffer = Buffer.from(body.pdfBase64, 'base64');
    if (buffer.length > MAX_PDF_BYTES)
      return { ok: false, message: 'PDF is too large. Maximum size is 12 MB.' };
    return isPdf(buffer)
      ? { ok: true, buffer }
      : { ok: false, message: 'pdfBase64 is not a valid PDF.' };
  }
  if (body.pdfUrl) {
    const publicUrl = await resolvePublicPdfUrl(body.pdfUrl);
    if (!publicUrl.ok) return { ok: false, message: publicUrl.message };
    const response = await fetch(publicUrl.url, { redirect: 'error' }).catch(
      () => null
    );
    if (!response || !response.ok)
      return { ok: false, message: 'Could not download the PDF URL.' };
    if (Number(response.headers.get('content-length') || 0) > MAX_PDF_BYTES)
      return { ok: false, message: 'PDF is too large. Maximum size is 12 MB.' };
    const buffer = await readLimitedResponse(response);
    if (!buffer)
      return { ok: false, message: 'PDF is too large. Maximum size is 12 MB.' };
    return isPdf(buffer)
      ? { ok: true, buffer }
      : { ok: false, message: 'URL did not return a PDF.' };
  }
  return {
    ok: false,
    message: 'Provide pdfUrl, pdfBase64, or multipart file.',
  };
}

async function readLimitedResponse(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.from(await response.arrayBuffer());
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks, total);
    total += value.byteLength;
    if (total > MAX_PDF_BYTES) return null;
    chunks.push(Buffer.from(value));
  }
}
