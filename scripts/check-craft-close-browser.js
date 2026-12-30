/** Cancelled Craft saves must not trap manual close or silently discard on handoff. */
'use strict';
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PORTFOLIOS_PLAYWRIGHT || 'playwright');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage();await page.route('**/*',r=>r.abort());
  await page.route('https://fixture.test/',r=>r.fulfill({contentType:'text/html',body:'<section id="root"></section>'}));
  await page.goto('https://fixture.test/');
  await page.evaluate(()=>{window.state={currentUserId:'private_test'};window.appRegistry={};window.SystemFS={showSaveDialog:async()=>null};});
  await page.addScriptTag({path:require('node:path').resolve(__dirname,'../apps/_shared/craft-editor.js')});
  await page.evaluate(()=>{
   registerCraftEditor({id:'designcraft',title:'DesignCraft',icon:'test',types:[]});
   const app=appRegistry.designcraft,root=document.getElementById('root');root.innerHTML=app.renderBody();app.onOpen(root);
   window.dispatchEvent(new MessageEvent('message',{source:root.querySelector('iframe').contentWindow,origin:'null',data:{type:'craft:save',id:'cancelled',name:'untitled.design',bytes:new ArrayBuffer(4)}}));
  });
  await page.getByText('Save cancelled.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>appRegistry.designcraft.beforeClose(document.getElementById('root'),{reason:'close'})),true,'Cancelled save must not block closing');
  await page.evaluate(()=>{
   SystemFS.showSaveDialog=async()=>({path:'/documents/test.design'});SystemFS.showClosePrompt=async()=> 'cancel';SystemFS.getName=()=> 'test.design';SystemFS.getParentPath=()=>'/documents';
   window.SecurityKernel={importFile:async()=>{throw new Error('Disk write failed');}};
   window.dispatchEvent(new MessageEvent('message',{source:document.querySelector('iframe').contentWindow,origin:'null',data:{type:'craft:save',id:'failed',name:'test.design',bytes:new ArrayBuffer(4)}}));
  });
  await page.getByText('Disk write failed',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>appRegistry.designcraft.beforeClose(document.getElementById('root'),{autoSave:true,reason:'session-lost'})),false);
  assert.equal(await page.locator('[data-discard]').count(),0,'Automatic handoff cannot discard');
  assert.equal(await page.evaluate(()=>appRegistry.designcraft.beforeClose(document.getElementById('root'),{reason:'close'})),false,'Cancel keeps editor open');
  await page.evaluate(()=>SystemFS.showClosePrompt=async()=> 'save');
  assert.equal(await page.evaluate(()=>appRegistry.designcraft.beforeClose(document.getElementById('root'),{reason:'close'})),false,'Save failure keeps editor open');
  await page.evaluate(()=>SystemFS.showClosePrompt=async()=> 'discard');
  assert.equal(await page.evaluate(()=>appRegistry.designcraft.beforeClose(document.getElementById('root'),{reason:'close'})),true,'Discard closes even when an export failed');
  await page.evaluate(()=>appRegistry.designcraft.onClose(document.getElementById('root')));
  assert.equal(await page.locator('iframe').count(),0);
  for(const id of ['vectorcraft','designcraft']){
   await page.evaluate(id=>{
    registerCraftEditor({id,title:id,icon:'test',types:[]});
    const app=appRegistry[id],root=document.getElementById('root');
    root.innerHTML=app.renderBody();app.onOpen(root);
    const frame=root.querySelector('iframe');
    frame.srcdoc='<script>onmessage=({data})=>{if(data.type==="craft:flush")parent.postMessage({type:"craft:result",id:data.id,ok:true},"*")};parent.postMessage({type:"craft:ready"},"*");parent.postMessage({type:"craft:activity"},"*")<\/script>';
   },id);
   await page.getByText('Editor ready',{exact:true}).waitFor({timeout:3000});
   for(const reason of ['profile-switch','session-lost']){
    const allowed=await page.evaluate(({id,reason})=>Promise.race([
     appRegistry[id].beforeClose(document.getElementById('root'),{reason,autoSave:true}),
     new Promise(resolve=>setTimeout(()=>resolve('timed out'),2000))
    ]),{id,reason});
    assert.equal(allowed,false,id+' must block without waiting for a hidden confirmation');
    assert.match(await page.locator('[data-craft-status]').textContent(),/Save all open documents/);
    assert.equal(await page.locator('.craft-close-confirm').count(),0);
   }
   await page.evaluate(id=>appRegistry[id].onClose(document.getElementById('root')),id);
  }
  await page.evaluate(()=>{
   const root=document.getElementById('root');
   registerCraftEditor({id:'photocraft',title:'PhotoCraft',types:[]});
   const app=appRegistry.photocraft;root.innerHTML=app.renderBody();app.onOpen(root);
   root.querySelector('iframe').srcdoc='<script>onmessage=({data})=>{if(data.type==="craft:flush")parent.postMessage({type:"craft:result",id:data.id,ok:true},"*")};parent.postMessage({type:"craft:ready"},"*")</script>';
  });
  await page.getByText('Editor ready',{exact:true}).waitFor({timeout:10000});
  assert.deepEqual(await page.evaluate(async()=>{
   const root=document.getElementById('root'),app=appRegistry.photocraft;
   let verify;
   const ok=await app.beforeClose(root,{autoSave:true,verifyBeforeClose:fn=>{verify=fn;}});
   const ready=verify();
   window.dispatchEvent(new MessageEvent('message',{source:root.querySelector('iframe').contentWindow,origin:'null',data:{type:'craft:activity'}}));
   const after=verify();app.onClose(root);return [ok,ready,after];
  }),[true,true,false],'Late editor activity vetoes closing');
  for(const id of ['pdfcraft','vscode']){
   await page.addScriptTag({path:require('node:path').resolve(__dirname,'../apps/'+id+'/app.js')});
   await page.evaluate(id=>{
    const app=appRegistry[id],root=document.getElementById('root');root.innerHTML=app.renderBody();app.onOpen(root);
    if(id==='pdfcraft')window.dispatchEvent(new MessageEvent('message',{source:root.querySelector('iframe').contentWindow,origin:'null',data:{type:'pdfcraft:dirty',dirty:true}}));
    SystemFS.showClosePrompt=async()=> 'cancel';
   },id);
   assert.equal(await page.evaluate(id=>appRegistry[id].beforeClose(document.getElementById('root'),{reason:'close'}),id),false,id+' Cancel keeps window open');
   await page.evaluate(()=>SystemFS.showClosePrompt=async()=> 'discard');
   assert.equal(await page.evaluate(id=>appRegistry[id].beforeClose(document.getElementById('root'),{reason:'close'}),id),true,id+' discard closes');
   await page.evaluate(id=>appRegistry[id].onClose(document.getElementById('root')),id);
  }
  console.log('PASS: cancel save, close prompt cancellation, failed save protection, discard bypass, protected automatic handoff.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
