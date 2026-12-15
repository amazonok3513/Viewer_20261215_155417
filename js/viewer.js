'use strict';
// Web Viewer Export template for QGIS MGRS Navigator; independent of Mapbox project.
const byId=id=>document.getElementById(id);
function dms(value,lat){
  const n=Math.round(Math.abs(value)*3600),d=Math.floor(n/3600),m=Math.floor(n%3600/60),s=n%60;
  return `${d}°${String(m).padStart(2,'0')}'${String(s).padStart(2,'0')}"${lat?(value<0?'S':'N'):(value<0?'W':'E')}`;
}
function dd(lat,lng){return `${lat.toFixed(7)}, ${lng.toFixed(7)}`;}
function validateConfig(config){
  if(config.schemaVersion!==1||!Array.isArray(config.bounds)||config.bounds.length!==4||!config.bounds.every(Number.isFinite)||!Array.isArray(config.layers))throw Error('config.json の形式が不正です。');
  const [w,s,e,n]=config.bounds;if(!(w>=-180&&w<e&&e<=180&&s>=-85.051129&&s<n&&n<=85.051129))throw Error('地図の表示範囲が不正です。');
  const ids=new Set();for(const layer of config.layers){
    if(!/^layer_\d{3,}$/.test(layer.id)||ids.has(layer.id)||!/^#[0-9a-f]{6}$/i.test(layer.color))throw Error('レイヤ設定が不正です。');ids.add(layer.id);
    if(layer.kind==='raster'){
      const b=layer.bounds;if(layer.url!==`layers/${layer.id}/{z}/{x}/{y}.png`||!Array.isArray(b)||b.length!==4||!b.every(Number.isFinite)||!(b[0]>=-180&&b[0]<b[2]&&b[2]<=180&&b[1]>=-85.051129&&b[1]<b[3]&&b[3]<=85.051129)||!Number.isInteger(layer.minNativeZoom)||!Number.isInteger(layer.maxNativeZoom)||layer.minNativeZoom<0||layer.maxNativeZoom>22||layer.minNativeZoom>layer.maxNativeZoom)throw Error('ラスタ設定が不正です。');
    }else{
      if(layer.url!==`layers/${layer.id}.geojson`)throw Error('レイヤURLが不正です。');
      for(const [key,v] of Object.entries(layer.styles||{})){
        if(!/^style_\d{3}$/.test(key)||!v||typeof v!=='object'||v.icon&&v.icon!==`symbols/${layer.id}_${key}.png`)throw Error('シンボル設定が不正です。');
      }
    }
  }
  return config;
}
function popup(feature,name){
  // Never interpret QGIS attributes or layer titles as HTML.
  const root=document.createElement('div'),head=document.createElement('strong');head.textContent=name;root.append(head);
  const dl=document.createElement('dl');for(const [key,value] of Object.entries(feature.properties||{})){const dt=document.createElement('dt'),desc=document.createElement('dd');dt.textContent=key;desc.textContent=value===null?'—':String(value);dl.append(dt,desc);}root.append(dl);return root;
}
// Only known Leaflet style properties are allowed; labels and legend captions are text nodes.
function featureStyle(entry,feature,pane){
  const defaults={pane,color:entry.color,weight:2,fillColor:entry.color,fillOpacity:.25,radius:6};
  const key=feature?.styleId,style=Object.hasOwn(entry.styles||{},key)?entry.styles[key]:null;
  if(!style)return defaults;
  for(const k of ['color','fillColor'])if(/^#[0-9a-f]{6}$/i.test(style[k]))defaults[k]=style[k];
  for(const [k,min,max] of [['weight',0,30],['radius',1,64],['opacity',0,1],['fillOpacity',0,1]])if(Number.isFinite(style[k]))defaults[k]=Math.min(max,Math.max(min,style[k]));
  if(typeof style.dashArray==='string'&&/^\d+( \d+){1,5}$/.test(style.dashArray))defaults.dashArray=style.dashArray;
  return defaults;
}
function labelElement(feature,entry){
  const el=document.createElement('span'),s=entry.labelStyle||{};el.textContent=String(feature.label).slice(0,500);
  if(/^#[0-9a-f]{6}$/i.test(s.color))el.style.color=s.color;
  if(Number.isFinite(s.size))el.style.fontSize=Math.max(9,Math.min(28,s.size))+'px';
  el.style.fontWeight=s.bold?'bold':'normal';el.style.fontStyle=s.italic?'italic':'normal';
  if(/^#[0-9a-f]{6}$/i.test(s.halo)&&Number.isFinite(s.haloWidth)&&s.haloWidth>0){const h=Math.min(3,s.haloWidth);el.style.textShadow=[[h,0],[-h,0],[0,h],[0,-h]].map(([x,y])=>`${x}px ${y}px 1px ${s.halo}`).join(',');}
  return el;
}
function pointLayer(entry,f,p,pane){
  const key=f.styleId,s=Object.hasOwn(entry.styles||{},key)?entry.styles[key]:null;
  if(s?.icon&&s.icon===`symbols/${entry.id}_${key}.png`){const n=Number.isFinite(s.iconSize)?Math.min(96,Math.max(12,s.iconSize)):64;return L.marker(p,{pane,icon:L.icon({iconUrl:s.icon,iconSize:[n,n],iconAnchor:[n/2,n/2]}),opacity:Number.isFinite(s.iconOpacity)?Math.min(1,Math.max(0,s.iconOpacity)):1});}
  const style=featureStyle(entry,f,pane);return L.circleMarker(p,{...style,fillOpacity:style.fillOpacity===.25?.85:style.fillOpacity});
}
async function json(url){const r=await fetch(url,{cache:'no-store',credentials:'same-origin'});if(!r.ok)throw Error(`HTTP ${r.status}`);return r.json();}
// All transient notices use one timer and generation token. Clearing also invalidates older callbacks.
function createNotifier(element, duration=3000){
  let timer=null, generation=0;
  return function say(text){
    const token=++generation;
    if(timer!==null){clearTimeout(timer);timer=null;}
    element.textContent=text;
    if(text)timer=setTimeout(()=>{if(token!==generation)return;timer=null;element.textContent='';},duration);
  };
}
async function start(say){
  const notice=byId('notice');
  document.querySelectorAll('.hazard-links a').forEach(a=>a.addEventListener('click',ev=>ev.stopPropagation()));
  if(location.protocol==='file:')throw Error('HTMLの直接起動ではなく、フォルダ一式をHTTP(S)サーバーに配置してください。');
  if(typeof L==='undefined')throw Error('地図ライブラリを読み込めません。ネットワークまたはCDNへのアクセスを確認してください。');
  const cfg=validateConfig(await json('config.json'));
  byId('project-title').textContent=cfg.title;document.title=cfg.title+' | MGRS Navigator Viewer';
  const map=L.map('map',{maxZoom:22,minZoom:2,worldCopyJump:true,zoomAnimation:false});
  const [w,s,e,n]=cfg.bounds;map.fitBounds([[s,w],[n,e]],{animate:false});
  const attribution='<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener noreferrer">国土地理院</a>';
  const base={pale:L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png',{maxNativeZoom:18,maxZoom:22,attribution}),photo:L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg',{maxNativeZoom:18,maxZoom:22,attribution})};
  let active=base.pale;active.addTo(map);let tileError=false;
  Object.values(base).forEach(layer=>layer.on('tileerror',()=>{if(layer===active&&!tileError){tileError=true;say('背景地図の一部を取得できません。通信状況・提供範囲を確認してください。');}}));
  document.querySelectorAll('input[name=base]').forEach(input=>input.addEventListener('change',()=>{if(input.checked&&base[input.value]!==active){map.removeLayer(active);active=base[input.value];tileError=false;say('');active.addTo(map);}}));
  L.control.scale({imperial:false}).addTo(map);
  const menu=byId('menu'),settings=byId('settings');
  function setMenu(open){settings.hidden=!open;menu.setAttribute('aria-expanded',String(open));}
  menu.addEventListener('click',()=>setMenu(settings.hidden));
  const C=NavigatorCoordinates,M=NavigatorMeasure;
  NavigatorGrid.attach(map,byId('grid-canvas'),byId('grid-enabled'),byId('grid-status'));
  let latestCode='';
  function center(){const p=map.getCenter().wrap();byId('center').textContent=dms(p.lat,true)+'  '+dms(p.lng,false);byId('dd').textContent=dd(p.lat,p.lng);const el=byId('mgrs');el.replaceChildren();latestCode='';try{latestCode=C.encode(p.lat,p.lng,4);el.append(document.createTextNode(latestCode.slice(0,3)+' '+latestCode.slice(3,5)+' '));for(const [cls,t] of [['east',latestCode.slice(5,9)],['north',latestCode.slice(9)]]){const span=document.createElement('span');span.className=cls;span.textContent=t;el.append(span,document.createTextNode(' '));}}catch{el.textContent='MGRS 対応範囲外';}byId('copy-mgrs').disabled=!latestCode;}
  map.on('move zoom',center);center();
  for(const [id,get] of [['copy',p=>dd(p.lat,p.lng)],['copy-dms',p=>dms(p.lat,true)+', '+dms(p.lng,false)],['copy-mgrs',p=>C.encode(p.lat,p.lng,4)]]){if(id!=='copy-mgrs')byId(id).disabled=false;byId(id).addEventListener('click',async()=>{const p=map.getCenter().wrap();try{await navigator.clipboard.writeText(get(p));say('座標をコピーしました。');}catch{say('コピーできません。画面下部の座標を選択してコピーしてください。');}});}
  // GPS is opt-in. Keep only the latest fix in memory; never log or upload it.
  let watch=null,follow=false,fix=null,positionMarker=null,accuracyCircle=null,gpsMoving=false,gpsToken=0;
  const gps=byId('gps'),gpsStop=byId('gps-stop'),gpsStatus=byId('gps-status');gps.disabled=false;map.createPane('gps-live').style.zIndex='615';
  function gpsUI(){gpsStop.hidden=watch===null;byId('gps-label').textContent=watch===null?'現在位置':follow?'追従中':'現在位置へ';byId('position-mode').textContent=follow&&fix?'地図中央（GPS追従）':'地図中央（WGS84）';}
  function stopGPS(){gpsToken++;if(watch!==null)navigator.geolocation.clearWatch(watch);watch=null;follow=false;fix=null;if(positionMarker)map.removeLayer(positionMarker);if(accuracyCircle)map.removeLayer(accuracyCircle);positionMarker=accuracyCircle=null;gpsStatus.textContent='';gpsUI();}
  function pauseFollow(){if(follow){follow=false;gpsUI();if(fix)gpsStatus.textContent=`GPS取得中・追従解除／精度 約${Math.round(fix.accuracy)}m`;}}
  function goGPS(first){if(!fix)return;gpsMoving=true;try{map.setView([fix.latitude,fix.longitude],first?Math.max(map.getZoom(),15):map.getZoom(),{animate:false});}finally{gpsMoving=false;}gpsUI();}
  gps.addEventListener('click',()=>{if(!navigator.geolocation||!window.isSecureContext){say('現在位置の取得にはHTTPS（またはlocalhost）と位置情報許可が必要です。');return;}if(measuring)endMeasure();if(watch!==null){follow=true;goGPS(true);gpsUI();return;}
    follow=true;gpsStatus.textContent='現在位置を取得しています…';const token=++gpsToken;
    try{watch=navigator.geolocation.watchPosition(p=>{if(token!==gpsToken)return;const c=p.coords;if(!Number.isFinite(c.latitude)||!Number.isFinite(c.longitude)||!Number.isFinite(c.accuracy)||c.accuracy<0||Math.abs(c.latitude)>85.05112878){stopGPS();say('現在位置が地図の表示範囲外です。');return;}const first=!fix;fix=c;const a=[c.latitude,c.longitude];if(!positionMarker){accuracyCircle=L.circle(a,{pane:'gps-live',radius:c.accuracy,color:'#2176b8',weight:1,fillOpacity:.12,interactive:false}).addTo(map);positionMarker=L.circleMarker(a,{pane:'gps-live',radius:7,color:'#fff',weight:2,fillColor:'#2176b8',fillOpacity:1,interactive:false}).addTo(map);}else{accuracyCircle.setLatLng(a).setRadius(c.accuracy);positionMarker.setLatLng(a);}if(follow)goGPS(first);gpsStatus.textContent=`GPS ${follow?'追従中':'取得中・追従解除'}／精度 約${Math.round(c.accuracy)}m`;gpsUI();},err=>{if(token!==gpsToken)return;stopGPS();say('現在位置を取得できません：'+err.message);},{enableHighAccuracy:true,timeout:15000,maximumAge:0});gpsUI();}catch(err){stopGPS();say('現在位置を取得できません：'+err.message);}
  });
  gpsStop.addEventListener('click',()=>{stopGPS();say('GPSを停止しました。');});map.on('dragstart zoomstart movestart',()=>{if(!gpsMoving)pauseFollow();});window.addEventListener('pagehide',stopGPS);
  byId('search-form').addEventListener('submit',ev=>{ev.preventDefault();const error=byId('search-error');error.textContent='';say('');try{const target=C.parse(byId('search').value);pauseFollow();if(measuring)endMeasure();map.closePopup();const here=map.getCenter().wrap();if(target.kind==='mgrs'&&target.size===10&&latestCode===target.code||Math.abs(here.lat-target.lat)<5.1e-8&&Math.abs(here.lng-target.lon)<5.1e-8){say('指定された座標は現在の表示位置です。');}else{map.setView([target.lat,target.lon],map.getZoom(),{animate:false});say(target.kind==='mgrs'?'指定グリッドの中心へ移動しました。':'指定座標へ移動しました。');}setMenu(false);byId('search').blur();byId('search-section').open=false;syncKeyboard();}catch(err){error.textContent=err.message;}});
  // Measurements are transient view annotations, not edits to exported layers.
  const touchMeasure=window.matchMedia('(pointer:coarse), (hover:none)');
  const add=byId('measure-add'),measureStart=byId('measure-start');
  const panel=byId('measure-panel'),result=byId('measure-result'),help=byId('measure-help'),undo=byId('measure-undo');
  let measuring=false;const session=M.createSession();const measurePane=map.createPane('measurement');measurePane.style.zIndex='620';const measureGroup=L.layerGroup().addTo(map);
  function renderMeasure(message=''){
    const points=session.points,value=session.value;measureGroup.clearLayers();
    const opts={pane:'measurement',color:'#e27b16',weight:3,interactive:false};
    if(points.length>=2){
      if(value.area!==null){L.polygon(points,{...opts,stroke:false,fillColor:'#e27b16',fillOpacity:.17}).addTo(measureGroup);
        const closing=[points.at(-1),points[0]];L.polyline(closing,{...opts,color:'#fff',weight:5,dashArray:'5 7'}).addTo(measureGroup);L.polyline(closing,{...opts,weight:2,dashArray:'5 7'}).addTo(measureGroup);}
      L.polyline(points,{...opts,color:'#fff',weight:7}).addTo(measureGroup);L.polyline(points,opts).addTo(measureGroup);
    }
    points.forEach((p,i)=>L.circleMarker(p,{...opts,radius:i===0?8:5,color:i===0?'#fff':'#e27b16',fillColor:i===0?'#e27b16':'#fff',fillOpacity:1}).addTo(measureGroup));
    result.textContent='距離：'+(points.length>=2?M.formatDistance(value.length):'—')+'\n面積：'+(value.area!==null?M.formatArea(value.area):points.length>=3?'算出不可':'—');
    help.textContent=message||(points.length>=3&&value.area===null?'自己交差・面積のない図形は算出できません':touchMeasure.matches?`${points.length}点・十字に合わせて1点追加`:`${points.length}点・地図をクリックして追加`);
    add.disabled=points.length>=200;add.hidden=false;undo.disabled=!points.length;
  }
  function endMeasure(){measuring=false;session.clear();byId('map').classList.remove('measuring');measureGroup.clearLayers();panel.hidden=true;document.body.classList.remove('measure-active');measureStart.setAttribute('aria-expanded','false');measureStart.setAttribute('aria-pressed','false');}
  function beginMeasure(){pauseFollow();map.closePopup();session.clear();measuring=true;byId('map').classList.add('measuring');panel.hidden=false;document.body.classList.add('measure-active');measureStart.setAttribute('aria-expanded','true');measureStart.setAttribute('aria-pressed','true');byId('search-section').open=false;setMenu(false);say('');renderMeasure();}
  measureStart.addEventListener('click',()=>{if(measuring){endMeasure();return;}beginMeasure();});
  undo.addEventListener('click',()=>{session.undo();renderMeasure();});
  byId('measure-clear').addEventListener('click',()=>{session.clear();renderMeasure();});
  add.addEventListener('click',()=>{if(!measuring)return;const p=map.getCenter().wrap();renderMeasure(session.add([p.lat,p.lng]));});
  touchMeasure.addEventListener('change',()=>{if(measuring)renderMeasure();});
  map.on('click',ev=>{if(!measuring||touchMeasure.matches)return;const p=ev.latlng.wrap();renderMeasure(session.add([p.lat,p.lng]));});
  // Public hazard overlays are optional; failure does not block the exported map.
  NavigatorHazards.attach(map,json).catch(e=>{console.warn('[MGRS Navigator] ハザード設定取得失敗',e);byId('hazard-layers').textContent='ハザード設定を取得できません：'+e.message;});
  const failures=[];const list=byId('layers'),groups=new Map();
  function layerContainer(path){
    let root=list;const parts=[];
    for(const name of Array.isArray(path)?path:[]){parts.push(String(name));const key=JSON.stringify(parts);
      if(!groups.has(key)){const d=document.createElement('details'),summary=document.createElement('summary'),body=document.createElement('div');d.className='export-group';d.open=true;summary.textContent=name;body.className='export-group-body';d.append(summary,body);root.append(d);groups.set(key,body);}
      root=groups.get(key);
    }return root;
  }
  // QGIS lists topmost first; distinct panes preserve drawing order even after toggling.
  for(const [index,entry] of cfg.layers.entries()){
    const parent=layerContainer(entry.group),row=document.createElement('label'),check=document.createElement('input'),swatch=document.createElement('span'),name=document.createElement('span');check.type='checkbox';check.disabled=true;swatch.className='swatch';swatch.style.backgroundColor=entry.color;name.textContent=entry.kind==='raster'?`${entry.name}（画像）`:`${entry.name} (${entry.featureCount})`;row.append(check,swatch,name);parent.append(row);
    if(entry.warnings?.length)row.title=entry.warnings.join('\n');
    if(entry.styles&&Object.keys(entry.styles).length>1){const legend=document.createElement('details'),heading=document.createElement('summary');legend.className='export-style-legend';heading.textContent='分類';legend.append(heading);
      for(const [key,s] of Object.entries(entry.styles)){const r=document.createElement('div'),mark=document.createElement(s.icon?'img':'span'),label=document.createElement('span');mark.className='swatch';if(s.icon){mark.src=s.icon;mark.alt='';}else if(/^#[0-9a-f]{6}$/i.test(s.fillColor||s.color))mark.style.backgroundColor=s.fillColor||s.color;label.textContent=s.name||key;r.append(mark,label);legend.append(r);}parent.append(legend);}
    try{
      const pane='export-'+entry.id;map.createPane(pane).style.zIndex=String(410+Math.min(cfg.layers.length-index,180));let group;
      if(entry.kind==='raster'){
        const [w,s,e,n]=entry.bounds;group=L.tileLayer(entry.url,{pane,bounds:[[s,w],[n,e]],minNativeZoom:entry.minNativeZoom,maxNativeZoom:entry.maxNativeZoom,maxZoom:22,noWrap:true});
        group.on('tileerror',()=>console.warn('[MGRS Navigator] 出力ラスタ取得失敗',entry.id));
      }else{
        const data=await json(entry.url);if(data.type!=='FeatureCollection'||!Array.isArray(data.features))throw Error('GeoJSON形式が不正です。');
        group=L.geoJSON(data,{pane,style:f=>featureStyle(entry,f,pane),pointToLayer:(f,p)=>pointLayer(entry,f,p,pane),onEachFeature:(f,l)=>{l.bindPopup(()=>popup(f,entry.name));if(entry.labelStyle&&f.label!==undefined&&f.label!==null&&String(f.label)!=='')l.bindTooltip(labelElement(f,entry),{permanent:true,direction:entry.geometry==='point'?'top':'center',offset:entry.geometry==='point'?[0,-10]:[0,0],className:'export-label',interactive:false});}});
      }
      check.checked=!!entry.visible;if(check.checked)group.addTo(map);check.disabled=false;check.addEventListener('change',()=>check.checked?group.addTo(map):map.removeLayer(group));
    }catch(e){name.textContent+=` — 読込失敗`;name.className='layer-error';failures.push(entry.name);console.warn('[MGRS Navigator] 出力レイヤ取得失敗',entry.id,e);}
  }
  if(failures.length)say('レイヤを取得できません：'+failures.join('、'));else if(!tileError&&notice.textContent==='地図を読み込んでいます…')say('');
  if(!cfg.layers.length)list.textContent='出力レイヤなし';
  if(typeof ResizeObserver!=='undefined'){
    new ResizeObserver(()=>map.invalidateSize({pan:true,animate:false})).observe(byId('map'));
    new ResizeObserver(()=>document.body.style.setProperty('--header-height',document.querySelector('header').offsetHeight+'px')).observe(document.querySelector('header'));
  }
  // Mobile keyboards often shrink only the visual viewport. Keep the entire search form accessible.
  const search=byId('search'),searchForm=byId('search-form'),viewport=window.visualViewport;
  function syncKeyboard(){
    const focus=document.activeElement===search||searchForm.contains(document.activeElement)||document.body.classList.contains('search-keyboard'),small=byId('search-section').open&&focus&&viewport&&viewport.height<window.innerHeight-80;
    document.body.classList.toggle('search-keyboard',!!small);
    if(small){document.body.style.setProperty('--visible-height',Math.floor(viewport.height)+'px');searchForm.scrollIntoView({block:'nearest',inline:'nearest'});}
    else document.body.style.removeProperty('--visible-height');
  }
  byId('search-section').addEventListener('toggle',syncKeyboard);search.addEventListener('focus',syncKeyboard);search.addEventListener('blur',syncKeyboard);viewport?.addEventListener('resize',syncKeyboard);window.addEventListener('resize',syncKeyboard);
}
if(typeof module!=='undefined')module.exports={dms,dd,validateConfig,createNotifier,featureStyle};
else {
  const say=createNotifier(byId('notice'));
  say('地図を読み込んでいます…');
  start(say).catch(e=>{console.error('[MGRS Navigator] 表示失敗',e);say('表示できません：'+e.message);});
}
