window.createInventory = function ({json, draw, action, escape, notify, login, stamp, raw}) {
  const opts=(items,value)=>items.map(i=>`<option ${i===value?'selected':''}>${escape(i)}</option>`).join('');
  async function open(ctx) {
    ctx.issuePane='inventory';
    if(!ctx.token) return login(ctx);
    ctx.inventory=await json(ctx,'/inventory');
    const {holders,summary,categories}=ctx.inventory;
    if(ctx.leader){
      draw(ctx,'Constituency inventory','Equipment, condition and confirmation by holder.',
      `<section class="sd-panel"><h2>Equipment available</h2><p>${summary.total} items · ${summary.damaged} damaged or unusable · ${summary.unconfirmed} awaiting confirmation</p><ul>${Object.entries(summary.categories).map(([k,v])=>`<li>${escape(k)} · ${v}</li>`).join('')}</ul></section>
      <section class="sd-panel"><h2>Equipment holders</h2>${holders.map(h=>`<details><summary>${escape(h.name)} · ${h.confirmed_at?'Confirmed':'Unconfirmed'}</summary>
      <ul>${h.items.map(i=>`<li>${i.quantity} ${escape(i.category)} · ${escape(i.condition)} ${escape(i.description)}</li>`).join('')}</ul>
      ${h.request_2027?`<p>2027 request · ${escape(h.request_2027)}</p>`:''}${action('inventory-request','Request confirmation','link',`data-value="${escape(h.id)}"`)}</details>`).join('')}</section>
      <section class="sd-panel"><h2>Allocation or transfer</h2><form data-form="inventory-transfer">
      <label>From<select name="source"><option value="">New allocation</option>${holders.map(h=>`<option value="${escape(h.id)}">${escape(h.name)}</option>`).join('')}</select></label>
      <label>To<select required name="destination"><option value="">Choose holder</option>${holders.map(h=>`<option value="${escape(h.id)}">${escape(h.name)}</option>`).join('')}</select></label>
      <label>Equipment<select name="category">${opts(categories)}</select></label><label>Quantity<input name="quantity" type="number" min="1" max="10000" required></label>
      <details><summary>Equipment details</summary>${details({condition:'usable'})}</details><button class="btn primary">Save allocation or transfer</button></form>
      <form data-form="inventory-holder"><label>Former councillor or staff holder<input name="name" required maxlength="120"></label><button class="btn outline">Add holder</button></form></section>`,
      action('issues','Service overview')+action('inventory-export','Download Excel')+action('inventory-export-pdf','Download PDF'));
      return;
    }
    const holder=holders[0];
    draw(ctx,'My Inventory',holder.confirmed_at?`Confirmed ${escape(stamp(holder.confirmed_at))}`:'Awaiting your confirmation',
      `<section class="sd-panel"><form data-form="inventory-save">${categories.map(category=>{
        const matches=holder.items.filter(i=>i.category===category);
        return (matches.length?matches:[{category,quantity:0,condition:'usable'}]).map(i=>`<fieldset class="inventory-row" data-category="${escape(category)}"><legend>${escape(category)}</legend><div class="sd-actions">${action('inventory-minus','−','outline',`aria-label="Decrease ${escape(category)}"`)}<input name="quantity" type="number" min="0" max="10000" value="${i.quantity}" aria-label="${escape(category)} quantity">${action('inventory-plus','+','outline',`aria-label="Increase ${escape(category)}"`)}</div><details><summary>Equipment details</summary>${details(i)}</details></fieldset>`).join('');
      }).join('')}<label>Additional equipment requested for 2027<textarea name="request" maxlength="500">${escape(holder.request_2027)}</textarea></label><button class="btn primary">Save and confirm inventory</button></form>
      <details><summary>Confirmation history</summary><ul>${holder.history.slice().reverse().map(h=>`<li>${escape(stamp(h.at))} · ${escape(h.action)}</li>`).join('')}</ul></details></section>`,action('issue-home','Reporting Assistant','link'));
  }
  function details(i){
    return `<label>Condition<select name="condition">${opts(['usable','damaged','unusable'],i.condition)}</select></label>${['description','branding','accessories'].map(k=>`<label>${k}<input type="text" name="${k}" maxlength="${k==='branding'?80:160}" value="${escape(i[k])}"></label>`).join('')}`;
  }
  function item(scope,category){
    const read=k=>scope.querySelector(`[name="${k}"]`).value;
    return {category,quantity:Number(read('quantity')),condition:read('condition'),description:read('description'),branding:read('branding'),accessories:read('accessories')};
  }
  return {open,async click(ctx,b){
    const tag=b.dataset.sd;
    if(tag==='inventory')return open(ctx);
    if(tag==='inventory-export'||tag==='inventory-export-pdf'){
      const name=tag==='inventory-export-pdf'?'inventory.pdf':'inventory.xlsx';
      const res=await raw(ctx,'/'+name);
      const link=document.createElement('a');link.href=URL.createObjectURL(await res.blob());link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);return;
    }
    if(tag==='inventory-request'){
      await json(ctx,`/inventory/holders/${encodeURIComponent(b.dataset.value)}/request`,'POST',{version:ctx.inventory.version});await open(ctx);return notify(ctx,'Confirmation requested.');
    }
    const input=b.closest('fieldset').querySelector('[name="quantity"]');
    input.value=Math.max(0,Math.min(10000,Number(input.value)+(tag==='inventory-plus'?1:-1)));
  },async submit(ctx,form){
    const version=ctx.inventory.version;
    if(form.dataset.form==='inventory-save'){
      await json(ctx,'/inventory/mine','PUT',{version,items:[...form.querySelectorAll('fieldset')].map(f=>item(f,f.dataset.category)),request_2027:form.elements.request.value});
    }else if(form.dataset.form==='inventory-holder'){
      await json(ctx,'/inventory/holders','POST',{version,name:form.elements.name.value});
    }else{
      await json(ctx,'/inventory/transfer','POST',{version,source:form.elements.source.value,destination:form.elements.destination.value,item:item(form,form.elements.category.value)});
    }
    await open(ctx);notify(ctx,'Inventory saved.');
  }};
};
