#!/usr/bin/env node
/* Sets up "Continue with Discord" so that the game only ever learns each player's Discord account ID.
   Supabase's built-in Discord provider always asks Discord for the player's email, and gets their username and picture too.
   This registers Discord as a custom OpenID Connect provider (custom:discord) that asks only for the "openid" scope, which
   gives an account ID and nothing else, and tells Supabase that signing in without an email is fine.
   Easiest: GitHub > Actions > "Set up Discord sign-in" > Run workflow (.github/workflows/setup-discord-login.yml). Or by hand:
     SUPABASE_URL=https://xyz.supabase.co SUPABASE_SERVICE_KEY=sb_secret_... DISCORD_CLIENT_ID=... DISCORD_CLIENT_SECRET=... node tools/setup-discord-login.js
   Safe to run again: it updates the provider if it already exists. Add --check to only show the current settings
   (then only SUPABASE_URL and SUPABASE_SERVICE_KEY are needed). The secret key is only sent to your own Supabase project. */
const {readUrl,keyProblem}=require('./verify-runs.js');
const ID='custom:discord',ISSUER='https://discord.com',SCOPES=['openid'];
const clean=v=>String(v||'').trim().replace(/^["']+|["']+$/g,'').trim();
const BASE=readUrl(process.env.SUPABASE_URL),KEY=clean(process.env.SUPABASE_SERVICE_KEY);
const CID=clean(process.env.DISCORD_CLIENT_ID),CSECRET=clean(process.env.DISCORD_CLIENT_SECRET),CHECK=process.argv.includes('--check');
function fail(msg){console.error(msg);if(process.env.GITHUB_ACTIONS)console.log('::error title=Discord sign-in setup::'+String(msg).replace(/%/g,'%25').replace(/\r/g,'%0D').replace(/\n/g,'%0A'));process.exit(1);}
async function call(method,path,body){const h={apikey:KEY,'Content-Type':'application/json'};if(!KEY.startsWith('sb_'))h.Authorization='Bearer '+KEY; // new secret keys go in apikey only; legacy JWT keys in both
  let res;try{res=await fetch(BASE+'/auth/v1/admin/custom-providers'+path,{method,headers:h,body:body?JSON.stringify(body):undefined});}
  catch(e){fail('Could not reach '+BASE+' ('+(e&&e.cause&&(e.cause.code||e.cause.message)||e&&e.message||e)+'). Check SUPABASE_URL: it should look like https://abcdefghijklmnopqrst.supabase.co.');}
  const text=await res.text();let j=null;try{j=JSON.parse(text);}catch(e){}return{status:res.status,j:j||{},text};}
function why(r){const m=String(r.j.msg||r.j.message||r.j.error_description||r.j.error||r.text||'').slice(0,300),code=String(r.j.error_code||r.j.code||'');
  if(r.status===401||r.status===403)return'Supabase refused the key ('+r.status+(m?': '+m:'')+'). SUPABASE_SERVICE_KEY must be a secret key (sb_secret_...) from this same project.';
  if(code==='feature_disabled'||/custom oauth providers are disabled/i.test(m))return'This Supabase project has custom sign-in providers turned off ("'+m+'"). Check Authentication > Sign In / Providers in the dashboard for a custom providers section.';
  if(code==='over_custom_provider_quota')return'The project already has as many custom providers as its plan allows ('+m+'). Delete one you don\'t use under Authentication > Sign In / Providers.';
  return'Supabase answered '+r.status+(m?': '+m:'')+(code?' ('+code+')':'')+'.';}
const show=p=>console.log('  identifier: '+p.identifier+'\n  type: '+p.provider_type+', issuer: '+(p.issuer||'?')+'\n  scopes: '+(p.scopes||[]).join(' ')+'\n  sign in without an email allowed: '+(p.email_optional?'yes':'NO')+'\n  enabled: '+(p.enabled?'yes':'NO')+', PKCE: '+(p.pkce_enabled?'on':'off')+'\n  client ID: '+p.client_id);
async function main(){
  const missing=[!BASE&&'SUPABASE_URL',!KEY&&'SUPABASE_SERVICE_KEY',!CHECK&&!CID&&'DISCORD_CLIENT_ID',!CHECK&&!CSECRET&&'DISCORD_CLIENT_SECRET'].filter(Boolean);
  if(missing.length)fail('These are empty: '+missing.join(', ')+'. In the repository, open Settings > Secrets and variables > Actions, stay on the Secrets tab and add each one with New repository secret, using exactly that name.');
  const kp=keyProblem(KEY);if(kp)fail(kp);
  if(!CHECK&&!/^\d{15,22}$/.test(CID))fail('DISCORD_CLIENT_ID should be the long number shown as Client ID (or Application ID) in the Discord Developer Portal, not "'+CID.slice(0,40)+'".');
  if(!CHECK&&CSECRET===CID)fail('DISCORD_CLIENT_SECRET is the same as the client ID. Copy the Client Secret from OAuth2 in the Discord Developer Portal (Reset Secret shows a new one).');
  const cur=await call('GET','/'+ID);
  if((cur.status!==200&&cur.status!==404)||cur.j.error_code==='feature_disabled')fail(why(cur));
  const exists=cur.status===200;
  if(CHECK){if(!exists){console.log('There is no '+ID+' provider yet. Run this without --check to create it.');return;}console.log('Current settings:');show(cur.j);return;}
  const body={provider_type:'oidc',identifier:ID,name:'Discord',client_id:CID,client_secret:CSECRET,issuer:ISSUER,scopes:SCOPES,email_optional:true,pkce_enabled:true,enabled:true};
  const r=exists?await call('PUT','/'+ID,body):await call('POST','',body);
  if(r.status!==200&&r.status!==201)fail(why(r));
  const p=r.j&&r.j.identifier?r.j:(await call('GET','/'+ID)).j;
  const bad=[(p.scopes||[]).join(' ')!==SCOPES.join(' ')&&'scopes are "'+(p.scopes||[]).join(' ')+'"',!p.email_optional&&'email is still required',!p.enabled&&'the provider is not enabled'].filter(Boolean);
  if(bad.length)fail('Supabase saved the provider, but '+bad.join(' and ')+'. Run this again; if it keeps happening, check the provider under Authentication > Sign In / Providers.');
  console.log((exists?'Updated':'Created')+' Discord sign-in:');show(p);
  console.log('\nIn the Discord Developer Portal (OAuth2 > Redirects), the redirect must be exactly:\n  '+BASE+'/auth/v1/callback\nand config.js should have providers: ["custom:discord"].');}
main().catch(e=>fail('The setup script crashed: '+(e&&e.stack||e)));
