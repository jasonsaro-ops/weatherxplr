const LAT=40.0759,LON=-75.2996,CYCLE=120;
// NWS Mount Holly (PHI) WFO
const MOUNT_HOLLY={lat:39.9919,lon:-74.8083,label:"PHI Mount Holly"};
/** Rough CONUS + nearshore NEXRAD mosaic coverage (Mesonet n0q) */
function inNexradCoverage(lat, lon){
  // Contiguous US + AK/HI not in national mosaic the same way — gate CONUS primarily
  if(lat < 23.5 || lat > 50.5) return false;
  if(lon < -126 || lon > -65) return false;
  return true;
}

let sampleLat=40.0759,sampleLon=-75.2996,sampleMode=false,mapZoom=8;
const PRESETS={
  sepa:{lat:40.0759,lon:-75.2996,label:"SE-PA"},
  z19428:{lat:40.0685,lon:-75.3045,label:"19428"},
  phl:{lat:39.8721,lon:-75.2411,label:"KPHL"},
  nyc:{lat:40.7789,lon:-73.9692,label:"KNYC"},
  abe:{lat:40.6524,lon:-75.4404,label:"KABE"},
  acy:{lat:39.4576,lon:-74.5772,label:"KACY"},
  ilg:{lat:39.6784,lon:-75.6060,label:"KILG"},
  rdg:{lat:40.3785,lon:-75.9653,label:"KRDG"}
};
// USGS Schuylkill corridor (National Water Dashboard / waterdata.usgs.gov)
// Conshohocken: USGS-01473730  https://waterdata.usgs.gov/monitoring-location/USGS-01473730/
const GAUGES=[
  {id:"01471510",name:"Schuylkill @ Reading"},
  {id:"01472000",name:"Schuylkill @ Pottstown"},
  {id:"01473500",name:"Schuylkill @ Norristown"},
  {id:"01473730",name:"Schuylkill @ Conshohocken"},
  {id:"01474500",name:"Schuylkill @ Philadelphia"}
];
const WMO={0:"Clear",1:"Mainly clear",2:"Partly cloudy",3:"Overcast",45:"Fog",51:"Light drizzle",61:"Light rain",63:"Rain",65:"Heavy rain",71:"Light snow",80:"Showers",95:"Thunderstorm"};
let cd=CYCLE,audioOn=false,audioCtx=null,alertCache={},obsCache={},aqiCache={},kphlObs=null,afdFull="";
let prevAlertIds=new Set(),hasBaseline=false,omData=null,charts={};
const feed={nws:true,om:true,aqi:true,hydro:true,tides:true};
function $(id){return document.getElementById(id)}
function fetchT(url, opts={}, ms=12000){
  const ctrl=new AbortController();
  const t=setTimeout(()=>ctrl.abort(), ms);
  return fetch(url, {...opts, signal:ctrl.signal}).finally(()=>clearTimeout(t));
}
function esc(s){return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;")}
function sevClass(s){s=(s||"").toLowerCase();return ["extreme","severe","moderate","minor"].includes(s)?"sev-"+s:"sev-unknown"}
function sevKey(s){s=(s||"").toLowerCase();return ["extreme","severe","moderate","minor"].includes(s)?s:"unknown"}

// SE-PA / 19428 relevance filter for PA alerts
const SE_PA_RE = /Philadelphia|Montgomery|Delaware|Chester|Bucks|Berks|Lehigh|Northampton|Lancaster|York|Dauphin|Lebanon|Schuylkill|Conshohocken|Norristown|Pottstown|Reading|King of Prussia|Upper Merion|Lower Merion|Abington|Cheltenham|SEPA|southeastern\s*PA|southeast\s*PA|PHI|Mount Holly/i;
function isSePaAlert(f){
  const p=f.properties||{};
  const area=(p.areaDesc||"")+" "+(p.headline||"")+" "+(p.event||"");
  return SE_PA_RE.test(area);
}

function setFeed(id,ok){const el=$("d-"+id);if(el)el.classList.toggle("off",!ok);feed[id]=ok}

function tickClock(){
  const now = new Date();
  const local = now.toLocaleTimeString("en-US",{hour12:false,timeZone:"America/New_York"});
  const zulu = now.toISOString().slice(11,19);
  const el = $("clock");
  if(el) el.textContent = local + " L · " + zulu + "Z";
  // optional separate elements
  const l = $("clock-local"), z = $("clock-zulu");
  if(l) l.textContent = local + " L";
  if(z) z.textContent = zulu + "Z";
}

function arcGauge(value,min,max,color,label,unit,disp){
  const pct=value==null||isNaN(value)?0:Math.max(0,Math.min(1,(value-min)/(max-min)));
  const start=-135,sweep=270,r=36,cx=50,cy=44,toRad=d=>(d*Math.PI)/180;
  const angle=start+sweep*pct;
  const x1=cx+r*Math.cos(toRad(start)),y1=cy+r*Math.sin(toRad(start));
  const x2=cx+r*Math.cos(toRad(start+sweep)),y2=cy+r*Math.sin(toRad(start+sweep));
  const nx=cx+r*Math.cos(toRad(angle)),ny=cy+r*Math.sin(toRad(angle));
  const large=sweep*pct>180?1:0;
  const track=`M ${x1} ${y1} A ${r} ${r} 0 1 1 ${x2} ${y2}`;
  const fill=value==null?"":`M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${nx} ${ny}`;
  const shown=disp!=null?disp:(value==null?"—":Math.round(value));
  return `<div class="g-tile" onclick="openConditions()"><div class="lbl">${esc(label)}</div>
    <svg viewBox="0 0 100 62"><path d="${track}" fill="none" stroke="rgba(148,163,184,.2)" stroke-width="7" stroke-linecap="round"/>
    ${fill?`<path d="${fill}" fill="none" stroke="${color}" stroke-width="7" stroke-linecap="round"/>`:""}
    <text x="50" y="46" text-anchor="middle" fill="#f8fafc" font-size="14" font-family="IBM Plex Mono,monospace" font-weight="600">${esc(String(shown))}</text>
    <text x="50" y="58" text-anchor="middle" fill="#6b7a90" font-size="7" font-family="IBM Plex Mono,monospace">${esc(unit)}</text></svg></div>`;
}

function openModal(title,html,sev){$("modal-title").textContent=title;$("modal-body").innerHTML=html;$("modal").className="modal"+(sev?" "+sevClass(sev):"");$("modal-bg").classList.add("open")}
function closeModal(){$("modal-bg").classList.remove("open");$("modal-body").innerHTML=""}
window.closeModal=closeModal;

function ctx(){if(!audioCtx)audioCtx=new(window.AudioContext||window.webkitAudioContext)();if(audioCtx.state==="suspended")audioCtx.resume();return audioCtx}
function tone(f,t0,dur,type,peak){const c=ctx(),o=c.createOscillator(),g=c.createGain();o.type=type;o.frequency.setValueAtTime(f,t0);g.gain.setValueAtTime(0,t0);g.gain.linearRampToValueAtTime(peak,t0+.02);g.gain.linearRampToValueAtTime(0,t0+dur);o.connect(g).connect(c.destination);o.start(t0);o.stop(t0+dur+.02)}
function playExtreme(){const n=ctx().currentTime;[880,660,880,660].forEach((f,i)=>tone(f,n+i*.14,.13,"sawtooth",.18))}
function playSevere(){const n=ctx().currentTime;tone(523,n,.3,"sine",.16);tone(784,n+.28,.35,"sine",.16)}
function playAdvisory(){const n=ctx().currentTime;tone(440,n,.1,"triangle",.14);tone(440,n+.16,.1,"triangle",.14)}
function playTone(sev){const s=(sev||"").toLowerCase();if(s==="extreme")playExtreme();else if(s==="severe")playSevere();else playAdvisory();}
const TONES={extreme:playExtreme,severe:playSevere,moderate:playSevere,minor:playAdvisory,unknown:playAdvisory};
function playSevs(set){let d=0;["extreme","severe","moderate","minor","unknown"].forEach(s=>{if(!set.has(s))return;setTimeout(()=>TONES[s](),d);d+=900})}
function initAudio(){try{audioOn=localStorage.getItem("wx_tones")==="1"}catch(e){}syncAudio();$("btn-audio").onclick=()=>{audioOn=!audioOn;try{localStorage.setItem("wx_tones",audioOn?"1":"0")}catch(e){}if(audioOn){ctx();playAdvisory()}syncAudio()}}
function syncAudio(){$("btn-audio").classList.toggle("on",audioOn);$("audio-ico").className=audioOn?"fa-solid fa-volume-high":"fa-solid fa-volume-xmark";$("audio-lbl").textContent=audioOn?"ON":"OFF"}

function renderModelCards(){if(!omData||!omData.current)return;const el=$("mg-blend"); if(el) el.textContent=Math.round(omData.current.temperature_2m)+"°"}
function renderConditions(){
  const c=omData&&omData.current;if(!c)return;
  $("cond-temp").innerHTML=Math.round(c.temperature_2m)+`<span class="card-unit">°F</span>`;
  $("cond-feels").textContent="Feels "+Math.round(c.apparent_temperature)+"°";
  $("cond-desc").textContent=WMO[c.weather_code]||"—";
  $("m-wind").textContent=Math.round(c.wind_speed_10m)+" mph · "+(c.wind_direction_10m??"—")+"°";
  $("m-gust").textContent=Math.round(c.wind_gusts_10m||0)+" mph";
  $("m-pres").textContent=Math.round(c.pressure_msl)+" hPa";
  $("m-rh").textContent=Math.round(c.relative_humidity_2m)+"%";
  $("m-cloud").textContent=c.cloud_cover+"%";
  $("m-precip").textContent=(c.precipitation||0).toFixed(2)+" in";
  $("gauge-grid").innerHTML=
    arcGauge(c.temperature_2m,-10,110,"#f5a623","Temp","°F",Math.round(c.temperature_2m))+
    arcGauge(c.relative_humidity_2m,0,100,"#3b9eff","RH","%",Math.round(c.relative_humidity_2m))+
    arcGauge(c.pressure_msl,980,1040,"#2ecc71","MSLP","hPa",Math.round(c.pressure_msl))+
    arcGauge(c.wind_speed_10m,0,50,"#06b6d4","Wind","mph",Math.round(c.wind_speed_10m));
}
window.openConditions=function(){const c=omData&&omData.current;if(!c)return;
  openModal("Current Conditions",`<div class="gauge-grid" style="margin-bottom:12px">${arcGauge(c.temperature_2m,-10,110,"#f5a623","Temp","°F",Math.round(c.temperature_2m))}${arcGauge(c.relative_humidity_2m,0,100,"#3b9eff","RH","%",Math.round(c.relative_humidity_2m))}${arcGauge(c.pressure_msl,980,1040,"#2ecc71","MSLP","hPa",Math.round(c.pressure_msl))}${arcGauge(c.wind_speed_10m,0,50,"#06b6d4","Wind","mph",Math.round(c.wind_speed_10m))}</div>
  <div class="metric-row"><span class="k">Feels like</span><span class="v">${Math.round(c.apparent_temperature)}°F</span></div>
  <div class="metric-row"><span class="k">Gusts</span><span class="v">${Math.round(c.wind_gusts_10m||0)} mph</span></div>
  <div class="metric-row"><span class="k">Conditions</span><span class="v">${esc(WMO[c.weather_code]||"—")}</span></div>
  <div class="metric-row"><span class="k">Observed</span><span class="v">${esc(c.time||"—")}</span></div>
  <div style="margin-top:8px;font-size:11px;color:var(--text-dim)">Open-Meteo blend · ${LAT}, ${LON}</div>`)}

function renderForecast(){
  if(!omData||!omData.daily)return;
  const d=omData.daily,n=Math.min(10,(d.time||[]).length);
  let rows="";
  for(let i=0;i<n;i++){
    const day=new Date(d.time[i]+"T12:00:00");
    const lab=i===0?"Today":i===1?"Tomorrow":day.toLocaleDateString("en-US",{weekday:"short"});
    rows+=`<tr onclick="event.stopPropagation();openDayDetail(${i})"><td>${lab}</td><td class="hi">${Math.round(d.temperature_2m_max[i])}°</td><td class="lo">${Math.round(d.temperature_2m_min[i])}°</td><td>${d.precipitation_probability_max[i]??"—"}%</td></tr>`;
  }
  const tb=$("fc-daily")&&$("fc-daily").querySelector("tbody");
  if(tb) tb.innerHTML=rows;
}

window.openDayDetail=function(i){
  if(!omData||!omData.daily)return;
  const d=omData.daily;
  if(i<0||i>=d.time.length)return;
  openModal(`Forecast · ${d.time[i]}`,`
    <div class="metric-row"><span class="k">High</span><span class="v">${Math.round(d.temperature_2m_max[i])}°F</span></div>
    <div class="metric-row"><span class="k">Low</span><span class="v">${Math.round(d.temperature_2m_min[i])}°F</span></div>
    <div class="metric-row"><span class="k">PoP max</span><span class="v">${d.precipitation_probability_max[i]??"—"}%</span></div>
    <div class="metric-row"><span class="k">Precip sum</span><span class="v">${d.precipitation_sum&&d.precipitation_sum[i]!=null?d.precipitation_sum[i].toFixed(2)+" in":"—"}</span></div>
    <div class="metric-row"><span class="k">Wind max</span><span class="v">${d.wind_speed_10m_max?Math.round(d.wind_speed_10m_max[i])+" mph":"—"}</span></div>
    <div class="metric-row"><span class="k">Gusts</span><span class="v">${d.wind_gusts_10m_max?Math.round(d.wind_gusts_10m_max[i])+" mph":"—"}</span></div>
    <div class="metric-row"><span class="k">Sky</span><span class="v">${esc(WMO[d.weather_code[i]]||"—")}</span></div>
    <div class="metric-row"><span class="k">Sunrise</span><span class="v">${esc((d.sunrise&&d.sunrise[i]||"").slice(11,16)||"—")}</span></div>
    <div class="metric-row"><span class="k">Sunset</span><span class="v">${esc((d.sunset&&d.sunset[i]||"").slice(11,16)||"—")}</span></div>
  `);
}
window.openForecast10=function(){
  if(!omData||!omData.daily)return;
  const d=omData.daily,n=Math.min(10,(d.time||[]).length);
  let rows="";
  for(let i=0;i<n;i++){
    const day=new Date(d.time[i]+"T12:00:00");
    const lab=i===0?"Today":day.toLocaleDateString("en-US",{weekday:"short",month:"short",day:"numeric"});
    rows+=`<tr style="cursor:pointer" onclick="openDayDetail(${i})"><td>${lab}</td><td class="hi">${Math.round(d.temperature_2m_max[i])}°</td><td class="lo">${Math.round(d.temperature_2m_min[i])}°</td><td>${d.precipitation_probability_max[i]??"—"}%</td><td>${d.precipitation_sum&&d.precipitation_sum[i]!=null?d.precipitation_sum[i].toFixed(2):"—"}</td><td>${d.wind_speed_10m_max?Math.round(d.wind_speed_10m_max[i]):"—"}</td><td>${esc(WMO[d.weather_code[i]]||"—")}</td></tr>`;
  }
  openModal("10-Day Outlook · 19428",`
    <div style="overflow:auto"><table class="fc-table" style="font-size:11px">
      <thead><tr><th>Day</th><th>Hi</th><th>Lo</th><th>PoP</th><th>Precip</th><th>Wind</th><th>Sky</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <div style="font-size:10px;color:var(--text-dim);margin-top:8px">Open-Meteo · click a row for detail</div>
  `);
}
window.openHourlyDetail=function(){
  if(!omData||!omData.hourly)return;
  const h=omData.hourly;
  const n=Math.min(48,(h.time||[]).length);
  let rows="";
  for(let i=0;i<n;i+=2){
    rows+=`<tr><td>${esc(String(h.time[i]).replace("T"," ").slice(5,16))}</td><td>${Math.round(h.temperature_2m[i])}°</td><td>${h.precipitation_probability[i]??"—"}%</td><td>${Math.round(h.wind_speed_10m[i])} mph</td></tr>`;
  }
  openModal("Hourly · next 48h",`
    <div style="overflow:auto;max-height:60vh"><table class="fc-table">
      <thead><tr><th>Time</th><th>Temp</th><th>PoP</th><th>Wind</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
  `);
}
window.openSamplePoint=function(){
  openModal("Sample point · 19428",`
    <div class="metric-row"><span class="k">Lat</span><span class="v">${sampleLat.toFixed(4)}°</span></div>
    <div class="metric-row"><span class="k">Lon</span><span class="v">${sampleLon.toFixed(4)}°</span></div>
    <div class="metric-row"><span class="k">Label</span><span class="v">Conshohocken / ZIP 19428</span></div>
    <div class="metric-row"><span class="k">CWA</span><span class="v">PHI · Mount Holly</span></div>
    <div style="font-size:11px;color:var(--text-dim);margin-top:8px">${esc(($("pt-station")&&$("pt-station").textContent)||"")}</div>
  `);
}

/** Mini sparkline via Chart.js (destroys prior instance on same canvas) */
function sparkChart(canvasId, labels, data, color, unit){
  const el = $(canvasId);
  if(!el || typeof Chart === "undefined") return;
  try{
    if(charts[canvasId]){ charts[canvasId].destroy(); delete charts[canvasId]; }
    const vals = (data||[]).map(v => v==null || Number.isNaN(+v) ? null : +v);
    charts[canvasId] = new Chart(el, {
      type: "line",
      data: {
        labels: labels || [],
        datasets: [{
          data: vals,
          borderColor: color || "#3b9eff",
          backgroundColor: (color||"#3b9eff") + "22",
          borderWidth: 1.5,
          pointRadius: 0,
          pointHoverRadius: 3,
          tension: 0.35,
          fill: true
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const v = ctx.parsed.y;
                return v==null ? "—" : (Math.round(v*10)/10) + (unit ? " " + unit : "");
              }
            }
          }
        },
        scales: {
          x: { display: false },
          y: { display: false, beginAtZero: false }
        },
        interaction: { mode: "index", intersect: false }
      }
    });
  }catch(e){ console.warn("sparkChart", canvasId, e); }
}

