/* Media panel consumes the same core settings and status as the popup. */
(() => {
  'use strict';
  globalThis.QuotaGuardCoreQualityUI = function() {
    const section=document.getElementById('stream-quality-controls');
    const select=document.getElementById('stream-quality'),retry=document.getElementById('quality-refresh'),state=document.getElementById('quality-state');
    let site=null;
    async function target() {const [tab]=await chrome.tabs.query({active:true,currentWindow:true});return tab;}
    select.onchange=async()=>{
      const result=await chrome.runtime.sendMessage({type:'qg-setting',site,key:'quality',value:select.value});
      if(!result?.ok)state.textContent='Could not save the quality ceiling.';
    };
    retry.onclick=async()=>{try{const tab=await target();if(tab?.id)await chrome.tabs.sendMessage(tab.id,{type:'qg-quality-retry'});}catch(_){state.textContent='Reload this tab to retry quality selection.';}};
    return {async update(result) {
      const core=result?.core; section.hidden=!core;
      if(!core)return;
      site=core.site;
      if(document.activeElement!==select) {
        const options=[...QuotaGuard.QUALITY_OPTIONS[site]];
        if(!options.includes(core.requestedQuality))options.unshift(core.requestedQuality);
        select.replaceChildren(...options.map(value=>{const option=document.createElement('option');option.value=value;option.textContent=value==='audio'?'Audio only · Where offered':value==='auto'?'Auto · No cap':value+'p maximum';option.disabled=value==='audio' && QuotaGuard.CAPABILITIES[site].qualityAdapter==='native' && !core.availableQualities?.some(item=>item.value==='audio');return option;}));
        select.value=core.requestedQuality;
      }
      select.disabled=!core.enabled || core.strictBlock;
      retry.hidden=!(core.enforcement?.canRetry || core.enforcement?.state==='failed');
      state.textContent=core.quality+(core.enforcement?.note?' · '+core.enforcement.note:'');
    }};
  };
})();
