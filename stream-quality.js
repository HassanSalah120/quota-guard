/* Explicit, scoped native quality-menu operations for Twitch/Kick only. */
(() => {
  'use strict';
  const visible = element => element?.isConnected && element.getClientRects().length && getComputedStyle(element).display !== 'none' && getComputedStyle(element).visibility !== 'hidden';
  const label = element => (element.getAttribute('aria-label') || element.textContent || '').replace(/\s+/g,' ').trim();
  function value(text) {
    if (/^(auto|automatic|تلقائي)(?:\s|$)/i.test(text)) return 'auto';
    if (/^(audio only|audio_only|صوت فقط)$/i.test(text)) return 'audio';
    if (/^(source|original|المصدر)(?:\s|$)/i.test(text)) return 'source';
    const match = /^[✓✔●•\s]*(\d{3,4})p(?:\s*(\d{2,3}))?/i.exec(text);
    return match ? match[1]+'p'+(match[2] || '') : null;
  }
  class NativeQuality {
    constructor(site) {this.site=site;this.options=[];this.selected=null;this.busy=false;this.note='Read the native player qualities to choose a setting.';}
    scope(video) {
      if (!video?.isConnected) throw new Error('Start a video first.');
      const named=video.closest('[data-a-target="video-player"],.video-player,.video-player__container,[data-testid="video-player"],#video-player,.video-js');
      const gearSel = '[data-a-target="player-settings-button"],[data-testid="quality-button"],button[aria-label*="settings" i],button[aria-label*="quality" i],button[title*="settings" i],button[title*="quality" i]';
      if(named && named.querySelector(gearSel)) return named;
      // A small ancestor scope prevents matching site navigation/settings buttons.
      let parent=video.parentElement;
      for(let depth=0;parent && depth<4;depth++,parent=parent.parentElement) {
        if(parent.querySelector(gearSel))return parent;
      }
      throw new Error('Native player settings were not found. Open a stream or VOD, then try again.');
    }
    async wait(check, isCurrent = () => true) {
      for(let attempt=0;attempt<25;attempt++) {if(!isCurrent())throw new Error('Quality policy changed.');const result=check();if(result)return result;await new Promise(resolve=>setTimeout(resolve,60));}
      throw new Error('The native quality menu did not open. Use the player gear → Quality, then try again.');
    }
    actions(scope) {
      const scopes=[scope];
      // Twitch portals its native settings outside video-player__container.
      // Accept only its exact settings target, and only a single visible menu.
      if(this.site==='twitch' && scope.querySelector('[data-a-target="player-settings-button"]')) {
        const portals=[...document.querySelectorAll('[data-a-target="player-settings-menu"]')].filter(visible);
        if(portals.length===1 && !scope.contains(portals[0]))scopes.push(portals[0]);
      }
      return [...new Set(scopes.flatMap(root=>[...root.querySelectorAll('button,[role="menuitem"],[role="menuitemradio"],[role="radio"],[role="option"],label')]))].filter(element=>visible(element) && !element.closest('.qg-pill-badge,.qg-play-chip'));
    }
    async open(video, isCurrent) {
      if(!isCurrent())throw new Error('Quality policy changed.');
      const scope=this.scope(video);
      const options=()=>this.actions(scope).filter(element=>value(label(element)) &&
        (element.matches('[role="menuitemradio"],[role="radio"],[role="option"],label') || element.closest('[data-a-target="player-settings-menu"],[role="menu"],.vjs-menu')) &&
        !element.querySelector('button,[role="menuitemradio"],[role="radio"]'));
      if(options().some(element=>value(label(element))!=='auto')) return {scope,elements:options()};
      const gear=scope.querySelector('[data-a-target="player-settings-button"]') || this.actions(scope).find(element=>/^(?:player |video )?(?:settings|الإعدادات)$/i.test(element.getAttribute('aria-label') || element.getAttribute('title') || ''));
      if(!gear || !visible(gear)) throw new Error('Native player gear is unavailable. Move the pointer over the video and try again.');
      let quality=this.actions(scope).find(element=>element.matches('[data-a-target="player-settings-menu-item-quality"]') || /^(quality|video quality|الجودة|جودة الفيديو)(?:\s|$)/i.test(label(element)));
      if(!quality) {
        this.openedGear=gear;
        this.openedScope=scope;
        gear.click();
        quality=await this.wait(()=>this.actions(scope).find(element=>element.matches('[data-a-target="player-settings-menu-item-quality"]') || /^(quality|video quality|الجودة|جودة الفيديو)(?:\s|$)/i.test(label(element))),isCurrent);
      }
      if(!isCurrent())throw new Error('Quality policy changed.');
      quality.click();
      const elements=await this.wait(()=>options().length?options():null,isCurrent);
      return {scope,elements};
    }
    async operate(video, requested = null, isCurrent = () => true) {
      if(this.busy) throw new Error('A quality operation is already running.');
      this.busy=true;
      try {
        const {elements}=await this.open(video,isCurrent);
        const mapped=elements.map(element=>({element,value:value(label(element)),label:label(element)}));
        this.options=[...new Map(mapped.map(item=>[item.value,{value:item.value,label:item.label}])).values()];
        if(!isCurrent()) throw new Error('Quality policy changed.');
        if(typeof requested==='function') requested=requested(this.options);
        const checked=mapped.find(item=>item.element.matches('[aria-checked="true"],[aria-selected="true"],input:checked') || item.element.querySelector('input:checked'));
        this.selected=checked?.value || null;
        if(requested!==null) {
          const target=mapped.find(item=>item.value===requested);
          if(!target) throw new Error('This stream does not offer '+requested+'. Choose an available quality.');
          if(!visible(target.element) || !video.isConnected)throw new Error('The player changed during quality selection. Read its qualities again.');
          if(checked?.value===requested) {this.note='The native player already has this quality selected. Actual decoded resolution is shown separately.';return this.status(video);}
          target.element.click();
          let confirmed = mapped.find(item=>item.element.matches('[aria-checked="true"],[aria-selected="true"],input:checked') || item.element.querySelector('input:checked'));
          if (!confirmed || confirmed.value !== requested) {
            await Promise.resolve();
            confirmed = mapped.find(item=>item.element.matches('[aria-checked="true"],[aria-selected="true"],input:checked') || item.element.querySelector('input:checked'));
          }
          this.selected=confirmed?.value || requested; // Native selection is separate from decoded verification.
          this.note='Requested '+target.label+'. Actual decoded resolution is shown separately; buffered playback may take time to change.';
        } else this.note='Choose one of this stream’s available qualities. Buffered playback may take time to change.';
        return this.status(video);
      } catch(error) {this.note=error.message;throw error;}
      finally {
        // Close only a menu this operation opened; never a pre-existing user menu.
        if(this.openedGear?.isConnected) {
          try {
            const scope=this.openedScope;
            if(this.actions(scope).some(element=>value(label(element))!==null || element.matches('[data-a-target="player-settings-menu-item-quality"]')))this.openedGear.click();
          }catch(_){}
        }
        this.openedGear=null;this.openedScope=null;this.busy=false;
      }
    }
    status(video) {return {options:this.options,selected:this.selected,busy:this.busy,note:this.note,actual:video?.videoWidth && video?.videoHeight ? `${video.videoWidth}×${video.videoHeight}` : null};}
    reset() {this.options=[];this.selected=null;this.note='Player changed. Read its qualities to refresh the available list.';}
  }
  globalThis.QuotaGuardStreamQuality={NativeQuality,value};
})();