function renderSparks(){
  if(!omData||!omData.hourly)return;
  const h=omData.hourly,now=Date.now();
  const labels=[],temps=[],pops=[],winds=[];
  for(let i=0;i<h.time.length&&labels.length<48;i++){
    const t=new Date(h.time[i]);if(t.getTime()<now-3600000)continue;
    labels.push(t.getHours());temps.push(h.temperature_2m[i]);pops.push(h.precipitation_probability[i]??0);winds.push(h.wind_speed_10m[i]);
  }
  sparkChart("c-temp",labels,temps,"#f5a623","°F");sparkChart("c-pop",labels,pops,"#3b9eff","%");sparkChart("c-wind",labels,winds,"#06b6d4","mph");
}

/** Left-rail 48h history charts (pressure, RH, precip) to fill empty space */
function renderLeftHistory(){
  if(!omData||!omData.hourly)return;
  const h=omData.hourly,now=Date.now();
  const labels=[],pres=[],rhs=[],precs=[],temps=[];
  for(let i=0;i<h.time.length&&labels.length<48;i++){
    const t=new Date(h.time[i]);
    if(t.getTime()<now-3600000) continue;
    labels.push(String(t.getHours()).padStart(2,"0"));
    temps.push(h.temperature_2m ? h.temperature_2m[i] : null);
    pres.push(h.pressure_msl ? h.pressure_msl[i] : null);
    rhs.push(h.relative_humidity_2m ? h.relative_humidity_2m[i] : null);
    precs.push(h.precipitation ? h.precipitation[i] : null);
  }
  sparkChart("c-left-temp", labels, temps, "#f5a623", "°F");
  sparkChart("c-left-pres", labels, pres, "#2ecc71", "hPa");
  sparkChart("c-left-rh", labels, rhs, "#3b9eff", "%");
  sparkChart("c-left-precip", labels, precs, "#a78bfa", "in");
}

async function fetchPointConditions(){
  const lat=sampleLat, lon=sampleLon;
  try{
    if($("pt-coords")) $("pt-coords").textContent=lat.toFixed(3)+"°, "+lon.toFixed(3)+"°";
    const u=`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}`+
      `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m`+
      `&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FNew_York`;
    const j=await fetchT(u,{},12000).then(r=>r.json());
    omData = omData || {};
    omData.current = j.current;
    // keep daily/hourly from SE-PA if present for charts
    renderConditions();
  }catch(e){console.warn("point OM",e)}
  // Nearest NWS station
  try{
    const headers={Accept:"application/geo+json,application/ld+json","User-Agent":"WeatherXplr/2.0"};
    const pts=await fetchT(`https://api.weather.gov/points/${lat},${lon}`,{headers},12000).then(r=>r.json());
    const stUrl=pts.properties&&pts.properties.observationStations;
    const office=pts.properties&&(pts.properties.cwa||pts.properties.gridId);
    if($("pt-station")) $("pt-station").textContent="CWA "+(office||"—")+" · nearest NWS stations…";
    if(!stUrl) return;
    const st=await fetchT(stUrl,{headers},12000).then(r=>r.json());
    const stations=(st.features||[]).slice(0,5);
    const results=await Promise.all(stations.map(s=>{
      const id=s.properties.stationIdentifier;
      return fetchT(`https://api.weather.gov/stations/${id}/observations/latest`,{headers},10000)
        .then(r=>r.json()).then(obs=>({id,name:s.properties.name,obs})).catch(()=>null);
    }));
    const list=results.filter(Boolean);
    const box=$("pt-obs");
    if(box){
      if(!list.length) box.innerHTML="<span class='err'>No station OBS</span>";
      else box.innerHTML=list.map(o=>{
        const p=o.obs.properties||{};
        const tC=p.temperature&&p.temperature.value;
        const tF=tC!=null?Math.round(tC*9/5+32):"—";
        return `<div class="obs-row"><div><div class="id">${esc(o.id)}</div><div class="nm">${esc((o.name||"").slice(0,40))}</div></div><div class="tv">${tF}°</div></div>`;
      }).join("");
      const top=list[0];
      if(top&&$("pt-station")) $("pt-station").textContent=`Nearest: ${top.id} · CWA ${office||"—"}`;
    }
  }catch(e){console.warn("point NWS",e)}
}

async function fetchPointAlerts(){
  const lat=sampleLat, lon=sampleLon;
  try{
    const headers={Accept:"application/geo+json,application/json","User-Agent":"WeatherXplr/2.0"};
    const j=await fetchT(`https://api.weather.gov/alerts/active?point=${lat},${lon}`,{headers},12000).then(r=>r.json());
    const all=j.features||[];
    alertCache={features:all};
    all.forEach(f=>{ if(f.id) alertCache[f.id]=f.properties||{}; });
    const n=all.length;
    $("chip-alerts").textContent="ALERTS "+n; if($("chip-alerts-local")) $("chip-alerts-local").textContent=String(n);
    $("chip-alerts").classList.toggle("hot",n>0);
    const list=$("alerts-list");
    if(list){
      if(!all.length) list.innerHTML='<span class="err" style="color:var(--text-dim)">No active alerts at sample point</span>';
      else {
        list.innerHTML=all.slice(0,40).map(f=>{
          const p=f.properties||{};
          const id=esc(f.id||"");
          return `<div class="alert-item ${sevClass(p.severity)}" data-id="${id}" role="button" tabindex="0">
            <div class="ev">${esc(p.event||"Alert")}</div>
            <div class="hd">${esc(p.headline||p.areaDesc||"")}</div>
          </div>`;
        }).join("");
        list.querySelectorAll(".alert-item").forEach(el=>{
          el.addEventListener("click",()=>openAlert(el.getAttribute("data-id")));
        });
      }
    }
    setFeed("nws",true);
  }catch(e){console.warn(e);setFeed("nws",false)}
}

