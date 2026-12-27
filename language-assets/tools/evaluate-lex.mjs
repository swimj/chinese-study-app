import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadDictionary, lookupLocal, withCatalogForms } from '../../src/reading/reader-dictionary.ts';
import { assetRoot, cacheRoot, journalRoot } from './paths.mjs';

const readCached = name => readFileSync(join(cacheRoot, name), 'utf8');
const readJournal = name => readFileSync(join(journalRoot, name), 'utf8');
const sha = data => createHash('sha256').update(data).digest('hex');
const tsv = data => data.trimEnd().split('\n').slice(1).map(line=>line.split('\t'));
const jsonl = data => data.trimEnd().split('\n').map(line=>JSON.parse(line));
const textOf = name => readJournal('design/segmentation-pilot/' + name);
const han = /^\p{Script=Han}$/u;
const texts = tsv(textOf('raw.tsv'));
const gold = tsv(textOf('segmented.txt'));
const projection = tsv(readCached('sources/headwords.tsv'));
const traditional = new Set(projection.map(r=>r[1]));
const simplified = new Set(projection.map(r=>r[2]));
const distinctive = (left,right) => new Set([...left].filter(char => !right.has(char)));
const tradChars = new Set([...traditional].flatMap(form=>[...form]));
const simpChars = new Set([...simplified].flatMap(form=>[...form]));
const tradOnly = distinctive(tradChars,simpChars), simpOnly = distinctive(simpChars,tradChars);
function script(form) {
  if (traditional.has(form) !== simplified.has(form)) return traditional.has(form) ? 'traditional' : 'simplified';
  if (traditional.has(form)) return 'shared';
  const trad = [...form].some(c=>tradOnly.has(c)), simp = [...form].some(c=>simpOnly.has(c));
  if (trad && simp) return 'mixed';
  if (trad || simp) return trad ? 'traditional' : 'simplified';
  return 'undetermined';
}
const taps = [];
assert.equal(texts.length,76);
assert.equal(gold.length,texts.length);
for (const [i,[source,record,...units]] of gold.entries()) {
  const text = units.join('');
  assert.deepEqual([source,record,text],texts[i]);
  let at = 0;
  for(const unit of units) {
    const start = at, end = at + unit.length;
    for(const char of unit) {
      if(han.test(char)) taps.push({source,record,start,end,gold:unit,script:script(unit),
        input:{kind:'tap',text,start:at,end:at+char.length}});
      at += char.length;
    }
    assert.equal(at,end);
  }
}
assert.equal(taps.length,3121);
const seed = JSON.parse(readJournal('lookup-experiment/sense-catalog.sample.json'));
const baseline = withCatalogForms(loadDictionary(join(journalRoot,'lookup-experiment/reader-dictionary.sample.u8')),
  seed.flatMap(w=>w.forms));
function answer(dictionary,tap) {
  const {occurrence,reason} = lookupLocal(dictionary,tap.input);
  if (!occurrence) return {kind:reason==='competing-boundaries' ? 'competing' : 'unknown'};
  const {start,end} = occurrence;
  const kind = start===tap.start && end===tap.end ? 'exact' :
    start<=tap.start && end>=tap.end ? 'overlong' : start>=tap.start && end<=tap.end ? 'fragment' : 'shifted';
  return {kind,start,end,form:tap.input.text.slice(start,end)};
}
function counts() {return {total:0,exact:0,overlong:0,fragment:0,shifted:0,competing:0,unknown:0};}
function finalize(c) {
  const wrong = c.overlong+c.fragment+c.shifted, resolved = c.exact+wrong;
  return {...c,wrong,resolved,exactPerTap:c.exact / c.total,wrongPerResolved:resolved ? wrong/resolved : null};
}
function summarize(answers) {
  const all=counts(), bySource={}, byScript={};
  answers.forEach(({kind},i)=>{
    const tap = taps[i];
    for (const group of [all,bySource[tap.source]??=counts(),byScript[tap.script]??=counts()]) {group.total++;group[kind]++;}
  });
  const groups = o => Object.fromEntries(Object.entries(o).map(([k,v])=>[k,finalize(v)]));
  return {all:finalize(all),bySource:groups(bySource),byGoldFormScript:groups(byScript)};
}
const pilotPassages = jsonl(readJournal('design/word-catalog-pilot/extension/passages.jsonl'));
function testControls(dict) {
  const controls=[];
  const pairs = [
    [pilotPassages.find(p=>p.id==='asp-0066-7').text,'回答'],
    [pilotPassages.find(p=>p.id==='asp-0086-2').text,'学会'],
    ['我看见一只鸟','看见'],['她终于找到钥匙','找到'],['我聽懂了','聽懂'],
  ];
  for(const [text,expected] of pairs) {
    const start=text.indexOf(expected); assert(start>=0);
    for(let i=start; i<start+expected.length; i++) {
      const {occurrence} = lookupLocal(dict,{kind:'tap',text,start:i,end:i+1});
      controls.push({type:'recover',text,tap:i,expected,actual:occurrence ? text.slice(occurrence.start,occurrence.end) : null,
        pass:occurrence?.start===start && occurrence?.end===start+expected.length});
    }
  }
  for(const text of ['买菜','看不清','换好了']) for(let i=0;i<text.length;i++) {
    const {occurrence} = lookupLocal(dict,{kind:'tap',text,start:i,end:i+1});
    controls.push({type:'avoid-join',text,tap:i,expected:text[i],actual:occurrence ? text.slice(occurrence.start,occurrence.end) : null,
      pass:!occurrence || (occurrence.start===i && occurrence.end===i+1)});
  }
  return controls;
}
const baseAnswers = taps.map(tap => answer(baseline,tap));
const base = summarize(baseAnswers);
const hashes={matcher:sha(readJournal('src/reading/reader-dictionary.ts')),scorer:sha(readFileSync(join(assetRoot, 'tools/evaluate-lex.mjs'))),raw:sha(textOf('raw.tsv')),gold:sha(textOf('segmented.txt')),sourceDescriptions:sha(textOf('batches.json')),
  dictionary:sha(readJournal('lookup-experiment/reader-dictionary.sample.u8')),seed:sha(readJournal('lookup-experiment/sense-catalog.sample.json'))};
