/** Host-level SolidCraft checks. Does not require or emulate the CAD engine. */
'use strict';
const { chromium } = require(process.env.PORTFOLIOS_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage();
    const target = 'https://fixture.test/';
    let available = false;
    await page.route('**/*',route=>{
      const request=route.request();
      if (request.url()===target) return route.fulfill({contentType:'text/html',body:'<section id="root"></section>'});
      if (!request.url().startsWith(target+'apps/solidcraft/runtime/')) return route.abort();
      return route.fulfill({status:available?200:404,contentType:'text/html',body:''});
    });
    await page.goto(target);
    await page.evaluate(()=>{ window.state={currentUserId:'private_fixture'};window.appRegistry={}; });
    for(const file of ['_shared/craft-editor','solidcraft/app']){
      if(file==='solidcraft/app') await page.evaluate(()=>{
        const register=window.registerCraftEditor;
        window.registerCraftEditor=config=>{window.validate=config.checkPortableFile;register(config);};
      });
      await page.addScriptTag({path:path.resolve(__dirname,'../apps/'+file+'.js')});
    }
    const mount=()=>page.evaluate(()=>{
      const app=appRegistry.solidcraft,root=document.querySelector('#root');
      root.innerHTML=app.renderBody();app.onOpen(root);
    });
    await mount();
    await page.locator('[data-craft-loading]').filter({hasText:'unavailable'}).waitFor({timeout:3000});
    assert.equal(await page.evaluate(async()=>{
      const app=appRegistry.solidcraft,root=document.querySelector('#root');
      const ok=await app.beforeClose(root,{autoSave:true});app.onClose(root);return ok;
    }),true);
    available=true;
    await mount();
    await page.locator('iframe[src*="runtime"]').waitFor({state:'attached',timeout:3000});
    const result=await page.evaluate(()=>{
      const encode=s=>new TextEncoder().encode(s).buffer;
      const glb=uri=>{
        const json=encode(JSON.stringify({images:[{uri}]}));
        const raw=new ArrayBuffer(20+json.byteLength);
        new Uint32Array(raw,0,5).set([0x46546c67,2,raw.byteLength,json.byteLength,0x4e4f534a]);
        new Uint8Array(raw,20).set(new Uint8Array(json));return raw;
      };
      return [['xref.dxf',encode('  0\r\nBLOCK\r\n  1\r\nparent.dwg\r\n')],
        ['picture.dxf',encode('0\nIMAGEDEF\n1\nphoto.png')],
        ['embedded.dxf',encode('0\nBLOCK\n1\n\n0\nTEXT\n1\nlabel')],
        ['binary.dxf',encode('AutoCAD Binary DXF')],
        ['a.gltf',encode('{"buffers":[{"uri":"part.bin"}]}')],
        ['a.glb',glb('texture.png')],['a.obj',encode('mtllib paint.mtl')],
        ['a.gltf',encode('{"images":[{"uri":"data:image/png;base64,AAAA"}]}')],
        ['a.glb',glb(undefined)],['a.obj',encode('v 0 0 1')]].map(([name,bytes])=>{
          try{validate(name,bytes);return true;}catch{return false;}
        });
    });
    assert.deepEqual(result,[false,false,true,false,false,false,false,true,true,true]);
    console.log('PASS: SolidCraft missing runtime, retry and single-file dependency checks. Native engine not exercised.');
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
