/** Portable terminal folder and catalog bookmarks in disposable Chrome. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require(process.env.PORTFOLIOS_PLAYWRIGHT || 'playwright');
const root=path.resolve(__dirname,'..'),mime={'.js':'application/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.png':'image/png'};
const server=http.createServer((req,res)=>{const name=decodeURIComponent(new URL(req.url,'http://test').pathname),file=path.resolve(root,'.'+(name==='/'?'/index.html':name));if(!file.startsWith(root+path.sep)||name.split('/').some(p=>p.startsWith('.')))return res.writeHead(403).end();fs.readFile(file,(e,data)=>e?res.writeHead(404).end():res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'}).end(data));});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce',serviceWorkers:'block'});
  const target=process.env.PORTFOLIOS_TEST_URL || 'http://127.0.0.1:'+server.address().port+'/',origin=new URL(target).origin;
  await context.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
  await context.addInitScript(()=>localStorage.setItem('bl4ut0_private_profiles',JSON.stringify({private_iconsA:{sub:'iconsA',email:'icons-a@example.test',name:'Icons A',source:'local'},private_iconsB:{sub:'iconsB',email:'icons-b@example.test',name:'Icons B',source:'local'}})));
  const p=await context.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
  async function enter(view='desktop',profile='private_iconsA'){
   await p.locator('[data-enter-view='+view+']').click();await p.locator(profile==='public'?'[data-session-public]':'[data-session-profile="'+profile+'"]').click();await p.waitForFunction(()=>document.body.dataset.startupStage==='workspace');await p.evaluate(()=>AppIcons.load());
  }

  await p.goto(target);await enter();
  await p.evaluate(async()=>{
   await openDesktopWindow('cli');
   await initializeCliWindow();
   await SystemFS.ensureDirectory('/documents/phase2');
   await runCd('/documents/phase2');
   await openDesktopWindow('browser');
  });
  const link=p.locator('[data-web-bookmark]').first();
  await link.evaluate(button=>button.click());
  const settings=await p.evaluate(async()=>{
   await savePreferencesToFilesystem({strict:true});
   return JSON.parse(await readFilesystemRecordText(await SystemFS.readFile('/home/private_iconsA/settings.json')));
  });
  assert.equal(settings.bl4ut0_private_iconsA_TerminalDirectory,'/documents/phase2');
  assert.match(settings.bl4ut0_private_iconsA_LastBrowserBookmark,/^[a-z0-9_-]+$/i);
  await p.reload();await enter();
  await p.evaluate(async()=>{await openDesktopWindow('cli');await initializeCliWindow();});
  assert.equal(await p.evaluate(()=>currentDir),'/documents/phase2');
  await p.evaluate(()=>openDesktopWindow('browser'));
  assert.match(await link.textContent(),/^Resume/);
  await p.reload();await enter('desktop','private_iconsB');
  await p.evaluate(async()=>{await openDesktopWindow('cli');await initializeCliWindow();await openDesktopWindow('browser');});
  assert.equal(await p.evaluate(()=>currentDir),'/home/private_iconsB');
  assert.doesNotMatch(await link.textContent(),/^Resume/);
  console.log('PASS: private terminal folder and catalog bookmark save, reload and account isolation.');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
