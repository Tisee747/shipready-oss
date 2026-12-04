import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { readdirSync, mkdtempSync, rmdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runScan } from '../dist/src/mvp/runner.js';
import { parseConfig } from '../dist/src/mvp/config.js';
import { launchBrowser, closeBrowser } from '../dist/src/mvp/browser.js';
import { startApplication, credentials } from './acceptance-app/server.mjs';

let app;
before(async()=>{app=await startApplication();process.env.ACCEPTANCE_USER=credentials.email;process.env.ACCEPTANCE_PASSWORD=credentials.password;});
after(async()=>{await app?.close();});
test('axe runs under strict CSP without weakening or rewriting the application policy',async()=>{
  const report=await runScan(new URL('/accessibility',app.origin),parseConfig());
  const axe=report.checks.find(check=>check.id==='page.1.axe');
  assert.equal(axe.execution,'PASS');assert.equal(axe.status,'FAIL');
  assert.ok(axe.observed.violations.some(violation=>violation.rule==='button-name'));
});
test('same-origin CSRF headers survive mediation and an authenticated journey passes',async()=>{
  const config=parseConfig({limits:{stepMs:1500},actions:{allow:true,testEnvironment:true,writePaths:['/auth/login']},flows:[{steps:[
    {action:'navigate',path:'/login'},{action:'fill',selector:'#email',env:'ACCEPTANCE_USER'},{action:'fill',selector:'#password',env:'ACCEPTANCE_PASSWORD'},{action:'click',selector:'button'},{action:'assertUrl',path:'/workspace'},{action:'assertVisible',selector:'#project-list li'},
  ]}]});
  const report=await runScan(new URL(app.origin),config);
  assert.equal(report.checks.find(check=>check.id==='flow.1').status,'PASS');
  assert.equal(report.gate.status,'PASS');assert.ok(app.sessionValues.length);
  for(const value of [credentials.email,credentials.password,...app.sessionValues,'ACCEPTANCE_CSRF_DUMMY']) assert.equal(JSON.stringify(report).includes(value),false);
});
test('missing-browser launch leaves no temporary profile or artifact directory',async()=>{
  // A subprocess resolves a fresh Playwright registry under an absent cache;
  // parent process env changes cannot retarget an already imported registry.
  const {spawn}=await import('node:child_process');
  const tempBase=process.env.TEMP||process.env.TMP||process.env.TMPDIR||os.tmpdir();
  const temporary=mkdtempSync(path.join(tempBase,'absence-regression-'));
  const code=await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['--input-type=module','-e',"import {launchBrowser} from './dist/src/mvp/browser.js';try{await launchBrowser();process.exitCode=1}catch{process.exitCode=0}"],{cwd:process.cwd(),env:{...process.env,TEMP:temporary,TMP:temporary,TMPDIR:temporary,PLAYWRIGHT_BROWSERS_PATH:path.join(temporary,'acceptance-absent-browser')},windowsHide:true,stdio:'ignore'});
    child.once('error',reject);child.once('close',resolve);
  });
  assert.equal(code,0);assert.deepEqual(readdirSync(temporary),[]);rmdirSync(temporary);
});
test('forced browser shutdown reaps the owned process and graceful cleanup remains callable',async()=>{
  const session=await launchBrowser();const processHandle=session.server.process();
  await session.server.kill();
  assert.equal(await closeBrowser(session.server),true);
  assert.ok(processHandle.exitCode!==null||processHandle.signalCode!==null);
});
