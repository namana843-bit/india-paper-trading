// Zero-dependency server: serves the app and proxies Yahoo Finance quotes (/api/quote?s=TCS).
// Run: node server.js   (Node 18+). PORT env var supported.
const http=require('http'),fs=require('fs'),path=require('path');
const types={'.html':'text/html','.css':'text/css','.js':'text/javascript'};
const cache={};
async function quote(sym){
  const c=cache[sym];if(c&&Date.now()-c.t<15000)return c.v;
  const r=await fetch('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(sym)+'?interval=1d&range=1d',{headers:{'User-Agent':'Mozilla/5.0'}});
  if(!r.ok)throw new Error('upstream '+r.status);
  const m=(await r.json()).chart.result[0].meta;
  const v={price:m.regularMarketPrice,prev:m.chartPreviousClose,time:m.regularMarketTime};
  cache[sym]={t:Date.now(),v};return v;
}
http.createServer(async(req,res)=>{
  const u=new URL(req.url,'http://x');
  if(u.pathname==='/api/quote'){
    const s=(u.searchParams.get('s')||'').toUpperCase();
    if(!/^[A-Z0-9&_-]{1,25}\.(NS|BO)$/.test(s)){res.writeHead(400);return res.end('bad symbol')}
    try{const v=await quote(s);res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(v))}
    catch(e){res.writeHead(502);res.end('error')}return;
  }
  let f=u.pathname==='/'?'/index.html':u.pathname;
  const p=path.join(__dirname,path.normalize(f).replace(/^(\.\.[\/\\])+/,''));
  if(!['.html','.css','.js'].includes(path.extname(p))||p.endsWith('server.js')){res.writeHead(404);return res.end('not found')}
  fs.readFile(p,(e,d)=>{if(e){res.writeHead(404);return res.end('not found')}res.writeHead(200,{'content-type':types[path.extname(p)]});res.end(d)});
}).listen(process.env.PORT||3000,()=>console.log('http://localhost:'+(process.env.PORT||3000)));
