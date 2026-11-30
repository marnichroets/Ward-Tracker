const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const window = {};
new Function('window',fs.readFileSync(path.join(__dirname,'service-issues.js'),'utf8'))(window);
const {matchingIssues} = window.createServiceIssues({});
const rows = [
 {id:1,area:'Village A',municipality:'Amahlathi',service:'water',owner_name:'Person A',reported_at:'2026-11-23T12:00:00Z',followup_at:'2026-11-29T12:00:00Z'},
 {id:2,area:'Town B',municipality:'Raymond Mhlaba',service:'electricity',owner_name:'Person B'},
 {id:3,area:'Village C',municipality:'Amahlathi',service:'water',reported_at:'2026-11-22T12:00:00Z',resolved_at:'2026-11-24T12:00:00Z',followup_at:'2026-11-25T12:00:00Z'},
 {id:4,area:'Village D',municipality:'Amahlathi',service:'water',reported_at:'2026-11-23T12:00:00Z',followup_at:'2026-12-03T12:00:00Z'},
];
const ids = (key,q) => matchingIssues(rows,key,q,new Date('2026-11-30T10:00:00Z')).map(r=>r.id);
assert.deepEqual(ids('due'),[1]);
assert.deepEqual(ids('drafts'),[2]);
assert.deepEqual(ids('reported',{municipality:'Amahlathi',search:'village a'}),[1]);
assert.deepEqual(ids(null,{service:'electricity',owner:'Person B'}),[2]);
assert.deepEqual(ids('resolved'),[3]);
console.log('Service issue filters and follow-up eligibility passed');

assert.deepEqual(ids('outstanding'),[1,4]);
assert.equal(window.createServiceIssues({}).followupDue({supply:'eskom', reported_at:'2026-11-26T10:00:00Z'},new Date('2026-11-29T10:00:00Z')),true);
assert.equal(window.createServiceIssues({}).followupDue({supply:'eskom', reported_at:'2026-11-26T10:00:00Z'},new Date('2026-11-29T09:59:59Z')),false);
assert.equal(window.createServiceIssues({}).followupDue({supply:'eskom', reported_at:'2026-11-26T10:00:00Z',resolved_at:'2026-11-27T00:00:00Z'},new Date('2026-11-29T10:00:00Z')),false);
