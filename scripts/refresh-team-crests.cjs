// Build a public crest manifest from existing Highlightly team mappings.
// Uncertain names are excluded for manual review.
const fs=require('fs');
const {createClient}=require('@supabase/supabase-js');
const env=Object.fromEntries(fs.readFileSync('.env.local','utf8').split(/\r?\n/).filter(x=>x&&!x.startsWith('#')).map(x=>{let i=x.indexOf('=');return [x.slice(0,i),x.slice(i+1).replace(/^['"]|['"]$/g,'')]}));
const db=createClient(env.NEXT_PUBLIC_SUPABASE_URL,env.TARGET_SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const tokens=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().split(/[^a-z0-9]+/).filter(t=>t&&!['fc','cf','afc','sc','club','calcio','de','the'].includes(t));
// Reviewed translations and abbreviations. Match both names and the existing provider ID.
const aliases = [
  ["España","Spain"],["Brasil","Brazil"],["Deportivo Alavés","Alavés"],["RCD. Espanyol","Espanyol"],
  ["Levante UD.","Levante"],["RC. Deportivo de A Coruña","Deportivo La Coruña"],["CA. Osasuna","Osasuna"],
  ["Sunderland Association FC.","Sunderland"],["Brighton & Hove Albion FC.","Brighton"],
  ["Sudáfrica","South Africa"],["Corea del Sur","South Korea"],["Inglaterra","England"],
  ["República Checa","Czech Republic"],["Suiza","Switzerland"],["Catar","Qatar"],["Marruecos","Morocco"],
  ["Escocia","Scotland"],["Estados Unidos","USA"],["TurquIa","Turkey"],["Alemania","Germany"],
  ["Costa de Marfil","Ivory Coast"],["Curazao","Curaçao"],["Países Bajos","Netherlands"],
  ["Suecia","Sweden"],["Japón","Japan"],["Tunez","Tunisia"],["Bélgica","Belgium"],["Egipto","Egypt"],
  ["Nueva Zelanda","New Zealand"],["Cabo Verde","Cape Verde"],["Francia","France"],["Noruega","Norway"],
  ["Irak","Iraq"],["Argelia","Algeria"],["Jordania","Jordan"],["RD. del Congo","Congo DR"],["Croacia","Croatia"],
  ["Inter de Milán","Inter"],["LOSC Lille","Lille"],["FC. Oporto","FC Porto"],
  ["Feyenoord Rotterdam","Feyenoord"],["Napoles","Napoli"],["Como 1907","Como"],
  ["FC Bayern München","Bayern Munich"],["Bodo/Glimt","Bodø/Glimt"],["SK Slavia Praga","Slavia Praha"],
  ["RC Lens","Lens"],["RCD Mallorca","Mallorca"],["Real Oviedo","Oviedo"],
  ["Juventus de Turín","Juventus"],["Atalanta Bergamasca Calcio","Atalanta"],
  ["Torino F. C.","Torino"],["S. S. Lazio","Lazio"],["ACF Fiorentina","Fiorentina"],
  ["Venezia F. C.","Venezia"],["AC Monza","Monza"]
];
function matches(a,b){
  if(aliases.some(([local,provider])=>local===a&&provider===b))return true;
  const x=tokens(a),y=tokens(b);
  if(!x.length||!y.length)return false;
  return x.join('')===y.join('') || (Math.min(x.length,y.length)>=2 && (x.every(t=>y.includes(t))||y.every(t=>x.includes(t))))
    || (x.length===1&&y.length===1&&x[0]===y[0]);
}
async function main(){
  const mappings=[];
  for(let i=0;;i+=1000){
    const {data,error}=await db.from('external_team_mappings').select('team_id,external_team_id').eq('provider','highlightly').order('team_id').range(i,i+999);
    if(error)throw error;mappings.push(...data);if(data.length<1000)break;
  }
  const previous=fs.existsSync('data/team-crests.json')?JSON.parse(fs.readFileSync('data/team-crests.json','utf8')):{};
  const result={},review=[];
  const teams=new Map();
  for(let i=0;i<mappings.length;i+=100){
    const {data,error}=await db.from('teams').select('id,name,short_name').in('id',mappings.slice(i,i+100).map(m=>m.team_id));
    if(error)throw error;
    for(const t of data)teams.set(Number(t.id),t);
  }
  for(const m of mappings){
    const team=teams.get(Number(m.team_id));
    if(!team)continue;
    const old=previous[m.team_id];
    if(old&&old.externalId===Number(m.external_team_id)&&old.teamName===team.name){result[m.team_id]=old;continue;}
    let response;
    for(let attempt=0;attempt<3;attempt++){
      try {response=await fetch('https://soccer.highlightly.net/teams/'+m.external_team_id,{headers:{'x-rapidapi-key':env.HIGHLIGHTLY_API_KEY},signal:AbortSignal.timeout(20000)});break;}
      catch(e){if(attempt===2)throw e;await new Promise(r=>setTimeout(r,1500));}
    }
    if(response.status===429||response.status>=500)throw Error('Fuente no disponible. Reanuda para continuar.');
    if(!response.ok){review.push({teamId:m.team_id,name:team.name,reason:'provider_'+response.status});continue;}
    const body=await response.json(),p=Array.isArray(body)?body[0]:body;
    let logo;
    try {logo=new URL(p?.logo);}catch{}
    if(Number(p?.id)!==Number(m.external_team_id)||!matches(team.name,p?.name)||logo?.protocol!=='https:'){
      review.push({teamId:m.team_id,name:team.name,providerName:p?.name,reason:'identity_or_logo'});continue;
    }
    result[m.team_id]={teamName:team.name,externalId:Number(p.id),providerName:p.name,url:logo.href,source:'Highlightly'};
    fs.writeFileSync('data/team-crests.json',JSON.stringify({...previous,...result},null,2));
    await new Promise(r=>setTimeout(r,300));
  }
  fs.writeFileSync('data/team-crests.json',JSON.stringify(result,null,2));
  fs.writeFileSync('database/repairs/team-crest-review.json',JSON.stringify(review,null,2));
  console.log(JSON.stringify({mapped:mappings.length,verified:Object.keys(result).length,review:review.length}));
}
main().catch(e=>{console.error(e.message||e);process.exitCode=1});
