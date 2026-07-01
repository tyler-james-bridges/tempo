# Tempo Map

Upload a sheet-music PDF and return one JSON card with section-by-section BPM, time signatures, measure ranges, and tempo changes.

Author: Tyler (tmoney_145) / TempoMap
Price: $0.40 per map

## Endpoint

`POST /api/tempo-map`

Accepted inputs:

`pdfUrl` accepts a publicly reachable PDF URL.

`pdfBase64` accepts a base64-encoded PDF.

Multipart is also accepted with field `file`.

The endpoint is standalone, x402-gated on Base USDC, and does not require Convex or Clerk auth. Non-PDF, oversized, unparseable, or missing inputs return the same Tempo Map card shape with empty sections and a friendly summary.

## Card Contract

Returns pure JSON with `ok`, `type`, optional `title`, `sections`, `changes`, `summary`, and `mapJson`. Each section includes name, optional measure range, BPM, and time signature.

Scope is tempo-map extraction only. Do not add audio playback, accounts, cloud sync, batch processing, or sheet-music editing to this hack path.
