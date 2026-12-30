'use strict';
// Isolated host test. No Browser.JS engine storage, provider or visited pages are accessed.
const {chromium}=require(process.env.PORTFOLIOS_PLAYWRIGHT || 'playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 const key='bl4ut0_private_test_BrowserSavedSites';
 try{
  async function open(id, saved){
   const context=await browser.newContext();
   const p=await context.newPage();
   p.setDefaultTimeout(3500);
   await p.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}));
   await p.goto('https://fixture.invalid/');
   await p.addScriptTag({path:path.resolve(__dirname,'../core/browser-workspace.js')});
   await p.addStyleTag({path:path.resolve(__dirname,'../styles/browser.css')});
   await p.evaluate(({id,key,saved})=>{
    if(saved)localStorage.setItem(key,saved);
    window.state={currentUserId:id};
    window.isPrivateUser=()=>state.currentUserId.startsWith('private_');
    window.Storage.local={get:k=>localStorage.getItem(k),set:(k,v)=>{localStorage.setItem(k,v);return true;}};
    document.body.innerHTML=BrowserWorkspace.render();
    window.controller=BrowserWorkspace.mount(document.querySelector('[data-web-browser]'));
    controller.openSettings();
   },{id,key,saved});
   return p;
  }
  const p=await open('private_test');
  await p.locator('[data-saved-sites] summary').click();
  const add=async text=>{
   await p.getByLabel('Site domain').fill(text);
   await p.getByRole('button',{name:'Save site',exact:true}).click();
  };
  for(const value of ['http://example.org','user:pw@example.org','example.org/?token=test','example.org/private','javascript:alert(1)'])await add(value);
  assert.equal(await p.evaluate(k=>localStorage.getItem(k),key),null);
  await add('HTTPS://Example.org/');
  await add('example.org');
  const saved=await p.evaluate(k=>localStorage.getItem(k),key);
  assert.equal(saved,'["https://example.org"]');
  const q=await open('private_test',JSON.stringify(['javascript:alert(1)','https://example.org','https://test.invalid/?private']));
  await q.locator('[data-saved-sites] summary').click();
  await q.locator('[data-site-list] a').waitFor();
  assert.equal(await q.locator('[data-site-list] a').getAttribute('href'),'https://example.org');
  assert.equal(await q.locator('[data-site-list] a').count(),1);
  await q.getByRole('button',{name:'Remove https://example.org'}).click();
  assert.equal(await q.evaluate(k=>localStorage.getItem(k),key),'[]');
  const other=await open('private_other',saved);
  await other.locator('[data-saved-sites] summary').click();
  assert.equal(await other.locator('[data-site-list] a').count(),0);
  const guest=await open('bl4ut0',saved);
  assert(await guest.locator('[data-saved-sites]').isHidden());
  await p.evaluate(()=>controller.destroy());
  assert(await p.locator('[data-saved-sites]').isHidden());
  console.log('PASS: opt-in site validation, deduplication, fresh-context restore, removal, isolation and teardown.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
