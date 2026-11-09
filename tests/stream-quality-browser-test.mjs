import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {launch,root,waitFor} from '../scripts/lib/browser.mjs';
const browser=await launch();
try {
  const page=await browser.page();
  for(const site of ['twitch','kick']) {
    const html=`<!doctype html><style>body{margin:20px;background:#17191f;color:white;font:16px system-ui}button,label{display:block;margin:5px;padding:8px}video{width:320px;height:180px}[hidden]{display:none!important}</style><button id="unrelated" aria-label="Settings">Account settings</button><div class="video-player" data-testid="video-player"><video></video><button class="qg-pill-badge">360p · Above target</button><button id="gear" data-a-target="player-settings-button" aria-label="Settings">Player settings</button><div id="menu" hidden><button id="quality-menu" data-a-target="player-settings-menu-item-quality">Quality</button><button id="close">Close player</button></div><div id="choices" hidden></div></div>`;
    await page.send('Page.navigate',{url:'data:text/html,'+encodeURIComponent(html)});
    await waitFor(()=>page.eval("document.readyState==='complete'"),'quality fixture');
    await page.eval(`(()=>{
      window.actions={gear:0,quality:0,close:0,unrelated:0,picks:[]};
      document.getElementById('unrelated').onclick=()=>actions.unrelated++;
      document.getElementById('close').onclick=()=>actions.close++;
      document.getElementById('gear').onclick=()=>{actions.gear++;const menu=document.getElementById('menu');menu.hidden=!menu.hidden;document.getElementById('choices').hidden=true;document.getElementById('quality-menu').hidden=false;};
      document.getElementById('quality-menu').onclick=()=>{actions.quality++;document.getElementById('choices').hidden=false;document.getElementById('quality-menu').hidden=true;};
      const menu=document.getElementById('menu');menu.setAttribute('data-a-target','player-settings-menu');menu.append(document.getElementById('choices'));
      if(${JSON.stringify(site)}==='twitch')document.body.append(menu);
      for(const text of ['Auto','1080p60 (Source)','720p60','480p','360p','Audio Only']) {
        const option=document.createElement(${JSON.stringify(site==='twitch'?'label':'button')});
        if(${JSON.stringify(site)}==='twitch'){const input=document.createElement('input');input.type='radio';input.name='quality';option.append(input);}
        else option.setAttribute('role','menuitemradio');
        option.append(document.createTextNode(text));option.onclick=event=>{if(event.target.tagName!=='INPUT'){actions.picks.push(text);document.getElementById('menu').hidden=true;}};document.getElementById('choices').append(option);
      }
    })()`);
    await page.eval(fs.readFileSync(path.join(root,'stream-quality.js'),'utf8'));
    const options=await page.eval(`(async()=>{window.quality=new QuotaGuardStreamQuality.NativeQuality('${site}');return quality.operate(document.querySelector('video'));})()`);
    assert.deepEqual(options.options.map(option=>option.value),['auto','1080p60','720p60','480p','360p','audio']);
    await page.eval("quality.operate(document.querySelector('video'),'360p')");
    assert.deepEqual(await page.eval('window.actions.picks'),['360p']);
    const refused=await page.eval("quality.operate(document.querySelector('video'),'240p').then(()=>false,error=>error.message)");
    assert.match(refused,/does not offer/);
    const actions=await page.eval('window.actions');assert.equal(actions.close,0);assert.equal(actions.unrelated,0);
    assert.ok(actions.gear<=6,'At most one open/close per operation');assert.equal(actions.quality,3);assert.equal(await page.eval("document.getElementById('menu').hidden"),true,'Menus opened by detection are closed');
    await page.eval("quality.operate(document.querySelector('video'),'audio')");
    assert.deepEqual(await page.eval('window.actions.picks'),['360p','Audio Only']);
    const actual=await page.eval("quality.status(document.querySelector('video')).actual");assert.equal(actual,null,'An option click must not fabricate decoded resolution');
    await page.eval("document.getElementById('gear').click();document.getElementById('quality-menu').click();quality.operate(document.querySelector('video'));");
    assert.equal(await page.eval("document.getElementById('menu').hidden"),false,'A pre-existing user menu remains open');
    console.log(`PASS: ${site} native quality DOM discovery, fps labels, unavailable rejection, audio option, scoped clicks and no fabricated resolution`);
  }
}finally{await browser.close();}
