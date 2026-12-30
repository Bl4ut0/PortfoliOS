/** Reopen a SystemFS reference using a fresh player and separate browser context. */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require(process.env.PORTFOLIOS_PLAYWRIGHT || 'playwright');

(async () => {
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    async function open(owner, saved = {}, missing = false) {
        const p = await browser.newPage(); p.on('console',m=>console.log(m.text().slice(0,400)));
        await p.route('https://fixture.test/**', route => route.fulfill({contentType:'text/html', body:'<style>.webamp-mount{position:relative;width:720px;height:500px}</style><section data-window="webamp"></section>'}));
        await p.goto('https://fixture.test/');
        await p.route('**/*', route => route.abort());
        for (const file of ['webamp.bundle.min.js','app.js']) {
            if (file === 'app.js') await p.evaluate(({owner,saved,missing}) => {
                const Constructor = window.Webamp;
                window.Webamp = class extends Constructor {
                    constructor(options) { super(options); window.player = this; }
                };
                window.state = { currentUserId:owner };
                window.appRegistry = {};
                window.isPrivateUser = id => id.startsWith('private_');
                window.preferences = saved;
                window.Storage = {local:{get:key=>saved[key],set:(key,value)=>saved[key]=value}};
                window.reads = [];
                window.SystemFS = {readFile:async path=>{
                    reads.push(path);
                    if (missing) return null;
                    return {path, name:'fixture.wav',data:new Blob([new Uint8Array(16)],{type:'audio/wav'})};
                }};
            },{owner,saved,missing});
            await p.addScriptTag({path:path.resolve(__dirname,'../apps/webamp',file)});
        }
        await p.evaluate(async()=>{
            const root = document.querySelector('section');
            root.innerHTML = appRegistry.webamp.renderBody();
            if (!await appRegistry.webamp.onOpen(root)) throw Error('Player did not mount');
        });
        return p;
    }
    try {
        const a = await open('private_A');
        const saved = await a.evaluate(async()=>{
            await appRegistry.webamp.playTrack(new Blob([new Uint8Array(16)]),'fixture.wav','/music/fixture.wav');
            return preferences;
        });
        assert.deepEqual(saved, {bl4ut0_private_A_WebampTrack:'/music/fixture.wav'});
        await a.close();
        const b = await open('private_A',saved);
        assert.deepEqual(await b.evaluate(()=>reads),['/music/fixture.wav']);
        assert.equal(await b.evaluate(()=>player.getPlaylistTracks().length),1);
        assert.notEqual(await b.evaluate(()=>player.getMediaStatus()),'PLAYING');
        await b.close();
        for (const [owner, prefs, missing] of [['private_B',saved,false],['private_A',{bl4ut0_private_A_WebampTrack:'/music/../other.wav'},false],['private_A',saved,true]]) {
            const p=await open(owner,prefs,missing);
            assert.equal(await p.evaluate(()=>reads.length),missing?1:0);
            await p.close();
        }
        console.log('PASS: Webamp reference restore in fresh Chrome context, missing file, traversal and private profile isolation.');
    } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
