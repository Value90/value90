// Apply only the explicitly approved plan. Each player is one database transaction.
const fs=require('fs');const crypto=require('crypto');const {createClient}=require('@supabase/supabase-js');
const e=Object.fromEntries(fs.readFileSync('.env.local','utf8').split(/\r?\n/).filter(x=>x&&!x.startsWith('#')).map(x=>{let i=x.indexOf('=');return [x.slice(0,i),x.slice(i+1).replace(/^['"]|['"]$/g,'')]}));
const db=createClient(e.NEXT_PUBLIC_SUPABASE_URL,e.TARGET_SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const path='database/repairs/serie-a-new-player-import-plan.json';
const run='2e60e412-72bd-4cd7-8541-fc4f23d86181';
const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
async function main(){
 if(!process.argv.includes('--apply'))throw Error('Falta --apply para ejecutar el lote aprobado.');
 const raw=fs.readFileSync(path),plan=JSON.parse(raw).plan;
 if(plan.length!==81||plan.reduce((n,p)=>n+p.matchIds.length,0)!==994||new Set(plan.map(p=>p.key)).size!==81)throw Error('El lote ha cambiado.');
 const {data:countries,error}=await db.from('countries').select('id,name,code');if(error)throw error;
 const names=new Intl.DisplayNames(['en'],{type:'region'});
 const results=[];
 for(const p of plan){
  const country=(countries||[]).filter(c=>norm(c.name)===norm(p.citizenship)||(/^[A-Z]{2}$/.test(c.code||'')&&norm(names.of(c.code))===norm(p.citizenship)));
  const parts=p.fullName.split(/\s+/);
  const payload={...p,shortName:parts.length>1?parts[0][0]+'. '+parts.at(-1):p.fullName,countryId:country.length===1?country[0].id:null};
  const {data,error}=await db.rpc('value90_import_serie_a_player',{p_run:run,p:payload});
  if(error){console.error(JSON.stringify({key:p.key,error:error.message}));break;}
  results.push({key:p.key,...data});
  fs.writeFileSync('database/repairs/serie-a-new-player-import-results.json',JSON.stringify({run,planSha256:crypto.createHash('sha256').update(raw).digest('hex'),results},null,2));
  console.log(JSON.stringify({processed:results.length,status:data.status}));
 }
 console.log(JSON.stringify(results.reduce((a,r)=>(a[r.status]=(a[r.status]||0)+1,a),{})));
}
main().catch(e=>{console.error(e.message||e);process.exitCode=1});
