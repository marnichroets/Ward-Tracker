(() => {
  'use strict';
  const button = document.getElementById('openProvincialDemo');
  if (!button || window.WARD_TRACKER_CONFIG?.environment !== 'local-synthetic') return;
  button.hidden = false;
  const root = document.getElementById('provincialDemoContent');
  // Geography only: recovered Eastern Cape research workbook, 16 Nov project history.
  // Not an approved PHO map. Every operational record below is generated.
  const geography = [["Alfred Nzo",1000,[["Elundini",17],["Matatiele",26],["Ntabankulu",19],["Umzimvubu",28],["Winnie Madikizela-Mandela",32]]],["Buffalo City",380,[["Buffalo City",50]]],["Dr. Beyers Naude",43,[["Dr Beyers Naude",12]]],["EC Midlands",34,[["Inxuba Yethemba",9]]],["Enoch Mgijima",168,[["Enoch Mgijima",34]]],["Frontier",165,[["Makana",13],["Ndlambe",10],["Ngqushwa",11]]],["Kou-Kamma",27,[["Kou-Kamma",6]]],["Kouga",50,[["Kouga",15]]],["New Horizon",140,[["Senqu",17],["Walter Sisulu",11]]],["Ngqura",99,[["Nelson Mandela Bay",[14,17,18,19,20,21,22,23,24,25,26,27,28,30,36,54,55,56,57,58,59]]]],["NMB Southwest",58,[["Nelson Mandela Bay",[1,2,3,4,5,6,7,8,9,15,16,39,40,60]]]],["North East Cape",549,[["Dr AB Xuma",19],["Emalahleni",17],["Intsika Yethu",20],["Sakhisizwe",9]]],["Ntsikana",246,[["Amahlathi",14],["Raymond Mhlaba",21]]],["OR Tambo",1193,[["Ingquza Hill",32],["King Sabata Dalindyebo",37],["Kumkani Mhlontlo",26],["Nyandeni",32],["Port St Johns",21]]],["PE Northern Areas",51,[["Nelson Mandela Bay",[10,11,12,13,29,31,32,33,34,35,37,38]]]],["Phesheya Kwenciba",650,[["Great Kei",7],["Mbhashe",32],["Mnquma",32]]],["Winterhoek",60,[["Nelson Mandela Bay",[41,42,43,44,45,46,47,48,49,50,51,52,53]]]],["Zuurberg",66,[["Blue Crane Route",6],["Sundays River Valley",8]]]];
  const categories = ['Meetings','Canvassing','Presence'];
  const fmt = new Intl.NumberFormat('en-ZA');
  const esc = x => String(x ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const wards = n => Array.isArray(n)?n:Array.from({length:n},(_,i)=>i+1);
  const rows = [];
  let seed=0;
  geography.forEach(([name,vd,municipalities],ri)=>municipalities.forEach(([town,w])=>{
    const ws=wards(w);
    // Sample one fictional holder for every third ward. This is NOT a roster estimate.
    const people=ws.filter((_,i)=>i%3===0).map(ward=>{
      const id=++seed, activities=[];
      for(let week=0;week<12;week++){
        const n=(id*7+week*3)%6;
        if(id%7===0||(id%5===0&&week<4)||(id+week)%5===0) continue;
        for(let k=0;k<n;k++) activities.push({week,kind:categories[(id+week+k)%3],planned:week===0&&k===n-1&&id%3===0});
      }
      const issue=id%4===0?{week:id%12,confirmed:id%8!==0,followup:id%3===0,resolved:id%7===0}:null;
      return {id,name:'Demo councillor '+String(id).padStart(3,'0'),ward,activities,equipment:1+id%9,issue};
    });
    rows.push({region:String(ri+1),name,town,wards:ws,people});
  }));
  const state={region:'',town:'',ward:'',weeks:4};
  const opt=(value,label)=>'<option value="'+esc(value)+'">'+esc(label)+'</option>';
  const groupRows=()=>rows.filter(r=>!state.region||r.region===state.region);
  const municipalityRows=()=>groupRows().filter(r=>!state.town||r.town===state.town);
  const selectedPeople=()=>municipalityRows().flatMap(r=>r.people.filter(p=>!state.ward||String(p.ward)===state.ward));
  function metrics(people){
    const activities=people.flatMap(p=>p.activities.filter(a=>a.week<state.weeks));
    const completed=activities.filter(a=>!a.planned);
    const reported=people.filter(p=>p.activities.some(a=>a.week<state.weeks)).length;
    const issues=people.map(p=>p.issue).filter(i=>i&&i.week<state.weeks);
    return {people:people.length,reported,completed:completed.length,planned:activities.length-completed.length,
      confirmed:issues.filter(i=>i.confirmed).length,drafts:issues.filter(i=>!i.confirmed).length,
      followup:issues.filter(i=>i.confirmed&&i.followup&&!i.resolved).length,
      equipment:people.reduce((sum,p)=>sum+p.equipment,0),activities:completed};
  }
  function trend(m){
    const points=Array.from({length:state.weeks},(_,i)=>m.activities.filter(a=>a.week===state.weeks-1-i).length);
    const max=Math.max(4,Math.ceil(Math.max(0,...points)/4)*4), W=640,H=240,L=47,R=22,T=16,B=36;
    const x=i=>L+i*(W-L-R)/Math.max(1,points.length-1), y=v=>T+(max-v)*(H-T-B)/max;
    const path=points.map((v,i)=>(i?'L':'M')+x(i).toFixed(2)+' '+y(v).toFixed(2)).join(' ');
    const grid=Array.from({length:5},(_,i)=>{const v=max*i/4;return '<line x1="'+L+'" x2="'+(W-R)+'" y1="'+y(v)+'" y2="'+y(v)+'" stroke="#dce4ed"/><text x="'+(L-10)+'" y="'+(y(v)+4)+'" text-anchor="end">'+v+'</text>'}).join('');
    const labels=points.map((v,i)=>((points.length<=4||i%3===0||i===points.length-1)?'<text x="'+x(i)+'" y="'+(H-10)+'" text-anchor="middle">'+(i===points.length-1?'Current':'W−'+(points.length-1-i))+'</text>':'')).join('');
    const dots=points.map((v,i)=>'<circle cx="'+x(i)+'" cy="'+y(v)+'" r="4" fill="#2166a5" stroke="white" stroke-width="1.5"><title>'+v+' completed activities</title></circle>').join('');
    return '<svg class="pho-linechart" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Weekly completed activity totals: '+points.join(', ')+'"><g fill="#53687d" font-family="Arial,sans-serif" font-size="12">'+grid+labels+'</g><path d="'+path+'" fill="none" stroke="#2166a5" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>'+dots+'</svg>';
  }
  const count=n=>fmt.format(n);
  const rate=m=>m.people?Math.round(m.reported/m.people*100):0;
  function comparison(){
    let groups=[];
    if(!state.region&&!state.town)groups=geography.map(([name],i)=>({name,region:String(i+1),people:rows.filter(r=>r.region===String(i+1)).flatMap(r=>r.people)}));
    else if(!state.town)groups=[...new Set(groupRows().map(r=>r.town))].map(name=>({name,town:name,people:groupRows().filter(r=>r.town===name).flatMap(r=>r.people)}));
    else if(!state.ward)groups=[...new Set(municipalityRows().flatMap(r=>r.wards))].sort((a,b)=>a-b).map(ward=>({name:'Ward '+ward,ward:String(ward),people:municipalityRows().flatMap(r=>r.people.filter(p=>p.ward===ward))}));
    else groups=selectedPeople().map(p=>({name:p.name,people:[p]}));
    const results=groups.map(g=>({...g,m:metrics(g.people)})).sort((a,b)=>b.m.completed-a.m.completed||a.name.localeCompare(b.name));
    const key=!state.region&&!state.town?'Constituency':!state.town?'Municipality':!state.ward?'Ward':'Councillor';
    return '<section class="pho-section"><h2>'+key+' comparison</h2><p class="pho-muted">Select an area to drill down. The sample roster does not cover every ward.</p><div class="pho-table-scroll" tabindex="0" aria-label="'+key+' comparison"><table class="pho-table"><thead><tr><th scope="col">'+key+'</th><th scope="col">Reporting</th><th scope="col">Completed</th><th scope="col">Follow-ups</th></tr></thead><tbody>'+
      results.map(g=>'<tr><th scope="row">'+(g.region||g.town||g.ward?'<button type="button" class="pho-link" data-scope="'+(g.region?'region':g.town?'town':'ward')+'" data-value="'+esc(g.region||g.town||g.ward)+'">'+esc(g.name)+'</button>':esc(g.name))+'</th><td>'+g.m.reported+' / '+g.m.people+'</td><td>'+count(g.m.completed)+'</td><td>'+count(g.m.followup)+'</td></tr>').join('')+'</tbody></table></div></section>';
  }
  function render(){
    const m=metrics(selectedPeople()), towns=[...new Set(groupRows().map(r=>r.town))].sort(), ws=[...new Set(municipalityRows().flatMap(r=>r.wards))].sort((a,b)=>a-b);
    const metricsHtml=[['Reporting participation',rate(m)+'%',m.reported+' of '+m.people+' sample councillors'],['Completed activities',count(m.completed),'Selected reporting period'],['Planned activities',count(m.planned),'Current week plans'],['External reports',count(m.confirmed),'Councillor-confirmed sample']].map(([name,value,hint])=>'<div class="pho-metric"><span>'+name+'</span><strong>'+value+'</strong><small>'+hint+'</small></div>').join('');
    root.innerHTML='<header class="pho-heading"><div><p class="pho-kicker">Eastern Cape · Provincial Head Office</p><h1>Provincial operations</h1><p>Reporting, service delivery and equipment oversight</p></div><button class="btn outline" type="button" data-scope="reset">Reset filters</button></header>'+
      '<div class="pho-notice"><strong>Demonstration only.</strong> Operational figures are synthetic. Geography is a provisional research allocation of 18 constituencies, 33 municipalities and 4,979 voting districts; not approved by PHO.</div>'+
      '<div class="pho-filters"><label>Constituency<select id="pho-region">'+opt('','All 18 constituencies')+geography.map(([name],i)=>opt(String(i+1),name)).join('')+'</select></label>'+
      '<label>Municipality<select id="pho-town">'+opt('','All municipalities')+towns.map(n=>opt(n,n)).join('')+'</select></label>'+
      '<label>Ward<select id="pho-ward" '+(!state.town?'disabled':'')+'>'+opt('','All wards')+(state.town?ws.map(n=>opt(n,'Ward '+n)).join(''):'')+'</select></label>'+
      '<label>Reporting period<select id="pho-period">'+opt('4','Last 4 weeks')+opt('12','Last 12 weeks')+'</select></label></div>'+
      '<div class="pho-metrics">'+metricsHtml+'</div><div class="pho-chart-grid"><section class="pho-section"><h2>Completed activity trend</h2><p class="pho-muted">Weekly totals · '+count(m.completed)+' in selected period</p>'+trend(m)+'</section>'+
      '<section class="pho-section"><h2>Activity breakdown</h2><p class="pho-muted">Completed activities</p><div class="pho-breakdown">'+categories.map(k=>{const n=m.activities.filter(a=>a.kind===k).length;return '<div><span>'+k+'</span><strong>'+count(n)+'</strong><small>'+(m.completed?Math.round(n/m.completed*100):0)+'%</small></div>'}).join('')+'</div></section></div>'+
      '<section class="pho-section pho-followups"><h2>Operational follow-ups</h2><div><p><strong>'+count(m.drafts)+'</strong> issues awaiting external reporting</p><p><strong>'+count(m.followup)+'</strong> reported issues awaiting follow-up</p><p><strong>'+count(m.equipment)+'</strong> equipment items <small>(current snapshot)</small></p></div></section>'+comparison();
    document.getElementById('pho-region').value=state.region;document.getElementById('pho-town').value=state.town;document.getElementById('pho-ward').value=state.ward;document.getElementById('pho-period').value=String(state.weeks);
  }
  function change(key,value){
    if(key==='region'){state.region=value;state.town='';state.ward='';}
    if(key==='town'){state.town=value;state.ward='';}
    if(key==='ward')state.ward=value;
    if(key==='period')state.weeks=Number(value)===12?12:4;
    if(key==='reset')Object.assign(state,{region:'',town:'',ward:'',weeks:4});
    render();
  }
  root.addEventListener('change',e=>{
    const key={'pho-region':'region','pho-town':'town','pho-ward':'ward','pho-period':'period'}[e.target.id];
    if(!key)return;
    change(key,e.target.value);document.getElementById(e.target.id)?.focus();
  });
  root.addEventListener('click',e=>{const target=e.target.closest('[data-scope]');if(!target)return;change(target.dataset.scope,target.dataset.value||'');document.getElementById('pho-'+(target.dataset.scope==='reset'?'region':target.dataset.scope))?.focus();});
  button.onclick=()=>{show('screenProvincialDemo');render();};
  document.getElementById('backProvincialDemo').onclick=()=>show('screenWho');
})();
