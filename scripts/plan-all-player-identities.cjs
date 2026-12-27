// Read-only identity review. Saves a resumable, explicit proposal for review.
const fs=require('fs');
const {createClient}=require('@supabase/supabase-js');
const env=Object.fromEntries(fs.readFileSync('.env.local','utf8').split(/\r?\n/).filter(x=>x&&!x.startsWith('#')).map(x=>{let i=x.indexOf('=');return [x.slice(0,i),x.slice(i+1).replace(/^['"]|['"]$/g,'')]}));
const db=createClient(env.NEXT_PUBLIC_SUPABASE_URL,env.TARGET_SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const out='database/repairs/all-player-identity-review-plan.json';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function pages(table,columns,filter){
  const all=[];
  for(let i=0;;i+=1000){
    const {data,error}=await filter(db.from(table).select(columns)).range(i,i+999);
    if(error)throw Error(table+': '+error.message);
    all.push(...data);if(data.length<1000)return all;
  }
}
const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const parts=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
function nameMatch(a,b){
  if(norm(a)&&norm(a)===norm(b))return true;
  const x=parts(a),y=parts(b);
  return x.length>=2&&y.length>=2&&x[0].length===1&&y[0].startsWith(x[0])
    && x.slice(1).join('')===y.slice(1).join('');
}
function similarity(a,b){
  const x=norm(a),y=norm(b);if(!x||!y)return 0;if(x===y)return 1;
  if(Math.abs(x.length-y.length)/Math.max(x.length,y.length)>.55)return 0;
  let prev=Array.from({length:y.length+1},(_,i)=>i);
  for(let i=1;i<=x.length;i++){let row=[i];for(let j=1;j<=y.length;j++)row[j]=Math.min(row[j-1]+1,prev[j]+1,prev[j-1]+(x[i-1]===y[j-1]?0:1));prev=row;}
  return 1-prev[y.length]/Math.max(x.length,y.length);
}
async function main(){
  const pending=await pages('external_player_mappings','provider,external_player_key,external_player_id,player_id,source_name,team_id,season_id,match_id,position_id',
    q=>q.eq('status','pending').order('provider').order('external_player_key').order('match_id'));
  const matches=await pages('matches','id,competition_id,season_id',q=>q.order('id'));
  const comps=await pages('competitions','id,active,highlightly_active',q=>q.order('id'));
  const seasons=await pages('seasons','id,active,start_date',q=>q.order('id'));
  const matchById=new Map(matches.map(m=>[Number(m.id),m]));
  const active=new Set(comps.filter(c=>c.active&&c.highlightly_active).map(c=>Number(c.id)));
  const eligible=new Set(seasons.filter(s=>s.active||s.start_date>='2025-07-01').map(s=>Number(s.id)));
  const groups=new Map();
  for(const r of pending){const key=r.provider+':'+r.external_player_key;const g=groups.get(key)||[];g.push(r);groups.set(key,g);}
  const players=await pages('players','id,name,short_name,birth_date',q=>q.order('id'));
  const byId=new Map(players.map(p=>[Number(p.id),p]));
  const exactIndex=new Map();
  for(const p of players){const k=norm(p.name)+':'+p.birth_date;const g=exactIndex.get(k)||[];g.push(p);exactIndex.set(k,g);}
  const tokenIndex=new Map();
  function tokens(name){const p=parts(name);return [...new Set(p.flatMap(t=>[t, ...(t.length>=4?['^'+t.slice(0,2),'$'+t.slice(-2)]:[])]))];}
  for(const p of players)for(const t of new Set([...tokens(p.name),...tokens(p.short_name)])){
    const set=tokenIndex.get(t)||new Set();set.add(Number(p.id));tokenIndex.set(t,set);
  }
  const ids=[...new Set(pending.map(r=>Number(r.external_player_id)).filter(n=>Number.isSafeInteger(n)&&n>0))];
  if(ids.length>4000)throw Error('La revisión excede el límite de 4000 consultas de perfiles.');
  const linked=new Map();
  for(let i=0;i<ids.length;i+=75){
    const rows=await pages('external_player_mappings','external_player_id,player_id',q=>q.eq('provider','highlightly').eq('status','linked')
      .not('player_id','is',null).in('external_player_id',ids.slice(i,i+75)).order('external_player_id').order('match_id'));
    for(const r of rows){const set=linked.get(Number(r.external_player_id))||new Set();set.add(Number(r.player_id));linked.set(Number(r.external_player_id),set);}
  }
  const saved=fs.existsSync(out)?new Map(JSON.parse(fs.readFileSync(out,'utf8')).map(p=>[p.key,p])):new Map();
  const priorPath='database/repairs/serie-a-player-review-plan.json';
  if(fs.existsSync(priorPath)) for(const p of JSON.parse(fs.readFileSync(priorPath,'utf8'))){
    if(p.fullName&&p.birthDate&&p.reason!=='identity_not_verified'&&(nameMatch(p.source,p.fullName)||norm(p.source)===norm(p.fullName))&&!saved.has(p.key))
      saved.set(p.key,{...p,profileVerified:true});
  }
  const plan=[];let requests=0;
  for(const [key,rows] of groups){
    const first=rows[0],id=Number(first.external_player_id),source=first.source_name;
    const item={key,externalPlayerId:id||null,source,matchIds:[...new Set(rows.map(r=>Number(r.match_id)))],
      teamIds:[...new Set(rows.map(r=>Number(r.team_id)))],action:'review'};
    plan.push(item);
    if(first.provider!=='highlightly'||!Number.isSafeInteger(id)||id<=0||rows.some(r=>Number(r.external_player_id)!==id||r.player_id!=null||r.position_id==null)){
      item.reason='incomplete_mapping';continue;
    }
    if(rows.some(r=>{const m=matchById.get(Number(r.match_id));return !m||!active.has(Number(m.competition_id))||!eligible.has(Number(m.season_id));})){
      item.reason='outside_active_scope';continue;
    }
    const knownIds=[...(linked.get(id)||[])];
    const known=knownIds.length===1?byId.get(knownIds[0]):null;
    if(known&&[known.name,known.short_name].some(n=>nameMatch(source,n)||nameMatch(n,source))){
      Object.assign(item,{action:'link',playerId:Number(known.id),fullName:known.name,birthDate:known.birth_date,evidence:'existing_provider_id_and_name'});
      continue;
    }
    let profile=saved.get(key);
    if(!profile||profile.externalPlayerId!==id||profile.source!==source||!profile.profileVerified){
      let res;
      try {
        for(let attempt=0;attempt<4;attempt++){
          try { res=await fetch('https://soccer.highlightly.net/players/'+id,{headers:{'x-rapidapi-key':env.HIGHLIGHTLY_API_KEY},signal:AbortSignal.timeout(20000)});break; }
          catch(e){if(attempt===3)throw e;await sleep(2000*(attempt+1));}
        }
      } catch(e){plan.pop();fs.writeFileSync(out,JSON.stringify(plan,null,2));throw e;}
      requests++;
      if(res.status===429||res.status>=500){plan.pop();fs.writeFileSync(out,JSON.stringify(plan,null,2));throw Error('Fuente temporalmente no disponible. Reanudar con el mismo archivo.');}
      if(!res.ok){item.reason='provider_'+res.status;await sleep(300);continue;}
      const body=await res.json(),p=Array.isArray(body)?body[0]:body;
      const full=String(p?.fullName??p?.profile?.fullName??'').trim();
      const d=String(p?.profile?.birthDate??'').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      const birth=d?d[3]+'-'+d[2]+'-'+d[1]:null;
      if(Number(p?.id)!==id||!full||!birth||Number.isNaN(Date.parse(birth))||new Date(birth).toISOString().slice(0,10)!==birth
        ||!(norm(source)===norm(p?.name)||nameMatch(source,full))){item.reason='identity_not_verified';await sleep(300);continue;}
      profile={externalPlayerId:id,source,fullName:full,birthDate:birth,citizenship:p?.profile?.citizenship??null,profileVerified:true};
      await sleep(300);
    }
    Object.assign(item,{fullName:profile.fullName,birthDate:profile.birthDate,citizenship:profile.citizenship,profileVerified:true});
    const linkedIds=[...(linked.get(id)||[])];
    const exact=exactIndex.get(norm(profile.fullName)+':'+profile.birthDate)||[];
    const prior=linkedIds.length===1?byId.get(linkedIds[0]):null;
    if(linkedIds.length>1||exact.length>1||(linkedIds.length&&(!prior||!(nameMatch(prior.name,profile.fullName)||nameMatch(prior.short_name,profile.fullName))||(prior.birth_date&&prior.birth_date!==profile.birthDate))))
      item.reason='conflicting_identity';
    else if(prior||exact.length===1){item.action='link';item.playerId=Number((prior||exact[0]).id);}
    else{
      const candidateIds=new Set([...tokens(source),...tokens(profile.fullName)].flatMap(t=>[...(tokenIndex.get(t)||[])]));
      const candidates=[...candidateIds].map(n=>byId.get(n)).filter(p=>[source,profile.fullName].some(n=>
        nameMatch(n,p.name)||nameMatch(n,p.short_name)||Math.max(similarity(n,p.name),similarity(n,p.short_name))>=.58));
      if(candidates.length){item.reason='possible_match';item.candidateIds=candidates.slice(0,5).map(p=>p.id);}
      else item.action='create';
    }
    if(plan.length%50===0){fs.writeFileSync(out,JSON.stringify(plan,null,2));console.log(JSON.stringify({reviewed:plan.length,total:groups.size,requests}));}
  }
  const identities=new Map();
  for(const p of plan.filter(p=>p.action!=='review')){
    const k=norm(p.fullName)+':'+p.birthDate;const g=identities.get(k)||[];g.push(p);identities.set(k,g);
  }
  for(const g of identities.values())if(g.length>1)for(const p of g){p.action='review';p.reason='duplicate_proposal';}
  fs.writeFileSync(out,JSON.stringify(plan,null,2));
  console.log(JSON.stringify({total:plan.length,requests,actions:plan.reduce((a,p)=>(a[p.action]=(a[p.action]||0)+1,a),{}),reasons:plan.filter(p=>p.reason).reduce((a,p)=>(a[p.reason]=(a[p.reason]||0)+1,a),{})}));
}
main().catch(e=>{console.error(e.message||e);process.exitCode=1});
