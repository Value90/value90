// Read-only audit. No database writes are performed.
const fs = require('fs');
const { createClient } = require('@supabase/supabase-js');
const env = Object.fromEntries(fs.readFileSync('.env.local','utf8').split(/\r?\n/).filter(x=>x&&!x.startsWith('#')).map(x=>{const i=x.indexOf('=');return [x.slice(0,i),x.slice(i+1).replace(/^['"]|['"]$/g,'')]}));
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL,env.TARGET_SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
async function pages(table, columns, filter) {
  const rows=[];
  for(let i=0;;i+=1000) {
    const {data,error}=await filter(db.from(table).select(columns)).range(i,i+999);
    if(error) throw Error(table+': '+error.message);
    rows.push(...data);
    if(data.length<1000) return rows;
  }
}
async function main(){
  const pending=await pages('external_player_mappings','provider,external_player_key,external_player_id,player_id,source_name,team_id,season_id,match_id,position_id,shirt_number,status',q=>q.eq('status','pending').order('provider').order('external_player_key').order('match_id'));
  const groups=new Map();
  for(const row of pending){const key=row.provider+':'+row.external_player_key;const g=groups.get(key)||[];g.push(row);groups.set(key,g);}
  const matches=await pages('matches','id,competition_id,season_id',q=>q.order('id'));
  const comps=await pages('competitions','id,name,active,highlightly_active',q=>q.order('id'));
  const matchById=new Map(matches.map(m=>[Number(m.id),m]));
  const compById=new Map(comps.map(c=>[Number(c.id),c]));
  const counts={};
  for(const rows of groups.values()){
    const names=new Set(rows.map(r=>compById.get(Number(matchById.get(Number(r.match_id))?.competition_id))?.name||'Desconocida'));
    for(const name of names) counts[name]=(counts[name]||0)+1;
  }
  const summary={rows:pending.length,identities:groups.size,providers:{},competitions:counts,
    missingExternalId:0,provisional:0,missingPosition:0};
  for(const rows of groups.values()){
    const p=rows[0].provider;summary.providers[p]=(summary.providers[p]||0)+1;
    if(rows.some(r=>!r.external_player_id))summary.missingExternalId++;
    if(rows.some(r=>r.player_id!=null))summary.provisional++;
    if(rows.some(r=>r.position_id==null))summary.missingPosition++;
  }
  console.log(JSON.stringify(summary,null,2));
  const res=await fetch('https://soccer.highlightly.net/leagues?limit=1',{headers:{'x-rapidapi-key':env.HIGHLIGHTLY_API_KEY},signal:AbortSignal.timeout(20000)});
  console.log(JSON.stringify({providerStatus:res.status,remaining:res.headers.get('x-ratelimit-requests-remaining'),limit:res.headers.get('x-ratelimit-requests-limit')}));
}
main().catch(e=>{console.error(e.message||e);process.exitCode=1});