if (process.argv[2]==='--baseline') {
  console.log(JSON.stringify({input:hashes,counts:base.all,controls:testControls(baseline)},null,2));
} else {
  const candidateRoot='lex/candidates/';
  const manifestText=readCached(candidateRoot+'manifest.json');
  const manifest=JSON.parse(manifestText);
  const sample=readCached(candidateRoot+'band-sample.jsonl');
  assert.equal(sha(sample),manifest.sampleSha256);
  const reviewText=readCached(candidateRoot+'band-review.json');
  const dispositions=JSON.parse(reviewText);
  assert.equal(dispositions.sampleSha256,manifest.sampleSha256);
  assert.equal(dispositions.candidateManifestSha256,sha(manifestText));
  const sampled=jsonl(sample);
  for (const verdict of dispositions.bands) {
    assert(verdict.reviewer && verdict.disposition && verdict.reviewedAt);
    const expected=sampled.filter(row=>row.band===verdict.band).map(row=>row.form);
    assert.equal(expected.length,24);
    assert.deepEqual(verdict.forms,expected);
  }
  assert.deepEqual(dispositions.bands.map(row=>[row.band,row.status]), ['A','B','C','D','X'].map(b=>[b,'pass']));
  const dir=join(cacheRoot,'lex/evaluation');
  mkdirSync(dir,{recursive:true});
  const cases=[], arms=[];
  let selected=null;
  const ceiling=Number(process.argv[2] || 30000);
  assert([20000,30000,40000].includes(ceiling));
  for(const cut of manifest.cuts) {
    const raw=readCached(candidateRoot+cut.file);
    assert.equal(sha(raw),cut.sha256);
    const forms = new Set(tsv(raw).map(row=>row[1]));
    assert.equal(forms.size,cut.actual);
    const dictionary={byForm:new Map(),maxLength:cut.maximumLength,hasForm:f=>forms.has(f)};
    const answers=taps.map(tap=>answer(dictionary,tap));
    const stats=summarize(answers), controls=testControls(dictionary);
    let changed=0,changedExact=0;
    answers.forEach((candidate,i)=>{
      const before=baseAnswers[i];
      if(candidate.start===undefined || (before.start===candidate.start && before.end===candidate.end)) return;
      changed++;
      if(candidate.kind==='exact') {changedExact++;return;}
      const t=taps[i];
      cases.push({cut:cut.size,source:t.source,record:t.record,tap:t.input.start,goldStart:t.start,goldEnd:t.end,
        gold:t.gold,baseline:before,candidate});
    });
    const pass=changed>0 && changedExact*100>=97*changed && stats.all.exact>base.all.exact && controls.every(c=>c.pass);
    const arm={cut:cut.size,sha256:cut.sha256,stats,controls,changed,changedExact,
      changedPrecision:changed?changedExact/changed:null,pass};
    arms.push(arm);
    if(pass && cut.size<=ceiling && (!selected || ((stats.all.exact-selected.stats.all.exact)*100>=taps.length &&
      stats.all.wrong*selected.stats.all.resolved<=selected.stats.all.wrong*stats.all.resolved))) selected=arm;
  }
  const body=cases.map(r=>JSON.stringify(r)+'\n').join('');
  writeFileSync(join(dir,'new-wrong-taps.jsonl'),body);
  const report={schema:1,ceiling,hashes,candidateManifestSha256:sha(manifestText),bandReviewSha256:sha(reviewText),reviewedShards:manifest.reviewedShards,baseline:base,arms,
    newlyWrongTapsSha256:sha(body),selectedCut:selected?.cut ?? null};
  writeFileSync(join(dir,'boundaries.json'),JSON.stringify(report,null,2)+'\n');
  console.log('Baseline',base.all,'cuts',arms.map(r=>[r.cut,r.changedExact,r.changed,r.pass]),'selected',report.selectedCut);
}
