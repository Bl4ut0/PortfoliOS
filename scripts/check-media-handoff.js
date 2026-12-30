/** Disposable profiles and separate browser storage maps. No network or provider required. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
function device(id, preferences = new Map()) {
    const session = new Map();
    const window = {
        state: {currentUserId:id}, appRegistry:{},
        isPrivateUser:user=>user.startsWith('private_'),
        getPreferencesKey:(key,user)=>'bl4ut0_'+user+'_'+key,
        Storage:{local:{get:key=>preferences.get(key), set:(key,val)=>{preferences.set(key,val);return true;}}},
        sessionStorage:{getItem:key=>session.get(key), setItem:(key,val)=>session.set(key,val)}
    };
    function fixture(app, expose) {
        const source = fs.readFileSync(path.join(__dirname,'../apps',app,'app.js'),'utf8');
        vm.runInNewContext(source.replace('window.appRegistry[APP_ID] = {',expose+';window.appRegistry[APP_ID] = {'),{window,console});
    }
    fixture('musicmini','owner=window.state.currentUserId;window.music={set(path,time){loadedPath=appState.currentPath=path;audioEl={currentTime:time}},resumeSeconds,rememberPosition}');
    fixture('iptv','owner=window.state.currentUserId;window.tv={appState,rememberSelection,previousSelection,saveSession,loadSession}');
    return {window,preferences};
}
const a = device('private_A');
const track = '/music/demo.ogg';
a.window.music.set(track, 61.25);
assert.equal(a.window.appRegistry.musicmini.beforeClose(null,{autoSave:true}),true);
a.window.music.set('/music/https://example.test/private?token=secret',55);
a.window.music.rememberPosition();
const channelId='m3u-secret';
const source={profile:{sourceType:'m3u',sourceKey:'private-key'},channels:[{id:channelId}]};
Object.assign(a.window.tv.appState,source,{selectedChannelId:channelId,secrets:{playlistUrl:'https://example.test/private?token=secret'}});
a.window.tv.rememberSelection();
a.window.tv.saveSession();
assert.ok(a.window.tv.loadSession().playlistUrl);
assert.doesNotMatch(JSON.stringify([...a.preferences]),/secret|https:|private-key/);
const b = device('private_A',new Map(a.preferences));
assert.equal(b.window.music.resumeSeconds(track),61.25);
assert.equal(b.window.music.resumeSeconds('/music/other.ogg'),0);
Object.assign(b.window.tv.appState,source);
assert.equal(b.window.tv.previousSelection(),channelId);
assert.equal(b.window.tv.loadSession(),null);
b.window.tv.appState.profile={sourceKey:'different'};
assert.equal(b.window.tv.previousSelection(),'');
const c=device('private_B',new Map(a.preferences));
assert.equal(c.window.music.resumeSeconds(track),0);
Object.assign(c.window.tv.appState,source);
assert.equal(c.window.tv.previousSelection(),'');
a.window.state.currentUserId='private_B';
assert.equal(a.window.appRegistry.musicmini.beforeClose(null,{autoSave:true}),false);
console.log('PASS: scoped track resume, source-bound IPTV selection, device-only session credentials and profile isolation.');