async function fetchPhiAlerts(){
  try{
    const headers={Accept:"application/geo+json","User-Agent":"WeatherXplr/2.0"};
    // NWS does not support ?area=PA reliably (400). Use area queries for PHI CWA states.
    const urls=["https://api.weather.gov/alerts/active?area=PA"];
    const results=await Promise.all(urls.map(u=>fetchT(u,{headers},12000).then(r=>r.ok?r.json():{features:[]}).catch(()=>({features:[]}))));
    const seen=new Set();
    const all=[];
    for(const j of results){
      for(const f of (j.features||[])){
        const id=f.id||(f.properties&&f.properties.id);
        if(id && seen.has(id)) continue;
        if(id) seen.add(id);
        all.push(f);
      }
    }
    const box=$("phi-alerts");
    if(!box) return;
    if(!all.length) box.innerHTML='<span class="err" style="color:var(--text-dim)">No active SE-PA / 19428 alerts</span>';
    else box.innerHTML=all.slice(0,25).map(f=>{
      const p=f.properties||{};
      return `<div class="alert-item ${sevClass(p.severity)}" style="margin-bottom:4px"><div class="ev">${esc(p.event||"")}</div><div class="hd">${esc((p.headline||"").slice(0,120))}</div></div>`;
    }).join("");
  }catch(e){console.warn("phi alerts",e)}
}

async function fetchOpenMeteo(){
  try{
    const u=`https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}`+
      `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m`+
      `&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,weather_code,pressure_msl,wind_speed_10m,wind_gusts_10m,cloud_cover`+
      `&minutely_15=precipitation,weather_code`+
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max,wind_gusts_10m_max,sunrise,sunset`+
      `&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FNew_York&forecast_days=10&past_days=1`;
    const r=await fetchT(u,{},15000);
    if(!r.ok) throw new Error("OM HTTP "+r.status);
    omData=await r.json();
    setFeed("om",true);
    renderConditions();
    renderForecast();
    renderSparks();
    renderLeftHistory();
    renderModelCards();
    renderAppleWx();
  }catch(e){
    console.warn("Open-Meteo",e);
    setFeed("om",false);
  }
}

async function fetchAlerts(){
  try{
    const headers={Accept:"application/geo+json,application/json","User-Agent":"WeatherXplr/2.0 (github.com/jasonsaro-ops)"};
    // Point alerts for 19428 + PA statewide filtered to SE-PA
    const [pointJ, paJ] = await Promise.all([
      fetchT(`https://api.weather.gov/alerts/active?point=${sampleLat},${sampleLon}`,{headers},12000).then(r=>r.ok?r.json():{features:[]}).catch(()=>({features:[]})),
      fetchT("https://api.weather.gov/alerts/active?area=PA",{headers},12000).then(r=>r.ok?r.json():{features:[]}).catch(()=>({features:[]}))
    ]);
    const seen=new Set();
    let all=[];
    for(const f of (pointJ.features||[])){
      const id=f.id||(f.properties&&f.properties.id)||Math.random();
      if(seen.has(id)) continue; seen.add(id); all.push(f);
    }
    for(const f of (paJ.features||[])){
      if(!isSePaAlert(f)) continue;
      const id=f.id||(f.properties&&f.properties.id)||Math.random();
      if(seen.has(id)) continue; seen.add(id); all.push(f);
    }
    // severity sort
    const rank={extreme:0,severe:1,moderate:2,minor:3,unknown:4};
    all.sort((a,b)=> (rank[sevKey(a.properties&&a.properties.severity)]??4)-(rank[sevKey(b.properties&&b.properties.severity)]??4));
    let n=all.length;
    $("chip-alerts").textContent="ALERTS "+n;
    $("chip-alerts").classList.toggle("hot",n>0);
    if($("chip-alerts-local")) $("chip-alerts-local").textContent=String(n);
    const list=$("alerts-list");
    if(list){
      if(!all.length) list.innerHTML='<span class="err" style="color:var(--text-dim)">No active SE-PA / 19428 alerts</span>';
      else list.innerHTML=all.slice(0,40).map(f=>{
        const p=f.properties||{};
        const id=f.id||p.id||"";
        return `<div class="alert-item ${sevClass(p.severity)}" data-id="${esc(id)}"><div class="ev">${esc(p.event||"Alert")}</div><div class="hd">${esc((p.headline||"").slice(0,160))}</div><div class="alert-meta">${esc((p.areaDesc||"").slice(0,120))}</div></div>`;
      }).join("");
      list.querySelectorAll(".alert-item").forEach((el,i)=>{
        el.addEventListener("click",()=>{
          const p=all[i].properties||{};
          openModal(p.event||"Alert", `
            <div style="color:var(--text-dim);font-size:11px;margin-bottom:8px">${esc(p.areaDesc||"")}</div>
            <div style="white-space:pre-wrap;font-size:12px;line-height:1.45">${esc(p.description||"")}</div>
            ${p.instruction?`<div style="margin-top:10px;padding:8px;border-left:3px solid var(--cyan);background:var(--raise)"><strong>Instruction</strong><div style="white-space:pre-wrap;font-size:12px;margin-top:4px">${esc(p.instruction)}</div></div>`:""}
          `, p.severity);
        });
      });
    }
    // Audio on new severe+
    const ids=new Set(all.map(f=>f.id||(f.properties&&f.properties.id)).filter(Boolean));
    if(hasBaseline && audioOn){
      const newSev=new Set();
      all.forEach(f=>{
        const id=f.id||(f.properties&&f.properties.id);
        if(id && !prevAlertIds.has(id)){
          const s=sevKey(f.properties&&f.properties.severity);
          if(s==="extreme"||s==="severe"||s==="moderate") newSev.add(s);
        }
      });
      if(newSev.size) playSevs(newSev);
    }
    prevAlertIds=ids; hasBaseline=true;
    setFeed("nws",true);
  }catch(e){
    console.warn(e);setFeed("nws",false);
    if($("alerts-list"))$("alerts-list").innerHTML=`<span class="err">Alert feed down</span>`;
  }
}
window.openSPC=function(){
  const note=window.__spcNote||"SPC Day-1";const d=window.__spcDetail||{labels:[],counts:{}};
  let rows=(d.labels||[]).map(l=>`<div class="metric-row"><span class="k">${esc(l)}</span><span class="v">${d.counts[l]||0} region(s)</span></div>`).join("")||`<div class="empty">No categorical risk</div>`;
  const cycles=["0100","2000","1630","1300","1200"];const utcH=new Date().getUTCHours()*100+new Date().getUTCMinutes();
  const ranked=[{c:"0100",t:100},{c:"2000",t:2000},{c:"1630",t:1630},{c:"1300",t:1300},{c:"1200",t:1200}];
  const order=[...ranked.filter(x=>x.t<=utcH).sort((a,b)=>b.t-a.t),...ranked.filter(x=>x.t>utcH).sort((a,b)=>b.t-a.t)].map(x=>x.c);
  const urls=order.map(c=>`https://www.spc.noaa.gov/products/outlook/day1otlk_${c}.png`);window.__spcImgUrls=urls;
  openModal("SPC Day-1 Outlook",`<div style="color:var(--amber);font-weight:700;margin-bottom:8px">${esc(note)}</div>${rows}
  <div style="margin:12px 0 6px;font-size:10px;color:var(--text-dim);text-transform:uppercase">Outlook graphic</div>
  <div style="background:var(--bg);border:1px solid var(--line);border-radius:4px;padding:6px;text-align:center">
  <img id="spc-img" src="${urls[0]}" data-idx="0" style="max-width:100%" onerror="window.__spcFb&&window.__spcFb(this)">
  </div>
  <button class="btn" style="width:100%" onclick="window.open('https://www.spc.noaa.gov/products/outlook/day1otlk.html','_blank')">Full SPC product ↗</button>`,"moderate");
};
window.__spcFb=function(img){const urls=window.__spcImgUrls||[];let i=parseInt(img.getAttribute("data-idx")||"0",10)+1;if(i<urls.length){img.setAttribute("data-idx",String(i));img.src=urls[i]}else img.style.display="none"};
window.openAlert=function(id){
  const feats=alertCache.features||[];
  let a=alertCache[id];
  if(!a){const f=feats.find(x=>x.id===id); a=f&&(f.properties||f)}
  if(!a){openModal("Alert","<span class='err'>Not found</span>");return;}
  let body=`<div style="color:var(--red);font-weight:700;margin-bottom:6px">${esc(a.headline||a.event)}</div>
  <div style="color:var(--text-dim);font-size:11px;margin-bottom:8px">${esc(a.severity||"—")} · ${esc(a.urgency||"—")} · ${esc(a.certainty||"—")}</div>
  <div style="margin-bottom:8px"><b>Area:</b> ${esc(a.areaDesc||"")}</div>
  <div style="background:var(--bg);padding:10px;border:1px solid var(--line);white-space:pre-wrap;font-size:12px;font-family:var(--font-mono)">${esc(a.description||"")}</div>`;
  if(a.instruction)body+=`<div style="margin-top:10px;color:var(--amber);font-weight:600;font-size:11px">ACTIONS</div><div style="background:var(--bg);padding:10px;border:1px solid var(--line);white-space:pre-wrap;font-size:12px;color:var(--cyan);font-family:var(--font-mono)">${esc(a.instruction)}</div>`;
  openModal("NWS Alert",body,a.severity);
};

async function fetchObs(){
  try{
    const headers={Accept:"application/geo+json,application/ld+json","User-Agent":"WeatherXplr/2.0 (github.com/jasonsaro-ops)"};
    const pts=await fetchT(`https://api.weather.gov/points/${LAT},${LON}`,{headers},12000).then(r=>r.json());
    const stUrl=pts.properties&&pts.properties.observationStations;
    if(!stUrl) throw new Error("no stations");
    const st=await fetchT(stUrl,{headers},12000).then(r=>r.json());
    const stations=(st.features||[]).slice(0,8);
    const results=await Promise.all(stations.map(s=>{
      const id=s.properties.stationIdentifier;
      return fetchT(`https://api.weather.gov/stations/${id}/observations/latest`,{headers},10000)
        .then(r=>r.json()).then(obs=>({id,name:s.properties.name,obs})).catch(()=>null);
    }));
    obsCache=results.filter(Boolean);
    const box=$("obs-list");
    if(box){
      box.innerHTML=obsCache.map(o=>{
        const p=o.obs.properties||{};
        const tC=p.temperature&&p.temperature.value;
        const tF=tC!=null?Math.round(tC*9/5+32):"—";
        return `<div class="obs-row"><div><div class="id">${esc(o.id)}</div><div class="nm">${esc(o.name||"")}</div></div><div class="tv">${tF}°</div></div>`;
      }).join("")||'<span class="err">No obs</span>';
    }
    setFeed("nws",true);
  }catch(e){console.warn("obs",e);setFeed("nws",false)}
}
window.openObs=function(id){const p=obsCache[id];if(!p)return;
  const tF=p.temperature&&p.temperature.value!=null?((p.temperature.value*9/5)+32).toFixed(1):"—";
  openModal(`Station ${id}`,`<div class="metric-row"><span class="k">Temp</span><span class="v">${tF}°F</span></div>
  <div class="metric-row"><span class="k">Conditions</span><span class="v">${esc(p.textDescription||"—")}</span></div>
  ${p.rawMessage?`<pre style="margin-top:10px;background:var(--bg);padding:8px;font-size:11px;font-family:var(--font-mono);overflow:auto">${esc(p.rawMessage)}</pre>`:""}`)};

