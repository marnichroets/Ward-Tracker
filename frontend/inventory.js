window.createInventory = function ({json, draw, action, escape, notify, login, stamp, raw}) {
  const opts=(items,value)=>items.map(i=>`<option ${i===value?'selected':''}>${escape(i)}</option>`).join('');
  async function open(ctx) {
    ctx.issuePane='inventory';
    if(!ctx.token) return login(ctx);
    ctx.inventory=await json(ctx,'/inventory');
    const {holders,summary,categories}=ctx.inventory;
    if(ctx.leader || ctx.coordinator){
      draw(ctx,'Constituency inventory',ctx.coordinator?'Record equipment centrally.':'Read-only equipment register.',
      `<section class="sd-panel"><h2>Equipment recorded</h2><p>${summary.total} items · ${summary.damaged} damaged or unusable · ${holders.filter(h=>h.confirmed_at).length} submitted inventories</p><ul>${Object.entries(summary.categories).map(([k,v])=>`<li>${escape(k)} · ${v}</li>`).join('')}</ul></section>
      <section class="sd-panel"><h2>Equipment holders</h2>${holders.map(h=>`<details><summary>${escape(window.councillorDisplayName ? window.councillorDisplayName(h.name) : h.name)} · ${h.confirmed_at?'Confirmed':h.history.length||h.items.length?'Recorded':'No inventory recorded'}</summary>
      <ul>${h.items.map(i=>`<li>${i.quantity} ${escape(i.category)} · ${escape(i.condition)} ${escape(i.description)}</li>`).join('')}</ul>
      ${h.request_2027?`<p>2027 request · ${escape(h.request_2027)}</p>`:''}${ctx.coordinator?action('inventory-edit','Edit equipment','outline',`data-value="${escape(h.id)}"`):''}</details>`).join('')}</section>
      ${ctx.coordinator?`<section class="sd-panel"><h2>Allocation or transfer</h2><form data-form="inventory-transfer">
      <label>From<select name="source"><option value="">New allocation</option>${holders.map(h=>`<option value="${escape(h.id)}">${escape(h.name)}</option>`).join('')}</select></label>
      <label>To<select required name="destination"><option value="">Choose holder</option>${holders.map(h=>`<option value="${escape(h.id)}">${escape(h.name)}</option>`).join('')}</select></label>
      <label>Equipment<select name="category">${opts(categories)}</select></label><label>Quantity<input name="quantity" type="number" min="1" max="10000" required></label>
      <details><summary>Equipment details</summary>${details({condition:'unverified'})}</details><button class="btn primary">Save allocation or transfer</button></form>
      <form data-form="inventory-holder"><label>Former councillor or staff holder<input name="name" required maxlength="120"></label><button class="btn outline">Add holder</button></form></section>`:''}`,
      action('inventory-export','Download Excel')+action('inventory-pdf','Download PDF'));
      return;
    }
  }
  function editHolder(ctx,id){
    if(!ctx.coordinator) return;
    const holder=ctx.inventory.holders.find(h=>h.id===id);
    if(!holder) throw Error('Equipment holder not found.');
    const categories=ctx.inventory.categories;
    draw(ctx,'Edit equipment',escape(holder.name),
      `<section class="sd-panel"><form data-form="inventory-save" data-holder="${escape(id)}">${categories.map(category=>{
        const matches=holder.items.filter(i=>i.category===category);
        return (matches.length?matches:[{category,quantity:0,condition:'unverified'}]).map(i=>`<fieldset class="inventory-row" data-category="${escape(category)}"><legend>${escape(category)}</legend><div class="sd-actions">${action('inventory-minus','−','outline',`aria-label="Decrease ${escape(category)}"`)}<input name="quantity" type="number" min="0" max="10000" value="${i.quantity}" aria-label="${escape(category)} quantity">${action('inventory-plus','+','outline',`aria-label="Increase ${escape(category)}"`)}</div><details><summary>Equipment details</summary>${details(i)}</details></fieldset>`).join('');
      }).join('')}<label>Additional equipment requested for 2027<textarea name="request" maxlength="500">${escape(holder.request_2027)}</textarea></label><button class="btn primary">Save inventory</button></form>
      <details><summary>Confirmation history</summary><ul>${holder.history.slice().reverse().map(h=>`<li>${escape(stamp(h.at))} · ${escape(h.action)}</li>`).join('')}</ul></details></section>`,action('inventory','Back to register','link'));
  }
  function details(i){
    return `<label>Condition<select name="condition">${opts(['unverified','usable','damaged','unusable'],i.condition)}</select></label>${['description','branding','accessories'].map(k=>`<label>${k}<input type="text" name="${k}" maxlength="${k==='branding'?80:160}" value="${escape(i[k] || '')}"></label>`).join('')}`;
  }
  function item(scope,category){
    const read=k=>scope.querySelector(`[name="${k}"]`).value;
    return {category,quantity:Number(read('quantity')),condition:read('condition'),description:read('description'),branding:read('branding'),accessories:read('accessories')};
  }
  function adjustQuantity(button) {
    const input = button.closest('fieldset').querySelector('[name="quantity"]');
    input.value = Math.max(0, Math.min(10000, Number(input.value) + (button.dataset.sd === 'inventory-plus' ? 1 : -1)));
  }
  return {open, adjustQuantity, async click(ctx,b){
    const tag=b.dataset.sd;
    if(tag==='inventory')return open(ctx);
    if(tag==='inventory-edit')return editHolder(ctx,b.dataset.value);
    if(tag==='inventory-export'||tag==='inventory-pdf'){
      const filename=tag==='inventory-pdf'?'inventory.pdf':'inventory.xlsx';
      const res=await raw(ctx,'/'+filename);
      const link=document.createElement('a');link.href=URL.createObjectURL(await res.blob());link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);return;
    }
    if(tag==='inventory-request'){
      await json(ctx,`/inventory/holders/${encodeURIComponent(b.dataset.value)}/request`,'POST',{version:ctx.inventory.version});await open(ctx);return notify(ctx,'Confirmation requested.');
    }
  },async submit(ctx,form){
    const version=ctx.inventory.version;
    if(form.dataset.form==='inventory-save'){
      await json(ctx,`/inventory/holders/${encodeURIComponent(form.dataset.holder)}`,'PUT',{version,items:[...form.querySelectorAll('fieldset')].map(f=>item(f,f.dataset.category)),request_2027:form.elements.request.value});
    }else if(form.dataset.form==='inventory-holder'){
      await json(ctx,'/inventory/holders','POST',{version,name:form.elements.name.value});
    }else{
      await json(ctx,'/inventory/transfer','POST',{version,source:form.elements.source.value,destination:form.elements.destination.value,item:item(form,form.elements.category.value)});
    }
    await open(ctx);notify(ctx,'Inventory saved.');
  }};
};
