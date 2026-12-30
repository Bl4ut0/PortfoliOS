/** Verify changes arriving after an automatic save veto the final close. */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require(process.env.PORTFOLIOS_PLAYWRIGHT || 'playwright');

(async () => {
    const browser = await chromium.launch({channel:'chrome',headless:true});
    try {
        const page = await browser.newPage({serviceWorkers:'block'});
        const root = path.resolve(__dirname,'..');
        await page.route('**/*', route => {
            const url = new URL(route.request().url());
            const file = path.resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
            if (url.origin !== 'http://localhost' || !file.startsWith(root+path.sep) ||
                url.pathname.includes('.php') || url.pathname.split('/').some(s => s.startsWith('.'))) return route.abort();
            return route.fulfill({path:file}).catch(()=>route.abort());
        });
        await page.addInitScript(()=>localStorage.setItem('bl4ut0_private_profiles',JSON.stringify({
            private_editor:{name:'Editor fixture',sub:'editor',email:'editor@example.test',source:'local'}
        })));
        await page.goto('http://localhost/?view=desktop');
        await page.locator('[data-enter-view=desktop]').click();
        await page.locator('[data-session-profile="private_editor"]').click();
        await page.waitForFunction(()=>document.body.dataset.startupStage==='workspace');
        for (const id of ['loop-studio','pdfcraft']) {
            const result = await page.evaluate(async id => {
                setStoreAppInstalled(id,true);
                await openDesktopWindow(id);
                const root = getDesktopWindowElement(id);
                const title = root.querySelector('[data-title]');
                function edit(value) {
                    if (id==='loop-studio') {
                        title.value=value;
                        title.dispatchEvent(new Event('input',{bubbles:true}));
                    } else {
                        window.dispatchEvent(new MessageEvent('message',{
                            source:root.querySelector('iframe').contentWindow,origin:'null',
                            data:{type:'pdfcraft:dirty',dirty:true}
                        }));
                    }
                }
                if (id==='loop-studio') edit('First edit');
                let verify;
                const allowed=await runAppLifecycleHook(id,'beforeClose',root,{
                    autoSave:true,reason:'profile-switch',rethrow:true,verifyBeforeClose:check=>{verify=check;}
                });
                const saved=verify();
                edit('Later edit');
                return [allowed,saved,verify()];
            },id);
            assert.deepEqual(result,[true,true,false],id);
        }
        console.log('PASS: Loop Studio and PdfCraft veto late edits after automatic save checks.');
    } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