async function fetchAQI(){
  try{
    const data=await fetchT(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${sampleLat}&longitude=${sampleLon}&current=us_aqi,pm2_5,pm10,ozone,nitrogen_dioxide,sulphur_dioxide&hourly=us_aqi,pm2_5,pm10,ozone&timezone=America%2FNew_York&forecast_days=3`,{},12000).then(r=>r.json());
    setFeed("aqi",true);
    const c=data.current||{};
    aqiCache={current:c,hourly:data.hourly||null};
    const aqi=c.us_aqi;
    if($("aqi-val")) $("aqi-val").textContent=aqi!=null?aqi:"—";
    let cat="—";
    if(aqi!=null){
      if(aqi<=50)cat="Good"; else if(aqi<=100)cat="Moderate"; else if(aqi<=150)cat="USG"; else if(aqi<=200)cat="Unhealthy"; else if(aqi<=300)cat="Very Unhealthy"; else cat="Hazardous";
    }
    if($("aqi-cat")){
      $("aqi-cat").textContent=cat;
      $("aqi-cat").style.color=aqi!=null&&aqi>100?"var(--red)":aqi>50?"var(--amber)":"var(--green)";
    }
    if($("aqi-pm25")) $("aqi-pm25").textContent=c.pm2_5!=null?c.pm2_5.toFixed(1)+" µg/m³":"—";
    if($("aqi-pm10")) $("aqi-pm10").textContent=c.pm10!=null?c.pm10.toFixed(1)+" µg/m³":"—";
    if($("aqi-o3")) $("aqi-o3").textContent=c.ozone!=null?c.ozone.toFixed(1)+" µg/m³":"—";
    // needle 0-300 scale on bar
    const needle=$("aqi-needle");
    if(needle && aqi!=null){
      const pct=Math.max(0,Math.min(100,(aqi/300)*100));
      needle.style.left=pct+"%";
    }
    renderAqiSparks();
  }catch(e){console.warn("AQI",e);setFeed("aqi",false)}
}
function renderAqiSparks(){
  const h=aqiCache&&aqiCache.hourly; if(!h||!h.time)return;
  const n=Math.min(48,h.time.length);
  const labels=h.time.slice(0,n).map(t=>t.slice(11,13));
  sparkChart("c-aqi", labels, (h.us_aqi||[]).slice(0,n), "#f5a623", "AQI");
  sparkChart("c-pm25", labels, (h.pm2_5||[]).slice(0,n), "#a78bfa", "µg");
}

window.openAQI=function(){
  const c=aqiCache.current; if(!c)return;
  const aqi=c.us_aqi;
  let cat="—";
  if(aqi!=null){ if(aqi<=50)cat="Good"; else if(aqi<=100)cat="Moderate"; else if(aqi<=150)cat="Unhealthy for Sensitive"; else if(aqi<=200)cat="Unhealthy"; else if(aqi<=300)cat="Very Unhealthy"; else cat="Hazardous"; }
  openModal(`Air Quality · US AQI ${aqi??"—"}`,`
    <div style="font-size:13px;margin-bottom:10px;color:var(--text-mid)">${esc(cat)}</div>
    <div class="aqi-bar" style="height:14px;margin-bottom:4px"><span class="aqi-needle" style="left:${aqi!=null?Math.min(100,(aqi/300)*100):0}%"></span></div>
    <div class="aqi-bar-lbl" style="margin-bottom:12px"><span>Good</span><span>Mod</span><span>USG</span><span>Unh</span><span>V.Unh</span></div>
    <div class="metric-row"><span class="k">US AQI</span><span class="v">${aqi??"—"}</span></div>
    <div class="metric-row"><span class="k">PM2.5</span><span class="v">${c.pm2_5!=null?c.pm2_5.toFixed(1)+" µg/m³":"—"}</span></div>
    <div class="metric-row"><span class="k">PM10</span><span class="v">${c.pm10!=null?c.pm10.toFixed(1)+" µg/m³":"—"}</span></div>
    <div class="metric-row"><span class="k">Ozone</span><span class="v">${c.ozone!=null?c.ozone.toFixed(1)+" µg/m³":"—"}</span></div>
    <div class="metric-row"><span class="k">NO₂</span><span class="v">${c.nitrogen_dioxide!=null?c.nitrogen_dioxide.toFixed(1)+" µg/m³":"—"}</span></div>
    <div class="metric-row"><span class="k">SO₂</span><span class="v">${c.sulphur_dioxide!=null?c.sulphur_dioxide.toFixed(1)+" µg/m³":"—"}</span></div>
    <div style="font-size:11px;color:var(--text-dim);margin-top:10px">Open-Meteo Air Quality · sample ${sampleLat.toFixed(3)}, ${sampleLon.toFixed(3)}</div>
  `);
};



window.focusMapView=function(){
  closeModal();
  document.querySelectorAll(".nav-tab").forEach(x=>x.classList.remove("on"));
  document.querySelector('.nav-tab[data-view="map"]')?.classList.add("on");
  document.querySelector('.seg button[data-pane="cond"]')?.click();
  try{
    if(wxMap){
      wxMap.invalidateSize(true);
      wxMap.setView([sampleLat, sampleLon], mapZoom||wxMap.getZoom()||8, {animate:true});
    }
  }catch(e){}
  const frame=$("wx-map");
  if(frame){
    frame.style.outline="2px solid var(--cyan)";
    setTimeout(()=>{ frame.style.outline=""; }, 900);
  }
};

/* ========== Visual Crossing via Cloudflare Worker (API key is a CF secret) ========== */
let vcCurrent = null;
let vcHistory = null;


async function fetchHydro(){
  const box = $("hydro-list");
  if (!box) return;
  const ids = GAUGES.map(g=>g.id).join(",");
  try{
    const j = await fetchT(`https://waterservices.usgs.gov/nwis/iv/?format=json&sites=${ids}&parameterCd=00060,00065,00010&siteStatus=all`,{},15000).then(r=>r.json());
    const series = (j.value&&j.value.timeSeries)||[];
    const bySite = {};
    for(const t of series){
      const sid = t.sourceInfo&&t.sourceInfo.siteCode&&t.sourceInfo.siteCode[0]&&t.sourceInfo.siteCode[0].value;
      const pcode = t.variable&&t.variable.variableCode&&t.variable.variableCode[0]&&t.variable.variableCode[0].value;
      const vals = t.values&&t.values[0]&&t.values[0].value;
      const last = vals&&vals.length?vals[vals.length-1]:null;
      if(!sid||!last) continue;
      if(!bySite[sid]) bySite[sid]={};
      bySite[sid][pcode] = last;
      bySite[sid].name = t.sourceInfo.siteName||sid;
    }
    window.__hydro = bySite;
    setFeed("hydro", true);
    box.innerHTML = GAUGES.map(g => {
      const s = bySite[g.id]||{};
      const flow = s["00060"];
      const stage = s["00065"];
      const temp = s["00010"];
      let tv = "—";
      if(flow && flow.value!=null && Number(flow.value)>-90000) tv = Math.round(Number(flow.value)).toLocaleString()+" cfs";
      else if(stage && stage.value!=null && Number(stage.value)>-90000) tv = Number(stage.value).toFixed(2)+" ft";
      else if(temp && temp.value!=null && Number(temp.value)>-90000) tv = (Number(temp.value)*9/5+32).toFixed(0)+"°F";
      const short = g.name.replace("Schuylkill @ ", "Sch. ");
      return `<div class="obs-row" data-id="${g.id}" style="cursor:pointer"><div><div class="id">${esc(short)}</div><div class="nm">${g.id}</div></div><div class="tv">${esc(tv)}</div></div>`;
    }).join("");
    box.querySelectorAll(".obs-row").forEach(el => {
      el.addEventListener("click", () => {
        const id = el.getAttribute("data-id");
        const g = GAUGES.find(x => x.id === id);
        openHydro(id, g ? g.name : id);
      });
    });
  }catch(e){
    console.warn("hydro", e);
    setFeed("hydro", false);
    box.innerHTML = GAUGES.map(g => {
      const short = g.name.replace("Schuylkill @ ", "Sch. ");
      return `<div class="obs-row" data-id="${g.id}" style="cursor:pointer"><div><div class="id">${esc(short)}</div><div class="nm">${g.id}</div></div><div class="tv">↗</div></div>`;
    }).join("");
    box.querySelectorAll(".obs-row").forEach(el => {
      el.addEventListener("click", () => {
        const id = el.getAttribute("data-id");
        const g = GAUGES.find(x => x.id === id);
        openHydro(id, g ? g.name : id);
      });
    });
  }
}

window.openHydro=async function(id,name){
  openModal(`USGS · ${name}`,`<div id="hydro-detail"><span style="color:var(--text-dim)">Loading NWIS…</span></div>`);
  try{
    // 7-day instantaneous series for charts + latest values
    const j = await fetchT(
      `https://waterservices.usgs.gov/nwis/iv/?format=json&sites=${id}&parameterCd=00060,00065,00010,00045&period=P7D&siteStatus=all`,
      {}, 20000
    ).then(r=>r.json());
    const series = (j.value&&j.value.timeSeries)||[];
    if(!series.length){
      $("hydro-detail").innerHTML=`<div style="color:var(--text-dim)">No instantaneous values for site ${esc(id)}.</div>
        <p style="margin-top:10px"><a style="color:var(--cyan)" href="https://waterdata.usgs.gov/monitoring-location/USGS-${id}/" target="_blank" rel="noopener">Open USGS monitoring page ↗</a></p>`;
      return;
    }

    const byCode = {};
    let rows = "";
    for(const t of series){
      const pcode = t.variable && t.variable.variableCode && t.variable.variableCode[0] && t.variable.variableCode[0].value;
      const vname = (t.variable && t.variable.variableName) || pcode;
      const unit = (t.variable && t.variable.unit && t.variable.unit.unitCode) || "";
      const vals = t.values && t.values[0] && t.values[0].value;
      if(!pcode || !vals || !vals.length) continue;
      byCode[pcode] = { name: vname, unit, vals };
      const last = vals[vals.length-1];
      let display = last.value;
      if(pcode==="00010" && last.value!=null && Number(last.value)>-90000){
        display = (Number(last.value)*9/5+32).toFixed(1)+" °F (water)";
      } else if(last.value!=null && Number(last.value)<=-90000){
        display = "Sensor unavailable";
      } else {
        display = `${last.value} ${unit}`;
      }
      const when = (last.dateTime||"").replace("T"," ").slice(0,19);
      rows += `<div class="metric-row"><span class="k">${esc(String(vname).slice(0,42))}</span><span class="v">${esc(String(display))}</span></div>
        <div style="font-size:9px;color:var(--text-dim);margin:-4px 0 8px 0">${esc(when)}</div>`;
    }

    // Chart slots for discharge (00060) and stage (00065)
    const chartHtml = `
      <div class="card-title" style="margin:12px 0 4px">7-day streamflow / stage</div>
      <div style="display:grid;gap:8px">
        <div>
          <div style="font-size:9px;color:var(--text-dim);margin-bottom:2px">Discharge (cfs)</div>
          <div class="spark tall" style="height:110px"><canvas id="hydro-chart-flow" height="110"></canvas></div>
        </div>
        <div>
          <div style="font-size:9px;color:var(--text-dim);margin-bottom:2px">Gage height (ft)</div>
          <div class="spark tall" style="height:110px"><canvas id="hydro-chart-stage" height="110"></canvas></div>
        </div>
      </div>`;

    $("hydro-detail").innerHTML = rows + chartHtml + `
      <p style="margin-top:12px"><a style="color:var(--cyan)" href="https://waterdata.usgs.gov/monitoring-location/USGS-${id}/#period=P7D&dataTypeId=continuous-00060-0&showMedian=true" target="_blank" rel="noopener">USGS monitoring location ${esc(id)} ↗</a></p>
      <p style="font-size:10px;color:var(--text-dim);margin-top:6px">NWIS instantaneous values · provisional data subject to revision</p>`;

    // Build charts after DOM is ready
    requestAnimationFrame(()=>{
      const makeHydroSeries = (pcode, convertFn) => {
        const s = byCode[pcode];
        if(!s || !s.vals || !s.vals.length) return null;
        // Downsample to ~80 points for readability
        const step = Math.max(1, Math.floor(s.vals.length / 80));
        const labels = [], data = [];
        for(let i=0;i<s.vals.length;i+=step){
          const v = s.vals[i];
          if(v.value==null || Number(v.value)<=-90000) continue;
          const d = new Date(v.dateTime);
          labels.push((d.getMonth()+1)+"/"+d.getDate()+" "+String(d.getHours()).padStart(2,"0"));
          data.push(convertFn ? convertFn(Number(v.value)) : Number(v.value));
        }
        return { labels, data };
      };

      const flow = makeHydroSeries("00060");
      const stage = makeHydroSeries("00065");

      if(flow && flow.data.length){
        sparkChart("hydro-chart-flow", flow.labels, flow.data, "#3b9eff", "cfs");
        // Enable x axis labels lightly for hydro modal
        try{
          const ch = charts["hydro-chart-flow"];
          if(ch){
            ch.options.scales.x = { display: true, ticks: { maxTicksLimit: 6, color: "#6b7a90", font: { size: 9 } }, grid: { display: false } };
            ch.options.scales.y = { display: true, ticks: { maxTicksLimit: 5, color: "#6b7a90", font: { size: 9 } }, grid: { color: "rgba(42,49,64,.5)" } };
            ch.update("none");
          }
        }catch(_){}
      }
      if(stage && stage.data.length){
        sparkChart("hydro-chart-stage", stage.labels, stage.data, "#06b6d4", "ft");
        try{
          const ch = charts["hydro-chart-stage"];
          if(ch){
            ch.options.scales.x = { display: true, ticks: { maxTicksLimit: 6, color: "#6b7a90", font: { size: 9 } }, grid: { display: false } };
            ch.options.scales.y = { display: true, ticks: { maxTicksLimit: 5, color: "#6b7a90", font: { size: 9 } }, grid: { color: "rgba(42,49,64,.5)" } };
            ch.update("none");
          }
        }catch(_){}
      }
    });
  }catch(e){
    console.warn("openHydro", e);
    $("hydro-detail").innerHTML=`<span class="err">Failed to load NWIS data</span>
      <p style="margin-top:10px"><a style="color:var(--cyan)" href="https://waterdata.usgs.gov/monitoring-location/USGS-${id}/" target="_blank" rel="noopener">Open USGS page ↗</a></p>`;
  }
};

window.openHydroOverview=function(){
  const h=window.__hydro||{};
  let rows=GAUGES.map(g=>{
    const s=h[g.id]||{};
    const flow=s["00060"], stage=s["00065"], temp=s["00010"];
    let parts=[];
    if(flow&&Number(flow.value)>-90000) parts.push(Math.round(Number(flow.value)).toLocaleString()+" cfs");
    if(stage&&Number(stage.value)>-90000) parts.push(Number(stage.value).toFixed(2)+" ft");
    if(temp&&Number(temp.value)>-90000) parts.push((Number(temp.value)*9/5+32).toFixed(0)+"°F water");
    return `<div class="obs-row" style="cursor:pointer;margin-bottom:6px" onclick="openHydro('${g.id}','${g.name.replace(/'/g,"")}')"><div><div class="id">${esc(g.name)}</div><div class="nm">${g.id}</div></div><div class="tv">${esc(parts.join(" · ")||"—")}</div></div>`;
  }).join("");
  openModal("Schuylkill Hydro Corridor", rows + `<p style="font-size:10px;color:var(--text-dim);margin-top:8px">USGS NWIS · click a gauge for full parameters</p>`);
};

/* ========== NOAA Tides · station 8545240 (Philadelphia) ========== */
const TIDE_STATION = "8545240";
let tideCache = null;

async function fetchTides(){
  try{
    const base = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter";
    const common = `station=${TIDE_STATION}&datum=MLLW&units=english&time_zone=lst_ldt&application=WeatherXplr&format=json`;
    // Latest observed water level
    const obsUrl = `${base}?date=latest&product=water_level&${common}`;
    // Today's high/low predictions
    const predUrl = `${base}?date=today&product=predictions&interval=hilo&${common}`;
    // Air temperature if available
    const airUrl = `${base}?date=latest&product=air_temperature&${common}`;

    const [obsJ, predJ, airJ] = await Promise.all([
      fetchT(obsUrl, {}, 12000).then(r=>r.json()).catch(()=>({})),
      fetchT(predUrl, {}, 12000).then(r=>r.json()).catch(()=>({})),
      fetchT(airUrl, {}, 10000).then(r=>r.json()).catch(()=>({}))
    ]);

    const obs = (obsJ.data && obsJ.data[0]) || null;
    const preds = (predJ.predictions) || [];
    const air = (airJ.data && airJ.data[0]) || null;

    tideCache = { obs, preds, air, fetched: Date.now() };

    if($("tide-mllw")){
      if(obs && obs.v != null){
        $("tide-mllw").textContent = Number(obs.v).toFixed(2) + " ft";
      } else if(preds.length){
        const next = preds.find(p => new Date(p.t) > new Date()) || preds[preds.length-1];
        $("tide-mllw").textContent = next ? (Number(next.v).toFixed(2) + " ft (" + (next.type||"") + ")") : "—";
      } else {
        $("tide-mllw").textContent = "—";
      }
    }
    if($("tide-air")){
      $("tide-air").textContent = air && air.v != null ? Number(air.v).toFixed(1) + " °F" : "—";
    }
    setFeed("tides", true);
  }catch(e){
    console.warn("tides", e);
    setFeed("tides", false);
    if($("tide-mllw")) $("tide-mllw").textContent = "—";
    if($("tide-air")) $("tide-air").textContent = "—";
  }
}

window.openTides = function(){
  const t = tideCache;
  let body = `<div style="font-size:11px;color:var(--text-dim);margin-bottom:10px">NOAA CO-OPS · station ${TIDE_STATION} · Philadelphia</div>`;
  if(t && t.obs){
    body += `<div class="metric-row"><span class="k">Observed (MLLW)</span><span class="v">${Number(t.obs.v).toFixed(2)} ft</span></div>
      <div style="font-size:9px;color:var(--text-dim);margin:-4px 0 8px 0">${esc((t.obs.t||"").replace("T"," "))}</div>`;
  }
  if(t && t.air && t.air.v != null){
    body += `<div class="metric-row"><span class="k">Air temperature</span><span class="v">${Number(t.air.v).toFixed(1)} °F</span></div>`;
  }
  if(t && t.preds && t.preds.length){
    body += `<div class="card-title" style="margin:12px 0 6px">Today · High / Low</div>`;
    t.preds.forEach(p=>{
      body += `<div class="metric-row"><span class="k">${esc(p.type||"—")} · ${esc((p.t||"").slice(11,16))}</span><span class="v">${Number(p.v).toFixed(2)} ft</span></div>`;
    });
  }
  body += `<p style="margin-top:12px"><a style="color:var(--cyan)" href="https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=${TIDE_STATION}" target="_blank" rel="noopener">NOAA tide predictions ↗</a></p>`;
  openModal("NOAA Tides · " + TIDE_STATION, body);
};

async function refreshAll(){
  await Promise.allSettled([
    fetchOpenMeteo().catch(e=>console.warn(e)),
    fetchPointConditions().catch(e=>console.warn(e)),
    fetchAlerts().catch(e=>console.warn(e)),
    fetchAQI().catch(e=>console.warn(e)),
    fetchTides().catch(e=>console.warn(e)),
  ]);
  try{ await fetchHydro(); }catch(e){}
  try{ renderAppleWx(); }catch(e){ console.warn("apple wx", e); }
  if($("chip-sync")) $("chip-sync").textContent="SYNC "+new Date().toLocaleTimeString("en-US",{hour12:false,timeZone:"America/New_York"});
}


/* ========== Leaflet + Mesonet NEXRAD (clickable) ========== */

/* ========== Radar loop (Mesonet frames) ========== */
const RADAR_FRAMES = ["m50m","m45m","m40m","m35m","m30m","m25m","m20m","m15m","m10m","m05m",""];
let radarFrameIdx = RADAR_FRAMES.length - 1;
let radarPlaying = false;
let radarTimer = null;

function radarUrl(product, frame){
  // product: radar | velocity
  if(product === "velocity"){
    return `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0v${frame ? "-" + frame : ""}-900913/{z}/{x}/{y}.png`;
  }
  return `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q${frame ? "-" + frame : ""}-900913/{z}/{x}/{y}.png`;
}

function setRadarFrame(idx){
  if(!wxMap) return;
  radarFrameIdx = Math.max(0, Math.min(RADAR_FRAMES.length - 1, idx));
  const frame = RADAR_FRAMES[radarFrameIdx];
  const src = activeRadarSource === "eet" ? "eet" : (activeRadarSource === "mrms" ? "mrms" : "radar");
  let url;
  if(src === "eet"){
    url = `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-eet${frame?"-"+frame:""}-900913/{z}/{x}/{y}.png`;
  } else if(src === "mrms"){
    // HSR live only (no simple mXXm path for all products)
    url = `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/q2-hsr-900913/{z}/{x}/{y}.png?t=${Date.now()}`;
  } else {
    url = radarUrl("radar", frame);
  }
  if(wxLayers[src] && wxMap.hasLayer(wxLayers[src])) wxMap.removeLayer(wxLayers[src]);
  wxLayers[src] = L.tileLayer(url, { opacity: 0.72, maxZoom: 12, maxNativeZoom: 10, attribution: "IEM OGC" });
  if(activeRadarSource === src || activeRadarSource === "radar") wxLayers[src].addTo(wxMap);
  const lab=$("radar-age");
  if(lab) lab.textContent = frame ? frame.replace("m","")+" ago" : "LIVE";
}

const RADAR_TILES = {
  radar: "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/{z}/{x}/{y}.png",
  eet: "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-eet-900913/{z}/{x}/{y}.png",
  mrms: "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/q2-hsr-900913/{z}/{x}/{y}.png",
  velocity: "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0v-900913/{z}/{x}/{y}.png",
  satellite: "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/goes-ir-4km-900913/{z}/{x}/{y}.png",
  qpe: "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/q2-n1p-900913/{z}/{x}/{y}.png",
};

/* ========== RainViewer global radar ========== */
let rvHost = "https://tilecache.rainviewer.com";
let rvFrames = []; // {time, path}
let rvFrameIdx = 0;
let rvLayer = null;
let rvPlaying = false;
let rvTimer = null;
let activeRadarSource = "radar"; // radar | global | eet | mrms

async function loadRainViewerFrames(){
  try{
    const j = await fetchT("https://api.rainviewer.com/public/weather-maps.json", {}, 12000).then(r=>r.json());
    if(j.host) rvHost = j.host;
    const past = (j.radar && j.radar.past) || [];
    rvFrames = past.map(f => ({ time: f.time, path: f.path }));
    if(!rvFrames.length) throw new Error("no RV frames");
    rvFrameIdx = rvFrames.length - 1;
    return true;
  }catch(e){
    console.warn("RainViewer", e);
    rvFrames = [];
    return false;
  }
}

function rvTileUrl(frame){
  // size 256, color 2 (Universal Blue / common), options 1_1 smooth+snow
  // Free tier max zoom ~7 as of 2026
  const path = frame.path;
  return `${rvHost}${path}/256/{z}/{x}/{y}/2/1_1.png`;
}

function setRainViewerFrame(idx){
  if(!rvFrames.length || !wxMap) return;
  rvFrameIdx = Math.max(0, Math.min(rvFrames.length - 1, idx));
  const frame = rvFrames[rvFrameIdx];
  const url = rvTileUrl(frame);
  const wasOn = rvLayer && wxMap.hasLayer(rvLayer);
  if(rvLayer && wxMap.hasLayer(rvLayer)) wxMap.removeLayer(rvLayer);
  rvLayer = L.tileLayer(url, {
    opacity: 0.75,
    maxZoom: 12,
    maxNativeZoom: 7,
    attribution: "RainViewer"
  });
  if(activeRadarSource === "global" || wasOn) rvLayer.addTo(wxMap);
  wxLayers.global = rvLayer;
  const lab = $("radar-age");
  if(lab){
    const ageMin = Math.max(0, Math.round((Date.now()/1000 - frame.time)/60));
    lab.textContent = ageMin <= 1 ? "LIVE" : (ageMin + "m ago");
  }
}

function showRadarSource(src){
  activeRadarSource = src;
  if(rvLayer && wxMap.hasLayer(rvLayer)) wxMap.removeLayer(rvLayer);
  ["radar","eet","mrms"].forEach(k=>{
    if(wxLayers[k] && wxMap.hasLayer(wxLayers[k])) wxMap.removeLayer(wxLayers[k]);
  });
  if(src === "global"){
    if(rvFrames.length) setRainViewerFrame(rvFrames.length - 1);
    else loadRainViewerFrames().then(ok => { if(ok) setRainViewerFrame(rvFrames.length-1); });
  } else if(wxLayers[src]){
    wxLayers[src].addTo(wxMap);
  }
  const exclusive = ["global","radar","eet","mrms"];
  document.querySelectorAll(".model-chip[data-layer]").forEach(c=>{
    if(exclusive.includes(c.dataset.layer)) c.classList.toggle("on", c.dataset.layer === src);
  });
}

function playRadar(on){
  // unified play: prefers active source
  radarPlaying = !!on;
  rvPlaying = !!on;
  const btn = $("btn-radar-play");
  if(btn){
    btn.classList.toggle("on", radarPlaying);
    btn.innerHTML = radarPlaying ? '<i class="fa-solid fa-pause"></i>' : '<i class="fa-solid fa-play"></i>';
  }
  if(radarTimer){ clearInterval(radarTimer); radarTimer = null; }
  if(rvTimer){ clearInterval(rvTimer); rvTimer = null; }
  if(!radarPlaying) return;
  if(activeRadarSource === "global"){
    rvTimer = setInterval(()=>{
      let n = rvFrameIdx + 1;
      if(n >= rvFrames.length) n = 0;
      setRainViewerFrame(n);
    }, 700);
  } else {
    radarTimer = setInterval(()=>{
      let n = radarFrameIdx + 1;
      if(n >= RADAR_FRAMES.length) n = 0;
      setRadarFrame(n);
    }, 700);
  }
}

function refreshRadarTiles(){
  if(activeRadarSource === "global"){
    loadRainViewerFrames().then(ok=>{
      if(ok && !radarPlaying) setRainViewerFrame(rvFrames.length-1);
    });
    return;
  }
  const bust = Date.now();
  if(!wxMap || !wxLayers.radar) return;
  if(radarPlaying) return;
  const wasOn = wxMap.hasLayer(wxLayers.radar);
  if(wasOn) wxMap.removeLayer(wxLayers.radar);
  wxLayers.radar = L.tileLayer(
    `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/{z}/{x}/{y}.png?t=${bust}`,
    { opacity: 0.7, maxZoom: 12, maxNativeZoom: 10, attribution: "NEXRAD" }
  );
  if(wasOn) wxLayers.radar.addTo(wxMap);
  radarFrameIdx = RADAR_FRAMES.length - 1;
  const lab=$("radar-age"); if(lab) lab.textContent="LIVE";
}

let wxMap = null;
let wxLayers = {};
let sampleMarker = null;

function initWxMap(){
  if(typeof L === "undefined"){ console.error("Leaflet missing"); return; }
  const el = $("wx-map");
  if(!el){ console.error("#wx-map missing"); return; }
  if(wxMap){ wxMap.invalidateSize(true); return; }
  wxMap = L.map(el, {
    center: [sampleLat, sampleLon],
    zoom: mapZoom || 8,
    minZoom: 4,
    maxZoom: 12,
    zoomControl: false,
    preferCanvas: true,
  });
  L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    { maxZoom: 16, maxNativeZoom: 16, attribution: "Esri · NWS · Iowa State Mesonet" }
  ).addTo(wxMap);
  L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
    { maxZoom: 16, maxNativeZoom: 16, opacity: 0.85 }
  ).addTo(wxMap);

  const iem = "IEM OGC · mesonet.agron.iastate.edu";
  wxLayers.radar = L.tileLayer(RADAR_TILES.radar, { opacity: 0.72, maxZoom: 12, maxNativeZoom: 10, attribution: iem+" · n0q" });
  wxLayers.eet = L.tileLayer(RADAR_TILES.eet, { opacity: 0.7, maxZoom: 12, maxNativeZoom: 10, attribution: iem+" · EET" });
  wxLayers.mrms = L.tileLayer(RADAR_TILES.mrms, { opacity: 0.7, maxZoom: 12, maxNativeZoom: 10, attribution: iem+" · MRMS HSR" });
  wxLayers.velocity = L.tileLayer(RADAR_TILES.velocity, { opacity: 0.55, maxZoom: 12, maxNativeZoom: 10, attribution: iem+" · vel" });
  wxLayers.satellite = L.tileLayer(RADAR_TILES.satellite, { opacity: 0.5, maxZoom: 12, maxNativeZoom: 10, attribution: iem+" · GOES" });
  wxLayers.qpe = L.tileLayer(RADAR_TILES.qpe, { opacity: 0.55, maxZoom: 12, maxNativeZoom: 10, attribution: iem+" · QPE" });
  // Default map radar: US NEXRAD (IEM TMS)
  activeRadarSource = "radar";
  wxLayers.radar.addTo(wxMap);
  L.control.zoom({ position: "bottomleft" }).addTo(wxMap);

  sampleMarker = L.circleMarker([sampleLat, sampleLon], {
    radius: 7, color: "#fff", weight: 2, fillColor: "#3b9eff", fillOpacity: 0.95
  }).addTo(wxMap);
  sampleMarker.bindTooltip("Sample point", { permanent: false });

  wxMap.on("click", (e) => {
    setSample(e.latlng.lat, e.latlng.lng, null);
  });
  wxMap.on("moveend", () => { mapZoom = wxMap.getZoom(); });

  document.querySelectorAll(".model-chip[data-layer]").forEach(chip => {
    chip.addEventListener("click", () => {
      const key = chip.dataset.layer;
      if(["global","radar","eet","mrms"].includes(key)){
        showRadarSource(key);
        return;
      }
      document.querySelectorAll(".model-chip[data-layer]").forEach(c=>{
        if(c.dataset.layer!=="global" && c.dataset.layer!=="radar") c.classList.remove("on");
      });
      chip.classList.add("on");
      ["velocity","satellite","qpe"].forEach(k=>{
        if(wxLayers[k] && wxMap.hasLayer(wxLayers[k])) wxMap.removeLayer(wxLayers[k]);
      });
      if(wxLayers[key]) wxLayers[key].addTo(wxMap);
    });
  });
  const bindLy = (id, key) => {
    $(id)?.addEventListener("change", (e) => {
      if(!wxLayers[key]) return;
      if(e.target.checked) wxLayers[key].addTo(wxMap);
      else if(wxMap.hasLayer(wxLayers[key])) wxMap.removeLayer(wxLayers[key]);
    });
  };
  bindLy("ly-radar", "radar");
  bindLy("ly-velocity", "velocity");
  bindLy("ly-sat", "satellite");
  bindLy("ly-qpe", "qpe");

  $("btn-layers")?.addEventListener("click", () => {
    $("layer-pop")?.classList.toggle("open");
    $("btn-layers")?.classList.toggle("on");
  });
  $("btn-home")?.addEventListener("click", () => {
    setSample(40.0759, -75.2996, "sepa");
    if(wxMap) wxMap.setView([40.0759, -75.2996], 8, {animate:true});
  });

  setTimeout(() => wxMap.invalidateSize(true), 250);
  window.addEventListener("resize", () => wxMap && wxMap.invalidateSize(true));
  document.addEventListener("fullscreenchange", () => setTimeout(() => wxMap && wxMap.invalidateSize(true), 150));
}

