#!/usr/bin/env node
/* Run checker: re-plays every uploaded No-Fly Zone run that is still pending, using the frozen game rules for the
   version it was recorded on (sim/v<N>.js), and writes back what the run really reached. Only checked runs appear on
   the daily leaderboard. Runs on a schedule in GitHub Actions (.github/workflows/verify-runs.yml), or by hand:
     SUPABASE_URL=https://xyz.supabase.co SUPABASE_SERVICE_KEY=... node tools/verify-runs.js [--minutes 8] [--batch 25] [--dry] [--recheck]
   --recheck also re-checks runs that were rejected because their replay failed (after a checker fix).
   SUPABASE_SERVICE_KEY is the secret key (sb_secret_... or the legacy service_role key). It bypasses row-level
   security, so keep it in GitHub secrets only: never in config.js or anywhere on the website.
   Ported from Supply Line's checker; both games can share one Supabase project. */
const fs=require('fs'),path=require('path');
const {load}=require('./snapshot-sim.js');
const {firefoxMath}=require('./firefox-math.js');
const arg=(k,d)=>{const i=process.argv.indexOf('--'+k);return i>0?process.argv[i+1]:d;};
const ROOT=path.join(__dirname,'..');
const MINUTES=+arg('minutes',8),BATCH=Math.max(1,Math.min(100,+arg('batch',25))),DRY=process.argv.includes('--dry'),RECHECK=process.argv.includes('--recheck');
class Setup extends Error{} // a setup problem with a plain explanation

