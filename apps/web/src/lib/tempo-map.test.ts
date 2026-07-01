import test from 'node:test';
import assert from 'node:assert/strict';

import {
  formatTempoMapCard,
  gracefulTempoMapCard,
  isPrivateNetworkAddress,
  isPdf,
  parseClaudeTempoResponse,
  resolvePublicPdfUrl,
} from './tempo-map';

test('detects PDF buffers', () => {
  assert.equal(isPdf(Buffer.from('%PDF-1.7')), true);
  assert.equal(isPdf(Buffer.from('not pdf')), false);
});

test('rejects private or non-HTTPS PDF URLs', async () => {
  assert.equal(isPrivateNetworkAddress('127.0.0.1'), true);
  assert.equal(isPrivateNetworkAddress('192.168.1.10'), true);
  assert.equal(isPrivateNetworkAddress('8.8.8.8'), false);
  assert.equal(
    (await resolvePublicPdfUrl('http://example.com/file.pdf')).ok,
    false
  );
  assert.equal(
    (await resolvePublicPdfUrl('https://localhost/file.pdf')).ok,
    false
  );
});

test('parses Claude JSON arrays and normalizes sections', () => {
  const parsed = parseClaudeTempoResponse(
    '```json\n[{"name":"Opener","tempo":144,"beats":4,"measure_start":1,"measure_end":32}]\n```'
  );
  assert.deepEqual(parsed.sections, [
    { name: 'Opener', measures: '1-32', bpm: 144, timeSig: '4/4' },
  ]);
});

test('parses explanatory JSON and tempo strings', () => {
  const parsed = parseClaudeTempoResponse(
    'Here is the map: {"sections":[{"name":"MCM OTL 2007","tempo":"q=180","time_signature":"11/16","measures":"1-25"}]}'
  );
  assert.deepEqual(parsed.sections, [
    { name: 'MCM OTL 2007', measures: '1-25', bpm: 180, timeSig: '11/16' },
  ]);
});

test('formats tempo map summary and changes', () => {
  const card = formatTempoMapCard({
    title: 'Show Piece',
    sections: [
      { name: 'A', measures: '1-16', bpm: 72, timeSig: '4/4' },
      { name: 'B', measures: '17-32', bpm: 120, timeSig: '3/4' },
    ],
  });
  assert.equal(card.title, 'Show Piece');
  assert.equal(card.changes.length, 1);
  assert.match(card.summary, /2 sections, 72->120 BPM/);
});

test('graceful cards keep the Tempo Map shape', () => {
  const card = gracefulTempoMapCard('Upload a PDF.');
  assert.equal(card.ok, true);
  assert.equal(card.type, 'tempo_map');
  assert.deepEqual(card.sections, []);
});
