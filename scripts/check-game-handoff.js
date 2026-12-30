'use strict';
// Exercise host save adapters with synthetic engine files. No game assets required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const bytes = new Uint8Array([7, 8, 9]);
const origin = 'https://games.invalid';
const files = { readdir: () => ['slot.gdm', 'slot.dsg'], readFile: () => bytes };
const frame = {src: origin, contentWindow: {dukeFs: {fs: files}}};
const root = {querySelector: () => frame};
let message, fail = false, written, exportFiles = [{path:'/persistent/slot.park', data:bytes}];
const host = {
    appRegistry: {}, state:{currentUserId:'A'}, location:{origin}, crypto,
    setTimeout: (fn,ms)=>setTimeout(fn,ms).unref(), clearTimeout,
    addEventListener(type,fn){if(type==='message')message = fn;},
    removeEventListener(){},
    postMessageToIframe(target, request){
        message({source:target.contentWindow,origin,data:{source:'portfolio-openrct2-runtime',
            type:'openrct2-export-saves-result',requestId:request.requestId,files:exportFiles}});
    },
    SystemFS:{
        ensureDirectory:async()=>{}, ensureSavedGameDirectory:async name=>'/Saved Games/'+name,
        readFile: async()=>({}),
        async writeFile(path,name,dir,data){
            if(fail)throw new Error('quota fixture');
            written = data.size;
        }
    }
};
const document = {
    createElement:()=>({contentWindow:{},remove(){},addEventListener(){}}),
    body:{appendChild(target){message({source:target.contentWindow,origin,data:{method:'storage',files:[['slot.sv',bytes]]}});}}
};
const env = vm.createContext({window:host,document,crypto,console,Blob,ArrayBuffer,Uint8Array,files,
    localStorage:{getItem:()=>null}});
function load(file){
    const source=fs.readFileSync('apps/'+file,'utf8').replace('let doomInstance = null;', 'let doomInstance = {FS:files};');
    vm.runInContext(source,env,{filename:file});
}
(async()=>{
    load('_shared/iframe-game.js');
    host.SystemFS.readDir=async()=>[];
    frame.dataset={bound:'1'};
    root.isConnected=true;
    let quake;
    const factory=host.createIframeGameApp;
    host.createIframeGameApp=config=>{if(config.id==='quake')quake=config;return factory(config);};
    for(const id of ['quake','diablo','duke32','openrct2','doomsource']){
        load(id+'/app.js');
        const app=host.appRegistry[id];
        if(id==='quake'){
            await quake.beforeLoad(root,{signal:{aborted:false}});
            frame.quakeStorage.setItem('Quake.id1/slot.sav','abc');
        }
        let verify;
        const save=()=>app.beforeClose(root,{autoSave:true,verifyBeforeClose:fn=>{verify=fn;}});
        fail=true;
        await assert.rejects(save(),/quota fixture/,id);
        fail=false;
        written=null;
        assert.equal(await save(),true,id);
        assert.equal(written,3,id);
        assert.equal(verify(),true);
        host.state.currentUserId='B';
        assert.equal(verify(),false);
        host.state.currentUserId='A';
    }
    exportFiles=null;
    await assert.rejects(host.appRegistry.openrct2.beforeClose(root,{autoSave:true}),/export unavailable/);
    console.log('PASS: five game export adapters reject write failures, retry and veto profile changes.');
})().catch(error=>{console.error(error);process.exitCode=1;});