// secrets pasted into GitHub often pick up spaces, quotes or a line break; the URL is sometimes the dashboard link or ends in /rest/v1
const clean=v=>String(v||'').trim().replace(/^["']+|["']+$/g,'').trim();
function readUrl(raw){let u=clean(raw);if(!u)return'';
  const dash=u.match(/supabase\.com\/dashboard\/project\/([a-z0-9]{20})/i);if(dash)return'https://'+dash[1].toLowerCase()+'.supabase.co';
  if(!/^https?:\/\//i.test(u))u='https://'+u;
  return u.replace(/\/+$/,'').replace(/\/rest\/v1$/i,'').replace(/\/+$/,'');}
function keyProblem(k){
  if(/\s/.test(k))return'SUPABASE_SERVICE_KEY has a space or line break in it. Paste the key again as one line.';
  if(/^sb_publishable_/.test(k))return'SUPABASE_SERVICE_KEY is the publishable key. The checker needs a secret key (sb_secret_...) from Project Settings > API Keys in Supabase.';
  if(/^eyJ/.test(k)){try{const role=JSON.parse(Buffer.from(k.split('.')[1],'base64url').toString()).role;
    if(role&&role!=='service_role')return'SUPABASE_SERVICE_KEY is the '+role+' key. The checker needs a secret key (sb_secret_...) or the service_role key.';}catch(e){}}
  return null;}
const BASE=readUrl(process.env.SUPABASE_URL),KEY=clean(process.env.SUPABASE_SERVICE_KEY);

const sims={};
// firefox: load the rules with Firefox's Math.hypot (versions before 13 used it directly; see tools/firefox-math.js)
function loadSim(v,firefox){if(!/^[0-9]{1,6}$/.test(String(v)))return null;const key=v+(firefox?'f':'');if(key in sims)return sims[key];
  const f=path.join(ROOT,'sim','v'+v+'.js');sims[key]=fs.existsSync(f)?load(fs.readFileSync(f,'utf8'),'sim-v'+v,firefox?firefoxMath:Math):null;return sims[key];}
const FIREFOX_BEFORE=13; // from this SIM_VERSION on the rules use browser-independent math (DD.M)
function replay(DD,rec){try{return DD.Replay.run(rec);}catch(e){return{error:'crashed: '+(e&&e.message||e)};}}
function checkRow(r){ // returns {ok, wave, kills, reason}
  const no=reason=>({ok:false,reason});
  const DD=loadSim(r.sim_version);if(!DD)return no('unknown game version '+r.sim_version);
  const rec=r.replay;if(!rec||String(rec.v)!==String(r.sim_version))return no('replay version does not match the run');
  if(+rec.seed!==+r.seed)return no('replay seed does not match the run');
  if(!Array.isArray(rec.actions)||!(rec.ticks>0))return no('replay is incomplete');
  if(r.daily){const day=String(r.daily).slice(0,10);
    if(rec.daily!==day)return no('replay is not marked as the daily for '+day);
    if(DD.dailySeed(day)!==+r.seed)return no('not the daily seed for '+day);
    const hrs=(new Date(r.created_at)-new Date(day+'T00:00:00Z'))/3.6e6;if(!(hrs>-36&&hrs<60))return no('uploaded outside the daily window');}
  let res=replay(DD,rec);
  // A run played in Firefox on an older version drifts from Node's math: try Firefox's before rejecting it.
  if((res.error||res.wave!==r.claimed_wave)&&+r.sim_version<FIREFOX_BEFORE){const alt=replay(loadSim(r.sim_version,true),rec);if(!alt.error&&alt.wave===r.claimed_wave)res=alt;}
  if(res.error)return no('replay failed: '+res.error);
  if(!res.over)return no('the replay does not end the run');
  if(res.wave!==r.claimed_wave)return no('claimed wave '+r.claimed_wave+' but the replay reaches wave '+res.wave);
  return{ok:true,wave:res.wave,kills:res.kills};}

// turns a failed request into what to fix
function explain(status,body,host){let j={};try{j=JSON.parse(body);}catch(e){}const msg=String(j.message||j.msg||j.error||'').slice(0,200),code=String(j.code||'');
  // PostgREST answers a missing table grant with 401 or 403 and code 42501, so check that before treating 401 as a bad key
  if(code==='42501'||/permission denied/i.test(msg))return'The database refused the checker access to the nfz_runs table ("'+msg+'"). Run the latest supabase/schema.sql again in Supabase > SQL Editor; it grants the checker what it needs.';
  if(status===401||/invalid api key|no api key|jwt/i.test(msg))return'Supabase rejected the key ('+status+(msg?': '+msg:'')+'). Check that SUPABASE_SERVICE_KEY is a secret key from this same project, copied whole.';
  if(code==='PGRST205'||code==='42P01'||/does not exist|could not find the table/i.test(msg))return'The nfz_runs table was not found ("'+msg+'"). Run supabase/schema.sql in Supabase > SQL Editor.';
  if(status===404)return'Nothing answered at '+host+' (404). SUPABASE_URL should be the project URL, like https://abcdefghijklmnopqrst.supabase.co.';
  if(status===402||status===540||status===503||/paused/i.test(msg))return'Supabase answered '+status+'. If the project is paused, open it in the Supabase dashboard and click Resume project.';
  return'Supabase answered '+status+(msg?': '+msg:'')+(code?' (code '+code+')':'')+'.';}
async function api(method,url,body){const h={apikey:KEY,'Content-Type':'application/json',Prefer:'return=minimal'};if(!KEY.startsWith('sb_'))h.Authorization='Bearer '+KEY; // new secret keys go in apikey only; legacy JWT keys in both
  let res;try{res=await fetch(BASE+url,{method,headers:h,body:body?JSON.stringify(body):undefined});}
  catch(e){const why=e&&e.cause&&(e.cause.code||e.cause.message)||e&&e.message||e;
    throw new Setup('Could not reach '+BASE+' ('+why+'). Check SUPABASE_URL: it should look like https://abcdefghijklmnopqrst.supabase.co.');}
  if(!res.ok)throw new Setup(explain(res.status,await res.text(),BASE));
  return method==='GET'?res.json():null;}
function fail(msg){console.error(msg);if(process.env.GITHUB_ACTIONS)console.log('::error title=Run checker::'+String(msg).replace(/%/g,'%25').replace(/\r/g,'%0D').replace(/\n/g,'%0A'));process.exit(1);}
async function main(){
  const missing=[!BASE&&'SUPABASE_URL',!KEY&&'SUPABASE_SERVICE_KEY'].filter(Boolean);
  if(missing.length)fail('GitHub passed '+missing.join(' and ')+' to the checker empty. In the repository, open Settings > Secrets and variables > Actions, '
    +'stay on the Secrets tab and use New repository secret, with exactly '+(missing.length>1?'these names':'this name')+'. Secrets added under Variables, Environments, Codespaces or Dependabot don\'t reach this workflow.');
  const kp=keyProblem(KEY);if(kp)fail(kp);
  console.log('Checking No-Fly Zone runs for '+BASE+(DRY?' (dry run: nothing is written)':''));
  const end=Date.now()+MINUTES*60000,seen=new Set();let n=0,good=0;
  const queries=['status=eq.pending'];if(RECHECK)queries.unshift(...['replay failed*','claimed wave*'].map(r=>'status=eq.rejected&reason=like.'+encodeURIComponent(r)));
  for(const q of queries)while(Date.now()<end){
    const rows=await api('GET','/rest/v1/nfz_runs?'+q+'&select=id,user_id,sim_version,seed,daily,claimed_wave,replay,created_at&order=created_at.asc&limit='+BATCH);
    const todo=rows.filter(r=>!seen.has(r.id));if(!todo.length)break;
    for(const r of todo){if(Date.now()>end)break;seen.add(r.id);const t0=Date.now();let res;
      try{res=checkRow(r);}catch(e){res={ok:false,reason:'checker error: '+(e&&e.message||e)};}
      const patch={status:res.ok?'verified':'rejected',wave:res.ok?res.wave:null,reason:res.ok?null:String(res.reason).slice(0,300),checked_at:new Date().toISOString()};
      if(res.ok)patch.kills=res.kills;
      if(!DRY)await api('PATCH','/rest/v1/nfz_runs?id=eq.'+r.id,patch);
      n++;if(res.ok)good++;console.log('run '+r.id+': '+(res.ok?'verified, wave '+res.wave:'rejected, '+res.reason)+' ('+(Date.now()-t0)+' ms)'+(DRY?' [dry run]':''));}}
  console.log('Checked '+n+' run'+(n===1?'':'s')+', '+good+' verified.');}
if(require.main===module)main().catch(e=>fail(e instanceof Setup?e.message:'The checker crashed: '+(e&&e.stack||e)));
else module.exports={checkRow,loadSim,readUrl,keyProblem,explain};
