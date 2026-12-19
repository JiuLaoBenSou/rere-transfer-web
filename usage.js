import {apiURL} from './app-config.js?v=firstfile1';
export class UsageReporter {
 constructor(room,{fetcher=globalThis.fetch?.bind(globalThis),url=apiURL,enabled=globalThis.location?.protocol==='https:'}={}){this.room=room;this.fetcher=fetcher;this.url=url;this.enabled=enabled;this.pending=new Set();this.done=new Set();}
 async send(data){
  if(!this.enabled||!this.room?.group)return false;
  const key=JSON.stringify(data);if(this.done.has(key)||this.pending.has(key)||this.done.size>=500)return false;
  this.pending.add(key);
  try{const response=await this.fetcher(this.url('/api/groups/'+this.room.roomId+'/usage'),{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+this.room.token},body:JSON.stringify(data),referrerPolicy:'no-referrer',signal:AbortSignal.timeout(3000)});if(response.ok)this.done.add(key);return response.ok;}catch{return false;}finally{this.pending.delete(key);}
 }
 connection(peerId){void this.send({event:'connection',peerId});}
 fileReceived(id){void this.send({event:'fileReceived',id});}
}

// One ephemeral visit per active web document, independent of room and device IDs.
export function webProgress({testUsage, desktopApp, page=globalThis.location, referrer=globalThis.document?.referrer, fetcher=globalThis.fetch?.bind(globalThis), url=apiURL}) {
  if (desktopApp || page?.protocol!=='https:' || !globalThis.crypto?.randomUUID || !fetcher) return () => {};
  const entry = page.pathname.endsWith('/transfer-photos-from-iphone-to-pc.html') ? 'photos' : 'home';
  let source = 'other';
  try {
    if (new URL(page.href).searchParams.get('via')==='qr') source='qr';
    else if (/^(?:www\.)?(?:google\.[a-z]{2,3}(?:\.[a-z]{2})?|bing\.com|baidu\.com|duckduckgo\.com)$/.test(new URL(referrer).hostname)) source='search';
  } catch { /* unknown source, never transmit a referrer */ }
  const visit = crypto.randomUUID(), bucket = testUsage ? 'test':'production';
  let day, high = -1;
  return stage => {
    const rank = ['opened','connected','completed'].indexOf(stage);
    if (rank <= high) return;
    high = rank;
    day ||= new Date().toISOString().slice(0,10);
    void (async () => {
      try {
        await fetcher(url('/api/web-progress'), {method:'POST', credentials:'omit', referrerPolicy:'no-referrer',
          keepalive:true, headers:{'Content-Type':'application/json'},
          body:JSON.stringify({visit,day,entry,source,stage,bucket})});
      } catch { /* never block transfers on telemetry */ }
    })();
  };
}
