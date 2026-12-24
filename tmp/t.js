const fs=require('fs');fs.cpSync('content','/tmp/c',{recursive:true});
fs.writeFileSync('/tmp/c/facebook.json',JSON.stringify({since:'2026-12-05T00:00:00Z',seen:[],checked:new Date().toISOString()}));
process.env.CONTENT_DIR='/tmp/c';const before=new Set(fs.readdirSync('/tmp/c/events'));
(async()=>{
 await require('../scripts/facebook-import.js')();
 for(const f of fs.readdirSync('/tmp/c/events'))if(!before.has(f))console.log('NEW',f,fs.readFileSync('/tmp/c/events/'+f,'utf8').replace(/\s+/g,' '));
 const {summarize}=require('../src/facebook');
 const d=await (await fetch('https://graph.facebook.com/v25.0/me/feed?fields=created_time,message&limit=100',{headers:{Authorization:`Bearer ${process.env.FB_PAGE_TOKEN}`}})).json();
 const ps=d.data.filter(p=>p.message&&p.message.length>200&&!/CONTESTANT/.test(p.message));
 for(const k of [3,9,16,24,32,40]){const p=ps[k];if(!p)continue;const t=Date.now();let o;try{o=await summarize(p.message,p.created_time.slice(0,10))}catch(e){o=e.message}
  console.log('RES',Math.round((Date.now()-t)/1000)+'s',p.created_time.slice(0,10),p.message.replace(/\d{10}/g,'[phone]').replace(/\s+/g,' ').slice(0,700),'\nOUT',JSON.stringify(o));}
})();
