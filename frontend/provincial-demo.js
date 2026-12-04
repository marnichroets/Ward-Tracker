'use strict';
// Geographic counts only: Eastern_Cape_DA_2026_Constituency_Mapping_RESEARCH.xlsx,
// "VD Allocation - 4979" (4,979 unique VD codes). Not an approved PHO allocation.
// All operational records below are fabricated, not imported from any real constituency.
(() => {
  const geography = [
  [
    "Alfred Nzo",
    [
      [
        "Elundini",
        17,
        166
      ],
      [
        "Matatiele",
        26,
        185
      ],
      [
        "Ntabankulu",
        19,
        146
      ],
      [
        "Umzimvubu",
        28,
        229
      ],
      [
        "Winnie Madikizela-Mandela",
        32,
        274
      ]
    ]
  ],
  [
    "Buffalo City",
    [
      [
        "Buffalo City",
        50,
        380
      ]
    ]
  ],
  [
    "Dr. Beyers Naude",
    [
      [
        "Dr Beyers Naude",
        12,
        43
      ]
    ]
  ],
  [
    "EC Midlands",
    [
      [
        "Inxuba Yethemba",
        9,
        34
      ]
    ]
  ],
  [
    "Enoch Mgijima",
    [
      [
        "Enoch Mgijima",
        34,
        168
      ]
    ]
  ],
  [
    "Frontier",
    [
      [
        "Makana",
        13,
        42
      ],
      [
        "Ndlambe",
        10,
        34
      ],
      [
        "Ngqushwa",
        11,
        89
      ]
    ]
  ],
  [
    "Kou-Kamma",
    [
      [
        "Kou-Kamma",
        6,
        27
      ]
    ]
  ],
  [
    "Kouga",
    [
      [
        "Kouga",
        15,
        50
      ]
    ]
  ],
  [
    "New Horizon",
    [
      [
        "Senqu",
        17,
        101
      ],
      [
        "Walter Sisulu",
        11,
        39
      ]
    ]
  ],
  [
    "Ngqura",
    [
      [
        "Nelson Mandela Bay",
        21,
        99
      ]
    ]
  ],
  [
    "NMB Southwest",
    [
      [
        "Nelson Mandela Bay",
        14,
        58
      ]
    ]
  ],
  [
    "North East Cape",
    [
      [
        "Dr AB Xuma",
        19,
        147
      ],
      [
        "Emalahleni",
        17,
        161
      ],
      [
        "Intsika Yethu",
        20,
        179
      ],
      [
        "Sakhisizwe",
        9,
        62
      ]
    ]
  ],
  [
    "Ntsikana",
    [
      [
        "Amahlathi",
        14,
        92
      ],
      [
        "Raymond Mhlaba",
        21,
        154
      ]
    ]
  ],
  [
    "OR Tambo",
    [
      [
        "Ingquza Hill",
        32,
        247
      ],
      [
        "King Sabata Dalindyebo",
        37,
        363
      ],
      [
        "Kumkani Mhlontlo",
        26,
        204
      ],
      [
        "Nyandeni",
        32,
        228
      ],
      [
        "Port St Johns",
        21,
        151
      ]
    ]
  ],
  [
    "PE Northern Areas",
    [
      [
        "Nelson Mandela Bay",
        12,
        51
      ]
    ]
  ],
  [
    "Phesheya Kwenciba",
    [
      [
        "Great Kei",
        7,
        43
      ],
      [
        "Mbhashe",
        32,
        328
      ],
      [
        "Mnquma",
        32,
        279
      ]
    ]
  ],
  [
    "Winterhoek",
    [
      [
        "Nelson Mandela Bay",
        13,
        60
      ]
    ]
  ],
  [
    "Zuurberg",
    [
      [
        "Blue Crane Route",
        6,
        29
      ],
      [
        "Sundays River Valley",
        8,
        37
      ]
    ]
  ]
];
  const types = ['Meetings','Canvassing','Presence','Oversight'];
  const colors = ['#245987','#668eaa','#c3a06c'];
  const fmt = n => Number(n).toLocaleString('en-ZA');
  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const seed = (n) => { let v = Math.imul(n + 1, 2654435761); v ^= v >>> 16; return (v >>> 0); };
  const rows = geography.flatMap(([name, towns],i) => towns.map(([town,wards,vds],j) => {
    const people = Array.from({length: 4 + seed(i*41+j*3)%11},(_,p) => {
      const id = i*1000+j*100+p;
      const activities = Array.from({length:8},(_,week) => {
        // Deliberately simulate differing reporting participation, including
        // people who reported earlier but not in the current four-week window.
        const participation = 65 + seed(i*83+j*17)%29;
        const active = seed(id*53+211)%100 < participation || (week<4 && seed(id*71+19)%3===0);
        const n = active ? seed(id*17+week*11)%5 : 0;
        return Array.from({length:n},(_,k)=>({week,type:seed(id*23+week*7+k*3)%4,
          planned:week===7 && (seed(id*13+k)%4===0)}));
      }).flat();
      const issues = Array.from({length:seed(id*19)%3},(_,k)=>({
        week:seed(id*3+k*9)%8, confirmed:seed(id*29+k)%5!==0, followup:seed(id*31+k)%4===0, resolved:seed(id*37+k)%3===0
      }));
      return {id, activities, issues, equipment:seed(id*41)%9};
    });
    return {constituency:String(i+1), name, town, townId:String(i+1)+'-'+String(j+1), wards,vds,people};
  }));
  function aggregate(selection,weeks=4){
    const people=selection.flatMap(r=>r.people), start=8-weeks;
    const activities=people.flatMap(p=>p.activities.filter(a=>a.week>=start));
    const completed=activities.filter(a=>!a.planned);
    const reporting=people.filter(p=>p.activities.some(a=>a.week>=start&&!a.planned)).length;
    const issues=people.flatMap(p=>p.issues.filter(a=>a.week>=start&&a.confirmed));
    return {people:people.length,reporting,rate:people.length?Math.round(reporting*100/people.length):0,
      completed:completed.length,planned:activities.length-completed.length,
      types:types.map((_,i)=>completed.filter(a=>a.type===i).length),
      trend:Array.from({length:weeks},(_,i)=>types.map((_,t)=>completed.filter(a=>a.week===start+i&&a.type===t).length)),
      reported:issues.length,followups:issues.filter(i=>i.followup&&!i.resolved).length,
      equipment:people.reduce((sum,p)=>sum+p.equipment,0),
      vds:selection.reduce((sum,r)=>sum+r.vds,0),towns:new Set(selection.map(r=>r.town)).size};
  }
  // Public PHO demonstration reuses this exact synthetic geography and its
  // deterministic records; neither route connects to real constituency data.
  if (typeof window !== 'undefined') window.WardTrackerProvinceData = {geography, rows, aggregate};
  // Export pure data helpers for node regression tests; no browser dependency.
  if(typeof module!=='undefined'&&module.exports){module.exports={geography,rows,aggregate};return;}
  const button=document.getElementById('openProvincialDemo');
  if(!button||window.WARD_TRACKER_CONFIG?.environment!=='local-synthetic')return;
  button.hidden=false;
  const root=document.getElementById('provincialDemoContent');
  let region='',municipality='',weeks=4;
  const sum=a=>a.reduce((x,y)=>x+y,0);
  const weekLabel=i=>'W'+(9-weeks+i);
  function trendChart(data, compact=false){
    const w=compact?340:640,h=compact?228:260,l=compact?39:46,r=12,t=22,b=34,ph=h-t-b,pw=w-l-r;
    const max=Math.max(1,...data.map(sum));
    const step=Math.max(1,Math.ceil(max/4/Math.pow(10,Math.floor(Math.log10(max/4||1))))*Math.pow(10,Math.floor(Math.log10(max/4||1))));
    const axis=Math.max(4,step*4), y=n=>t+ph-ph*n/axis,slot=pw/data.length,bw=Math.min(45,slot*.57);
    let svg='<svg class="pho-chart '+(compact?'pho-chart-small':'pho-chart-wide')+'" viewBox="0 0 '+w+' '+h+'" role="img" aria-label="Completed activities by reporting week; '+esc(data.map((v,i)=>weekLabel(i)+': '+sum(v)).join(', '))+'">';
    for(let i=0;i<=4;i++){const v=axis*i/4,yy=y(v);svg+='<line x1="'+l+'" y1="'+yy+'" x2="'+(w-r)+'" y2="'+yy+'" stroke="#e1e7ed"/><text x="'+(l-8)+'" y="'+(yy+4)+'" text-anchor="end" class="pho-axis">'+fmt(v)+'</text>';}
    data.forEach((series,i)=>{
      let base=0;const x=l+slot*(i+.5);
      series.forEach((n,j)=>{if(n){svg+='<rect x="'+(x-bw/2)+'" y="'+y(base+n)+'" width="'+bw+'" height="'+(ph*n/axis)+'" fill="'+colors[j]+'"><title>'+weekLabel(i)+' · '+types[j]+': '+n+'</title></rect>';}base+=n;});
      svg+='<text x="'+x+'" y="'+(h-10)+'" text-anchor="middle" class="pho-axis">'+weekLabel(i)+'</text><text x="'+x+'" y="'+(y(base)-6)+'" text-anchor="middle" class="pho-value">'+fmt(base)+'</text>';
    });
    return svg+'</svg>';
  }
  function card(label,value,detail){return '<div class="pho-metric"><span>'+label+'</span><strong>'+value+'</strong><small>'+detail+'</small></div>';}
  function render(){
    const selected=rows.filter(r=>(!region||r.constituency===region)&&(!municipality||r.town===municipality));
    const a=aggregate(selected,weeks);
    const groups=region ? selected.map(r=>({label:r.town,id:r.town,metric:aggregate([r],weeks)})) :
      geography.map(([label],i)=>({label,id:String(i+1),metric:aggregate(selected.filter(r=>r.constituency===String(i+1)),weeks)})).filter(g=>g.metric.people);
    const options=[...new Set(rows.filter(r=>!region||r.constituency===region).map(r=>r.town))].sort();
    root.innerHTML='<header class="pho-header"><div class="pho-brand"><img src="da-logo.png" alt="Democratic Alliance logo"><span>Ward Tracker / Eastern Cape</span></div><div class="pho-eyebrow">Provincial Head Office</div><h1>Provincial operations</h1><p>Reporting, activities and operational follow-up in one view.</p></header>'+
      '<p class="pho-demo-notice"><strong>Demonstration only.</strong> All operational figures are synthetic. Geographic allocation is researched, not PHO-approved.</p>'+
      '<div class="pho-filters"><label for="pho-region">Constituency<select id="pho-region"><option value="">All 18 constituencies</option>'+
      geography.map(([name],i)=>'<option value="'+(i+1)+'">'+esc(name)+'</option>').join('')+'</select></label>'+
      '<label for="pho-town">Municipality<select id="pho-town"><option value="">All municipalities</option>'+options.map(t=>'<option value="'+esc(t)+'">'+esc(t)+'</option>').join('')+'</select></label>'+
      '<label for="pho-period">Reporting period<select id="pho-period"><option value="4">Last 4 demo weeks</option><option value="8">Last 8 demo weeks</option></select></label></div>'+
      '<div class="pho-scope"><strong>'+esc(region?geography[Number(region)-1][0]:'Eastern Cape')+(municipality?' / '+esc(municipality):'')+'</strong><span>'+a.towns+' municipalities · '+fmt(a.vds)+' mapped voting districts</span></div>'+
      '<div class="pho-metrics">'+card('Reporting participation',a.rate+'%',a.reporting+' of '+a.people+' demo councillors')+
      card('Completed activities',fmt(a.completed),'Selected reporting period')+
      card('Awaiting activity reports',fmt(a.people-a.reporting),'No completed activity in period')+
      card('Planned activities',fmt(a.planned),'Recorded as planned')+'</div>'+
      '<div class="pho-analysis"><section class="pho-panel"><header><div><h2>Activity trend</h2><p>Completed activities by category · simulated weeks</p></div><strong>'+fmt(a.completed)+'</strong></header>'+
      '<div class="pho-legend">'+types.map((t,i)=>'<span><i style="background:'+colors[i]+'"></i>'+t+'</span>').join('')+'</div>'+trendChart(a.trend)+trendChart(a.trend,true)+
      '<details class="pho-data"><summary>View chart data</summary><table><thead><tr><th>Week</th>'+types.map(t=>'<th>'+t+'</th>').join('')+'<th>Total</th></tr></thead><tbody>'+a.trend.map((v,i)=>'<tr><th>'+weekLabel(i)+'</th>'+v.map(n=>'<td>'+n+'</td>').join('')+'<td>'+sum(v)+'</td></tr>').join('')+'</tbody></table></details></section>'+
      '<section class="pho-panel"><header><div><h2>Activity mix</h2><p>Composition of completed activities</p></div></header><div class="pho-segments" role="img" aria-label="'+esc(types.map((t,i)=>t+': '+a.types[i]).join(', '))+'">'+a.types.map((n,i)=>'<span style="width:'+(a.completed?n*100/a.completed:0)+'%;background:'+colors[i]+'"></span>').join('')+'</div>'+
      '<div class="pho-mix">'+types.map((t,i)=>'<div><span><i style="background:'+colors[i]+'"></i>'+t+'</span><strong>'+fmt(a.types[i])+'</strong><small>'+(a.completed?Math.round(a.types[i]*100/a.completed):0)+'%</small></div>').join('')+'</div>'+
      '<div class="pho-quiet"><h3>Operational oversight</h3><div><span>Externally reported issues</span><b>'+fmt(a.reported)+'</b></div><div><span>Unresolved follow-ups</span><b>'+fmt(a.followups)+'</b></div><div><span>Equipment on record</span><b>'+fmt(a.equipment)+'</b></div><small>Equipment is a current demo snapshot, not a period total.</small></div></section></div>'+
      '<section class="pho-panel pho-coverage"><header><div><h2>'+(region?'Municipality':'Constituency')+' reporting participation</h2><p>Select a constituency or municipality to view its details</p></div></header>'+
      '<div class="pho-coverage-head"><span>'+ (region?'Municipality':'Constituency')+'</span><span>Reporting participation</span><span>Completed</span></div>'+
      groups.sort((a,b)=>a.label.localeCompare(b.label)).map(g=>'<button class="pho-coverage-row" data-pho-'+(region?'town':'region')+'="'+esc(g.id)+'"><span>'+esc(g.label)+'</span><span class="pho-coverage-stat"><span class="pho-track"><i style="width:'+g.metric.rate+'%"></i></span><b>'+g.metric.rate+'%</b><small>'+g.metric.reporting+'/'+g.metric.people+'</small></span><strong>'+fmt(g.metric.completed)+'</strong></button>').join('')+
      '</section><p class="pho-source">Geography source: Eastern Cape 2026 Constituency Mapping RESEARCH workbook, VD Allocation sheet. 18 constituency groups, 33 unique municipalities, 4,979 unique VDs. Nelson Mandela Bay is split across four groups. Original IEC audit and PHO approval outstanding. No election results, voter records or real performance are included.</p>';
    document.getElementById('pho-region').value=region;document.getElementById('pho-town').value=municipality;document.getElementById('pho-period').value=String(weeks);
  }
  root.addEventListener('change',e=>{
    const id=e.target.id;if(!['pho-region','pho-town','pho-period'].includes(id))return;
    if(id==='pho-region'){region=e.target.value;municipality='';}
    else if(id==='pho-town')municipality=e.target.value;
    else weeks=Number(e.target.value);
    render();document.getElementById(id).focus({preventScroll:true});
  });
  root.addEventListener('click',e=>{
    const row=e.target.closest('[data-pho-region],[data-pho-town]');if(!row)return;
    if(row.dataset.phoRegion){region=row.dataset.phoRegion;municipality='';}else municipality=row.dataset.phoTown;
    render();document.getElementById('pho-region').focus({preventScroll:true});
  });
  button.onclick=()=>{show('screenProvincialDemo');render();};
  document.getElementById('backProvincialDemo').onclick=()=>show('screenWho');
})();
