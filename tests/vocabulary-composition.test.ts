import { applyVocabularyDueColumns } from './helpers/vocabulary-due-columns.ts';
import { writeVocabularyWordSenseCoverage } from '../server/db/vocabulary-sense-coverage.ts';
import { isVocabularyProductionProxied } from '../server/vocabulary/production-coverage.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {beforeEach,afterEach,test} from 'node:test';
import {setDb} from '../server/db/connection.ts';
import {runWithLearnerId} from '../server/db/learner-context.ts';
import {addVocabularyWord,changeVocabularyMode,dismissVocabularyWord} from '../server/db/vocabulary-learners.ts';
import {createVocabularySense,mapVocabularyContentSense,createVocabularyContent,establishVocabularySenseCatalog,getVocabularySenseCatalog} from '../server/db/vocabulary-content.ts';
import {composeVocabularyStudy,planVocabularyNewWords,remainingVocabularyNewWordQuota,localNewWordDay} from '../server/vocabulary/composition.ts';
import type {DeckManifest} from '../server/decks/manifest.ts';
let db:DatabaseSync;let ready:Set<string>;let requested:string[];
const now='2026-10-17T10:00:00.000Z';const owner=<T>(fn:()=>T)=>runWithLearnerId('alice',fn);
beforeEach(()=>{
  db=new DatabaseSync(':memory:');setDb(db);db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE learners(learner_id TEXT PRIMARY KEY);
    CREATE TABLE learner_word_preparation_reserve(learner_id TEXT,word_id TEXT,added_at TEXT,ready_at TEXT,checked_at TEXT,PRIMARY KEY(learner_id,word_id));
    CREATE TABLE learner_word_reserve_requests(learner_id TEXT PRIMARY KEY,requested_at TEXT);
    CREATE TABLE lexical_words(id TEXT PRIMARY KEY,hanzi TEXT,pinyin TEXT,priority INTEGER,created_at TEXT);
    CREATE TABLE learner_word_state(learner_id TEXT,word_id TEXT,status TEXT,learning_streak INTEGER,last_learning_covered_on TEXT);
    CREATE TABLE learner_owned_user_word_priority(learner_id TEXT,word_id TEXT,priority_tier INTEGER,updated_at TEXT);
    CREATE TABLE learner_owned_word_skill_state(learner_id TEXT,word_id TEXT,skill_id TEXT,interval_hours REAL,ease_factor REAL,enabled INTEGER,next_due_at TEXT,last_studied_at TEXT);
    CREATE TABLE learner_owned_word_skill_relevance(learner_id TEXT,word_id TEXT,skill_id TEXT,relevance_state TEXT);
    CREATE TABLE learner_owned_word_study_admission_state(learner_id TEXT,word_id TEXT,earliest_next_study_at TEXT);
    CREATE TABLE learner_settings(learner_id TEXT,setting_key TEXT,value_json TEXT,updated_at TEXT,PRIMARY KEY(learner_id,setting_key));
    CREATE TABLE learner_owned_daily_new_word_intake(learner_id TEXT,day_key TEXT,new_study_count INTEGER);
    CREATE TABLE teaching_completions(learner_id TEXT,source_kind TEXT,completed_at TEXT);
    INSERT INTO learners VALUES('alice'),('bob');
  `);
  for(const file of ['0062_vocabulary_sense_coverage.sql','0064_vocabulary_default_useful_senses.sql','0039_vocabulary_content.sql','0041_vocabulary_learner_state.sql','0047_vocabulary_dismissal.sql','0052_vocabulary_automatic_promotion_pause.sql','0075_learner_chat.sql'])db.exec(fs.readFileSync(new URL(`../server/db/migrations/${file}`,import.meta.url),'utf8'));
  applyVocabularyDueColumns(db);
  ready=new Set();requested=[];
});
afterEach(()=>db.close());
function settings(name:string,value:unknown){db.prepare("INSERT OR REPLACE INTO learner_settings VALUES('alice',?,?,?)").run(name,JSON.stringify(value),now);}
function lexical(id:string,priority=0){db.prepare('INSERT INTO lexical_words VALUES(?,?,?,?,?)').run(id,id,'a',priority,now);}
function prepared(id:string){ready.add(id);db.prepare("INSERT OR IGNORE INTO learner_word_preparation_reserve VALUES('alice',?,?,?,?)").run(id,now,now,now);createVocabularyContent({contentId:`intro-${id}`,kind:'introduction',payloadVersion:1,body:{text:id},
  accessScope:'shared',availability:'active',originKind:'human',words:[{wordId:id,relation:'target'}],teachingExercises:[]},{kind:'operator',id:'test'});}
function compose(){return composeVocabularyStudy({now,teachingReady:(id)=>ready.has(id)});}

test('daily UTC quota combines retained historical intake and new completed teaching, not admission',()=>owner(()=>{
  settings('daily_new_word_limit',5);
  db.prepare("INSERT INTO learner_owned_daily_new_word_intake VALUES('alice','2026-10-17',2),('bob','2026-10-17',50)").run();
  db.prepare("INSERT INTO teaching_completions VALUES('alice','session','2026-10-17T01:00:00.000Z'),('alice','legacy_import','2026-10-17T02:00:00.000Z'),('alice','session','2026-10-16T23:59:59.000Z')").run();
  assert.equal(remainingVocabularyNewWordQuota(now),2);
  for(let i=0;i<5;i++){lexical(`new-${i}`);prepared(`new-${i}`);}
  assert.equal(compose().newWordIds.length,2);assert.equal(remainingVocabularyNewWordQuota(now),2);
}));

test('new-word day uses 4 a.m. wall time across daylight-saving changes', () => {
  assert.equal(localNewWordDay('2026-10-28T07:59:59.000Z', 'America/New_York'), '2026-10-27');
  assert.equal(localNewWordDay('2026-10-28T08:00:00.000Z', 'America/New_York'), '2026-10-28');
  assert.equal(localNewWordDay('2026-03-08T07:30:00.000Z', 'America/New_York'), '2026-03-07');
  assert.equal(localNewWordDay('2026-03-08T08:00:00.000Z', 'America/New_York'), '2026-03-08');
  assert.equal(localNewWordDay('2026-11-01T08:59:59.000Z', 'America/New_York'), '2026-10-31');
  assert.equal(localNewWordDay('2026-11-01T09:00:00.000Z', 'America/New_York'), '2026-11-01');
});

test('local quota combines legacy intake and only completed teaching in the local study day', () => owner(() => {
  settings('daily_new_word_limit', 5);
  db.prepare("INSERT INTO learner_owned_daily_new_word_intake VALUES('alice','2026-10-27',1)").run();
  db.prepare("INSERT INTO teaching_completions VALUES('alice','session','2026-10-27T08:00:00.000Z'),('alice','session','2026-10-28T00:30:00.000Z'),('alice','session','2026-10-27T07:59:59.000Z'),('alice','legacy_import','2026-10-28T00:30:00.000Z'),('bob','session','2026-10-28T00:30:00.000Z')").run();
  assert.equal(remainingVocabularyNewWordQuota('2026-10-28T04:00:00.000Z', 'America/New_York'), 2);
  assert.equal(remainingVocabularyNewWordQuota('2026-10-28T08:00:00.000Z', 'America/New_York'), 5);
}));

test('ready new words receive capacity even behind many due Solidify words',()=>owner(()=>{
  for(let i=0;i<20;i++){const id=`due-${i}`;lexical(id);addVocabularyWord(id);changeVocabularyMode(id,'solidify',1);}
  for(let i=0;i<3;i++){const id=`new-${i}`;lexical(id);prepared(id);}
  const plan=compose();assert.equal(plan.newWordIds.length,3);assert.equal(plan.dueWordIds.length,20);
  assert.equal(plan.newWordIds.length+plan.dueWordIds.length,23);
  assert.equal(db.prepare("SELECT count(*) AS n FROM learner_words WHERE word_id LIKE 'new-%'").get()?.n,0);
}));

test('stash-only admission honors top priority and does not consume ready corpus material',()=>owner(()=>{
  settings('daily_new_word_limit',1);settings('unstudied_admission_source','stash_only');
  for(const id of ['regular','top','corpus']){lexical(id);prepared(id);}
  addVocabularyWord('regular');addVocabularyWord('top');
  db.prepare("INSERT INTO learner_owned_user_word_priority VALUES('alice','top',1,?)").run(now);
  assert.deepEqual(compose().newWordIds,['top']);
}));

test('composition consumes preselected reserve members without reapplying deck planning',()=>owner(()=>{
  settings('daily_new_word_limit',2);settings('stash_diet_split',0);
  const manifest:DeckManifest={meta:{manifestVersion:1},decks:[{id:'easy',order:0,hsk:{version:'2.0',level:1},stratum:null,size:1},{id:'hard',order:1,hsk:{version:'2.0',level:6},stratum:null,size:1},{id:'tail',order:2,hsk:null,stratum:null,size:0}],assignments:{'easy|a':'easy','hard|a':'hard'}};
  settings('diet_profile',{version:1,weights:{easy:1},provenance:[],updatedAt:now});
  for(const id of ['easy','hard']){lexical(id);prepared(id);}
  const background=planVocabularyNewWords({limit:2,seed:'fixture',now,manifest});assert.deepEqual(background.newWordIds,['easy','hard']);
  const plan=compose();assert.equal(plan.newWordIds[0],'easy');assert.deepEqual(plan.newWordIds,['easy','hard']);
}));

test('unready teaching does not queue demand or enroll words and dismissed words remain excluded',()=>owner(()=>{
  settings('daily_new_word_limit',2);settings('unstudied_admission_source','stash_only');
  for(const id of ['pending','dismissed'])lexical(id);
  addVocabularyWord('pending');addVocabularyWord('dismissed');dismissVocabularyWord('dismissed');prepared('dismissed');
  const before=db.prepare('SELECT count(*) AS n FROM learner_words').get()?.n;
  const plan=compose();assert.deepEqual(plan.newWordIds,[]);assert.deepEqual(requested,[]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM learner_words').get()?.n,before);
}));

test('unstudied non-stash diet enrollment remains selectable until explicitly dismissed',()=>owner(()=>{
  settings('stash_diet_split',0);lexical('diet');prepared('diet');
  db.prepare("INSERT INTO learner_words(learner_id,word_id,in_stash,added_at,mode,mode_changed_at) VALUES('alice','diet',0,?,'unstudied',?)").run(now,now);
  db.prepare("INSERT INTO learner_word_schedules(learner_id,word_id,policy_version,scheduler_state_json,interval_hours,enabled) VALUES('alice','diet','test','{}',24,1)").run();
  assert.deepEqual(compose().newWordIds,['diet']);dismissVocabularyWord('diet');assert.deepEqual(compose().newWordIds,[]);
}));

function reviewWord(id:string,elapsedHours:number,intervalHours=24) {
  lexical(id);addVocabularyWord(id);changeVocabularyMode(id,'practice',1);
  const last=new Date(Date.parse(now)-elapsedHours*3_600_000).toISOString();
  const due=new Date(Date.parse(last)+intervalHours*3_600_000).toISOString();
  db.prepare("UPDATE learner_word_schedules SET last_practised_at=?,next_eligible_at=?,interval_hours=?,enabled=1,scheduler_state_json=? WHERE learner_id='alice' AND word_id=?")
    .run(last,due,intervalHours,JSON.stringify({easeFactor:2.5,cleanCoveredSessions:0}),id);
}
function skill(id:string,kind:'recognition'|'production'|'contextual_selection',elapsedHours:number,intervalHours=24) {
  const last=new Date(Date.parse(now)-elapsedHours*3_600_000).toISOString();
  const due=new Date(Date.parse(last)+intervalHours*3_600_000).toISOString();
  db.prepare("INSERT INTO learner_owned_word_skill_state(learner_id,word_id,skill_id,interval_hours,ease_factor,enabled,next_due_at,last_studied_at) VALUES('alice',?,?,?,2.5,1,?,?)").run(id,kind,intervalHours,due,last);
}

test('review selects one most urgent objective per word and orders words by that urgency',()=>owner(()=>{
  reviewWord('a',48);skill('a','recognition',96);
  reviewWord('b',72);skill('b','recognition',48);
  // Stale legacy production scheduling must not override the new production schedule.
  skill('b','production',2400);
  const plan=compose();assert.deepEqual(plan.reviewSelections,[{wordId:'a',skillId:'recognition'},{wordId:'b',skillId:'production'}]);
  assert.deepEqual(plan.dueWordIds,['a','b']);
}));

test('review ties use next due time then word and skill identity',()=>owner(()=>{
  reviewWord('a',48,24);skill('a','recognition',96,48);
  reviewWord('b',48,24);skill('b','recognition',48,24);
  assert.deepEqual(compose().reviewSelections,[{wordId:'a',skillId:'recognition'},{wordId:'b',skillId:'production'}]);
}));

test('the post-compensation gate delays production and preserves ordinary admission and ranking after expiry',()=>owner(()=>{
  reviewWord('urgent',96);
  reviewWord('compensated',48);skill('compensated','recognition',72);
  reviewWord('interval-not-elapsed',12);
  reviewWord('future-due',96);
  reviewWord('gate-still-active',240);
  db.exec(`UPDATE learner_word_schedules SET post_compensation_check_at='2026-10-17T09:00:00.000Z'
    WHERE word_id IN ('compensated','interval-not-elapsed','future-due');
    UPDATE learner_word_schedules SET post_compensation_check_at='2026-10-17T11:00:00.000Z'
    WHERE word_id='gate-still-active';
    UPDATE learner_word_schedules SET next_eligible_at='2026-10-18T00:00:00.000Z' WHERE word_id='future-due';`);
  assert.deepEqual(compose().reviewSelections,[
    {wordId:'urgent',skillId:'production'},{wordId:'compensated',skillId:'recognition'},
  ]);
}));

test('suppressed or unavailable objectives fall back to eligible recognition without duplicating a word',()=>owner(()=>{
  reviewWord('a',96);skill('a','recognition',48);
  db.prepare("INSERT INTO learner_owned_word_skill_relevance VALUES('alice','a','production','suppressed')").run();
  reviewWord('b',96);skill('b','recognition',48);skill('b','contextual_selection',240);
  const plan=composeVocabularyStudy({now,teachingReady:()=>false,
    isReviewContentUsable:(_id,kind)=>kind==='recognition'});
  assert.deepEqual(plan.reviewSelections,[{wordId:'a',skillId:'recognition'},{wordId:'b',skillId:'recognition'}]);
}));

test('word recency guard blocks every review skill, and future or disabled objectives are absent',()=>owner(()=>{
  reviewWord('guarded',96);skill('guarded','recognition',240);
  db.prepare("INSERT INTO learner_owned_word_study_admission_state VALUES('alice','guarded','2026-10-18T00:00:00.000Z')").run();
  reviewWord('future',12);skill('future','recognition',12);
  reviewWord('disabled',96);skill('disabled','production',96);
  db.prepare("UPDATE learner_owned_word_skill_state SET enabled=0 WHERE word_id='disabled'").run();
  assert.deepEqual(compose().reviewSelections,[]);
}));

test('due contrast neither admits a word nor outranks its other due skills',()=>owner(()=>{
  reviewWord('contrast-only',12);skill('contrast-only','contextual_selection',240);
  reviewWord('a',48);skill('a','contextual_selection',240);
  reviewWord('b',12);skill('b','recognition',72);
  const plan=composeVocabularyStudy({now,teachingReady:()=>false,isReviewContentUsable:()=>true});
  assert.deepEqual(plan.reviewSelections,[{wordId:'b',skillId:'recognition'},{wordId:'a',skillId:'production'}]);
}));

test('shared session cap redistributes capacity between review and Solidify lanes',()=>owner(()=>{
  for(let index=0;index<600;index++) {
    const id=`solidify-${index}`;lexical(id);addVocabularyWord(id);changeVocabularyMode(id,'solidify',1);
    reviewWord(`practice-${index}`,48);
  }
  const plan=compose();assert.equal(plan.dueWordIds.length,1000);
  assert.equal(plan.reviewSelections.length,600);
  assert.equal(plan.dueWordIds.filter((id)=>id.startsWith('solidify-')).length,400);
  assert.equal(db.prepare('SELECT count(*) AS n FROM learner_words').get()?.n,1200);
}));

test('Solidify ignores review enablement but retains word content admission checks',()=>owner(()=>{
  for(const id of ['recognition-only','production-only','neither']) {
    lexical(id);addVocabularyWord(id);changeVocabularyMode(id,'solidify',1);
  }
  db.prepare("UPDATE learner_word_schedules SET enabled=0 WHERE word_id='recognition-only'").run();
  const plan=composeVocabularyStudy({now,teachingReady:()=>false,
    isLearningContentUsable:id=>id!=='neither'});
  assert.deepEqual(new Set(plan.dueWordIds),new Set(['recognition-only','production-only']));
  assert.deepEqual(plan.reviewSelections,[]);
}));


function coverageExercise(id:string,wordId:string,options:{pure?:boolean;scope?:'shared'|'private';owner?:string;
  availability?:'active'|'quarantined'|'retired';role?:'teaching'|'general';fallback?:boolean}={}) {
  return createVocabularyContent({contentId:id,kind:'exercise',payloadVersion:1,
    body:options.fallback?{prompt:'dictionary gloss',source:{kind:'production_cue_supplement',cueId:null}}:{prompt:'distinctive authored use'},
    exerciseType:options.pure?'pure_cue':'definition_gloss',skill:'production',exerciseRole:options.role??'general',
    accessScope:options.scope??'shared',ownerLearnerId:options.scope==='private'?(options.owner??'alice'):undefined,
    availability:options.availability??'active',originKind:'human',words:[{wordId,relation:'target'}],
    assessment:{match:'prepared'},answers:[{wordId,acceptedForms:[wordId]}]},{kind:'operator',id:'test'});
}

test('shared pure repertoire proxies production before capacity allocation, without requiring cue adoption',()=>owner(()=>{
  reviewWord('proxied',96);reviewWord('ordinary',48);
  coverageExercise('shared-pure','proxied',{pure:true});
  assert.equal(isVocabularyProductionProxied('proxied'),true);
  assert.deepEqual(compose().reviewSelections,[{wordId:'ordinary',skillId:'production'}]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM learner_pure_cue_schedules').get()?.n,0);
  // Recognition remains independently due; proxy does not write suppression.
  skill('proxied','recognition',72);
  assert.deepEqual(compose().reviewSelections,[{wordId:'proxied',skillId:'recognition'},{wordId:'ordinary',skillId:'production'}]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM learner_owned_word_skill_relevance').get()?.n,0);
  db.prepare("UPDATE learner_words SET mode='maintain' WHERE word_id='proxied'").run();
  assert.equal(compose().reviewSelections.find(item=>item.wordId==='proxied')?.skillId,'recognition');
}));

for(const availability of ['quarantined','retired'] as const)test(`${availability} pure content does not proxy production`,()=>owner(()=>{
  reviewWord('word',48);coverageExercise('pure','word',{pure:true,availability});
  assert.equal(isVocabularyProductionProxied('word'),false);
  assert.deepEqual(compose().reviewSelections,[{wordId:'word',skillId:'production'}]);
}));

test('private pure content does not change shared proxy coverage',()=>owner(()=>{
  reviewWord('word',48);coverageExercise('private-pure','word',{pure:true,scope:'private'});
  assert.equal(isVocabularyProductionProxied('word'),false);
  assert.deepEqual(compose().dueWordIds,['word']);
}));

test('only active shared general targeted content removes proxy coverage; fallback supplements do not',()=>owner(()=>{
  reviewWord('word',48);lexical('unrelated');coverageExercise('pure','word',{pure:true});
  coverageExercise('unrelated-targeted','unrelated');
  coverageExercise('teaching','word',{role:'teaching'});
  coverageExercise('retired','word',{availability:'retired'});
  coverageExercise('quarantined','word',{availability:'quarantined'});
  coverageExercise('enriched-fallback','word',{fallback:true});
  assert.equal(isVocabularyProductionProxied('word'),true);
  assert.deepEqual(compose().dueWordIds,[]);
  coverageExercise('targeted','word');
  assert.equal(isVocabularyProductionProxied('word'),false);
  assert.deepEqual(compose().dueWordIds,['word']);
  db.prepare("UPDATE content_items SET availability='retired' WHERE content_id='targeted'").run();
  assert.equal(isVocabularyProductionProxied('word'),true);
  assert.deepEqual(compose().dueWordIds,[]);
}));

test('private targeted exception is learner-scoped, respects deactivation and preserves explicit suppression',()=>owner(()=>{
  reviewWord('word',48);coverageExercise('pure','word',{pure:true});
  coverageExercise('other-owner','word',{scope:'private',owner:'bob'});
  assert.deepEqual(compose().dueWordIds,[]);
  coverageExercise('own','word',{scope:'private'});
  assert.equal(isVocabularyProductionProxied('word'),true);
  assert.deepEqual(compose().dueWordIds,['word']);
  db.prepare("INSERT INTO learner_owned_word_skill_relevance VALUES('alice','word','production','suppressed')").run();
  assert.deepEqual(compose().dueWordIds,[]);
  assert.equal(isVocabularyProductionProxied('word'),true);
  db.prepare("DELETE FROM learner_owned_word_skill_relevance WHERE learner_id='alice'").run();
  db.prepare("INSERT INTO learner_content_deactivations VALUES('alice','own',?)").run(now);
  assert.deepEqual(compose().dueWordIds,[]);
  db.prepare("INSERT INTO learner_content_deactivations VALUES('alice','pure',?)").run(now);
  assert.equal(isVocabularyProductionProxied('word'),true,'learner deactivation does not rewrite shared repertoire coverage');
  assert.deepEqual(compose().dueWordIds,[]);
}));


test('excluded mapped targeted senses no longer defeat shared pure-cue production proxy',()=>owner(()=>{
  reviewWord('covered',96);
  coverageExercise('pure-covered','covered',{pure:true});
  coverageExercise('targeted-covered','covered');
  createVocabularySense({senseId:'covered-sense',wordId:'covered',description:'marginal use'},{kind:'operator',id:'test'});
  mapVocabularyContentSense({contentId:'targeted-covered',wordId:'covered',expectedContentVersion:1,
    expectedMapping:{senseId:null,establishedAt:null},senseId:'covered-sense'},{kind:'operator',id:'test'});
  assert.equal(isVocabularyProductionProxied('covered'),false);
  writeVocabularyWordSenseCoverage('covered',0,['covered-sense'],{kind:'operator',id:'test'});
  assert.equal(isVocabularyProductionProxied('covered'),true);
  assert.deepEqual(compose().reviewSelections,[]);
}));

test('new unselected senses do not defeat an existing pure-cue proxy',()=>owner(()=>{
  reviewWord('covered',96);
  coverageExercise('pure-covered','covered',{pure:true});
  createVocabularySense({senseId:'initial-sense',wordId:'covered',description:'initial use'},{kind:'operator',id:'test'});
  writeVocabularyWordSenseCoverage('covered',0,[],{kind:'operator',id:'test'});
  createVocabularySense({senseId:'later-sense',wordId:'covered',description:'later use'},{kind:'operator',id:'test'});
  coverageExercise('later-targeted','covered');
  mapVocabularyContentSense({contentId:'later-targeted',wordId:'covered',expectedContentVersion:1,
    expectedMapping:{senseId:null,establishedAt:null},senseId:'later-sense'},{kind:'operator',id:'test'});
  assert.equal(isVocabularyProductionProxied('covered'),true);
}));


test('established empty inventories stay stashed but are absent from every word admission and preparation lane',()=>owner(()=>{
  settings('daily_new_word_limit',10);
  for(const id of ['empty-stash','empty-diet','unknown-stash','unknown-diet','active-stash','empty-solidify']) {
    lexical(id);prepared(id);
    if(!id.endsWith('diet'))addVocabularyWord(id);
  }
  changeVocabularyMode('empty-solidify','solidify',1);
  for(const id of ['empty-practice','empty-maintain']) {
    reviewWord(id,48);skill(id,'recognition',96);skill(id,'contextual_selection',192);
  }
  changeVocabularyMode('empty-maintain','maintain',2);
  createVocabularySense({wordId:'active-stash',description:{label:'eligible use'}},{kind:'operator',id:'test'});
  for(const id of ['empty-stash','empty-diet','empty-solidify','empty-practice','empty-maintain','active-stash']) {
    establishVocabularySenseCatalog(id,getVocabularySenseCatalog(id).version,{kind:'operator',id:'test'});
  }
  const learnerBefore=db.prepare('SELECT * FROM learner_words ORDER BY word_id').all();
  const scheduleBefore=db.prepare('SELECT * FROM learner_word_schedules ORDER BY word_id').all();
  const plan=composeVocabularyStudy({now,teachingReady:(id)=>ready.has(id),isReviewContentUsable:()=>true});
  assert.ok(plan.newWordIds.includes('unknown-stash'));assert.ok(plan.newWordIds.includes('active-stash'));
  assert.ok(plan.newWordIds.includes('unknown-diet'));
  assert.equal(plan.newWordIds.some(id=>id.startsWith('empty-')),false);
  assert.deepEqual(plan.dueWordIds,[]);assert.deepEqual(plan.reviewSelections,[]);
  ready.clear();requested=[];compose();
  assert.equal(requested.some(id=>id.startsWith('empty-')),false);
  assert.deepEqual(db.prepare('SELECT * FROM learner_words ORDER BY word_id').all(),learnerBefore);
  assert.deepEqual(db.prepare('SELECT * FROM learner_word_schedules ORDER BY word_id').all(),scheduleBefore);
}));


test('a pure cue containing an empty-inventory answer does not proxy an otherwise eligible review word',()=>owner(()=>{
  reviewWord('word',48);lexical('empty');
  createVocabularyContent({contentId:'mixed-pure',kind:'exercise',payloadVersion:1,body:{prompt:'Either answer'},
    accessScope:'shared',availability:'active',originKind:'human',words:[{wordId:'word',relation:'target'},{wordId:'empty',relation:'target'}],
    exerciseType:'pure_cue',skill:'production',exerciseRole:'general',assessment:{match:'prepared'},
    answers:[{wordId:'word',acceptedForms:['word']},{wordId:'empty',acceptedForms:['empty']}]},{kind:'operator',id:'test'});
  assert.equal(isVocabularyProductionProxied('word'),true);
  establishVocabularySenseCatalog('empty',0,{kind:'operator',id:'test'});
  assert.equal(isVocabularyProductionProxied('word'),false);
  assert.deepEqual(compose().reviewSelections,[{wordId:'word',skillId:'production'}]);
}));

test('review SQL owns basic flags and keeps content eligibility separate from Solidify',()=>owner(()=>{
  reviewWord('default-flags',48); // Missing optional legacy/relevance rows default to usable.
  reviewWord('disabled',48);skill('disabled','production',48);
  db.prepare("UPDATE learner_owned_word_skill_state SET enabled=0 WHERE word_id='disabled'").run();
  reviewWord('suppressed',48);skill('suppressed','recognition',72);skill('suppressed','contextual_selection',96);
  db.prepare("INSERT INTO learner_owned_word_skill_relevance VALUES('alice','suppressed','production','suppressed'),('alice','suppressed','contextual_selection','suppressed'),('bob','default-flags','production','suppressed')").run();
  lexical('solidify');addVocabularyWord('solidify');changeVocabularyMode('solidify','solidify',1);
  const checked:string[]=[];const solidify:string[]=[];
  const plan=composeVocabularyStudy({now,teachingReady:()=>false,
    isLearningContentUsable:id=>{solidify.push(id);return false;},
    isReviewContentUsable:(id,kind)=>{checked.push(`${id}/${kind}`);return true;}});
  assert.deepEqual(plan.reviewSelections,[{wordId:'suppressed',skillId:'recognition'},{wordId:'default-flags',skillId:'production'}]);
  assert.deepEqual(new Set(checked),new Set(['default-flags/production','suppressed/recognition']));
  assert.deepEqual(solidify,['solidify']);
}));

test('sparse due review skips content checks for the future population',async(t)=>owner(()=>{
  const checked:string[]=[];
  for(let index=0;index<1000;index++) {
    const id=`sparse-${String(index).padStart(4,'0')}`;
    reviewWord(id,index<3?48:12);skill(id,'recognition',index<3?48:12);
  }
  const started=performance.now();
  const plan=composeVocabularyStudy({now,teachingReady:()=>false,
    isReviewContentUsable:(id,kind)=>{checked.push(`${id}/${kind}`);return true;}});
  t.diagnostic(`Sparse review: ${checked.length} content checks for 2000 scheduled objectives; ${ (performance.now()-started).toFixed(2)} ms composition`);
  assert.deepEqual(plan.reviewSelections.map(row=>row.wordId),['sparse-0000','sparse-0001','sparse-0002']);
  // Baseline: 2000 callbacks over the same fixture; then 6, one per due objective. Each word now stops at its first usable objective.
  assert.equal(checked.length,3);
}));

test('due filtering preserves null dates, no-recall urgency, boundaries and content rejection',()=>owner(()=>{
  for(const id of ['boundary','future-no-recall','null-due','no-recall','young-null','content-rejected'])reviewWord(id,id==='young-null'?12:24);
  db.prepare("UPDATE learner_word_schedules SET next_eligible_at=NULL WHERE word_id IN ('null-due','young-null','no-recall')").run();
  db.prepare("UPDATE learner_word_schedules SET last_practised_at=NULL WHERE word_id IN ('future-no-recall','no-recall')").run();
  db.prepare("UPDATE learner_word_schedules SET next_eligible_at='2026-10-17T10:00:00.001Z' WHERE word_id='future-no-recall'").run();
  const checked:string[]=[];
  const plan=composeVocabularyStudy({now,teachingReady:()=>false,
    isReviewContentUsable:(id)=>{checked.push(id);return id!=='content-rejected';}});
  assert.deepEqual(plan.reviewSelections.map(row=>row.wordId),['no-recall','boundary','null-due']);
  assert.deepEqual(new Set(checked),new Set(['boundary','null-due','no-recall','content-rejected']));
}));

test('new-word admission resolves only ready reserve hints, with greedy top fallback and no planning',t=>owner(()=>{
  settings('daily_new_word_limit',2);
  for(const id of ['top-stale','top-ready','fallback','outside']){lexical(id);prepared(id);}
  db.prepare("DELETE FROM learner_word_preparation_reserve WHERE word_id='outside'").run();
  ready.delete('top-stale');
  db.prepare("INSERT INTO learner_owned_user_word_priority VALUES('alice','top-stale',1,'2026-10-18'),('alice','top-ready',1,'2026-10-17')").run();
  const tried:string[]=[];
  const run=()=>composeVocabularyStudy({now,teachingReady:id=>{tried.push(id);return ready.has(id);}});
  const plan=run();assert.deepEqual(plan.newWordIds,['top-ready','fallback']);
  assert.deepEqual(tried,['top-stale','top-ready','fallback']);
  assert.equal(db.prepare("SELECT count(*) AS n FROM backend_events WHERE name='vocabulary.reserve.stale_hint'").get()!.n,1);
  run();assert.equal(db.prepare("SELECT count(*) AS n FROM backend_events WHERE name='vocabulary.reserve.stale_hint'").get()!.n,1,'repeated polling deduplicates the same readiness epoch');
  assert.deepEqual(runWithLearnerId('bob',()=>run().newWordIds),[]);
  t.diagnostic('Ready-hint mismatch skipped; ready top then fallback filled quota; no corpus admission.');
}));

test('large prepared corpus does not amplify composition readiness work',t=>owner(()=>{
  settings('daily_new_word_limit',2);
  for(let i=0;i<1000;i++){
    const id=`corpus-${i}`;lexical(id);
    createVocabularyContent({contentId:`intro-${id}`,kind:'introduction',payloadVersion:1,body:{text:id},accessScope:'shared',availability:'active',originKind:'human',words:[{wordId:id,relation:'target'}],teachingExercises:[]},{kind:'operator',id:'test'});
  }
  for(const id of ['selected-a','selected-b']){lexical(id);prepared(id);}
  // Reproduce the prior corpus-discovery step on the identical fixture.
  let baselineChecks=0;
  (db.prepare("SELECT DISTINCT w.word_id FROM content_items c JOIN content_words w USING(content_id) WHERE c.kind='introduction' AND c.availability='active' AND w.relation='target' AND (c.access_scope='shared' OR c.owner_learner_id=?)").all('alice') as {word_id:string}[]).filter(row=>{baselineChecks++;return ready.has(row.word_id);});
  let checks=0;
  const start=performance.now();
  const plan=composeVocabularyStudy({now,teachingReady:id=>{checks++;return ready.has(id);}});
  const elapsed=performance.now()-start;
  assert.equal(baselineChecks,1002);assert.equal(checks,2);assert.deepEqual(plan.newWordIds,['selected-a','selected-b']);
  t.diagnostic(`Reserve readiness: ${baselineChecks} prior corpus checks → ${checks} current checks; ${elapsed.toFixed(2)} ms composition (synthetic fixture, callback work only).`);
}));
