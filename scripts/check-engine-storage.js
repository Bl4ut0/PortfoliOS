'use strict';
// Use a same-origin frame and the actual WebQuake lexical storage bridge. No PAK needed.
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PORTFOLIOS_PLAYWRIGHT || 'playwright');
(async()=>{
    const browser = await chromium.launch({channel:'chrome',headless:true});
    try {
        const page = await browser.newPage();
        await page.route('**/*', route=>route.fulfill({contentType:'text/html',body:'<iframe></iframe>'}));
        await page.goto('http://localhost/');
        await page.evaluate(()=>{
            window.state={currentUserId:'A'};
            window.isPrivateUser=()=>true;
            window.appRegistry={};
            window.createIframeGameApp=config=>config;
            localStorage.setItem('Quake.id1/slot.sav','unassigned');
            const files = new Map();
            window.SystemFS={
                ensureSavedGameDirectory:async()=>{}, ensureDirectory:async()=>{},
                readDir:async path=>path.endsWith('Quake') ? [{name:'id1',isDirectory:true}] :
                    (files.has(state.currentUserId)?[{name:'slot.sav'}]:[]),
                readFile:async path=>path.endsWith('.pak')?{}:files.get(state.currentUserId),
                writeFile:async(path,name,parent,data)=>{
                    if(window.fail) throw Error('quota');
                    files.set(state.currentUserId,{data,metadata:{storageKey:'untrusted'}});
                }
            };
            const input={dataset:{bound:'yes'}};
            window.root={isConnected:true,querySelector:q=>q==='iframe'?document.querySelector(q):input};
        });
        await page.addScriptTag({path:'apps/quake/app.js'});
        async function mount(owner){
            await page.evaluate(async owner=>{
                state.currentUserId=owner;
                const next=document.createElement('iframe');
                document.querySelector('iframe').replaceWith(next);
                await appRegistry.quake.beforeLoad(root,{signal:{aborted:false}});
            },owner);
            const f=page.frames()[1];
            await f.addScriptTag({content:"window.COM={};window.readSlot=()=>localStorage.getItem('Quake.id1/slot.sav');window.saveSlot=v=>localStorage.setItem('Quake.id1/slot.sav',v);"});
            await f.addScriptTag({path:'quake/portfolio-data.js'});
            return f;
        }
        const a=await mount('A');
        assert.equal(await a.evaluate(()=>readSlot()),null);
        await a.evaluate(()=>saveSlot('A\x00\xff'));
        await assert.rejects(page.evaluate(()=>{window.fail=true;return appRegistry.quake.onSaveSync(root);}),/quota/);
        const b=await mount('B');
        assert.equal(await b.evaluate(()=>readSlot()),null);
        await b.evaluate(()=>saveSlot('B'));
        await page.evaluate(()=>{window.fail=false;return appRegistry.quake.onSaveSync(root);});
        const restored=await mount('A');
        assert.equal(await restored.evaluate(()=>readSlot()),'A\x00\xff');
        await page.evaluate(()=>appRegistry.quake.onSaveSync(root));
        await page.evaluate(()=>{const old=localStorage.getItem('Quake.id1/slot.sav');localStorage.clear();localStorage.setItem('Quake.id1/slot.sav',old);});
        assert.equal(await (await mount('A')).evaluate(()=>readSlot()),'A\x00\xff');
        assert.equal(await (await mount('B')).evaluate(()=>readSlot()),'B');
        assert.equal(await page.evaluate(()=>localStorage.getItem('Quake.id1/slot.sav')),'unassigned');
        assert.equal(await page.evaluate(()=>localStorage.getItem('untrusted')),null);
        console.log('PASS: scoped WebQuake slots, interrupted writes, clean-cache restore and preserved legacy keys.');
    } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
