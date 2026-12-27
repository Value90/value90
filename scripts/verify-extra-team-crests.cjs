// Verify additional crest identities against an already imported fixture.
const fs=require('fs');const {createClient}=require('@supabase/supabase-js');
const e=Object.fromEntries(fs.readFileSync('.env.local','utf8').split(/\r?\n/).filter(x=>x&&!x.startsWith('#')).map(x=>{let i=x.indexOf('=');return [x.slice(0,i),x.slice(i+1).replace(/^['"]|['"]$/g,'')]}));
const db=createClient(e.NEXT_PUBLIC_SUPABASE_URL,e.TARGET_SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const candidates={32:40781,36:54397,37:49291,38:55248,41:1146230,96:873910,99:646693,187:180345,188:143752,189:144603};
async function api(path){const r=await fetch('https://soccer.highlightly.net'+path,{headers:{'x-rapidapi-key':e.HIGHLIGHTLY_API_KEY},signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('HTTP '+r.status);const b=await r.json();return Array.isArray(b)?b[0]:b;}
async function main(){
 const manifest=JSON.parse(fs.readFileSync('data/team-crests.json'));
 for(const [local,external] of Object.entries(candidates)){
  const {data:team,error}=await db.from('teams').select('id,name').eq('id',local).single();if(error)throw error;
  const {data:matches,error:me}=await db.from('matches').select('id,home_team_id,away_team_id').or('home_team_id.eq.'+local+',away_team_id.eq.'+local).order('date',{ascending:false}).limit(20);if(me)throw me;
  const {data:links,error:le}=await db.from('external_match_mappings').select('external_match_id,match_id').eq('provider','highlightly').in('match_id',matches.map(m=>m.id));if(le)throw le;
  let verified=false;
  for(const link of links.slice(0,3)){
   const fixture=await api('/matches/'+link.external_match_id);
   const match=matches.find(m=>m.id===link.match_id);
   const side=Number(match.home_team_id)===Number(local)?fixture.homeTeam:fixture.awayTeam;
   if(Number(side?.id)===external){verified=true;break;}
  }
  if(verified){
   const p=await api('/teams/'+external);let url;try{url=new URL(p.logo)}catch{}
   if(Number(p.id)===external&&url?.protocol==='https:'){
    const r=await fetch(url,{method:'HEAD',signal:AbortSignal.timeout(12000)});
    if(r.ok&&r.headers.get('content-type')?.startsWith('image/')){
     manifest[local]={teamName:team.name,externalId:external,providerName:p.name,url:url.href,source:'Highlightly'};
     fs.writeFileSync('data/team-crests.json',JSON.stringify(manifest,null,2));
    }
   }
  }
  console.log(local,verified?'fixture_verified':'unverified');
  await new Promise(r=>setTimeout(r,300));
 }
}
main().catch(e=>{console.error(e.message||e);process.exitCode=1});
