(() => {
  const button = document.getElementById('openProvincialDemo');
  if (!button || window.WARD_TRACKER_CONFIG?.environment !== 'local-synthetic') return;
  button.hidden = false;
  const root = document.getElementById('provincialDemoContent');
  // Explicit fictional operational assignments; no customer or voter records.
  const rows = Array.from({length:33},(_,i)=>{
    const constituency = i%18+1;
    const people = Array.from({length: 7+i%7},(_,j)=>({
      submitted:(i+j)%5!==0,
      activities:Array.from({length:(i+j)%5===0?0:1+(i+j)%4},(_,k)=>({week:(i+j+k)%4, planned:k===3})),
      equipment:1+(i+j)%5,
      issue:(i+j)%4===0?{confirmed:(i+j)%8===0,followup:(i+j)%3===0}:null,
    }));
    return {constituency,town:i+1,people};
  });
  let region='',municipality='';
  function render(){
    const selected=rows.filter(row=>(!region||String(row.constituency)===region)&&(!municipality||String(row.town)===municipality));
    const people=selected.flatMap(r=>r.people), activities=people.flatMap(p=>p.activities), issues=people.map(p=>p.issue).filter(Boolean);
    const counts=[0,1,2,3].map(week=>activities.filter(a=>a.week===week).length);
    const max=Math.max(1,...counts);
    root.innerHTML='<h1>Provincial Head Office</h1><p>Eastern Cape · Synthetic operations demonstration</p>'+
      '<p>Constituency and municipality assignments are fictional demonstration groupings.</p>'+
      '<div class="op-filters"><label>Constituency<select id="pho-region"><option value="">All 18 demo constituencies</option>'+
      Array.from({length:18},(_,i)=>'<option value="'+(i+1)+'">Demo constituency '+(i+1)+'</option>').join('')+
      '</select></label><label>Municipality<select id="pho-town"><option value="">All municipalities in selection</option>'+
      rows.filter(r=>!region||String(r.constituency)===region).map(r=>'<option value="'+r.town+'">Demo municipality '+r.town+'</option>').join('')+
      '</select></label></div><div class="sd-kpis">'+[
      ['Councillors reporting',people.filter(p=>p.submitted).length+' / '+people.length],
      ['Completed activities',activities.filter(a=>!a.planned).length],['Planned activities',activities.filter(a=>a.planned).length],
      ['Externally reported issues',issues.filter(i=>i.confirmed).length],['Service follow-ups',issues.filter(i=>i.confirmed&&i.followup).length],
      ['Equipment registered',people.reduce((acc,p)=>acc+p.equipment,0)]
      ].map(([label,value])=>'<div class="sd-panel"><span>'+label+'</span><strong>'+value+'</strong></div>').join('')+
      '</div><section class="sd-panel"><h2>Activity records by reporting week</h2><table class="pho-trend"><thead><tr><th>Reporting week</th><th>Activity records</th></tr></thead><tbody>'+
      counts.map((n,i)=>'<tr><th scope="row">Week '+(i+1)+'</th><td><meter min="0" max="'+max+'" value="'+n+'" aria-label="Week '+(i+1)+': '+n+' activities"></meter> '+n+'</td></tr>').join('')+'</tbody></table></section>';
    document.getElementById('pho-region').value=region;document.getElementById('pho-town').value=municipality;
  }
  root.addEventListener('change',e=>{
    const constituency=e.target.id==='pho-region';
    if(constituency){region=e.target.value;municipality='';}else municipality=e.target.value;
    render();document.getElementById(constituency?'pho-region':'pho-town').focus();
  });
  button.onclick=()=>{show('screenProvincialDemo');render();};
  document.getElementById('backProvincialDemo').onclick=()=>show('screenWho');
})();
