
const assert=require('node:assert/strict');
const {geography,rows,aggregate}=require('./provincial-demo.js');
const sum=(arr)=>arr.reduce((a,b)=>a+b,0);
assert.equal(geography.length,18);
assert.equal(new Set(rows.map(r=>r.town)).size,33);
assert.equal(sum(rows.map(r=>r.vds)),4979);
assert.equal(rows.filter(r=>r.town==='Nelson Mandela Bay').length,4);
assert.equal(aggregate(rows.filter(r=>r.name==='Ntsikana')).vds,246);
for(const weeks of [4,8]) {
 const total=aggregate(rows,weeks);
 assert.equal(sum(total.types),total.completed);
 assert.equal(sum(total.trend.map(sum)),total.completed);
 assert.equal(sum(geography.map((_,i)=>aggregate(rows.filter(r=>r.constituency===String(i+1)),weeks).completed)),total.completed);
 assert.ok(total.reporting>0&&total.reporting<total.people);
 assert.ok(new Set(geography.map(([name])=>aggregate(rows.filter(r=>r.name===name),weeks).rate)).size>3);
 assert.ok(total.followups<=total.reported);
 assert.equal(aggregate([],weeks).rate,0);
}
assert.equal(aggregate(rows,4).equipment,aggregate(rows,8).equipment);
console.log('Provincial mapping and synthetic aggregate reconciliation passed');
