import assert from 'node:assert/strict';
import { launch, waitFor } from '../scripts/lib/browser.mjs';

const html = `<!DOCTYPE html>
<html>
<head><title>Badge Drag Test</title></head>
<body style="margin:24px;background:#111;">
  <div id="movie_player" style="position:relative;width:640px;height:360px;background:#222;">
    <video id="test-video" style="display:block;width:640px;height:360px;"></video>
  </div>
  <script>
    const player = document.getElementById('movie_player');
    for (const type of ['pointermove', 'pointerup']) {
      player.addEventListener(type, e => e.stopPropagation());
    }
  </script>
</body>
</html>`;

const browser = await launch({ extension: true });
try {
  let sw = null;
  await waitFor(async () => {
    for (const t of await browser.targets()) {
      if (t.type === 'service_worker' && t.url?.includes('background.js')) {
        try {
          const s = await browser.connect(t);
          const manifest = await s.eval('chrome.runtime?.getManifest?.()').catch(() => null);
          if (manifest?.name?.includes('QuotaGuard')) { sw = s; return true; }
          s.close();
        } catch (_) {}
      }
    }
    return false;
  }, 'QuotaGuard service worker');
  const page = await browser.page();

  page.ws.addEventListener('message', event => {
    const msg = JSON.parse(event.data);
    if (msg.method !== 'Fetch.requestPaused') return;
    page.send('Fetch.fulfillRequest', {
      requestId: msg.params.requestId,
      responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
      body: Buffer.from(html).toString('base64')
    }).catch(() => {});
  });

  await page.send('Fetch.enable', {
    patterns: [{ urlPattern: 'https://www.youtube.com/*', requestStage: 'Request' }]
  });

  const targetUrl = 'https://www.youtube.com/watch?v=drag-test';
  await page.send('Page.navigate', { url: targetUrl });
  await waitFor(
    () => page.eval("document.readyState==='complete' && document.documentElement.getAttribute('data-qg-site')==='youtube'").catch(() => false),
    'YouTube content script ready'
  );

  async function triggerBadge() {
    await page.eval(`document.dispatchEvent(new CustomEvent('qg-cap-applied', { detail: { quality: '360' } }))`);
    await waitFor(() => page.eval("!!document.querySelector('.qg-pill-badge')").catch(() => false), 'pill badge');
  }

  async function hoverPlayer() {
    const pt = await page.eval(`(() => {
      const r = document.getElementById('test-video').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
    await waitFor(() => page.eval("getComputedStyle(document.querySelector('.qg-pill-badge')).opacity === '1'").catch(() => false), 'badge visible on hover');
  }

  async function getState() {
    return page.eval(`(() => {
      const v = document.getElementById('test-video').getBoundingClientRect();
      const b = document.querySelector('.qg-pill-badge');
      const r = b.getBoundingClientRect();
      return {
        video: { left: v.left, top: v.top, right: v.right, bottom: v.bottom, width: v.width, height: v.height },
        badge: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 },
        dragging: b.classList.contains('qg-dragging'),
        text: b.textContent
      };
    })()`);
  }

  await triggerBadge();
  await hoverPlayer();
  const initial = await getState();
  assert.ok(initial.text.includes('360p'), `Expected 360p badge, got ${initial.text}`);

  // 1. Plain click without drag still cycles quality and does not save a position.
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: initial.badge.cx, y: initial.badge.cy, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: initial.badge.cx, y: initial.badge.cy, button: 'left', clickCount: 1 });
  await waitFor(async () => (await sw.eval("chrome.storage.local.get('settings')")).settings?.youtube?.quality === '480', 'click cycles quality to 480');
  const posAfterClick = await sw.eval("chrome.storage.local.get('badgePositions')");
  assert.equal(posAfterClick.badgePositions?.youtube, undefined, 'Click must not persist a drag position');

  // 2. Drag toward top-right corner.
  const startX = initial.badge.cx;
  const startY = initial.badge.cy;
  const targetX = initial.video.right - 36;
  const targetY = initial.video.top + 28;
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: startX, y: startY });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: startX, y: startY, button: 'left', clickCount: 1 });
  for (let i = 1; i <= 6; i++) {
    const x = startX + ((targetX - startX) * i) / 6;
    const y = startY + ((targetY - startY) * i) / 6;
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left' });
  }
  assert.equal(await page.eval("document.querySelector('.qg-pill-badge').classList.contains('qg-dragging')"), true, 'qg-dragging class must be active mid-drag');
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: targetX, y: targetY, button: 'left', clickCount: 1 });

  await waitFor(async () => Boolean((await sw.eval("chrome.storage.local.get('badgePositions')")).badgePositions?.youtube), 'persisted youtube badge position');
  const afterTopRight = await getState();
  assert.equal(afterTopRight.dragging, false, 'qg-dragging class must be cleared after drop');
  assert.ok(afterTopRight.badge.left > initial.badge.left + 300, 'Badge must move rightward');
  assert.ok(afterTopRight.badge.top < initial.badge.top - 150, 'Badge must move upward');
  assert.ok(afterTopRight.badge.left >= afterTopRight.video.left && afterTopRight.badge.right <= afterTopRight.video.right, 'Badge must stay horizontally inside video');
  assert.ok(afterTopRight.badge.top >= afterTopRight.video.top && afterTopRight.badge.bottom <= afterTopRight.video.bottom, 'Badge must stay vertically inside video');

  const storedTopRight = (await sw.eval("chrome.storage.local.get('badgePositions')")).badgePositions.youtube;
  assert.ok(storedTopRight.x > 0.7 && storedTopRight.y > 0.7, `Expected top-right normalized coords, got ${JSON.stringify(storedTopRight)}`);
  const qualityAfterDrag = (await sw.eval("chrome.storage.local.get('settings')")).settings.youtube.quality;
  assert.equal(qualityAfterDrag, '480', 'Dragging must not trigger click-to-cycle quality');

  // 3. Dragging far past the bottom-right corner clamps strictly inside the video frame.
  const drag2Start = { x: afterTopRight.badge.cx, y: afterTopRight.badge.cy };
  const drag2End = { x: afterTopRight.video.right + 400, y: afterTopRight.video.bottom + 400 };
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: drag2Start.x, y: drag2Start.y, button: 'left', clickCount: 1 });
  for (let i = 1; i <= 5; i++) {
    await page.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: drag2Start.x + ((drag2End.x - drag2Start.x) * i) / 5,
      y: drag2Start.y + ((drag2End.y - drag2Start.y) * i) / 5,
      button: 'left'
    });
  }
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: drag2End.x, y: drag2End.y, button: 'left', clickCount: 1 });
  await waitFor(async () => ((await sw.eval("chrome.storage.local.get('badgePositions')")).badgePositions?.youtube?.y ?? 1) < 0.1, 'bottom-right clamped persistence');
  const clamped = await getState();
  assert.ok(clamped.badge.right <= clamped.video.right && clamped.badge.bottom <= clamped.video.bottom, 'Clamped badge must stay inside video bottom-right');
  assert.ok(clamped.badge.left >= clamped.video.left && clamped.badge.top >= clamped.video.top, 'Clamped badge must stay inside video top-left');

  // 4. Resize player to portrait and verify badge stays inside resized frame.
  await page.eval(`(() => {
    const p = document.getElementById('movie_player');
    const v = document.getElementById('test-video');
    p.style.width = '320px'; p.style.height = '568px';
    v.style.width = '320px'; v.style.height = '568px';
    window.dispatchEvent(new Event('resize'));
  })()`);
  const resized = await getState();
  assert.ok(resized.badge.right <= resized.video.right && resized.badge.bottom <= resized.video.bottom, 'Badge must adapt inside resized portrait video');
  assert.ok(resized.badge.left > resized.video.left + 150, 'Badge must stay anchored near the right edge after resize');

  // 5. Reload page and confirm persisted position restores automatically.
  await page.send('Page.navigate', { url: targetUrl });
  await waitFor(
    () => page.eval("document.readyState==='complete' && document.documentElement.getAttribute('data-qg-site')==='youtube'").catch(() => false),
    'reloaded page ready'
  );
  await triggerBadge();
  const reloaded = await getState();
  assert.ok(reloaded.badge.left > reloaded.video.left + 400, 'Reloaded badge must restore near right edge');
  assert.ok(reloaded.badge.bottom > reloaded.video.bottom - 30, 'Reloaded badge must restore near bottom edge');

  console.log('PASS: On-video quality pill badge supports drag, click-to-cycle, frame clamping, resize adaptation, and per-site persistence');
} finally {
  await browser.close();
}
