'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const dir = path.join(__dirname, '..');
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(dir, 'dash-quality.js'), 'utf8'), context);

const { parseRepresentations, limitDash } = context.QuotaGuardDash;

const sampleMpd = `
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" minBufferTime="PT1.5S">
  <Period>
    <AdaptationSet mimeType="video/mp4" contentType="video">
      <Representation id="v180" width="320" height="180" bandwidth="200000">
        <BaseURL>180.mp4</BaseURL>
      </Representation>
      <Representation id="v360" width="640" height="360" bandwidth="600000">
        <BaseURL>360.mp4</BaseURL>
      </Representation>
      <Representation id="v720" width="1280" height="720" bandwidth="2500000">
        <BaseURL>720.mp4</BaseURL>
      </Representation>
    </AdaptationSet>
    <AdaptationSet mimeType="audio/mp4" contentType="audio">
      <Representation id="a1" bandwidth="64000">
        <BaseURL>audio.mp4</BaseURL>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>
`;

// Test 360p limit
let res = limitDash(sampleMpd, '360');
assert.equal(res.changed, true);
assert.equal(res.selected, 360);
assert.equal(res.fallbackLowest, false);
assert.ok(res.text.includes('id="v180"'), 'Should keep 180p');
assert.ok(res.text.includes('id="v360"'), 'Should keep 360p');
assert.ok(!res.text.includes('id="v720"'), 'Should remove 720p');
assert.ok(res.text.includes('id="a1"'), 'Audio must remain untouched');

// Test 240p limit
res = limitDash(sampleMpd, '240');
assert.equal(res.changed, true);
assert.equal(res.selected, 180);
assert.ok(res.text.includes('id="v180"'), 'Should keep 180p');
assert.ok(!res.text.includes('id="v360"'), 'Should remove 360p');
assert.ok(!res.text.includes('id="v720"'), 'Should remove 720p');

// Test Portrait DASH (e.g. 360x640 mobile video)
const portraitMpd = sampleMpd
  .replace('320" height="180', '180" height="320')
  .replace('640" height="360', '360" height="640')
  .replace('1280" height="720', '720" height="1280');
res = limitDash(portraitMpd, '360');
assert.equal(res.selected, 360);
assert.ok(res.text.includes('id="v360"'));
assert.ok(!res.text.includes('id="v720"'));

// Test fallback to lowest when all streams exceed target (e.g. only 720p/1080p exist)
const highOnlyMpd = sampleMpd
  .replace('width="320" height="180"', 'width="1280" height="720"')
  .replace('id="v180"', 'id="v720"')
  .replace('width="640" height="360"', 'width="1920" height="1080"')
  .replace('id="v360"', 'id="v1080"')
  .replace('width="1280" height="720"', 'width="2560" height="1440"')
  .replace('id="v720"', 'id="v1440"');
res = limitDash(highOnlyMpd, '360');
assert.equal(res.changed, true);
assert.equal(res.selected, 720);
assert.equal(res.fallbackLowest, true);
assert.ok(res.text.includes('id="v720"'));
assert.ok(!res.text.includes('id="v1080"'));
assert.ok(!res.text.includes('id="v1440"'));

// Test Facebook FBQualityLabel attributes without width/height
const fbLabelMpd = `
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011">
  <Period>
    <AdaptationSet contentType="video">
      <Representation id="fb_sd" FBQualityLabel="360p" FBQualityClass="sd" bandwidth="500000">
        <BaseURL>360.mp4</BaseURL>
      </Representation>
      <Representation id="fb_hd" FBQualityLabel="720w" FBQualityClass="hd" bandwidth="2000000">
        <BaseURL>720.mp4</BaseURL>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>`;
res = limitDash(fbLabelMpd, '360');
assert.equal(res.changed, true);
assert.equal(res.selected, 360);
assert.ok(res.text.includes('id="fb_sd"'));
assert.ok(!res.text.includes('id="fb_hd"'));

// Test Single Representation Stream (e.g. video only encoded in 720p)
const singleMpd = `
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011">
  <Period>
    <AdaptationSet contentType="video">
      <Representation id="only720" width="720" height="1280" bandwidth="1500000">
        <BaseURL>720.mp4</BaseURL>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>`;
res = limitDash(singleMpd, '240');
assert.equal(res.changed, false);
assert.equal(res.singleStream, true);
assert.equal(res.selected, 720);

// Test embedded Facebook GraphQL JSON
const fbGraphqlJson = JSON.stringify({
  data: {
    video: {
      id: "9988776655",
      dash_manifest: sampleMpd
    }
  }
});
res = limitDash(fbGraphqlJson, '360');
assert.equal(res.changed, true);
assert.ok(res.text.includes('id=\\"v180\\"'));
assert.ok(res.text.includes('id=\\"v360\\"'));
assert.ok(!res.text.includes('id=\\"v720\\"'));
assert.ok(res.text.includes('id=\\"a1\\"'));

// Test auto quality returns unchanged
res = limitDash(sampleMpd, 'auto');
assert.equal(res.changed, false);
assert.equal(res.text, sampleMpd);

// Test Radio Mode (audio only)
res = limitDash(sampleMpd, 'audio');
assert.equal(res.changed, true);
assert.equal(res.selected, 'audio');
assert.ok(!res.text.includes('id="v180"'), 'Should remove all video representations');
assert.ok(!res.text.includes('id="v360"'), 'Should remove all video representations');
assert.ok(!res.text.includes('id="v720"'), 'Should remove all video representations');
assert.ok(res.text.includes('id="a1"'), 'Audio representation must remain intact');

