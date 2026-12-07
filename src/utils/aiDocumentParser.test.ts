import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CCCD_VISION_PROMPT,
  GEMINI_VISION_FALLBACK_MODEL,
  GEMINI_VISION_MODEL,
  MISSING_GEMINI_KEY_MESSAGE,
  imageSourceToBase64,
  parseCccdWithGeminiVision,
  parseGeminiJsonText,
  parseQuotationWithGeminiVision,
  resolveGeminiApiKey,
} from './aiDocumentParser';
import { sanitizeExtractedCccdData } from './cccdOcr';

test('GEMINI_VISION_MODEL uses gemini-3.5-flash-lite with gemini-3.5-flash fallback and covers both old & new ID templates', () => {
  assert.equal(GEMINI_VISION_MODEL, 'gemini-3.5-flash-lite');
  assert.equal(GEMINI_VISION_FALLBACK_MODEL, 'gemini-3.5-flash');
  assert.match(CCCD_VISION_PROMPT, /CĂN CƯỚC CÔNG DÂN/i);
  assert.match(CCCD_VISION_PROMPT, /Cục Cảnh sát quản lý hành chính về trật tự xã hội/i);
  assert.match(CCCD_VISION_PROMPT, /CĂN CƯỚC.*màu đỏ/i);
  assert.match(CCCD_VISION_PROMPT, /Nơi cư trú/i);
  assert.match(CCCD_VISION_PROMPT, /BỘ CÔNG AN/);
});

test('resolveGeminiApiKey resolves process.env GEMINI_API_KEY and VITE_GEMINI_API_KEY in order', () => {
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevVite = process.env.VITE_GEMINI_API_KEY;
  try {
    delete process.env.GEMINI_API_KEY;
    delete process.env.VITE_GEMINI_API_KEY;
    assert.equal(resolveGeminiApiKey(), '');

    process.env.VITE_GEMINI_API_KEY = '  vercel-test-key  ';
    assert.equal(resolveGeminiApiKey(), 'vercel-test-key');

    process.env.GEMINI_API_KEY = '  studio-test-key  ';
    assert.equal(resolveGeminiApiKey(), 'studio-test-key');
  } finally {
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
    if (prevVite === undefined) delete process.env.VITE_GEMINI_API_KEY;
    else process.env.VITE_GEMINI_API_KEY = prevVite;
  }
});

