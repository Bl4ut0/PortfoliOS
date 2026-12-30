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
                // Ten seconds of generated silent PCM, no network or media fixtures.
                const pcm = new Uint8Array(44 + 80000).fill(128);
                const header = new DataView(pcm.buffer);
                const text = (offset, word)=>pcm.set(new TextEncoder().encode(word),offset);
                text(0,'RIFF');text(8,'WAVEfmt ');text(36,'data');
                for(const [i,v] of [[4,80036],[16,16],[24,8000],[28,8000],[40,80000]]) header.setUint32(i,v,true);
                for(const [i,v] of [[20,1],[22,1],[32,1],[34,8]]) header.setUint16(i,v,true);
                window.fixture = new Blob([pcm],{type:'audio/wav'});
                window.SystemFS = {readFile:async path=>{
                    reads.push(path);
                    if (missing) return null;
                    return {path, name:'fixture.wav',data:fixture};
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
            await appRegistry.webamp.playTrack(fixture,'fixture.wav','/music/fixture.wav');
            await appRegistry.webamp.playTrack(fixture,'second.wav','/music/second.wav');
            return preferences;
        });
        assert.equal(saved.bl4ut0_private_A_WebampTrack,'/music/second.wav');
        await a.waitForFunction(()=>player.media.duration()>=9,null,{timeout:6000});
        await a.evaluate(()=>player.media.seekToTime(4));
        const checkpoint=await a.evaluate(()=>{appRegistry.webamp.beforeClose();return preferences;});
        const queue=JSON.parse(checkpoint.bl4ut0_private_A_WebampQueue);
        assert.deepEqual(queue.paths,['/music/fixture.wav','/music/second.wav']);
        assert.equal(queue.index,1);
        assert(queue.seconds>=4);
        assert(!JSON.stringify(checkpoint).includes('blob:'));
        await a.close();
        const b = await open('private_A',checkpoint);
        assert.deepEqual(await b.evaluate(()=>reads),queue.paths);
        assert.equal(await b.evaluate(()=>player.getPlaylistTracks().length),2);
        assert.notEqual(await b.evaluate(()=>player.getMediaStatus()),'PLAYING');
        await b.evaluate(()=>player.play());
        await b.waitForFunction(()=>player.media.timeElapsed()>=4,null,{timeout:3500});
        await b.close();
        const legacy=await open('private_A',{bl4ut0_private_A_WebampTrack:'/music/legacy.wav'});
        assert.deepEqual(await legacy.evaluate(()=>reads),['/music/legacy.wav']);
        await legacy.close();
        for (const [owner, prefs, missing] of [['private_B',saved,false],['private_A',{bl4ut0_private_A_WebampTrack:'/music/../other.wav'},false],['private_A',saved,true]]) {
            const p=await open(owner,prefs,missing);
            assert.equal(await p.evaluate(()=>reads.length),missing?2:0);
            await p.close();
        }
        console.log('PASS: Webamp playlist, position and legacy reference restore in fresh Chrome context, missing file, traversal and private profile isolation.');
    } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
