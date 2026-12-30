/** Simulate a second device with only cloud filenames and binary data, no metadata. */
'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const path = require('node:path');
const source = file => fs.readFileSync(path.join(__dirname, '..', 'apps', file), 'utf8');
function device(files) {
    const host = {
        state: {currentUserId:'private_test'}, appRegistry:{},
        SystemFS: {
            async readDir(dir) { return [...files.values()].filter(file => file.parent === dir); },
            async readFile(key) { return files.get(key); },
            async ensureSavedGameDirectory() {},
            async writeFile(key,name,parent,data) { files.set(key,{path:key,name,parent,data}); }
        }
    };
    for (const [id, api] of [['ut99','readSlots,saveSlots'],['openrct2','readSavedGames,persistExportedGames']]) {
        const code = source(id + '/app.js').replace('window.appRegistry[APP_ID] = {','window.'+id+'={'+api+'};window.appRegistry[APP_ID] = {');
        vm.runInNewContext(code,{window:host,Blob,ArrayBuffer,Uint8Array,console});
    }
    return host;
}
const bridge = source('ut99/runtime/index.php').split('// The same-origin host supplies private slots before engine startup.')[1].split('})();')[0];
function start(frame, saves) {
    vm.runInNewContext(bridge, {window:{frameElement:frame},FS:{
        readdir:()=>[...saves.keys()].map(key=>key.slice('/Save/'.length)),
        readFile:key=>saves.get(key),
        writeFile:(key,data)=>saves.set(key,data)
    }});
}
(async()=>{
    const files=new Map(), a=device(files);
    const bytes=new Uint8Array([0,1,127,255]);
    const park='/persistent/save/Two__words and a space.park';
    await a.openrct2.persistExportedGames([{path:park,data:bytes}]);
    await assert.rejects(a.openrct2.persistExportedGames([{path:'/persistent/../bad.park',data:bytes}]));
    const frame={ut99Owner:'private_test',ut99Slots:[]};
    const root={querySelector:()=>frame};
    start(frame,new Map([['/Save/Save1.usa',bytes],['/Save/ignore.ini',bytes]]));
    assert.equal(await a.ut99.saveSlots(root),true);
    assert.equal(files.size,2);
    const b=device(new Map(files)), restored=new Map();
    const parks=await b.openrct2.readSavedGames();
    assert.equal(parks[0].path,park);
    assert.deepEqual(new Uint8Array(parks[0].data),bytes);
    start({ut99Slots:await b.ut99.readSlots('private_test')},restored);
    assert.deepEqual([...restored.get('/Save/Save1.usa')],[...bytes]);
    const legacy='persistent__save__park.sv6';
    await a.SystemFS.writeFile('legacy',legacy,'/Saved Games/OpenRCT2',bytes);
    assert((await a.openrct2.readSavedGames()).some(file=>file.path==='/persistent/save/park.sv6'));
    a.SystemFS.writeFile=async()=>{throw Error('quota');};
    await assert.rejects(a.ut99.saveSlots(root),/quota/);
    a.state.currentUserId='other';
    assert.equal(await a.ut99.saveSlots(root),false);
    console.log('PASS: metadata-free UT99 and OpenRCT2 slot round trips, legacy park path, invalid path, quota and profile switch.');
})().catch(error=>{console.error(error);process.exitCode=1;});