test('imageSourceToBase64 converts Data URLs, raw Base64, Blobs, and Supabase Storage HTTPS URLs', async () => {
  const sampleBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const expectedBase64 = Buffer.from(sampleBytes).toString('base64');

  // 1. Data URL
  const fromDataUrl = await imageSourceToBase64(`data:image/png;base64,${expectedBase64}`);
  assert.deepEqual(fromDataUrl, { mimeType: 'image/png', data: expectedBase64 });

  // 2. Raw base64 (long enough >= 32 chars)
  const rawLong = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
  const fromRaw = await imageSourceToBase64(rawLong, 'image/jpeg');
  assert.deepEqual(fromRaw, { mimeType: 'image/jpeg', data: rawLong });

  // 3. Blob / File
  const blob = new Blob([sampleBytes], { type: 'image/webp' });
  const fromBlob = await imageSourceToBase64(blob);
  assert.deepEqual(fromBlob, { mimeType: 'image/webp', data: expectedBase64 });

  // 4. Supabase Storage URL with application/octet-stream header -> inferred from .png
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      new Response(sampleBytes, {
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
      })) as typeof fetch;

    const fromSupabase = await imageSourceToBase64(
      'https://xyz.supabase.co/storage/v1/object/public/cccd/front-card.png?token=abc'
    );
    assert.deepEqual(fromSupabase, { mimeType: 'image/png', data: expectedBase64 });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('parseGeminiJsonText extracts clean JSON from raw and markdown-fenced outputs', () => {
  assert.deepEqual(parseGeminiJsonText('{"fullName":"NGUYỄN VĂN A","idNumber":"012345678901"}'), {
    fullName: 'NGUYỄN VĂN A',
    idNumber: '012345678901',
  });

  const fenced = '```json\n{"fullName":"TRẦN THỊ B","issuePlace":"BỘ CÔNG AN"}\n```';
  assert.deepEqual(parseGeminiJsonText(fenced), {
    fullName: 'TRẦN THỊ B',
    issuePlace: 'BỘ CÔNG AN',
  });
});

test('sanitizeExtractedCccdData preserves all 6 fields for both old chip CCCD and new 2024 ID card', () => {
  const oldChip = sanitizeExtractedCccdData({
    fullName: 'Nguyễn Văn Hùng',
    idNumber: '079 088 012 345',
    dateOfBirth: '1988-08-15',
    permanentAddress: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
    issueDate: '12-05-2021',
    issuePlace: 'Cục Cảnh sát quản lý hành chính về trật tự xã hội',
  });
  assert.equal(oldChip.fullName, 'NGUYỄN VĂN HÙNG');
  assert.equal(oldChip.idNumber, '079088012345');
  assert.equal(oldChip.dateOfBirth, '15/08/1988');
  assert.equal(oldChip.permanentAddress, '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh');
  assert.equal(oldChip.issueDate, '12/05/2021');
  assert.equal(oldChip.issuePlace, 'Cục Cảnh sát quản lý hành chính về trật tự xã hội');

  const new2024Card = sanitizeExtractedCccdData({
    fullName: 'Trần Minh Anh',
    idNumber: '001095004567',
    dateOfBirth: '03/11/1995',
    permanentAddress: '45 Nguyễn Trãi, Thanh Xuân, Hà Nội',
    issueDate: '20/07/2024',
    issuePlace: 'BỘ CÔNG AN',
  });
  assert.equal(new2024Card.fullName, 'TRẦN MINH ANH');
  assert.equal(new2024Card.idNumber, '001095004567');
  assert.equal(new2024Card.dateOfBirth, '03/11/1995');
  assert.equal(new2024Card.permanentAddress, '45 Nguyễn Trãi, Thanh Xuân, Hà Nội');
  assert.equal(new2024Card.issueDate, '20/07/2024');
  assert.equal(new2024Card.issuePlace, 'BỘ CÔNG AN');
});

test('parseCccdWithGeminiVision falls back cleanly to direct Gemini Vision REST on static Vercel (404 backend) and returns explicit missing-key message when unconfigured', async () => {
  const originalFetch = globalThis.fetch;
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevVite = process.env.VITE_GEMINI_API_KEY;
  const sampleDataUrl = `data:image/jpeg;base64,${Buffer.from('fake-jpeg-bytes-for-testing-123456').toString('base64')}`;

  try {
    // Case A: Backend returns 404 (static Vercel) and no API key configured -> exact Vercel message
    delete process.env.GEMINI_API_KEY;
    delete process.env.VITE_GEMINI_API_KEY;
    globalThis.fetch = (async () =>
      new Response('Not Found', { status: 404, headers: { 'content-type': 'text/html' } })) as typeof fetch;

    const missingResult = await parseCccdWithGeminiVision({ frontUrl: sampleDataUrl });
    assert.equal(missingResult.ok, false);
    assert.equal(missingResult.error, MISSING_GEMINI_KEY_MESSAGE);

    // Case B: Backend returns 404, VITE_GEMINI_API_KEY is set -> calls Gemini Vision REST directly
    process.env.VITE_GEMINI_API_KEY = 'test-vercel-key';
    let calledUrl = '';
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/extract-cccd') {
        return new Response('<html>SPA fallback</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      calledUrl = url;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      fullName: 'Lê Hoàng Long',
                      idNumber: '079090001122',
                      dateOfBirth: '10/04/1990',
                      permanentAddress: '88 Võ Văn Tần, Quận 3, TP.HCM',
                      issueDate: '15/08/2024',
                      issuePlace: 'BỘ CÔNG AN',
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const directResult = await parseCccdWithGeminiVision({
      frontUrl: sampleDataUrl,
      backUrl: sampleDataUrl,
    });
    assert.equal(directResult.ok, true);
    assert.match(
      calledUrl,
      /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent/
    );
    assert.equal(directResult.data?.fullName, 'LÊ HOÀNG LONG');
    assert.equal(directResult.data?.idNumber, '079090001122');
    assert.equal(directResult.data?.issuePlace, 'BỘ CÔNG AN');
    assert.equal(directResult.filledCount, 6);

    // Case C: Primary model (gemini-3.5-flash-lite) fails -> automatically falls back to gemini-3.5-flash
    const attemptedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/extract-cccd') {
        return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } });
      }
      attemptedUrls.push(url);
      if (url.includes('/models/gemini-3.5-flash-lite:')) {
        return new Response(
          JSON.stringify({ error: { code: 503, message: 'Model overloaded' } }),
          { status: 503, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      fullName: 'Phạm Quốc Bảo',
                      idNumber: '001089003344',
                      dateOfBirth: '22/09/1989',
                      permanentAddress: '12 Hàng Bài, Hoàn Kiếm, Hà Nội',
                      issueDate: '01/08/2024',
                      issuePlace: 'BỘ CÔNG AN',
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const fallbackResult = await parseCccdWithGeminiVision({ frontUrl: sampleDataUrl });
    assert.equal(fallbackResult.ok, true);
    assert.equal(attemptedUrls.length, 2);
    assert.match(attemptedUrls[0], /\/models\/gemini-3\.5-flash-lite:generateContent/);
    assert.match(attemptedUrls[1], /\/models\/gemini-3\.5-flash:generateContent/);
    assert.equal(fallbackResult.data?.fullName, 'PHẠM QUỐC BẢO');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
    if (prevVite === undefined) delete process.env.VITE_GEMINI_API_KEY;
    else process.env.VITE_GEMINI_API_KEY = prevVite;
  }
});

test('parseQuotationWithGeminiVision supports Supabase URL and direct Gemini Vision fallback', async () => {
  const originalFetch = globalThis.fetch;
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevVite = process.env.VITE_GEMINI_API_KEY;

  try {
    delete process.env.GEMINI_API_KEY;
    process.env.VITE_GEMINI_API_KEY = 'test-vercel-quote-key';
    const pdfBytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://demo.supabase.co/')) {
        return new Response(pdfBytes, {
          status: 200,
          headers: { 'content-type': 'application/pdf' },
        });
      }
      if (url === '/api/extract-quotation') {
        return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } });
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      partnerName: 'Công ty TNHH Nội thất Thiên An',
                      taxCodeOrId: '0312345678',
                      phone: '0909123456',
                      items: [
                        {
                          name: 'Thi công vách gỗ MDF chống ẩm',
                          quantity: 20,
                          unit: 'm2',
                          unitPrice: 1200000,
                          totalAmount: 24000000,
                        },
                      ],
                      preTaxAmount: 24000000,
                      vatPercent: 8,
                      vatAmount: 1920000,
                      totalAmount: 25920000,
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const quoteResult = await parseQuotationWithGeminiVision(
      'https://demo.supabase.co/storage/v1/object/public/quotes/thien-an.pdf'
    );
    assert.equal(quoteResult.ok, true);
    assert.equal(quoteResult.data?.partnerName, 'Công ty TNHH Nội thất Thiên An');
    assert.equal(quoteResult.data?.totalAmount, 25920000);
    assert.equal(quoteResult.data?.items.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
    if (prevVite === undefined) delete process.env.VITE_GEMINI_API_KEY;
    else process.env.VITE_GEMINI_API_KEY = prevVite;
  }
});

