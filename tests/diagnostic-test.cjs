'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Diagnostics = require('../runtime/diagnostic-manager.js');
const manifestVersion = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8')).version;

(async () => {
  console.log('Testing QuotaGuard Local Diagnostic Engine (CG-103)...');

  // 1. URL Sanitization
  const sensitiveUrl = 'https://video.xx.fbcdn.net/v/t39.30808-6/12345.mp4?bytestart=0&byteend=500000&efg=secret_token_123&oh=00_AYB_xyz';
  const sanitized = Diagnostics.sanitizeUrl(sensitiveUrl);
  assert.ok(!sanitized.includes('secret_token'), 'Tokens must be redacted');
  assert.ok(!sanitized.includes('bytestart'), 'Query parameters must be stripped');
  assert.ok(sanitized.startsWith('https://video.xx.fbcdn.net/v/'), 'Origin and path prefix must be preserved');

  // 2. Allowlisted details sanitization
  const dirtyDetails = {
    requested: '360',
    selected: '360',
    decodedRes: 360,
    offered: ['240', '360', '720'],
    url: sensitiveUrl,
    privateCookie: 'auth_session=abcdef123456',
    userSearchQuery: 'private search topic'
  };
  const cleanDetails = Diagnostics.sanitizeDetails(dirtyDetails);
  assert.equal(cleanDetails.requested, '360');
  assert.equal(cleanDetails.selected, '360');
  assert.equal(cleanDetails.decodedRes, 360);
  assert.deepEqual(cleanDetails.offered, ['240', '360', '720']);
  assert.ok(!cleanDetails.privateCookie, 'Private cookie must be discarded');
  assert.ok(!cleanDetails.userSearchQuery, 'Search query must be discarded');
  assert.ok(cleanDetails.sanitizedUrl.startsWith('https://video.xx.fbcdn.net/'), 'URL must be sanitized');

  // 3. Recording events & rate-limiting
  await Diagnostics.clear();
  Diagnostics.setLevel('basic');

  for (let i = 0; i < 4; i++) {
    const recorded = await Diagnostics.recordEvent({
      platform: 'facebook',
      surface: 'feed',
      operation: 'manifest_filter',
      outcome: 'success',
      reasonCode: 'FILTERED_TO_360',
      details: { requested: '360', selected: '360' }
    });
    assert.equal(recorded, true, `Event ${i} within limit must be recorded`);
  }

  // 5th event in window
  const fifth = await Diagnostics.recordEvent({
    platform: 'facebook',
    surface: 'feed',
    operation: 'manifest_filter',
    outcome: 'success',
    reasonCode: 'FILTERED_TO_360'
  });
  assert.equal(fifth, true);

  // 6th event in same second window -> must be rate limited!
  const sixth = await Diagnostics.recordEvent({
    platform: 'facebook',
    surface: 'feed',
    operation: 'manifest_filter',
    outcome: 'success',
    reasonCode: 'OVER_LIMIT'
  });
  assert.equal(sixth, false, '6th event in window must be throttled');

  // 4. Retrieve events and filters
  const events = await Diagnostics.getEvents({ platform: 'facebook' });
  assert.equal(events.length, 5);
  assert.equal(events[0].platform, 'facebook');
  assert.equal(events[0].outcome, 'success');
  assert.equal(events[0].version, manifestVersion);

  // 5. Export JSON
  const exported = await Diagnostics.exportRedactedJSON();
  const parsed = JSON.parse(exported);
  assert.equal(parsed.generator, 'QuotaGuard Diagnostic Engine');
  assert.equal(parsed.eventCount, 5);
  assert.ok(Array.isArray(parsed.events));

  // 6. Level 'off' disables logging
  Diagnostics.setLevel('off');
  const blocked = await Diagnostics.recordEvent({
    platform: 'youtube',
    operation: 'innertube_filter',
    outcome: 'success',
    reasonCode: 'CAPPED_360'
  });
  assert.equal(blocked, false, 'When level is off, no events should be recorded');

  console.log('PASS: Local Diagnostic Engine (CG-103) tests');
})();
