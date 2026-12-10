import {getDocument, GlobalWorkerOptions} from '/pdfjs/pdf.mjs';
GlobalWorkerOptions.workerSrc='/pdfjs/pdf.worker.mjs';
const $=id=>document.getElementById(id);
const sheets=$('sheets'), viewport=$('viewport'), status=$('status'), input=$('page'), outline=$('outline'), stream=$('stream'), tocNav=outline.querySelector('nav');
const mq=matchMedia('(min-width:850px)'), max=301, factors=[1,1.25,1.5,2,2.5];
const key='ta:grimoire:page';
const saved=k=>{try{return localStorage.getItem('ta:grimoire:'+k)}catch{return null}};
const keep=(k,v)=>{try{localStorage.setItem('ta:grimoire:'+k,v)}catch{}};
const layout=$('layout');
let doc,n=1,mode=['single','spread','stream'].includes(saved('layout'))?saved('layout'):'stream',zoom=0,rev=0,renders=[],delay,links={},chapters=[];
let lastChapter=saved('last-toc'),tocScroll=+(saved('toc-scroll')||0);
let streams=[], streamLow=0, streamHigh=0, streamTasks=new Map(), streamPending=new Set(), streamKey='', streamEpoch=0, streamFrame=0, streamPinned=0;
layout.value=mode;
const clamp=(v)=>Math.max(1,Math.min(max,Math.trunc(Number(v)||1)));
const hashPage=()=>new URLSearchParams(location.hash.slice(1)).get('page');
const label=p=>'Страница '+p;
const read=()=>{try{return localStorage.getItem(key)}catch{return null}};
const pair=()=>mode!=='spread'||n===1?[n]:[n-(n%2),n-(n%2)+1];
let painting=false, pinnedPart=null, saveClock=0, firstStreamPaint=true;
history.scrollRestoration='manual';
const coverStart=$('cover-start');
function localSpot(){try{return JSON.parse(saved('stream-spot')||'null')}catch{return null}}
function offsetFor(spot,page){return spot?.page===page&&Number.isFinite(spot.part)?Math.min(1,Math.max(-.35,spot.part)):0}
function spotNow(){
 const leaf=streams[n-1];
 return leaf?{page:n,part:(viewport.scrollTop-leaf.offsetTop)/leaf.getBoundingClientRect().height}:null;
}
function writeSpot(){
 if(mode!=='stream'||streamPinned)return;
 const spot=spotNow();if(!spot)return;
 keep('stream-spot',JSON.stringify(spot));
 try{history.replaceState({reading:spot},'','#page='+n)}catch{}
}
function scheduleSpot(){
 clearTimeout(saveClock);saveClock=setTimeout(writeSpot,180);
}
window.addEventListener('pagehide',writeSpot);
document.addEventListener('visibilitychange',()=>{if(document.hidden)writeSpot()});
function navigate(value, route='replace', part=0){
 const next=clamp(value);
 if(route==='push'){clearTimeout(saveClock);writeSpot()}
 else clearTimeout(saveClock);
 if(next!==1)coverStart.hidden=true;
 if(next!==n&&mode==='stream')viewport.scrollLeft=0;
 n=next;input.value=n;
 try{localStorage.setItem(key,n)}catch{}
 if(route==='push')history.pushState(null,'','#page='+n);
 else if(route==='replace')history.replaceState(null,'','#page='+n);
 if(mode==='stream'){streamPinned=n;pinnedPart=part}else keep('stream-spot','null');draw();
}
function turn(delta){
 if(!doc)return;
 const p=pair();
 if(delta<0&&p[0]>1)navigate(p[0]-1);
 if(delta>0&&p.at(-1)<max)navigate(p.at(-1)+1);
}
function putLinks(leaves=sheets.children){
 for(const leaf of leaves){
  if(leaf.querySelector('.leaf-link'))continue;
  const pdfPage=Number(leaf.dataset.page);
  for(const [x0,y0,x1,y1,target]of(links[pdfPage]||[])){
   const a=document.createElement('a');a.className='leaf-link';a.href='#page='+target;
   a.setAttribute('aria-label','Перейти: '+label(target).toLowerCase());
   Object.assign(a.style,{left:(x0*100)+'%',top:(y0*100)+'%',width:((x1-x0)*100)+'%',height:((y1-y0)*100)+'%'});
   a.addEventListener('click',e=>{e.preventDefault();navigate(target,'push')});leaf.append(a);
  }
 }
}
function filter(){
 const q=$('filter').value.toLocaleLowerCase('ru').trim();
 let seen=false;
 const selected=chapters.reduce((a,b)=>b.num<=n&&(!a||b.num>a.num||(b.num===a.num&&b.id===lastChapter))?b:a,null);
 for(const c of chapters){
  c.li.hidden=!!q&&!c.title.toLocaleLowerCase('ru').includes(q)&&!String(c.num).includes(q);
  if(!c.li.hidden)seen=true;
  if(c===selected)c.a.setAttribute('aria-current','location');else c.a.removeAttribute('aria-current');
 }
 $('no-results').hidden=seen||!chapters.length;
}
function pageBox(sizes){
 const y=viewport.getBoundingClientRect().top;
 document.body.style.setProperty('--reader-top',y+'px');
 const maxWidth=Math.max(210,Math.min(viewport.clientWidth-(mq.matches?112:12),sizes.length===1?950:1460));
 const fitWidth=maxWidth/sizes.reduce((a,b)=>a+b.width,0);
 const fitHeight=Math.max(250,innerHeight-y-28)/Math.max(...sizes.map(v=>v.height));
 return Math.min(fitWidth,fitHeight)*factors[zoom];
}
function resizeVisibleSheets(ps=pair()){
 if(mode==='stream'||sheets.hidden||!sheets.firstElementChild)return;
 const leaves=Array.from(sheets.children);
 if(leaves.length!==ps.length||leaves.some((l,i)=>Number(l.dataset.page)!==ps[i]))return;
 const canvases=leaves.map(l=>l.querySelector('canvas'));
 if(canvases.some(c=>!c))return;
 const sizes=canvases.map((c,i)=>leaves[i].readingSize||{width:c.width,height:c.height});
 const scale=pageBox(sizes);
 for(let i=0;i<canvases.length;i++){
  canvases[i].style.width=sizes[i].width*scale+'px';
  canvases[i].style.height=sizes[i].height*scale+'px';
 }
}
async function draw(){
 document.body.style.setProperty('--reader-gutter',viewport.clientLeft+'px');
 const id=++rev;renders.forEach(t=>t.cancel());renders=[];clearTimeout(delay);
 const ps=pair();
 layout.value=mode; document.body.dataset.layout=mode; document.body.classList.toggle('zoomed',!!zoom);
 $('scale').textContent=(factors[zoom]*100)+'%';
 $('zoom').setAttribute('aria-disabled',String(!zoom));
 $('zoom').setAttribute('aria-label','Масштаб '+(factors[zoom]*100)+'%');
 if(zoom)$('zoom').setAttribute('aria-describedby','zoom-tip');else $('zoom').removeAttribute('aria-describedby');
 $('zoom-in').disabled=zoom===factors.length-1;$('zoom-out').disabled=!zoom;
 for(const b of ['prev','edge-prev'])$(b).disabled=!doc||ps[0]===1;
 for(const b of ['next','edge-next'])$(b).disabled=!doc||ps.at(-1)===max;
 if(!doc)return;
 if(outline.open){filter();if(!$('filter').value)revealCurrent()};
 sheets.hidden=mode==='stream';stream.hidden=mode!=='stream';
 if(mode==='stream'){drawStream();return}
 if(streamKey){streamEpoch++;streamTasks.forEach(t=>t.cancel());streamTasks.clear();streamPending.clear();stream.replaceChildren();streams=[];streamKey=''}
 const y=viewport.getBoundingClientRect().top;
 document.body.style.setProperty('--reader-top',y+'px');
 const oldCenter=(viewport.scrollLeft+viewport.clientWidth/2)/Math.max(viewport.scrollWidth,1);
 const oldHeight=sheets.firstElementChild?.getBoundingClientRect().height||1;
 const oldTop=viewport.scrollTop/oldHeight;
 const sameSheets=sheets.children.length===ps.length&&ps.every((p,i)=>Number(sheets.children[i]?.dataset.page)===p);
 resizeVisibleSheets(ps);
 painting=true;status.textContent='';
 delay=setTimeout(()=>{if(id===rev&&painting)status.textContent='Открываю страницу…'},450);
 try{
  const pdf=await Promise.all(ps.map(p=>doc.getPage(p)));if(id!==rev)return;
  const base=pdf.map(p=>p.getViewport({scale:1}));
  const scale=pageBox(base);
  const dpr=Math.max(1,Math.min(devicePixelRatio||1,2,4.5/scale));
  const leaves=pdf.map((p,i)=>{
   const leaf=document.createElement('div'), canvas=document.createElement('canvas'), v=p.getViewport({scale:scale*dpr});
   leaf.className='leaf';leaf.dataset.page=ps[i];leaf.readingSize=base[i];
   canvas.width=Math.ceil(v.width);canvas.height=Math.ceil(v.height);
   canvas.style.width=(v.width/dpr)+'px';canvas.style.height=(v.height/dpr)+'px';
   canvas.setAttribute('aria-label',label(ps[i]));canvas.setAttribute('role','img');
   leaf.append(canvas);renders.push(p.render({canvas,viewport:v}));return leaf;
  });
  await Promise.all(renders.map(x=>x.promise));if(id!==rev)return;
  sheets.replaceChildren(...leaves);putLinks();
  coverStart.hidden=true;
  // Reset only when the new sheets have been mounted, never while the outgoing sheets are visible.
  if(sameSheets){
   if(zoom)viewport.scrollLeft=Math.max(0,viewport.scrollWidth*oldCenter-viewport.clientWidth/2);
   viewport.scrollTop=oldTop*leaves[0].getBoundingClientRect().height;
  }else{
   viewport.scrollLeft=0;viewport.scrollTop=0;document.documentElement.scrollTop=0;
  }
  status.textContent='';
 }catch(e){if(id===rev){status.textContent='Страница не открылась. Попробуй открыть PDF.';console.error(e)}}
 finally{if(id===rev){painting=false;clearTimeout(delay)}}
}
for(const b of ['prev','edge-prev'])$(b).onclick=()=>turn(-1);
for(const b of ['next','edge-next'])$(b).onclick=()=>turn(1);
layout.onchange=()=>{mode=layout.value;keep('layout',mode);if(mode==='stream')streamPinned=n;else{viewport.scrollTop=0;viewport.scrollLeft=0}draw()};
function setZoom(value){if(value===zoom)return;zoom=value;draw()}
function zoomBy(delta){setZoom(Math.min(factors.length-1,Math.max(0,zoom+delta)))}
const zoomButton=$('zoom');
zoomButton.onclick=()=>setZoom(0);
for(const event of ['pointerenter','pointerleave','focus','blur'])zoomButton.addEventListener(event,()=>zoomButton.classList.remove('tip-dismissed'));
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&!outline.open)zoomButton.classList.add('tip-dismissed')});
$('zoom-in').onclick=()=>zoomBy(1);$('zoom-out').onclick=()=>zoomBy(-1);
$('full').hidden=!document.fullscreenEnabled;
$('full').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{status.textContent='Браузер не включил полноэкранный режим.'}};
document.addEventListener('fullscreenchange',()=>{clearTimeout(resize);$('full').setAttribute('aria-pressed',String(!!document.fullscreenElement));draw()});
const jumpGo=$('jump-go'), phoneKeys=matchMedia('(pointer:coarse)');
function jumpValue(){
 const raw=input.value.trim(), value=Number(raw);
 return /^\d+$/.test(raw)&&value>=1&&value<=max?value:null;
}
function showJump(go){
 jumpGo.hidden=!go;$('next').hidden=go;
 if(go)jumpGo.disabled=jumpValue()===null;
}
function commitJump(){
 const value=jumpValue();if(value===null)return false;
 navigate(value,'push');showJump(false);return true;
}
$('jump').onsubmit=e=>{e.preventDefault();if(commitJump())viewport.focus({preventScroll:true})};
input.onfocus=()=>input.select();
input.oninput=()=>{if(phoneKeys.matches)showJump(input.value!==String(n))};
input.onkeydown=e=>{if(e.key==='Escape'){input.value=n;showJump(false);input.blur()}};
input.onblur=e=>{
 if(e.relatedTarget===jumpGo)return;
 if(phoneKeys.matches&&input.value!==String(n))commitJump();
 input.value=n;showJump(false);
};
jumpGo.onpointerdown=e=>e.preventDefault();
jumpGo.onblur=()=>{input.value=n;showJump(false)};
$('toc').onclick=e=>{
 outline.showModal();filter();
 const touchOpen=e.pointerType==='touch'||(e.detail>0&&matchMedia('(pointer:coarse)').matches);
 $(touchOpen?'outline-title':'close').focus({preventScroll:true});
 tocNav.scrollTop=tocScroll;
 revealCurrent();
};
outline.addEventListener('close',()=>{if(!$('filter').value){tocScroll=tocNav.scrollTop;keep('toc-scroll',tocScroll)}$('filter').value='';filter();$('toc').focus({preventScroll:true})});
function revealCurrent(){
 const a=$('chapters').querySelector('[aria-current]');
 if(!a||a.closest('[hidden]'))return;
 const r=a.getBoundingClientRect(), v=tocNav.getBoundingClientRect();
 if(r.top<v.top+5||r.bottom>v.bottom-5)a.scrollIntoView({block:'center'});
}
$('close').onclick=()=>outline.close();
outline.onclick=e=>{if(e.target!==outline)return;const r=outline.getBoundingClientRect();if(e.clientX>r.right||e.clientY>r.bottom)outline.close()};
$('filter').oninput=filter;
window.addEventListener('popstate',()=>{const p=clamp(hashPage()||1);navigate(p,'none',offsetFor(history.state?.reading,p))});
window.addEventListener('keydown',e=>{
 if(!doc||outline.open||e.altKey||e.ctrlKey||e.metaKey||e.defaultPrevented||e.target.closest('input,button,a,select,textarea,[contenteditable]'))return;
 if((e.key==='ArrowLeft'||e.key==='ArrowRight')&&!zoom){e.preventDefault();turn(e.key==='ArrowLeft'?-1:1)}
 if(['+','=','-','0'].includes(e.key)){e.preventDefault();if(e.key==='0')setZoom(0);else zoomBy(e.key==='-'?-1:1)}
});
let resize, resizeFrame=0;window.addEventListener('resize',()=>{if(!resizeFrame)resizeFrame=requestAnimationFrame(()=>{resizeFrame=0;resizeVisibleSheets()});clearTimeout(resize);resize=setTimeout(draw,105)});
viewport.addEventListener('dblclick',e=>{if(e.pointerType==='touch'||!matchMedia('(hover:hover) and (pointer:fine)').matches||!e.target.closest('canvas')||e.target.closest('a'))return;if(zoom)setZoom(0);else zoomBy(1)});
let wheelAt=0;
viewport.addEventListener('wheel',e=>{if(!e.ctrlKey)return;e.preventDefault();if(performance.now()-wheelAt<140)return;wheelAt=performance.now();zoomBy(e.deltaY<0?1:-1)},{passive:false});
// A page turn is a deliberate, horizontal, one-finger gesture at fit scale.
let touch=null;
const atBrowserScale=()=>!window.visualViewport||visualViewport.scale<=1.02;
viewport.addEventListener('touchstart',e=>{
 touch=null;
 if(e.touches.length!==1||zoom||mode==='stream'||!atBrowserScale())return;
 const t=e.touches[0];
 if(t.clientX<24||t.clientX>innerWidth-24)return;
 touch={x:t.clientX,y:t.clientY,mode,started:performance.now(),axis:null};
},{passive:true});
viewport.addEventListener('touchmove',e=>{
 if(!touch)return;
 if(e.touches.length!==1||zoom||mode!==touch.mode||!atBrowserScale()){touch=null;return}
 const t=e.touches[0],dx=Math.abs(t.clientX-touch.x),dy=Math.abs(t.clientY-touch.y);
 if(!touch.axis){
  if(dx>=9&&dx>1.6*dy)touch.axis='x';
  else if(dy>=9)touch.axis='y';
 }
 // Disable the browser's horizontal drag only for gestures that can turn a page.
 if(touch.axis==='x'&&e.cancelable)e.preventDefault();
},{passive:false});
viewport.addEventListener('touchcancel',()=>{touch=null},{passive:true});
viewport.addEventListener('touchend',e=>{
 const active=touch;touch=null;
 if(!active||active.axis!=='x'||zoom||mode!==active.mode||!atBrowserScale()||e.touches.length)return;
 const t=e.changedTouches[0],dx=t.clientX-active.x,dy=t.clientY-active.y;
 if(performance.now()-active.started<750&&Math.abs(dx)>=72&&Math.abs(dx)>1.7*Math.abs(dy)){
  if(e.cancelable)e.preventDefault();
  turn(dx<0?1:-1);
 }
},{passive:false});
function syncTurnButtons(){
 for(const b of ['prev','edge-prev'])$(b).disabled=n===1;
 for(const b of ['next','edge-next'])$(b).disabled=n===max;
}
function drawStream(){
 const y=viewport.getBoundingClientRect().top;
 document.body.style.setProperty('--reader-top',y+'px');
 const w=Math.max(215,Math.min(viewport.clientWidth-(mq.matches?128:20),940))*factors[zoom];
 const key=Math.round(w);
 const oldLeaf=streams[n-1];
 const oldCenter=(viewport.scrollLeft+viewport.clientWidth/2)/Math.max(viewport.scrollWidth,1);
 const part=pinnedPart??(oldLeaf&&!streamPinned?(viewport.scrollTop-oldLeaf.offsetTop)/oldLeaf.getBoundingClientRect().height:0);
 if(!streamKey||streamKey!==key){
  streamEpoch++;streamTasks.forEach(t=>t.cancel());streamTasks.clear();streamPending.clear();
  streams=[];stream.replaceChildren();stream.style.width=key+'px';
  const frag=document.createDocumentFragment();
  for(let i=1;i<=max;i++){
   const leaf=document.createElement('div');leaf.className='leaf stream-leaf';leaf.dataset.page=i;
   leaf.style.width=key+'px';leaf.style.height=(key*842.25/595.125)+'px';
   frag.append(leaf);streams.push(leaf);
  }
  stream.append(frag);streamKey=key;streamPinned=n;
  if(oldLeaf)viewport.scrollLeft=Math.max(0,viewport.scrollWidth*oldCenter-viewport.clientWidth/2);
 }
 stream.style.paddingBottom=Math.max(0,Math.ceil(viewport.clientHeight-streams.at(-1).getBoundingClientRect().height))+'px';
 if(streamPinned){
  const leaf=streams[streamPinned-1];
  if(leaf)viewport.scrollTop=leaf.offsetTop+part*leaf.getBoundingClientRect().height;
  streamPinned=0;pinnedPart=null;
 }
 if(coverStart.hidden)status.textContent='';
 planStream();
}
function planStream(){
 if(mode!=='stream'||!streams.length||streamFrame)return;
 streamFrame=requestAnimationFrame(()=>{
  streamFrame=0;if(mode!=='stream'||!streams.length)return;
  const h=streams[0].getBoundingClientRect().height+parseFloat(getComputedStyle(stream).rowGap||0);
  const at=Math.max(0,Math.min(max-1,Math.floor((viewport.scrollTop+Math.min(viewport.clientHeight*.32,h*.31))/h)));
  if(n!==at+1){n=at+1;input.value=n;keep('page',n);syncTurnButtons();if(outline.open){filter();if(!$('filter').value)revealCurrent()}}
  if(n!==1&&!coverStart.hidden){coverStart.hidden=true;status.textContent=''}
  scheduleSpot();
  const first=Math.max(0,Math.floor(viewport.scrollTop/h));
  const last=Math.max(first,Math.min(max-1,Math.floor((viewport.scrollTop+viewport.clientHeight-1)/h)));
  streamLow=Math.min(first,at);streamHigh=Math.max(last,at);
  const ahead=streamHigh+1;
  if(ahead<max&&doc.canPrefetch?.(at+1,ahead+1))streamHigh=ahead;
  doc.keepLoadingPages?.(streamLow+1,streamHigh+1);
  for(const [i,t] of streamTasks){
   if(i<streamLow||i>streamHigh)t.cancel();
  }
  for(let i=0;i<streams.length;i++){
   if(i>=first-4&&i<=last+4)continue;
   const leaf=streams[i];if(leaf.firstChild)leaf.replaceChildren();
   leaf.style.removeProperty('background-image');
  }
  const active=streams[at];
  if(!active.firstChild){
   const thumb=doc.quickLook?.(at+1);
   if(thumb&&!active.style.backgroundImage)active.style.backgroundImage='url("'+thumb+'")';
   if(firstStreamPaint)status.textContent=coverStart.hidden?('Открываю страницу '+(at+1)+'…'):'Открываю книгу…';
   // Paint the page being read before letting other PDF chunks compete for bandwidth.
   fillStreamLeaf(at);
   return;
  }
  for(let i=streamLow;i<=streamHigh;i++)fillStreamLeaf(i);
 });
}
async function fillStreamLeaf(i){
 const leaf=streams[i],epoch=streamEpoch;if(leaf.firstChild||streamPending.has(i))return;
 streamPending.add(i);
 let aborted=false;
 try{
  const p=await doc.getPage(i+1);if(epoch!==streamEpoch||mode!=='stream'||i<streamLow||i>streamHigh)return;
  const dpr=Math.max(1,Math.min(devicePixelRatio||1,2,2200/streamKey));
  const v=p.getViewport({scale:streamKey*dpr/p.getViewport({scale:1}).width});
  const can=document.createElement('canvas');can.width=Math.ceil(v.width);can.height=Math.ceil(v.height);
  can.style.width='100%';can.style.height='100%';
  can.setAttribute('aria-label',label(i+1));can.setAttribute('role','img');
  const t=p.render({canvas:can,viewport:v});streamTasks.set(i,t);
  await t.promise;if(epoch!==streamEpoch||mode!=='stream'||i<streamLow||i>streamHigh)return;
  leaf.append(can);leaf.style.removeProperty('background-image');putLinks([leaf]);
  if(firstStreamPaint){firstStreamPaint=false;status.textContent=''}
  if(i===0&&!coverStart.hidden){coverStart.hidden=true;status.textContent=''}
 }catch(e){
  aborted=e?.name==='AbortError';
  if(!aborted&&e?.name!=='RenderingCancelledException'&&epoch===streamEpoch&&mode==='stream'&&n===i+1){
   status.textContent='Страница не открылась. Попробуй открыть PDF.';console.error(e)
  }
 }
 finally{if(epoch===streamEpoch){streamPending.delete(i);streamTasks.delete(i);if(i===n-1&&(leaf.firstChild||aborted))planStream()}}
}
viewport.addEventListener('scroll',planStream,{passive:true});