function setLayer(layer){
  if(!wxMap) return;
  wxMap.setView([sampleLat, sampleLon], mapZoom || 8, { animate: true });
  if(sampleMarker) sampleMarker.setLatLng([sampleLat, sampleLon]);
}

function initRadarAnimControls(){
  setInterval(refreshRadarTiles, 120000);
  $("btn-radar-play")?.addEventListener("click", ()=> playRadar(!radarPlaying));
  $("btn-radar-live")?.addEventListener("click", ()=>{
    playRadar(false);
    if(activeRadarSource==="global"){
      loadRainViewerFrames().then(ok=>{ if(ok) setRainViewerFrame(rvFrames.length-1); });
    } else {
      setRadarFrame(RADAR_FRAMES.length - 1);
    }
  });
}

function focusMapView(){ /* NEXRAD map removed */ }

function initRadar(){
  // Leaflet NEXRAD map removed — dual Windy is the primary display
  initWindyDual();
  $("chip-alerts")?.addEventListener("click", ()=>{
    const list=$("alerts-list");
    if(list) list.scrollIntoView({behavior:"smooth",block:"nearest"});
  });
}

function initWindyDual(){
  if(window.__windyInited) return;
  window.__windyInited = true;
  function setLayer(iframeId, layer){
    let product = "ecmwf";
    if(layer === "radar" || layer === "satellite") product = layer;
    else if(["pm2p5","dustConcentration","no2","so2","cosc"].includes(layer)) product = "cams";
    const el = $(iframeId);
    if(el) el.src = `https://embed.windy.com/embed.html?type=map&location=coordinates&metricRain=in&metricTemp=f&metricWind=mph&zoom=8&overlay=${layer}&product=${product}&level=surface&lat=${sampleLat}&lon=${sampleLon}`;
  }
  const s1 = $("windy-layer-1"), s2 = $("windy-layer-2");
  if(s1) s1.onchange = () => setLayer("windy-iframe-1", s1.value);
  if(s2) s2.onchange = () => setLayer("windy-iframe-2", s2.value);
}

