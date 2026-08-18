import { NextResponse } from 'next/server';
import {
  HTTPFacilitatorClient,
  x402HTTPResourceServer,
  x402ResourceServer,
  type HTTPAdapter,
  type HTTPRequestContext,
} from '@x402/core/server';
import type { Network } from '@x402/core/types';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import {
  BUILDER_CODE,
  builderCodeResourceServerExtension,
  declareBuilderCodeExtension,
} from '@x402/extensions/builder-code';

const BASE_NETWORK: Network = 'eip155:8453';
const BASE_BUILDER_CODE = 'bc_jhxtiha3';
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const FACILITATOR_URL =
  process.env.X402_FACILITATOR_BASE || 'https://facilitator.payai.network';
const PAY_TO =
  process.env.TEMPO_MAP_PAY_TO || '0x668aDd9213985E7Fd613Aec87767C892f4b9dF1c';
const PREVIEW_MODE =
  process.env.X402_PREVIEW_MODE === '1' ||
  process.env.X402_PREVIEW_MODE === 'true';

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-payment, x-x402-payment',
  'access-control-expose-headers': 'x-payment-response, x-payment-required',
};

type JsonResult = { status?: number; body: unknown };

class RequestAdapter implements HTTPAdapter {
  constructor(private request: Request) {}
  getHeader(name: string) {
    return this.request.headers.get(name) || undefined;
  }
  getMethod() {
    return this.request.method;
  }
  getPath() {
    return new URL(this.request.url).pathname;
  }
  getUrl() {
    return this.request.url;
  }
  getAcceptHeader() {
    return this.request.headers.get('accept') || 'application/json';
  }
  getUserAgent() {
    return this.request.headers.get('user-agent') || '';
  }
}

function makeScheme() {
  const scheme = new ExactEvmScheme();
  scheme.registerMoneyParser(async (amount, network) => {
    if (network !== BASE_NETWORK) return null;
    return {
      amount: Math.round(amount * 1e6).toString(),
      asset: BASE_USDC,
      extra: { name: 'USD Coin', version: '2', decimals: 6 },
    };
  });
  return scheme;
}

let serverPromise: Promise<x402HTTPResourceServer> | null = null;

async function getServer() {
  if (!serverPromise) {
    serverPromise = (async () => {
      const resourceServer = new x402ResourceServer(
        new HTTPFacilitatorClient({ url: FACILITATOR_URL })
      )
        .register(BASE_NETWORK, makeScheme())
        .registerExtension(builderCodeResourceServerExtension);
      const httpServer = new x402HTTPResourceServer(resourceServer, {
        'POST /api/tempo-map': {
          accepts: [
            {
              scheme: 'exact',
              payTo: PAY_TO,
              price: '0.40',
              network: BASE_NETWORK,
            },
          ],
          description:
            'Tempo Map: extract BPM, time signatures, and tempo changes from sheet-music PDFs.',
          mimeType: 'application/json',
          extensions: {
            [BUILDER_CODE]: declareBuilderCodeExtension(BASE_BUILDER_CODE),
          },
          unpaidResponseBody: async () => ({
            contentType: 'application/json',
            body: {
              error: 'Payment required',
              price_usdc: 0.4,
              network: 'base',
            },
          }),
        },
      });
      await httpServer.initialize();
      return httpServer;
    })();
  }
  return serverPromise;
}

function responseFromInstruction(response: {
  status: number;
  headers: Record<string, string>;
  body?: unknown;
}) {
  return NextResponse.json(response.body ?? {}, {
    status: response.status,
    headers: { ...CORS_HEADERS, ...response.headers },
  });
}

export function preflight() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function withPayment(
  request: Request,
  handler: () => Promise<JsonResult>
) {
  const adapter = new RequestAdapter(request);
  const context: HTTPRequestContext = {
    adapter,
    path: adapter.getPath(),
    method: adapter.getMethod(),
    paymentHeader:
      adapter.getHeader('x-payment') || adapter.getHeader('x-x402-payment'),
  };

  if (!PREVIEW_MODE) {
    const payment = await (await getServer()).processHTTPRequest(context);
    if (payment.type === 'payment-error')
      return responseFromInstruction(payment.response);

    const result = await handler();
    const status = result.status ?? 200;
    const body = JSON.stringify(result.body);
    if (payment.type !== 'payment-verified' || status >= 400) {
      return new NextResponse(body, {
        status,
        headers: { ...CORS_HEADERS, 'content-type': 'application/json' },
      });
    }
    const settlement = await (
      await getServer()
    ).processSettlement(
      payment.paymentPayload,
      payment.paymentRequirements,
      payment.declaredExtensions,
      { request: context, responseBody: Buffer.from(body) }
    );
    if (!settlement.success) {
      return NextResponse.json(
        {
          error: 'Payment settlement failed',
          detail: settlement.errorMessage || settlement.errorReason,
        },
        { status: 402, headers: CORS_HEADERS }
      );
    }
    return new NextResponse(body, {
      status,
      headers: {
        ...CORS_HEADERS,
        ...settlement.headers,
        'content-type': 'application/json',
      },
    });
  }

  const result = await handler();
  return NextResponse.json(result.body, {
    status: result.status ?? 200,
    headers: CORS_HEADERS,
  });
}
