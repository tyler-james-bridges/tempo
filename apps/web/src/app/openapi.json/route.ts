export const dynamic = 'force-static';

const BASE = 'https://tempomap.app';

function buildSpec() {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Tempo Map',
      version: '1.0.0',
      description:
        'x402-paid sheet-music PDF tempo extraction. Agents can upload or reference a PDF and receive a tempo_map card with BPM, time signatures, sections, and changes.',
      'x-guidance':
        'Call POST /api/tempo-map with pdfBase64 for best reliability, or pdfUrl for a public HTTPS PDF. The route is payable with x402 on Base USDC and returns a tempo_map card. Invalid, oversized, private-network, or unparseable PDFs still return card-shaped JSON.',
      contact: { url: BASE },
    },
    servers: [{ url: BASE }],
    paths: {
      '/api/tempo-map': {
        post: {
          operationId: 'tempo_map',
          summary: 'Extract a tempo map from a sheet-music PDF',
          tags: ['Music', 'PDF', 'x402'],
          'x-payment-info': {
            price: { mode: 'fixed', currency: 'USD', amount: '0.400000' },
            protocols: [{ x402: {} }],
          },
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    pdfBase64: {
                      type: 'string',
                      description: 'Base64-encoded PDF bytes.',
                    },
                    pdfUrl: {
                      type: 'string',
                      format: 'uri',
                      description: 'Public HTTPS PDF URL.',
                    },
                  },
                  oneOf: [
                    { required: ['pdfBase64'] },
                    { required: ['pdfUrl'] },
                  ],
                  additionalProperties: false,
                },
              },
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  properties: { file: { type: 'string', format: 'binary' } },
                  required: ['file'],
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Tempo Map card',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['ok', 'type', 'sections', 'changes', 'summary'],
                    properties: {
                      ok: { type: 'boolean' },
                      type: { const: 'tempo_map' },
                      title: { type: 'string' },
                      sections: { type: 'array', items: { type: 'object' } },
                      changes: { type: 'array', items: { type: 'object' } },
                      summary: { type: 'string' },
                      mapJson: { type: 'object' },
                    },
                  },
                },
              },
            },
            '402': { description: 'Payment Required' },
          },
        },
      },
    },
  };
}

export async function GET() {
  return new Response(JSON.stringify(buildSpec(), null, 2), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    },
  });
}