function initBrandHome(){
  $("brand-home")?.addEventListener("click", ()=>{
    setSample(40.0759, -75.2996, "z19428");
    recenterWindy();
    refreshAll().catch(()=>{});
  });
}
function recenterWindy(){
  const LAT=40.0759, LON=-75.2996;
  function setSrc(iframeId, layer, product){
    const el=$(iframeId);
    if(!el) return;
    el.src=`https://embed.windy.com/embed.html?type=map&location=coordinates&metricRain=in&metricTemp=f&metricWind=mph&zoom=8&overlay=${layer}&product=${product}&level=surface&lat=${LAT}&lon=${LON}`;
  }
  const s1=$("windy-layer-1"), s2=$("windy-layer-2");
  const l1=s1?s1.value:"radar";
  const l2=s2?s2.value:"clouds";
  function prod(layer){
    if(layer==="radar"||layer==="satellite") return layer;
    if(["pm2p5","dustConcentration","no2","so2"].includes(layer)) return "cams";
    return "ecmwf";
  }
  setSrc("windy-iframe-1", l1, prod(l1));
  setSrc("windy-iframe-2", l2, prod(l2));
}

async function boot(){
  const bar=$("boot-prog"),st=$("boot-st");
  const steps=[[15,"CONNECTING NWS…"],[35,"OPEN-METEO · HRRR…"],[55,"ALERTS · SPC…"],[75,"OBS · AQ · TIDES…"],[90,"RADAR ARRAY…"],[100,"DISPATCH ONLINE"]];
  let i=0;const t=setInterval(()=>{if(i<steps.length){bar.style.width=steps[i][0]+"%";st.textContent=steps[i][1];i++}},280);
  const dismiss=()=>{
    clearInterval(t);
    if(bar) bar.style.width="100%";
    if(st) st.textContent="ONLINE";
    $("boot")?.classList.add("out");
    $("app")?.classList.add("on");
    setTimeout(()=>$("boot")?.remove(),600);
  };
  try{
    initRadar();
  }catch(e){ console.error("initRadar", e); }
  try{ initAudio(); }catch(e){}
  try{ if(typeof tickClock==='function'){ tickClock(); setInterval(tickClock,1000);} }catch(e){console.warn(e);}
  try{
    await Promise.race([
      refreshAll(),
      new Promise((_,rej)=>setTimeout(()=>rej(new Error("boot timeout")), 15000))
    ]);
  }catch(e){ console.warn("refreshAll boot", e); }
  finally{
    dismiss();
  }
  try{ initBrandHome(); }catch(e){}
  setInterval(()=>{cd--;if(cd<=0){cd=CYCLE;refreshAll().catch(()=>{})} if($("cd")) $("cd").textContent=cd},1000);
  // Leaflet needs size after app visible
  setTimeout(()=>{ try{ wxMap && wxMap.invalidateSize(true); }catch(e){} }, 700);
}
document.addEventListener("DOMContentLoaded", () => {
  boot().catch(e => {
    console.error("boot failed", e);
    try{
      $("boot")?.classList.add("out");
      $("app")?.classList.add("on");
      setTimeout(()=>$("boot")?.remove(),600);
    }catch(_){}
  });
});

