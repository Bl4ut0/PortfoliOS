'use strict';
// Exercise the actual runtime message listener and adapter with an in-memory game.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const origin = 'https://fixture.invalid';
const host = {location:{origin}, appRegistry:{}, state:{currentUserId:'A'}};
const frame = {location:{origin}, parent:host};
const root = {querySelector:()=>iframe};
const iframe = {contentWindow:frame};
const document = {querySelector:s=>s.includes('.romplayer-frame')?iframe:root, getElementById:()=>null};
const game = {system:{folder:'NES',id:'nes'},baseName:'demo',record:{name:'demo.nes'}};
const context = {window:host, document, crypto, Blob, ArrayBuffer, Uint8Array, setTimeout, clearTimeout, console, game};
const adapter = fs.readFileSync('apps/romplayer/app.js','utf8');
vm.runInNewContext(adapter.replace('let activeGame = null;', 'let activeGame = game; window.receive = handleRuntimeMessage;'),context);
frame.addEventListener = (type, fn)=>{if(type==='message')frame.receive=fn;};
const runtime = fs.readFileSync('apps/romplayer/runtime.html','utf8').split('<script>')[1].split('</script>')[0];
vm.runInNewContext(runtime,{window:frame,document,console});
host.postMessageToIframe = (_,data)=>{frame.receive({origin,source:host,data});return true;};
host.postMessage = data=>host.receive({origin,source:frame,data});
const close = (options={})=>host.appRegistry.romplayer.beforeClose(root,{autoSave:true,...options});
(async()=>{
    let complete, check;
    host.SystemFS = {
        async ensureSavedGameDirectory(){}, async ensureDirectory(){},
        writeFile(path,name,parent,blob){
            assert.equal(path,'/Saved Games/ROMs/NES/demo.state');
            assert.equal(blob.size,3);
            return new Promise(resolve=>{complete=resolve;});
        }
    };
    assert.equal(await close(),false,'Unavailable emulator must block handoff');
    frame.EJS_emulator={gameManager:{getState:async()=>new Uint8Array([1,2,3])}};
    const saving=close({verifyBeforeClose:fn=>{check=fn;}});
    assert.equal(await Promise.race([saving,new Promise(r=>setTimeout(()=>r('waiting'),200))]),'waiting');
    complete();
    assert.equal(await saving,true);
    assert.equal(check(),true);
    host.state.currentUserId='B';
    assert.equal(check(),false);
    host.state.currentUserId='A';
    frame.EJS_emulator.gameManager.getState=()=>new Uint8Array();
    assert.equal(await close(),false);
    console.log('PASS: ROM runtime checkpoint waits for storage, rejects missing/empty state and detects account changes.');
})().catch(e=>{console.error(e);process.exitCode=1;});