// Test Radio Mode when audio track is absent (must preserve lowest video as fallback and NOT report 'audio')
const videoOnlyMpd = `
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011">
  <Period>
    <AdaptationSet contentType="video">
      <Representation id="v240" width="320" height="240" bandwidth="200000"/>
      <Representation id="v720" width="1280" height="720" bandwidth="1500000"/>
    </AdaptationSet>
  </Period>
</MPD>`;
res = limitDash(videoOnlyMpd, 'audio');
assert.equal(res.changed, true);
assert.equal(res.audioFallback, true);
assert.equal(res.fallbackLowest, true);
assert.equal(res.selected, 240, 'Must accurately report lowest video resolution, not audio');
assert.ok(res.text.includes('id="v240"'), 'Must retain lowest video format');
assert.ok(!res.text.includes('id="v720"'), 'Must strip higher video formats');

// Regression: Multi-MPD GraphQL response with colliding IDs must scope per <MPD>
const multiMpdJson = JSON.stringify({
  items: [
    { dash_manifest: '<MPD><Period><AdaptationSet contentType="video"><Representation id="1" width="640" height="360" bandwidth="600000"/><Representation id="2" width="1280" height="720" bandwidth="2000000"/></AdaptationSet></Period></MPD>' },
    { dash_manifest: '<MPD><Period><AdaptationSet contentType="video"><Representation id="1" width="1280" height="720" bandwidth="2000000"/><Representation id="2" width="1920" height="1080" bandwidth="4000000"/></AdaptationSet></Period></MPD>' }
  ]
});
const multiRes = limitDash(multiMpdJson, '360');
assert.equal(multiRes.changed, true);
const multiParsed = JSON.parse(multiRes.text);
assert.ok(multiParsed.items[0].dash_manifest.includes('height="360"'), 'Video 1 keeps 360p');
assert.ok(!multiParsed.items[0].dash_manifest.includes('height="720"'), 'Video 1 strips 720p');
assert.ok(multiParsed.items[1].dash_manifest.includes('height="720"'), 'Video 2 keeps 720p lowest fallback despite colliding id="1"');
assert.ok(!multiParsed.items[1].dash_manifest.includes('height="1080"'), 'Video 2 strips 1080p');

// Regression: "audio" in surrounding JSON caption must not falsely trigger audio-only video stripping
const audioCaptionVideoOnly = JSON.stringify({
  caption: 'Great audio quality test without audio track',
  dash_manifest: '<MPD><Period><AdaptationSet contentType="video"><Representation id="v240" width="320" height="240" bandwidth="200000"/><Representation id="v720" width="1280" height="720" bandwidth="1500000"/></AdaptationSet></Period></MPD>'
});
const audioCaptionRes = limitDash(audioCaptionVideoOnly, 'audio');
assert.equal(audioCaptionRes.audioFallback, true, 'Must detect no real audio track in MPD despite caption text');
assert.ok(audioCaptionRes.text.includes('v240'), 'Must retain lowest video fallback');

// Regression: Muxed video+audio codecs must still be filtered as video representations
const muxedMpd = '<MPD><Period><AdaptationSet><Representation id="m360" width="640" height="360" codecs="avc1.4d401e,mp4a.40.2" bandwidth="600000"/><Representation id="m720" width="1280" height="720" codecs="avc1.4d401f,mp4a.40.2" bandwidth="2200000"/></AdaptationSet></Period></MPD>';
const muxedRes = limitDash(muxedMpd, '360');
assert.equal(muxedRes.changed, true);
assert.ok(muxedRes.text.includes('m360') && !muxedRes.text.includes('m720'), 'Muxed 720p must be stripped');

// Regression: mixed-codec DASH prefers H.264 (avc1) over AV1/VP9 under ceiling and strips empty AdaptationSets
const mixedCodecMpd = `
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011">
  <Period>
    <AdaptationSet mimeType="video/mp4" codecs="av01.0.01M.08">
      <Representation id="av1_256" width="456" height="256" bandwidth="160000"/>
      <Representation id="av1_720" width="1280" height="720" bandwidth="900000"/>
    </AdaptationSet>
    <AdaptationSet mimeType="video/mp4" codecs="avc1.4d401e">
      <Representation id="h264_360" width="640" height="360" bandwidth="550000"/>
      <Representation id="h264_720" width="1280" height="720" bandwidth="1800000"/>
    </AdaptationSet>
    <AdaptationSet mimeType="audio/mp4" codecs="mp4a.40.2">
      <Representation id="a1" bandwidth="64000"/>
    </AdaptationSet>
  </Period>
</MPD>`;
const mixedDashRes = limitDash(mixedCodecMpd, '360');
assert.equal(mixedDashRes.changed, true);
assert.equal(mixedDashRes.selected, 360);
assert.ok(mixedDashRes.text.includes('id="h264_360"') && !mixedDashRes.text.includes('av1_256'), 'Must prefer H.264 over AV1 256p under 360p ceiling');
assert.ok(!/codecs="av01[^"]*"[^>]*>\s*<\/AdaptationSet>/i.test(mixedDashRes.text), 'Empty AdaptationSet must be removed');

console.log('PASS: DASH master filtering, portrait/landscape, lowest fallback, Radio Mode, FBQualityLabel, single stream, audio preservation, GraphQL JSON');
