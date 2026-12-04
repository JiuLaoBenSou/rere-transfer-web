import { apiURL } from './app-config.js?v=streamhash2';
import { deviceKind } from './device-profile.js?v=streamhash2';

const HIDE = 'rere-hide-nearby-v1';

export class NearbyClient {
  constructor(profile, onUpdate) {
    this.profile = profile;
    this.onUpdate = onUpdate;
    this.token = crypto.randomUUID().replaceAll('-', '');
    this.active = false;
    this.autoConnect = true;
    this.snapshots = [];
    try {
      this.hidden = profile.storage?.getItem(HIDE) === '1';
      profile.storage?.removeItem('rere-remembered-devices-v1');
      profile.storage?.removeItem('rere-remembered-browser-v1');
    } catch {}
  }
  async request(action, fields = {}, options = {}) {
    const response = await fetch(apiURL('/api/nearby'), {
      method:'POST',
      headers:{'Content-Type':'application/json', Authorization:'Bearer '+this.token},
      body:JSON.stringify({action, kind:deviceKind(), visible:!this.hidden,
        ...(action==='snapshot'?{browser:this.profile.id, alias:this.profile.alias, autoConnect:this.autoConnect&&!this.pairing}:{}), ...fields}),
      ...(options.keepalive?{keepalive:true}:{signal:AbortSignal.timeout(8000)})
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  }
  async setHidden(hidden) {
    this.hidden = hidden;
    try { this.profile.storage?.setItem(HIDE, hidden?'1':'0'); } catch {}
    this.onUpdate();
    if (hidden) {
      await Promise.resolve(this.pending);
      if (this.hidden) await this.request('leave').catch(()=>{});
    }
    this.refresh();
  }
  start() { if (!this.active) { this.active = true; this.refresh(); } }
  stop() {
    if (!this.active) return;
    this.active = false;
    clearTimeout(this.timer);
    Promise.resolve(this.pending).then(()=>{if(!this.active) return this.request('leave',{}, {keepalive:true});}).catch(()=>{});
  }
  refresh() {
    if (!this.active || this.pending) return;
    clearTimeout(this.timer);
    this.pending = this.request('snapshot').then(result=>{
      if (!this.active) return;
      this.snapshots = result.snapshots;
      this.id = result.id;
      this.error = false;
    }).catch(()=>{
      this.snapshots = [];
      this.error = true;
    }).finally(()=>{
      this.pending = null;
      if (!this.active) return;
      this.timer = setTimeout(()=>this.refresh(), document.hidden||this.error?15000:3000);
      this.onUpdate();
    });
  }
}
