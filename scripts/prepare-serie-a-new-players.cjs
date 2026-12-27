// Read-only scope and duplicate check for the latest Serie A import.
const fs=require('fs');const {createClient}=require('@supabase/supabase-js');
const e=Object.fromEntries(fs.readFileSync('.env.local','utf8').split(/\r?\n/).filter(x=>x&&!x.startsWith('#')).map(x=>{let i=x.indexOf('=');return [x.slice(0,i),x.slice(i+1).replace(/^['"]|['"]$/g,'')]}));
const db=createClient(e.NEXT_PUBLIC_SUPABASE_URL,e.TARGET_SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
async function pages(t,c,f){let a=[];for(let i=0;;i+=1000){let {data,error}=await f(db.from(t).select(c)).range(i,i+999);if(error)throw error;a.push(...data);if(data.length<1000)return a;}}
const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const researched = {
 'Kieron Bowie': {fullName:'Kieron Tom Bowie',birthDate:'2002-09-21',citizenship:'Scotland',team:'verona',sourceUrl:'https://images.legaseriea.it/image/private/fl_attachment/prd/yilju2roziftzs7xsmpn.pdf'},
 'Martin Frese': {fullName:'Martin Frese',birthDate:'1998-01-04',citizenship:'Denmark',team:'verona',sourceUrl:'https://hellasverona.it/en/news/welcome-martin-frese-new-yellow-blue-defender'}
};
async function main(){
 const matches=await pages('matches','id,season_id',q=>q.eq('competition_id',7).in('season_id',[1,2]).order('id'));
 const ids=new Set(matches.map(m=>Number(m.id))), rows=[];
 for(let i=0;i<matches.length;i+=75)rows.push(...await pages('external_player_mappings','external_player_key,external_player_id,source_name,player_id,match_id,team_id,position_id,season_id,created_at',q=>q.eq('provider','highlightly').eq('status','pending').in('match_id',matches.slice(i,i+75).map(m=>m.id)).order('match_id').order('external_player_key')));
 const players=await pages('players','id,name,short_name,birth_date',q=>q.order('id'));
 const teams=await pages('teams','id,name',q=>q.order('id'));
 const teamNames=new Map(teams.map(t=>[Number(t.id),norm(t.name)]));
 const prior=new Map(JSON.parse(fs.readFileSync('database/repairs/all-player-identity-review-plan.json')).map(p=>[p.key,p]));
 const groups=new Map();for(const r of rows){let g=groups.get(r.external_player_key)||[];g.push(r);groups.set(r.external_player_key,g);}
 const plan=[],review=[];
 for(const [key,g] of groups){
  const p=prior.get('highlightly:'+key),r=g[0];
  const web=researched[r.source_name];
  if(web && p && p.externalPlayerId && g.every(x=>x.player_id==null&&x.position_id!=null&&Number(x.external_player_id)===p.externalPlayerId&&x.source_name===r.source_name)
    && g.some(x=>teamNames.get(Number(x.team_id))?.includes(web.team))
    && !players.some(x=>[x.name,x.short_name].some(n=>norm(n).includes(norm(r.source_name))||norm(n)===norm(web.fullName)))){
   const linked=await db.from('external_player_mappings').select('player_id').eq('provider','highlightly').eq('external_player_id',p.externalPlayerId).eq('status','linked').not('player_id','is',null).limit(1);
   if(linked.error)throw linked.error;
   if(!linked.data.length){plan.push({key,externalPlayerId:p.externalPlayerId,source:r.source_name,...web,matchIds:g.map(x=>Number(x.match_id)),teamIds:[...new Set(g.map(x=>Number(x.team_id)))]});continue;}
  }
  if(!p||p.action!=='create'||!p.profileVerified||!p.birthDate||!p.fullName||g.some(x=>x.player_id!=null||x.position_id==null||Number(x.external_player_id)!==p.externalPlayerId||x.source_name!==p.source)){
   review.push({key,source:r.source_name,reason:p?.reason||'not_verified'});continue;
  }
  const duplicate=players.some(x=>norm(x.name)===norm(p.fullName)||norm(x.short_name)===norm(p.source));
  if(duplicate){review.push({key,source:r.source_name,reason:'existing_name'});continue;}
  plan.push({key,externalPlayerId:p.externalPlayerId,source:p.source,fullName:p.fullName,birthDate:p.birthDate,citizenship:p.citizenship,matchIds:g.map(x=>Number(x.match_id)),teamIds:[...new Set(g.map(x=>Number(x.team_id)))]});
 }
 const path='database/repairs/serie-a-new-player-import-plan.json';
 fs.writeFileSync(path,JSON.stringify({scope:'Serie A 2025/26 y 2026/27, incidencias pendientes del 27/12/2026',plan,review},null,2));
 console.log(JSON.stringify({pending:groups.size,create:plan.length,review:review.length,participationRows:plan.reduce((n,p)=>n+p.matchIds.length,0)}));
}
main().catch(e=>{console.error(e.message||e);process.exitCode=1});