function setSample(lat, lon, presetKey){
  sampleLat = +lat; sampleLon = +lon;
  if($("pt-coords")) $("pt-coords").textContent = sampleLat.toFixed(3)+"°, "+sampleLon.toFixed(3)+"°";
  fetchPointConditions().catch(()=>{});
  fetchPointAlerts().catch(()=>{});
  fetchOpenMeteo().catch(()=>{});
  fetchAQI().catch(()=>{});
  fetchHydro();
  fetchTides().catch(()=>{});
}





/* ========== Apple Weather–style next-hour precip + hourly strip ========== */
let appleHourCache = []; // {idx, iso, temp, pop, precip, code, wind, gust, rh, cloud}
let appleMinuteCache = []; // {iso, precip, ms}

function wmoIcon(code, isNight){
  const c = code==null ? -1 : +code;
  if(c===0) return isNight ? "🌙" : "☀️";
  if(c===1) return isNight ? "🌙" : "🌤";
  if(c===2) return "⛅";
  if(c===3) return "☁️";
  if(c===45||c===48) return "🌫";
  if(c===51||c===53||c===55||c===56||c===57) return "🌦";
  if(c===61||c===63||c===65||c===66||c===67||c===80||c===81||c===82) return "🌧";
  if(c===71||c===73||c===75||c===77||c===85||c===86) return "❄️";
  if(c===95||c===96||c===99) return "⛈";
  return "☁️";
}
function wmoLabel(code){
  const c = code==null ? -1 : +code;
  const map={0:"Clear",1:"Mainly clear",2:"Partly cloudy",3:"Overcast",45:"Fog",48:"Rime fog",
    51:"Light drizzle",53:"Drizzle",55:"Heavy drizzle",61:"Light rain",63:"Rain",65:"Heavy rain",
    66:"Freezing rain",67:"Heavy freezing rain",71:"Light snow",73:"Snow",75:"Heavy snow",
    80:"Light showers",81:"Showers",82:"Heavy showers",95:"Thunderstorm",96:"T-storm + hail",99:"Severe t-storm"};
  return map[c] || "Cloudy";
}
function isNightHour(iso){
  try{ const h = new Date(omTimeMs(iso)).getHours(); return h < 6 || h >= 19; }
  catch(e){ return false; }
}
function formatHourLabel(iso, idx){
  if(idx===0) return "Now";
  try{
    const d = new Date(omTimeMs(iso));
    let h = d.getHours();
    const ampm = h>=12 ? "PM" : "AM";
    h = h % 12; if(h===0) h=12;
    return h + ampm;
  }catch(e){ return "—"; }
}
function formatHourFull(iso){
  try{
    const d = new Date(omTimeMs(iso));
    return d.toLocaleString("en-US",{weekday:"long",month:"long",day:"numeric",hour:"numeric",minute:"2-digit"});
  }catch(e){ return String(iso); }
}
function omTimeMs(iso){
  if(iso==null) return NaN;
  if(typeof iso === "number") return iso < 1e12 ? iso*1000 : iso;
  if(/Z|[+-]\d\d:\d\d$/.test(iso)) return new Date(iso).getTime();
  const off = (omData && typeof omData.utc_offset_seconds === "number") ? omData.utc_offset_seconds : (-5*3600);
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if(!m) return new Date(iso).getTime();
  const y=+m[1], mo=+m[2]-1, d=+m[3], h=+m[4], mi=+m[5], s=+(m[6]||0);
  return Date.UTC(y, mo, d, h, mi, s) - off*1000;
}
function indexAtOrAfter(times, lookbackMs){
  if(!times || !times.length) return 0;
  const target = Date.now() - (lookbackMs||0);
  for(let i=0;i<times.length;i++){
    const t = omTimeMs(times[i]);
    if(!isNaN(t) && t >= target) return i;
  }
  return Math.max(0, times.length-1);
}

function showAppleTip(el, text){
  const tip = $("apple-tip");
  if(!tip || !el) return;
  const r = el.getBoundingClientRect();
  tip.textContent = text;
  tip.style.left = (r.left + r.width/2) + "px";
  tip.style.top = Math.max(8, r.top) + "px";
  tip.classList.add("on");
}
function hideAppleTip(){
  const tip = $("apple-tip");
  if(tip) tip.classList.remove("on");
}