test('imageSourceToBase64 & parseQuotationWithGeminiVision force application/pdf for scanned PDF magic bytes (%PDF) even with generic MIME and extract full stamped quotation fields', async () => {
  const originalFetch = globalThis.fetch;
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevVite = process.env.VITE_GEMINI_API_KEY;

  try {
    delete process.env.GEMINI_API_KEY;
    process.env.VITE_GEMINI_API_KEY = 'test-scanned-pdf-key';

    // %PDF-1.7 scanned PDF bytes served with application/octet-stream and no .pdf extension
    const scannedPdfBytes = new Uint8Array([
      37, 80, 68, 70, 45, 49, 46, 55, 10, 37, 226, 227, 207, 211, 10, 49, 32, 48, 32, 111, 98, 106,
    ]);
    const genericPdfFile = new File([scannedPdfBytes], 'bao-gia-nam-thinh-scan', {
      type: 'application/octet-stream',
    });

    const detected = await imageSourceToBase64(genericPdfFile);
    assert.ok(detected);
    assert.equal(detected.mimeType, 'application/pdf');
    assert.ok(detected.data.startsWith('JVBERi'));

    let capturedInlineMime = '';
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/extract-quotation') {
        return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } });
      }
      const parsedBody = JSON.parse(String(init?.body || '{}')) as {
        contents?: Array<{ parts?: Array<{ inlineData?: { mimeType?: string } }> }>;
      };
      const inlinePart = parsedBody.contents?.[0]?.parts?.find((p) => p.inlineData);
      capturedInlineMime = inlinePart?.inlineData?.mimeType || '';
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      partnerName: 'CÔNG TY TNHH NAM THỊNH',
                      taxCodeOrId: '0106789123',
                      address: 'Số 18 Nguyễn Xiển, Thanh Xuân, Hà Nội',
                      phone: '0988777666',
                      contactName: 'Nguyễn Văn Nam',
                      refCode: 'BG-NT/2026-08',
                      items: [
                        {
                          name: 'Cung cấp & lắp đặt kính cường lực 10mm',
                          quantity: 35,
                          unit: 'm2',
                          unitPrice: 950000,
                          totalAmount: 33250000,
                        },
                      ],
                      preTaxAmount: 33250000,
                      vatPercent: 8,
                      vatAmount: 2660000,
                      totalAmount: 35910000,
                      paymentTerms: 'Tạm ứng 50% khi đặt hàng, thanh toán 50% sau khi nghiệm thu',
                      bankAccountNumber: '0011004567890',
                      bankName: 'Vietcombank CN Sở Giao Dịch',
                      bankAccountHolder: 'CONG TY TNHH NAM THINH',
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const res = await parseQuotationWithGeminiVision(genericPdfFile, 'bao-gia-nam-thinh-scan');
    assert.equal(res.ok, true);
    assert.equal(capturedInlineMime, 'application/pdf');
    assert.equal(res.data?.partnerName, 'CÔNG TY TNHH NAM THỊNH');
    assert.equal(res.data?.taxCodeOrId, '0106789123');
    assert.equal(res.data?.refCode, 'BG-NT/2026-08');
    assert.equal(res.data?.paymentTerms, 'Tạm ứng 50% khi đặt hàng, thanh toán 50% sau khi nghiệm thu');
    assert.equal(res.data?.bankAccountNumber, '0011004567890');
    assert.equal(res.data?.totalAmount, 35910000);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
    if (prevVite === undefined) delete process.env.VITE_GEMINI_API_KEY;
    else process.env.VITE_GEMINI_API_KEY = prevVite;
  }
});

