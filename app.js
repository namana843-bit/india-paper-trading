const START=1000000, KEY='ipt-state-v2';
const DEFAULT=['RELIANCE.NS','TCS.NS','HDFCBANK.NS','INFY.NS','ICICIBANK.NS','SBIN.NS','ITC.NS','BHARTIARTL.NS','LT.NS','TATASTEEL.NS'];
let S=JSON.parse(localStorage.getItem(KEY)||'null')||{cash:START,pos:{},hist:[],syms:DEFAULT};
let prices={},sel=S.syms[0],lastFetch={};
const $=id=>document.getElementById(id);
const inr=n=>'₹'+Number(n).toLocaleString('en-IN',{maximumFractionDigits:2});
const save=()=>localStorage.setItem(KEY,JSON.stringify(S));
const NAME={};for(const [s,n,x] of SYMBOLS)NAME[s+'.'+x]=n;
const label=k=>k.replace('.NS',' · NSE').replace('.BO',' · BSE');
// Lazy price fetching: only symbols on screen (watchlist, holdings, selected), 4 at a time, cached 30s.
async function fetchOne(k){
  const c=lastFetch[k];if(c&&Date.now()-c<30000&&prices[k])return;
  try{const r=await fetch('/api/quote?s='+encodeURIComponent(k));
    if(r.ok){const m=await r.json();prices[k]={price:m.price,prev:m.prev,time:m.time};lastFetch[k]=Date.now();return}}catch(e){}
  prices[k]=prices[k]||{failed:true};
}
async function fetchMany(list){
  const q=[...new Set(list)];let i=0;
  await Promise.all(Array(4).fill(0).map(async()=>{while(i<q.length)await fetchOne(q[i++])}));
}
const needed=()=>[...new Set([...S.syms,...Object.keys(S.pos),sel])];
async function refresh(){
  await fetchMany(needed());
  const bad=needed().filter(k=>prices[k]?.failed).length;
  const t=Math.max(0,...needed().map(k=>prices[k]?.time||0));
  $('status').className='status'+(bad?' sim':'');
  $('status').textContent=(t?'Prices via Yahoo Finance (last trade time: '+new Date(t*1000).toLocaleString()+'). ':'')+'Refreshed '+new Date().toLocaleTimeString()+(bad?'. '+bad+' symbol(s) have no price from Yahoo.':'.');
  render();
}
function render(){
  let hv=0;
  for(const k in S.pos){const q=S.pos[k];hv+=q.qty*(prices[k]?.price||q.avg)}
  $('cash').textContent=inr(S.cash);$('hv').textContent=inr(hv);$('tv').textContent=inr(S.cash+hv);
  const pl=S.cash+hv-START;$('pl').textContent=(pl>=0?'+':'')+inr(pl);$('pl').className=pl>=0?'up':'down';
  $('market').tBodies[0].innerHTML=S.syms.map(k=>{const p=prices[k];
    const px=p&&p.price?inr(p.price):'n/a',d=p&&p.price?(p.price-p.prev)/p.prev*100:null;
    return `<tr><td title="${NAME[k]||''}">${k.split('.')[0]} <small>${k.endsWith('.BO')?'BSE':'NSE'}</small></td><td>${px}</td><td class="${d>=0?'up':'down'}">${d===null?'':d.toFixed(2)+'%'}</td><td><button class="tiny" onclick="pick('${k}')">Trade</button> <button class="tiny ghost" onclick="unwatch('${k}')">x</button></td></tr>`}).join('');
  $('hold').tBodies[0].innerHTML=Object.keys(S.pos).map(k=>{const q=S.pos[k],l=prices[k]?.price||q.avg,p=(l-q.avg)*q.qty;
    return `<tr><td>${label(k)}</td><td>${q.qty}</td><td>${inr(q.avg)}</td><td>${inr(l)}</td><td class="${p>=0?'up':'down'}">${inr(p)}</td></tr>`}).join('')||'<tr><td colspan=5>No holdings yet</td></tr>';
  $('hist').tBodies[0].innerHTML=S.hist.slice(-15).reverse().map(h=>`<tr><td>${h.t}</td><td class="${h.side==='BUY'?'up':'down'}">${h.side}</td><td>${label(h.s)}</td><td>${h.q}</td><td>${inr(h.p)}</td></tr>`).join('')||'<tr><td colspan=5>No orders yet</td></tr>';
  $('selname').textContent=label(sel)+(NAME[sel]?' - '+NAME[sel]:'');quote();
}
function quote(){const q=+$('qty').value||0,p=prices[sel]?.price;$('px').textContent=p?inr(p):'-';$('cost').textContent=p?inr(p*q):'-'}
window.pick=async k=>{sel=k;render();$('qty').focus();await fetchOne(k);render()};
window.unwatch=k=>{S.syms=S.syms.filter(x=>x!==k);save();render()};
function trade(side){
  const k=sel,q=Math.floor(+$('qty').value),p=prices[k]?.price;
  if(!p||q<1){$('msg').textContent='No price available or invalid quantity.';return}
  if(side==='BUY'){
    if(p*q>S.cash){$('msg').textContent='Not enough virtual cash.';return}
    const o=S.pos[k]||{qty:0,avg:0};o.avg=(o.avg*o.qty+p*q)/(o.qty+q);o.qty+=q;S.pos[k]=o;S.cash-=p*q;
  }else{
    const o=S.pos[k];if(!o||o.qty<q){$('msg').textContent='You do not hold that many shares.';return}
    o.qty-=q;S.cash+=p*q;if(o.qty===0)delete S.pos[k];
  }
  S.hist.push({t:new Date().toLocaleString(),side,s:k,q,p});save();$('msg').textContent=side+' '+q+' '+label(k)+' @ '+inr(p)+' done (virtual).';render();
}
$('buy').onclick=()=>trade('BUY');$('sell').onclick=()=>trade('SELL');$('qty').oninput=quote;
$('reset').onclick=()=>{if(confirm('Reset account?')){S={cash:START,pos:{},hist:[],syms:DEFAULT};save();refresh()}};
// Search across all listed symbols (names and tickers); no network needed.
$('search').oninput=()=>{
  const v=$('search').value.trim().toLowerCase();if(v.length<2){$('results').innerHTML='';return}
  const out=[];for(const [s,n,x] of SYMBOLS){if(s.toLowerCase().startsWith(v)||n.toLowerCase().includes(v)||s.toLowerCase().includes(v)){out.push([s,n,x]);if(out.length>=30)break}}
  $('results').innerHTML=out.map(([s,n,x])=>`<li><span>${s} <small>${x==='NS'?'NSE':'BSE'}</small> ${n}</span><button class="tiny" onclick="addw('${s}.${x}')">Watch</button> <button class="tiny" onclick="addw('${s}.${x}',1)">Trade</button></li>`).join('')||'<li>No match</li>';
};
window.addw=async(k,tr)=>{if(!S.syms.includes(k)){S.syms.push(k);save()}sel=k;$('results').innerHTML='';$('search').value='';await fetchOne(k);render();if(tr)$('qty').focus()};
$('count').textContent=SYMBOLS.length.toLocaleString('en-IN');
render();refresh();setInterval(refresh,60000);
