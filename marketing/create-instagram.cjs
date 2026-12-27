const sharp = require("sharp");
const path = require("path");
const fs = require("fs");
const out = path.join(__dirname, "instagram");
fs.mkdirSync(out, {recursive:true});
const esc = s => s.replace(/&/g,"&amp;").replace(/</g,"&lt;");
const text = (x,y,s,size,color="#fff",weight=700) => `<text x="${x}" y="${y}" fill="${color}" font-family="Arial, Helvetica, sans-serif" font-weight="${weight}" font-size="${size}">${esc(s)}</text>`;
const green="#34e6a3", muted="#a6b8c8";
const grid = Array.from({length:13},(_,i)=>`<path d="M ${i*90} 0 V 1080 M 0 ${i*90} H 1080" stroke="#284052" stroke-width="1"/>`).join("");
const base = (num,tag,body) => `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080"><defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#081320"/><stop offset="1" stop-color="#102c36"/></linearGradient></defs><rect width="1080" height="1080" fill="url(#bg)"/><g opacity=".36">${grid}</g><rect x="64" y="64" width="8" height="52" rx="4" fill="${green}"/>${text(88,105,"VALUE90",42)}${text(780,100,tag,20,green)}<path d="M64 950 H1016" stroke="#31505b"/>${text(64,1005,"VALUE90.ES",25,green)}${text(930,1005,num+" / 03",23,muted)}${body}</svg>`;
const cards = [
 base("01","PRESENTACIÓN",text(64,235,"FÚTBOL EN DATOS",26,green)+text(64,340,"El valor real",82)+text(64,435,"también se mide.",82)+text(64,515,"Descubre Value90",34,muted,400)+`<g transform="translate(95 570)" stroke="${green}" stroke-width="3" fill="none" opacity=".85"><rect width="890" height="320" rx="18"/><path d="M445 0 V320 M0 75 H135 V245 H0 M890 75 H755 V245 H890"/><circle cx="445" cy="160" r="63"/><circle cx="445" cy="160" r="5" fill="${green}"/></g>`),
 base("02","RANKINGS",text(64,225,"RANKING V90",26,green)+text(64,325,"¿Quién destaca?",76)+text(64,395,"Explora las puntuaciones de jugadores.",31,muted,400)+[0,1,2].map((n)=>`<rect x="64" y="${460+n*132}" width="952" height="110" rx="20" fill="#152c39" stroke="#31505b"/>`+text(95,530+n*132,"0"+(n+1),42,green)+text(210,528+n*132,["Rendimiento","Valoración V90","Partidos"][n],34)+`<path d="M740 ${515+n*132} h210" stroke="${green}" stroke-width="8" stroke-linecap="round" opacity="${.9-n*.22}"/>`).join("")+text(64,900,"Consulta el ranking en la web →",29,green)),
 base("03","PARTIDOS",text(64,225,"PARTIDOS Y EQUIPOS",26,green)+text(64,325,"Cada partido",80)+text(64,415,"cuenta.",80)+text(64,480,"Sigue la actividad del fútbol en Value90.",30,muted,400)+`<rect x="64" y="550" width="952" height="300" rx="25" fill="#152c39" stroke="#31505b"/><g fill="none" stroke="${green}" stroke-width="4"><circle cx="540" cy="698" r="85"/><path d="M540 645 l50 36 -20 57 h-60 l-20 -57 z M540 645 v-30 M590 681 l30 -10 M570 738 l24 23 M510 738 l-24 23 M490 681 l-30 -10"/></g>`+text(64,910,"Explora partidos y equipos →",29,green))
];
Promise.all(cards.map((svg,i)=>{const stem=path.join(out,"0"+(i+1));fs.writeFileSync(stem+".svg",svg);return sharp(Buffer.from(svg)).png().toFile(stem+".png")})).catch(e=>{console.error(e);process.exitCode=1});