function enableDragScroll(el){
  if(!el || el.__dragScroll) return;
  el.__dragScroll = true;
  let down=false, startX=0, startScroll=0, moved=false;
  el.addEventListener("pointerdown", e=>{
    // Do NOT setPointerCapture — it blocks click on child hour cells
    down=true; moved=false; el.__didDrag=false;
    startX=e.clientX; startScroll=el.scrollLeft;
  });
  el.addEventListener("pointermove", e=>{
    if(!down) return;
    const dx = e.clientX - startX;
    if(Math.abs(dx)>8){
      moved=true;
      el.__didDrag = true;
      el.scrollLeft = startScroll - dx;
    }
  });
  const end = ()=>{ down=false; if(moved) setTimeout(()=>{ el.__didDrag=false; }, 80); else el.__didDrag=false; };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  el.addEventListener("wheel", e=>{
    if(Math.abs(e.deltaY) > Math.abs(e.deltaX)){
      el.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  }, {passive:false});
}

function renderAppleWx(){
  try{
    const boxM = $("apple-minutely");
    const boxH = $("apple-hourly");
    if(!boxM || !boxH) return;
    if(!omData){
      boxM.innerHTML = "";
      boxH.innerHTML = '<span style="color:var(--text-dim);font-size:11px;padding:8px">Loading forecast…</span>';
      return;
    }

    // --- Minutely bars from NOW (next ~60–75 min) ---
    appleMinuteCache = [];
    const m = omData.minutely_15;
    let vals = [];
    if(m && Array.isArray(m.precipitation) && Array.isArray(m.time) && m.time.length){
      const start = indexAtOrAfter(m.time, 5*60*1000);
      const n = Math.min(5, m.precipitation.length - start);
      for(let i=0;i<n;i++){
        const v = m.precipitation[start+i]==null ? 0 : Math.max(0, +m.precipitation[start+i]);
        const iso = m.time[start+i];
        // 3 visual bars per 15-min slot
        for(let k=0;k<3;k++){
          vals.push(v);
          appleMinuteCache.push({iso, precip:v, slot:i, ms: omTimeMs(iso)+k*5*60*1000});
        }
      }
      while(vals.length < 12){ vals.push(0); appleMinuteCache.push({iso:null,precip:0,slot:-1,ms:0}); }
    } else if(omData.hourly && Array.isArray(omData.hourly.precipitation)){
      const hs = indexAtOrAfter(omData.hourly.time||[], 30*60*1000);
      const p0 = Math.max(0, +(omData.hourly.precipitation[hs]||0));
      const p1 = Math.max(0, +(omData.hourly.precipitation[hs+1]||0));
      for(let i=0;i<12;i++){
        const t=i/11; const v=p0*(1-t)+p1*t;
        vals.push(v);
        appleMinuteCache.push({iso: omData.hourly.time[hs], precip:v, slot:i, ms:0});
      }
    } else {
      vals = new Array(12).fill(0);
    }

    const maxV = Math.max(0.015, ...vals);
    const anyRain = vals.some(v => v > 0.0005);
    const title = $("apple-precip-title");
    const sub = $("apple-precip-sub");
    if(title) title.textContent = anyRain ? "Rain Forecasted" : "No Precipitation Expected";
    if(sub) sub.textContent = anyRain ? "Rain for the next hour." : "Dry for the next hour.";

    boxM.innerHTML = vals.map((v,i) => {
      const hPx = Math.max(4, Math.round((v / maxV) * 50));
      const dry = v < 0.0005;
      // approximate intensity % relative to moderate rain ~0.1 in / 15m
      const intensityPct = Math.min(100, Math.round((v / 0.10) * 100));
      return `<div class="bar${dry?" dry":""}" data-i="${i}" style="height:${hPx}px" role="button" tabindex="0"></div>`;
    }).join("");

    boxM.querySelectorAll(".bar").forEach(el=>{
      const i = +el.getAttribute("data-i");
      const rec = appleMinuteCache[i] || {precip:0};
      const intensityPct = Math.min(100, Math.round((rec.precip / 0.10) * 100));
      el.addEventListener("pointerenter", ()=>{
        el.classList.add("hot");
        const inches = (+rec.precip).toFixed(3);
        const label = rec.precip < 0.0005
          ? "Dry · 0%"
          : `${inches}" · ~${intensityPct}% intensity`;
        showAppleTip(el, label);
      });
      el.addEventListener("pointerleave", ()=>{ el.classList.remove("hot"); hideAppleTip(); });
      el.addEventListener("click", ()=>{
        hideAppleTip();
        // open sheet for nearest hour
        openAppleSheetForMinute(rec);
      });
    });

    // --- Hourly strip: next 36 hours ---
    appleHourCache = [];
    const h = omData.hourly;
    if(!h || !Array.isArray(h.time) || !h.time.length){
      boxH.innerHTML = '<span style="color:var(--text-dim);font-size:11px;padding:8px">No hourly data</span>';
      return;
    }
    const start = indexAtOrAfter(h.time, 35*60*1000);
    const nH = Math.min(36, h.time.length - start);
    let html = "";
    for(let i=0;i<nH;i++){
      const idx = start + i;
      const iso = h.time[idx];
      const temp = h.temperature_2m && h.temperature_2m[idx]!=null ? Math.round(h.temperature_2m[idx]) : null;
      const pop = h.precipitation_probability ? h.precipitation_probability[idx] : null;
      const precip = h.precipitation ? h.precipitation[idx] : null;
      const code = (h.weather_code && h.weather_code[idx]!=null) ? h.weather_code[idx]
        : (omData.current && omData.current.weather_code);
      const wind = h.wind_speed_10m ? h.wind_speed_10m[idx] : null;
      const gust = h.wind_gusts_10m ? h.wind_gusts_10m[idx] : null;
      const rh = h.relative_humidity_2m ? h.relative_humidity_2m[idx] : null;
      const cloud = h.cloud_cover ? h.cloud_cover[idx] : null;
      appleHourCache.push({idx, iso, temp, pop, precip, code, wind, gust, rh, cloud});
      const night = isNightHour(iso);
      const ico = wmoIcon(code, night);
      const popShow = (pop!=null && +pop >= 10) ? (Math.round(+pop) + "%") : "\u00a0";
      html += `<div class="apple-hour" data-hi="${i}" role="button" tabindex="0" onclick="window.openAppleSheet(${i})">
        <div class="t">${formatHourLabel(iso, i)}</div>
        <div class="ico">${ico}</div>
        <div class="pop">${popShow}</div>
        <div class="temp">${temp!=null?temp+"°":"—"}</div>
      </div>`;
    }
    boxH.innerHTML = html;
    enableDragScroll(boxH);

    boxH.querySelectorAll(".apple-hour").forEach(el=>{
      el.addEventListener("click", (e)=>{
        if(boxH.__didDrag){ e.preventDefault(); e.stopPropagation(); return; }
        boxH.querySelectorAll(".apple-hour").forEach(x=>x.classList.remove("active"));
        el.classList.add("active");
      }, true);
    });
  }catch(err){
    console.warn("renderAppleWx", err);
  }
}

function openAppleSheetForMinute(rec){
  // map minute to closest hour index in cache
  if(!appleHourCache.length){ openAppleSheet(0); return; }
  let best=0, bestD=1e15;
  const t = rec && rec.ms ? rec.ms : Date.now();
  appleHourCache.forEach((h,i)=>{
    const d = Math.abs(omTimeMs(h.iso) - t);
    if(d<bestD){ bestD=d; best=i; }
  });
  openAppleSheet(best);
}

window.closeAppleSheet = function(){
  const bg = $("apple-sheet-bg");
  if(bg){ bg.classList.remove("open"); bg.style.display = ""; }
  hideAppleTip();
};

window.openAppleSheet = function(hi){
  try{
  const body = $("apple-sheet-body");
  const bg = $("apple-sheet-bg");
  const ttl = $("apple-sheet-title");
  if(!body || !bg){
    console.warn("Apple sheet DOM missing");
    return;
  }
  if(!appleHourCache.length){
    body.innerHTML = '<div class="as-narrative">Hourly data not loaded yet. Wait a moment and try again.</div>';
    bg.classList.add("open");
    bg.style.display = "flex";
    return;
  }
  const rec = appleHourCache[Math.max(0, Math.min(appleHourCache.length-1, hi|0))];
  if(!rec){
    console.warn("No hour record", hi);
    return;
  }

  const c = omData && omData.current;
  const d = omData && omData.daily;
  const h = omData && omData.hourly;
  const iso = rec.iso;
  const night = isNightHour(iso);
  const ico = wmoIcon(rec.code, night);
  const label = wmoLabel(rec.code);
  const feels = c && c.apparent_temperature!=null ? Math.round(c.apparent_temperature) : rec.temp;

  // daily hi/lo for "today" (index 1 if past_days=1, else 0)
  let dayIdx = 0;
  if(d && d.time){
    const todayStr = (iso||"").slice(0,10);
    const found = d.time.findIndex(t => String(t).slice(0,10) === todayStr);
    if(found>=0) dayIdx = found;
    else dayIdx = (d.time.length>1 ? 1 : 0);
  }
  const hiT = d && d.temperature_2m_max ? Math.round(d.temperature_2m_max[dayIdx]) : "—";
  const loT = d && d.temperature_2m_min ? Math.round(d.temperature_2m_min[dayIdx]) : "—";
  const yIdx = Math.max(0, dayIdx-1);
  const yHi = d && d.temperature_2m_max && d.temperature_2m_max[yIdx]!=null ? Math.round(d.temperature_2m_max[yIdx]) : null;
  const yLo = d && d.temperature_2m_min && d.temperature_2m_min[yIdx]!=null ? Math.round(d.temperature_2m_min[yIdx]) : null;

  // precip totals last 24h / next 24h from hourly
  let last24=0, next24=0;
  if(h && h.precipitation && h.time){
    const now = Date.now();
    h.time.forEach((t,i)=>{
      const ms = omTimeMs(t);
      const p = +(h.precipitation[i]||0);
      if(ms >= now - 24*3600*1000 && ms < now) last24 += p;
      if(ms >= now && ms < now + 24*3600*1000) next24 += p;
    });
  }

  const popDay = d && d.precipitation_probability_max ? d.precipitation_probability_max[dayIdx] : rec.pop;
  const windStr = rec.wind!=null ? Math.round(rec.wind)+" mph" : "—";
  const gustStr = rec.gust!=null ? Math.round(rec.gust)+" mph" : "—";
  const rhStr = rec.rh!=null ? Math.round(rec.rh)+"%" : "—";
  const cloudStr = rec.cloud!=null ? Math.round(rec.cloud)+"%" : "—";
  const precipStr = rec.precip!=null ? (+rec.precip).toFixed(2)+'"' : "—";
  const popStr = rec.pop!=null ? Math.round(rec.pop)+"%" : "—";

  // narrative
  const narrative = `${rec.temp!=null?rec.temp+"°":"—"} at ${formatHourLabel(iso, hi===0?0:1).toLowerCase()==="now"?"now":formatHourLabel(iso,1)} and ${label.toLowerCase()}. `
    + (c && c.apparent_temperature!=null ? `It feels like about ${feels}°. ` : "")
    + (rec.pop!=null && rec.pop>=40 ? `Chance of precipitation is ${Math.round(rec.pop)}%. ` : "")
    + `Today's range is ${loT}° to ${hiT}°.`;

  // comparison bars
  const allTemps = [loT, hiT, yLo, yHi].filter(x=>x!=null && x!=="—").map(Number);
  const tMin = allTemps.length ? Math.min(...allTemps)-2 : 30;
  const tMax = allTemps.length ? Math.max(...allTemps)+2 : 80;
  const pct = (v)=> Math.max(0, Math.min(100, ((v-tMin)/(tMax-tMin))*100));
  let compareHtml = "";
  if(yLo!=null && yHi!=null){
    compareHtml = `
      <div class="as-section">Daily Comparison</div>
      <div class="as-narrative" style="margin-bottom:8px">The high temperature today is ${Math.abs(hiT-yHi)<=2?"similar to":(hiT>yHi?"warmer than":"cooler than")} yesterday.</div>
      <div class="as-compare">
        <div class="line"><span class="lab">Today</span>
          <div class="bar-track"><div class="bar-fill" style="left:${pct(loT)}%;width:${Math.max(4,pct(hiT)-pct(loT))}%"></div></div>
          <span class="nums">${loT}° – ${hiT}°</span></div>
        <div class="line"><span class="lab">Yesterday</span>
          <div class="bar-track"><div class="bar-fill" style="left:${pct(yLo)}%;width:${Math.max(4,pct(yHi)-pct(yLo))}%;opacity:.75"></div></div>
          <span class="nums">${yLo}° – ${yHi}°</span></div>
      </div>`;
  }

  // mini temp spark from surrounding hours
  const sparkId = "as-spark-"+Date.now();

  body.innerHTML = `
    <div style="font-size:12px;color:rgba(235,235,245,.5);margin-bottom:6px">${esc(formatHourFull(iso))}</div>
    <div class="as-now"><span class="big">${rec.temp!=null?rec.temp+"°":"—"}</span><span class="ico">${ico}</span></div>
    <div class="as-hl">H:${hiT}° L:${loT}° · ${esc(label)}</div>

    <div class="as-metrics">
      <div class="as-metric"><div class="lab">Precip chance</div><div class="val" style="color:#5ac8fa">${popStr}</div></div>
      <div class="as-metric"><div class="lab">Precip amount</div><div class="val">${precipStr}</div></div>
      <div class="as-metric"><div class="lab">Wind</div><div class="val">${windStr}</div></div>
      <div class="as-metric"><div class="lab">Gusts</div><div class="val">${gustStr}</div></div>
      <div class="as-metric"><div class="lab">Humidity</div><div class="val">${rhStr}</div></div>
      <div class="as-metric"><div class="lab">Cloud cover</div><div class="val">${cloudStr}</div></div>
    </div>

    <div class="as-section">Chance of Precipitation</div>
    <div class="as-sub">Selected hour · day's max ${popDay!=null?Math.round(popDay)+"%":"—"}</div>
    <div class="as-spark"><canvas id="${sparkId}" width="340" height="72"></canvas></div>

    <div class="as-section">Precipitation Totals</div>
    <div class="as-row"><span class="k">Last 24 hours</span><span class="v">${last24.toFixed(2)}"</span></div>
    <div class="as-row"><span class="k">Next 24 hours</span><span class="v">${next24.toFixed(2)}"</span></div>

    <div class="as-section">Forecast</div>
    <div class="as-narrative">${esc(narrative)}</div>

    ${compareHtml}

    <div class="as-about"><strong style="color:rgba(235,235,245,.7)">About Feels Like</strong><br>
      Feels Like conveys how warm or cold it feels and can differ from the actual temperature.
      It is affected by humidity, sunlight, and wind.</div>
  `;

  if(ttl) ttl.textContent = "Conditions";
  bg.classList.add("open");
  bg.style.display = "flex";

  // draw pop spark around selected hour
  requestAnimationFrame(()=>{
    try{
      const canvas = document.getElementById(sparkId);
      if(!canvas || !h || !h.precipitation_probability) return;
      const ctx = canvas.getContext("2d");
      const W = canvas.width, H = canvas.height;
      ctx.clearRect(0,0,W,H);
      const start = Math.max(0, rec.idx - 6);
      const end = Math.min(h.time.length, rec.idx + 7);
      const pts = [];
      for(let i=start;i<end;i++){
        pts.push({x: i-start, y: h.precipitation_probability[i]??0, sel: i===rec.idx});
      }
      if(pts.length<2) return;
      const maxX = pts.length-1;
      const pad=8;
      ctx.strokeStyle="rgba(90,200,250,.85)";
      ctx.lineWidth=2;
      ctx.beginPath();
      pts.forEach((p,i)=>{
        const x = pad + (p.x/maxX)*(W-pad*2);
        const y = H - pad - (p.y/100)*(H-pad*2);
        if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
      });
      ctx.stroke();
      // selected point
      const sel = pts.find(p=>p.sel) || pts[0];
      const sx = pad + (sel.x/maxX)*(W-pad*2);
      const sy = H - pad - (sel.y/100)*(H-pad*2);
      ctx.fillStyle="#fff";
      ctx.beginPath(); ctx.arc(sx,sy,4,0,Math.PI*2); ctx.fill();
      ctx.fillStyle="rgba(90,200,250,.15)";
      ctx.fillRect(sx, pad, W-sx-pad, H-pad*2);
    }catch(e){}
  });
  }catch(err){
    console.warn("openAppleSheet failed", err);
    const bg = $("apple-sheet-bg");
    const body = $("apple-sheet-body");
    if(body) body.innerHTML = '<div class="as-narrative">Could not load conditions for this hour.</div>';
    if(bg){ bg.classList.add("open"); bg.style.display="flex"; }
  }
};

document.addEventListener("keydown", e=>{
  if(e.key==="Escape") closeAppleSheet();
});