fetch('/grimoire-toc.json').then(r=>r.json()).then(rows=>{
 for(const [depth,title,num] of [[1,'Обложка',1],...rows]){
  const li=document.createElement('li'),a=document.createElement('a');
  li.className=depth>1?'sublevel':'';
  const id=title+'@'+num;a.href='#page='+num;const t=document.createElement('span'), p=document.createElement('small');
  t.textContent=title;p.textContent=num;a.append(t,p);
  a.onclick=e=>{e.preventDefault();lastChapter=id;keep('last-toc',id);navigate(num,'push');if($('filter').value){$('filter').value='';filter()}revealCurrent();outline.close()};
  li.append(a);$('chapters').append(li);chapters.push({li,a,title,num,id});
 }
 filter();
}).catch(console.error);
fetch('/grimoire-links.json').then(r=>r.json()).then(data=>{links=data;putLinks();putLinks(stream.querySelectorAll('.leaf:has(canvas)'))}).catch(console.error);
const pdfAssets={cMapUrl:'/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/pdfjs/standard_fonts/',wasmUrl:'/pdfjs/wasm/',iccUrl:'/pdfjs/iccs/'};
async function openWebBook(){
 let manifest;
 try{
  const r=await fetch('/grimoire-parts.json');
  if(!r.ok)throw new Error('Parts unavailable');
  manifest=await r.json();
  if(manifest.pages!==max||!manifest.parts.length)throw new Error('Parts page count');
 }catch{
  return getDocument({...pdfAssets,url:'/grimoire.pdf',disableStream:true,disableAutoFetch:true,rangeChunkSize:524288}).promise;
 }
 const rows=new Array(max+1);
 for(const r of manifest.parts)for(let i=r.first;i<=r.last;i++)rows[i]=r;
 const cache=new Map();
 function trimCache(){
  if(cache.size<=7)return;
  for(const [start,e]of cache){
   if(cache.size<=7)break;
   if(!e.doc||performance.now()-e.used<9000||Math.abs(n-start)<14)continue;
   if(Array.from(streamPending).some(i=>i+1>=start&&i+1<=e.end))continue;
   cache.delete(start);e.doc.destroy().catch(()=>{});
  }
 }
 return {
  quickLook(page){return rows[page]?.bytes>=12_000_000?'/assets/grimoire-quicklook-dadf052a/'+page+'.webp':null},
  canPrefetch(current,next){return rows[current]===rows[next]||rows[next]?.bytes<=4_000_000},
  keepLoadingPages(first,last){
   for(const [start,e]of cache){
    if(e.doc||start<=last&&e.end>=first)continue;
    cache.delete(start);e.cancelled=true;e.task.destroy().catch(()=>{});
   }
  },
  async getPage(page){
  const r=rows[page];
  let e=cache.get(r.first);
  if(!e){
   e={end:r.last,used:performance.now(),doc:null};
   e.task=getDocument({...pdfAssets,url:r.url,disableRange:true});
   e.loading=e.task.promise.then(b=>{e.doc=b;return b}).catch(err=>{
    if(cache.get(r.first)===e)cache.delete(r.first);
    if(e.cancelled)throw new DOMException('Page is no longer visible','AbortError');
    throw err
   });
   cache.set(r.first,e);
  }
  e.used=performance.now();
  const book=await e.loading;
  const leaf=await book.getPage(page-r.first+1);
  trimCache();
  return leaf;
 }};
}
try{
 doc=await openWebBook();
 const page=clamp(hashPage()||read()||1);
 const spot=hashPage()?history.state?.reading:localSpot();
 navigate(page,'replace',offsetFor(spot,page));
}catch(e){status.textContent='Книга не открылась. Ссылка на PDF есть вверху.';console.error(e)}



