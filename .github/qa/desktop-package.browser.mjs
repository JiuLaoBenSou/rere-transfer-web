import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';

const require = createRequire(import.meta.url);
const { _electron, chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const executablePath = path.resolve(process.argv[2]);
const output = await mkdtemp(path.join(process.env.RERE_QA_ROOT || os.tmpdir(),'warmdrop-qa-'));
const site = 'https://rerechuan.com';
const testUrl = site + '/?lang=zh-CN&theme=ember&stats=test';
const localDesktop = process.env.RERE_QA_LOCAL_DESKTOP === '1' || process.env.RERE_QA_WINDOWS_DESKTOP === '1';
const autoDiscover = process.env.RERE_QA_AUTO_DISCOVER === '1';
// The macOS runners put both peers on the same machine. Exercise their loopback path explicitly.
const rtcTestArgs = process.env.RERE_QA_LOOPBACK === '1'
  ? ['--allow-loopback-in-peer-connection','--disable-features=WebRtcHideLocalIpsWithMdns'] : [];
let app, browser;
try {
  app = await _electron.launch({executablePath,args:[`--user-data-dir=${path.join(output,'profile')}`,'--warmdrop-language=zh-CN','--warmdrop-test-usage',...rtcTestArgs],timeout:40000});
  const desktop = await app.firstWindow({timeout:40000});
  await desktop.locator('#language-select option').first().waitFor({state:'attached',timeout:20000});
  await desktop.waitForLoadState('load');
  const desktopUrl = localDesktop ? 'warmdrop://desktop/desktop.html?lang=zh-CN&stats=test' : testUrl;
  assert.equal(await desktop.evaluate(()=>location.origin),localDesktop ? 'warmdrop://desktop' : site);
  assert.equal(await desktop.evaluate(()=>window.isSecureContext && typeof RTCPeerConnection === 'function' && typeof window.require === 'undefined'),true);
  assert.equal(await desktop.locator(localDesktop ? 'script[src="./desktop.js"]' : 'script[src*="workspace.js"]').count(),1);
  await desktop.evaluate(async hidden=>{
    const health=await fetch('https://api.rerechuan.com/api/health',{signal:AbortSignal.timeout(8000)});
    if(!health.ok||!(await health.json()).ok)throw Error('Production signaling unavailable');
    if(hidden)localStorage.setItem('rere-hide-nearby-v1','1');
  },!autoDiscover);
  browser = await chromium.launch({
    channel:process.env.RERE_CHROME_CHANNEL || 'chromium',
    headless:process.platform !== 'darwin',
    args:rtcTestArgs,
  });
  const context = await browser.newContext({locale:'zh-CN',acceptDownloads:true});
  if(!autoDiscover)await context.addInitScript(()=>localStorage.setItem('rere-hide-nearby-v1','1'));
  const webpage = await context.newPage();
  const errors=[];
  const network=[];
  for(const [name,page] of [['desktop',desktop],['web',webpage]]) {
    await page.addInitScript(()=>{
      const Peer=RTCPeerConnection;
      window.qaPeers=[];
      window.RTCPeerConnection=class extends Peer {
        constructor(...args) { super(...args); window.qaPeers.push(this); }
      };
    });
    page.on('pageerror',error=>errors.push(error.message));
    page.on('response',response=>{
      const url=new URL(response.url());
      if(url.hostname==='api.rerechuan.com')network.push([name,response.request().method(),url.pathname.replace(/\/[0-9a-f]{20,}/gi,'/[id]'),response.status()]);
    });
    page.on('requestfailed',request=>{
      if(new URL(request.url()).hostname==='api.rerechuan.com')network.push([name,request.method(),request.failure()?.errorText]);
    });
  }
  await Promise.all([['desktop',desktop],['web',webpage]].map(async ([name,page])=>{
    const response = await page.goto(name==='desktop' ? desktopUrl : testUrl,{waitUntil:'domcontentloaded'});
    console.log('PAGE',name,response?.status(),await page.title());
    assert.ok(response?.ok(),`${name} did not receive the published webpage`);
    await page.locator('#language-select option').first().waitFor({state:'attached',timeout:20000});
  }));
  if (localDesktop) {
    const version = await app.evaluate(({app})=>app.getVersion());
    if (process.env.VERSION) assert.equal(version,process.env.VERSION);
    await desktop.locator('#desktop-version').filter({hasText:`v${version}`}).waitFor();
    assert.equal(await desktop.evaluate(()=>window.warmdropDesktop.platform),process.platform);
    await desktop.locator('#show-app-menu').click();
    const menu = desktop.locator('#app-menu[open]');
    await menu.waitFor();
    assert.equal(await menu.locator('nav a').count(),4);
    assert.match(await menu.locator('#tray-action').innerText(),process.platform === 'darwin' ? /程序坞/ : /系统托盘/);
    await menu.locator('.desktop-dialog-close').click();
    if (!autoDiscover) {
      await desktop.locator('#show-qr').click();
      const qr = desktop.locator('#qr-dialog[open]');
      await qr.waitFor();
      assert.equal(await qr.getAttribute('data-link'),site+'/');
      assert.match(await qr.locator('#qr-image').getAttribute('src'),/^data:image\/png;base64,/);
      await qr.locator('.desktop-dialog-close').click();
    }
  }
  if (!autoDiscover) {
    for(const [name,page] of [['desktop',desktop],['web',webpage]]){
      if(!await page.locator('#pair-dialog').evaluate(dialog=>dialog.open))await page.locator('#show-pair-code').click();
      try { await page.locator('#my-pair-code').filter({hasText:/\d{3} \d{3}/}).waitFor({timeout:16000}); }
      catch(error) {
        console.error('PAIRING_FAILURE',name,await page.locator('#pair-dialog').evaluate(dialog=>({open:dialog.open,status:dialog.querySelector('#pair-error').textContent})),network,errors);
        throw error;
      }
    }
    const code=(await desktop.locator('#my-pair-code').textContent()).replace(/\D/g,'');
    await webpage.locator('#pair-code').fill(code);
    await webpage.locator('#pair-form button').click();
  }
  try {
    await Promise.all([desktop,webpage].map(page=>page.locator('#connection-label.connected').waitFor({timeout:35000})));
  } catch(error) {
    for (const [name,page] of [['desktop',desktop],['web',webpage]]) {
      const state=await page.evaluate(async()=>{
        const label=document.querySelector('#connection-label').textContent;
        const peers=await Promise.all(window.qaPeers.map(async peer=>{
          const stats=await peer.getStats();
          const candidates=[...stats.values()].filter(entry=>entry.type==='local-candidate'||entry.type==='remote-candidate')
            .map(entry=>[entry.type,entry.candidateType,entry.protocol,/^(127\.|::1$)/.test(entry.address||'')?'loopback':'other']);
          return {state:peer.iceConnectionState,signal:peer.signalingState,candidates};
        }));
        return {label,peers};
      });
      console.error('ICE',name,JSON.stringify(state));
    }
    throw error;
  }
  if(localDesktop){
    const invite = new URL(await desktop.locator('#invite-link').inputValue());
    assert.equal(invite.origin,site);
    assert.match(invite.searchParams.get('group'),/^[A-Za-z0-9_-]{32}$/);
    await desktop.locator('#device-list input[type="checkbox"]').first().waitFor();
    if(autoDiscover)assert.equal(await desktop.locator('#pair-dialog').isVisible(),false);
    await desktop.locator('#show-qr').click();
    const qr = desktop.locator('#qr-dialog[open]');
    await qr.waitFor();
    assert.equal(await qr.getAttribute('data-link'),invite.href);
    assert.equal(await qr.locator('[data-desktop-copy="phoneJoin"]').isVisible(),true);
    await qr.locator('.desktop-dialog-close').click();
    console.log(`PASS ${process.platform}/${process.arch}: local app, version, menu and phone QR`);
  }
  const sample=Buffer.alloc(1024*1024+19,0x8b);
  await desktop.locator('#files').setInputFiles({name:'desktop-to-web.dat',mimeType:'application/octet-stream',buffer:sample});
  const webLink=webpage.locator('.download-file[download="desktop-to-web.dat"]');
  await webLink.waitFor({timeout:40000});
  const webDownload=webpage.waitForEvent('download');
  await webLink.click();
  assert.deepEqual(await readFile(await(await webDownload).path()),sample);

  const reverse=Buffer.alloc(768*1024+7,0x39), savePath=path.join(output,'web-to-desktop.dat');
  await webpage.locator('#files').setInputFiles({name:'web-to-desktop.dat',mimeType:'application/octet-stream',buffer:reverse});
  const desktopLink=desktop.locator('.download-file[download="web-to-desktop.dat"]');
  await desktopLink.waitFor({timeout:40000});
  if(localDesktop){
    // Check the handoff up to the OS drag API. The runner has no interactive Finder/Explorer target.
    await app.evaluate(({BrowserWindow})=>{
      BrowserWindow.getAllWindows()[0].webContents.startDrag = ({file,icon}) => { globalThis.qaDrag = {file, icon:!icon.isEmpty()}; };
    });
    const title = desktop.locator('.received-file-main h3').filter({hasText:'web-to-desktop.dat'});
    await title.scrollIntoViewIfNeeded();
    const rect = await title.boundingBox();
    await desktop.mouse.move(rect.x+12,rect.y+8);
    await desktop.mouse.down();
    try {
      await desktop.mouse.move(rect.x+34,rect.y+12,{steps:4});
      let drag;
      for(let attempt=0;attempt<40&&!drag;attempt++) {
        drag = await app.evaluate(()=>globalThis.qaDrag);
        if(!drag)await new Promise(resolve=>setTimeout(resolve,125));
      }
      assert.equal(drag?.icon,true,'Desktop did not start a native file drag');
      assert.equal(path.basename(drag.file),'web-to-desktop.dat');
      assert.deepEqual(await readFile(drag.file),reverse);
    } finally { await desktop.mouse.up(); }
    console.log(`PASS ${process.platform}/${process.arch}: native drag path and original bytes`);
  }
  await app.evaluate(({session},filename)=>{
    globalThis.testDownload=new Promise(resolve=>{
      session.defaultSession.once('will-download',(_,download)=>{
        download.setSavePath(filename);
        download.once('done',(__,state)=>resolve(state));
      });
    });
  },savePath);
  await desktopLink.click();
  assert.equal(await app.evaluate(()=>globalThis.testDownload),'completed');
  assert.deepEqual(await readFile(savePath),reverse);

  await desktop.locator('#text-draft').fill('样片已发送。');
  await desktop.locator('#send-text').click();
  await webpage.locator('.chat-remote').filter({hasText:'样片已发送。'}).waitFor();
  await webpage.locator('#text-draft').fill('收到，可以使用。');
  await webpage.locator('#send-text').click();
  await desktop.locator('.chat-remote').filter({hasText:'收到，可以使用。'}).waitFor();
  assert.deepEqual(errors,[]);
  if(process.env.RERE_QA_DESKTOP_SCREENSHOT)await desktop.screenshot({path:process.env.RERE_QA_DESKTOP_SCREENSHOT});
  await desktop.locator('#leave-room').click();
  console.log(`PASS ${process.platform}/${process.arch} (${autoDiscover ? 'automatic discovery' : 'pairing code'}): packaged app and production web exchanged files with exact bytes, saved both downloads and exchanged text`);
} finally {
  await browser?.close();
  await app?.close();
  if(path.basename(output).startsWith('warmdrop-qa-'))await rm(output,{recursive:true,maxRetries:8,retryDelay:500});
}
