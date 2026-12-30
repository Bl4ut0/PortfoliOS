/** Storage checkpoint report in disposable Chrome. */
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
   const owner=state.currentUserId;
   const files={};
   for(const name of ['matched','changed','excluded']){
    const path='/documents/'+name+'.txt';
    const record=await SystemFS.writeFile(path,name+'.txt','/documents','abc',3,'text/plain',false,{metadata:{sync:name!=='excluded'}});
    files[path]={hash:'fixture',localRevision:name==='changed'?'older':record.revision};
   }
   localStorage.setItem('portfolios:recovery-base:'+owner,JSON.stringify({files}));
   await SystemFS.writeFile('/Saved Games/UT99/test.usa','test.usa','/Saved Games/UT99','slot',4,'application/octet-stream');
   await SystemFS.writeFile('/music/Loop Studio/test.txt','test.txt','/music/Loop Studio','loop',4,'text/plain');
   await openDesktopWindow('settings');
  });
  await p.locator('[data-tab="cloud-sync"]').click();
  const panel=p.locator('#settings-storage-coverage');
  await panel.locator('summary').click();
  await panel.locator('[data-scan]').click();
  const row=panel.locator('tbody tr').filter({hasText:'documents'});
  await row.waitFor();const cells=await row.locator('td').allTextContents();
  assert.equal(cells[1],'1');
  assert(Number(cells[2])>=1);
  assert.equal(cells[3],'1');
  assert(!await panel.innerText().then(s=>s.includes('matched.txt')));
  await panel.locator('[data-storage-group]').selectOption('app');
  await panel.getByText(/other IndexedDB databases/).waitFor();
  for (const app of ['UT99','Loop Studio','Shared documents']) {
   await panel.getByRole('cell',{name:app,exact:true}).waitFor();
  }
  assert(!/test.usa|test.txt/.test(await panel.innerText()));
  await panel.locator('[data-files]').click();
  const picker=panel.getByLabel('File for local recovery');
  await picker.selectOption({label:'/documents/changed.txt'});
  assert(!await picker.innerText().then(s=>s.includes('excluded.txt')));
  await panel.getByText('Keep local copy').click();
  await panel.getByText(/Local copy saved/).waitFor();
  assert.equal(await p.evaluate(async()=>{
   const copy=(await SystemFS.getAllFiles()).find(f=>f.metadata?.originalPath==='/documents/changed.txt');
   return copy.metadata.sync===false && await readFilesystemRecordText(copy)==='abc';
  }),true);
  await p.evaluate(()=>localStorage.setItem('portfolios:recovery-base:'+state.currentUserId,'{'));
  await panel.locator('[data-scan]').click();
  await panel.getByText(/Could not read/).waitFor();
  await p.evaluate(async()=>{
   localStorage.setItem('bl4ut0_recent_office_docs',JSON.stringify([{name:'legacy.txt',path:'/documents/legacy.txt',lastOpened:1}]));
   const record=await SystemFS.readFile('/documents/matched.txt');
   await openDesktopWindow('office',record);
  });
  await p.waitForFunction(()=>localStorage.getItem('bl4ut0_private_iconsA_OfficeRecent')?.includes('matched.txt'));
  await p.reload();await enter();
  await p.evaluate(()=>openDesktopWindow('office'));
  await p.locator('.recent-doc-name').filter({hasText:'matched.txt'}).waitFor();
  assert.equal(await p.locator('.recent-doc-name').count(),1);
  await p.reload();await enter('desktop','private_iconsB');
  await p.evaluate(()=>openDesktopWindow('office'));
  await p.locator('.office-window').first().waitFor({state:'attached'});
  assert.equal(await p.locator('.recent-doc-name').count(),0);
  console.log('PASS: real local SystemFS metadata scan and Settings UI with synthetic checkpoint, changes, exclusions and unreadable history.');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
