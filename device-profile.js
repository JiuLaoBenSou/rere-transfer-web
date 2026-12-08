// Codex / 2026-10-26. Browser-local names and room-scoped re-entry credentials.
import {getLanguage} from './i18n.js?v=pair-dialog2';
const KEY='rere-device-profile-v1';
const kitchenNames={
 'zh-CN':['平底锅','盘子','碗','勺子','筷子','锅铲'],
 'zh-TW':['平底鍋','盤子','碗','湯匙','筷子','鍋鏟'],
 en:['Kettle','Mug','Toaster','Skillet','Whisk','Teapot'],
 ja:['急須','湯のみ','お茶碗','しゃもじ','お弁当箱','せいろ'],
 ko:['뚝배기','밥그릇','국자','수저','주전자','찜기'],
 es:['Cafetera','Taza','Paellera','Mortero','Jarra','Cazuela'],
 fr:['Cocotte','Bol','Fouet','Crêpière','Théière','Marmite'],
 de:['Teekanne','Tasse','Backblech','Kochlöffel','Schneebesen','Kochtopf'],
 pt:['Chaleira','Caneca','Frigideira','Colher','Panela','Cafeteira'],
};
// Each locale has its own kitchen theme, not six literal translations.
// Array slots identify the same devices; canonical room names stay unchanged.
// Missing customName supports rooms created before name-origin metadata existed.
export function deviceLabel(peer,language=getLanguage()){
 const label=peer?.label||'';if(peer?.customName)return label;
 const match=/^(平底锅|盘子|碗|勺子|筷子|锅铲)( \d+)?$/.exec(label);
 if(!match)return label;
 return (kitchenNames[language]||kitchenNames.en)[kitchenNames['zh-CN'].indexOf(match[1])]+(match[2]||'');
}
export function deviceKind(nav=globalThis.navigator||{}){
 const ua=nav.userAgent||'',platform=nav.userAgentData?.platform||nav.platform||'';
 if(/iPhone/i.test(ua))return'iPhone';if(/iPad/i.test(ua)||(/Mac/i.test(platform+ua)&&nav.maxTouchPoints>1))return'iPad';
 if(/Android/i.test(ua))return'Android';if(/Win/i.test(platform+ua))return'Windows';if(/Mac/i.test(platform+ua))return'Mac';if(/Linux/i.test(platform+ua))return'Linux';return'浏览器';
}
export class DeviceProfile {
 constructor(storage){if(storage===undefined)try{storage=globalThis.localStorage;}catch{}this.storage=storage;const data=this.read();this.id=/^[a-f0-9]{32}$/.test(data.id)?data.id:crypto.randomUUID().replaceAll('-','');if(data.id!==this.id)this.save({...data,id:this.id});}
 read(){try{const value=JSON.parse(this.storage?.getItem(KEY)||'{}');return value&&typeof value==='object'?value:{};}catch{return{};}}
 save(value){try{this.storage?.setItem(KEY,JSON.stringify(value));}catch{}}
 get alias(){const n=parseInt(this.id.slice(0,8),16), suffix=String(parseInt(this.id.slice(8,16),16)%10000).padStart(4,'0');return kitchenNames['zh-CN'][n%6]+' '+suffix;}
 joinData(roomId){const data=this.read(),room=data.rooms?.[roomId];return{kind:deviceKind(),alias:this.alias,features:['chat-v1'],...(data.label?{label:data.label}:{}),...(room&&(room.expiresAt===null||room.expiresAt>Date.now())?{resumeToken:room.token}:{})};}
 pairData(code){const data=this.read(),entry=data.codes?.[code];return this.joinData(entry?.expiresAt>Date.now()?entry.roomId:undefined);}
 remember(room,code){if(!room?.group&&room?.group!==undefined)return;const data=this.read();data.rooms||={};delete data.rooms[room.roomId];data.rooms[room.roomId]={token:room.token,expiresAt:room.expiresAt,rememberedAt:Date.now()};data.rooms=Object.fromEntries(Object.entries(data.rooms).filter(([,v])=>v.expiresAt===null||v.expiresAt>Date.now()).slice(-12));data.codes||={};code||=room.pairingCode;if(code)data.codes[code]={roomId:room.roomId,expiresAt:Math.min(room.pairingExpiresAt||Date.now()+300000,Date.now()+300000)};data.codes=Object.fromEntries(Object.entries(data.codes).filter(([,v])=>v.expiresAt>Date.now()).slice(-12));this.save(data);}
 setName(label){const data=this.read();data.label=label;this.save(data);}
 forget(roomId){const data=this.read();if(data.rooms)delete data.rooms[roomId];this.save(data);}
}
