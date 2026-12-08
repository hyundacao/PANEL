import assert from 'node:assert/strict';
import { attachReferenceField } from '../../../scripts/planning-fixture-module.mjs';
import * as trafficMeter from '../supabase/trafficMeter.ts';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as comments from './productionTeamComments.ts';
import * as planDates from './productionPlanDate.ts';
import * as workPlan from './productionWorkPlan.ts';
import * as workProgress from './productionWorkProgress.ts';
import * as workComments from './productionWorkComments.ts';
import * as toolroom from './productionToolroomTasks.ts';
import * as taskReference from './productionTaskReference.ts';
import * as taskLifecycle from './productionTaskLifecycle.ts';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const restoreFile = fileURLToPath(new URL('./productionWorkRestore.ts', import.meta.url));
const restoreModule = new Module(restoreFile);
restoreModule.require = id => id === './productionTaskLifecycle' ? taskLifecycle : workProgress;
restoreModule._compile(ts.transpileModule(readFileSync(restoreFile, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText, restoreFile);
const workRestore = restoreModule.exports;

const recurringFile = fileURLToPath(new URL('./productionRecurringTasks.ts', import.meta.url));
const recurringModule = new Module(recurringFile);
recurringModule.require = (id) => {
  if (id === './productionTeamComments') return comments;
  if (id === './productionTaskReference') return taskReference;
  return require(id);
};
recurringModule._compile(ts.transpileModule(readFileSync(recurringFile, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText, recurringFile);
const recurring = recurringModule.exports;

const { defaultTeamComments, normalizeTeamComments, normalizeTeamComment, validateTeamComment, teamCommentForTask, TEAM_COMMENT_KEY_PREFIX } = comments;

const accessFile = fileURLToPath(new URL('../auth/access.ts', import.meta.url));
const accessModule = new Module(accessFile);
accessModule.require = (id) => {
  if (id === '@/lib/utils/productionTeamComments') return comments;
  if (id === '@/lib/utils/productionWorkProgress') return workProgress;
  return require(id);
};
accessModule._compile(ts.transpileModule(readFileSync(accessFile, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText, accessFile);
const authAccess = accessModule.exports;

const usersFile = fileURLToPath(new URL('../supabase/users.ts', import.meta.url));
const usersModule = new Module(usersFile);
usersModule.require = (id) => {
  if (id === '@/lib/auth/access') return authAccess;
  return require(id);
};
usersModule._compile(ts.transpileModule(readFileSync(usersFile, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText, usersFile);
const dbUsers = usersModule.exports;

test('preparation module admin is independent from the global account role', () => {
  const preparationAccess = {
    role: 'PODGLAD',
    readOnly: true,
    tabs: ['przygotowanie-produkcji'],
    admin: true,
    preparationTeams: [],
    preparationMaterialAccess: 'none'
  };
  const user = {
    role: 'USER',
    access: { admin: false, warehouses: { PRZYGOTOWANIE_PRODUKCJI: preparationAccess } }
  };
  assert.equal(authAccess.isWarehouseAdmin(user, 'PRZYGOTOWANIE_PRODUKCJI'), true);
  assert.equal(authAccess.canManageProductionPreparation(user), true);
  assert.deepEqual(authAccess.getAdminWarehouses(user), ['PRZYGOTOWANIE_PRODUKCJI']);
  assert.equal(authAccess.hasAnyAdminAccess(user), true);
  assert.deepEqual(authAccess.getProductionPreparationTeams(user), [...comments.PRODUCTION_TEAMS]);
  assert.equal(authAccess.getProductionPreparationMaterialAccess(user), 'edit');
  assert.equal(authAccess.canViewProductionPreparationMaterials(user), true);
  assert.equal(authAccess.canEditProductionPreparationMaterials(user), true);

  preparationAccess.admin = false;
  preparationAccess.preparationMaterialAccess = 'read';
  assert.equal(authAccess.isWarehouseAdmin(user, 'PRZYGOTOWANIE_PRODUKCJI'), false);
  assert.equal(authAccess.canManageProductionPreparation(user), false);
  assert.equal(authAccess.getProductionPreparationMaterialAccess(user), 'read');
  assert.equal(authAccess.canViewProductionPreparationMaterials(user), true);
  assert.equal(authAccess.canEditProductionPreparationMaterials(user), false);
});

test('material access defaults securely and permission groups merge to the highest level', () => {
  const invalid = dbUsers.normalizeAccessForDb({
    admin: false,
    warehouses: {
      PRZYGOTOWANIE_PRODUKCJI: {
        role: 'PODGLAD',
        readOnly: true,
        tabs: ['przygotowanie-produkcji'],
        admin: false,
        preparationTeams: [],
        preparationMaterialAccess: 'owner'
      }
    }
  });
  assert.equal(
    invalid.warehouses.PRZYGOTOWANIE_PRODUKCJI.preparationMaterialAccess,
    'none'
  );

  const preparationAccess = (preparationMaterialAccess) => ({
    admin: false,
    warehouses: {
      PRZYGOTOWANIE_PRODUKCJI: {
        role: 'PODGLAD',
        readOnly: true,
        tabs: ['przygotowanie-produkcji'],
        admin: false,
        preparationTeams: [],
        preparationMaterialAccess
      }
    }
  });
  const mapped = dbUsers.mapDbUser({
    id: 'user-1',
    name: 'Materiałowiec',
    username: 'materialowiec',
    role: 'USER',
    access: preparationAccess('read'),
    is_active: true,
    created_at: '2026-09-11T00:00:00.000Z',
    last_login: null
  }, [{
    id: 'group-1',
    name: 'Edycja materiałów',
    description: null,
    access: preparationAccess('edit'),
    isActive: true,
    createdAt: '2026-09-11T00:00:00.000Z'
  }]);
  assert.equal(
    mapped.access.warehouses.PRZYGOTOWANIE_PRODUKCJI.preparationMaterialAccess,
    'edit'
  );
});

test('defaults preserve the four existing 5S groups, leaving other groups disabled', () => {
  const defaults = defaultTeamComments();
  assert.deepEqual(Object.keys(defaults).filter(team => defaults[team].enabled), ['mechanics', 'process', 'distribution', 'technician']);
  assert.equal(defaults.graphics.text, '');
  assert.equal(defaults.additional.enabled, false);
});

test('disabled text is retained, and deleting text does not restore the default after reload', () => {
  const disabled = normalizeTeamComment({enabled:false,text:' Własna instrukcja '}, 'mechanics');
  assert.deepEqual(disabled, {enabled:false,text:'Własna instrukcja',showQuantity:false});
  const deleted = normalizeTeamComments(JSON.parse(JSON.stringify({mechanics:{enabled:false,text:''}})));
  assert.deepEqual(deleted.mechanics, {enabled:false,text:'',showQuantity:false});
  assert.equal(deleted.process.enabled, true);
});

test('custom comments apply to only their group and preserve existing manual-task exclusion', () => {
  const settings = normalizeTeamComments({graphics:{enabled:true,text:'Sprawdź wzór\r\nZapisz numer'}});
  assert.equal(teamCommentForTask(settings,'graphics','WTR 45'), 'Sprawdź wzór\nZapisz numer');
  assert.equal(teamCommentForTask(settings,'graphics','ZADANIE DODATKOWE'), '');
  assert.notEqual(teamCommentForTask(settings,'process','WTR 45'), settings.graphics.text);
});

test('validation rejects invalid values and enabled empty comments', () => {
  for (const value of [null,[],{enabled:'false',text:'tekst'},{enabled:true,text:' \n '},{enabled:true,text:'x'.repeat(2001)}]) {
    assert.ok(validateTeamComment(value));
  }
  assert.equal(validateTeamComment({enabled:false,text:''}), null);
  assert.equal(validateTeamComment({enabled:true,text:'x'.repeat(2000)}), null);
  assert.equal(comments.isProductionTeam('__proto__'), false);
});

test('production plan dates accept real days and remain attached to module navigation', () => {
  assert.equal(planDates.isProductionPlanDate('2026-09-03'), true);
  assert.equal(planDates.isProductionPlanDate('2026-02-29'), false);
  assert.equal(planDates.isProductionPlanDate('03.09.2026'), false);
  assert.equal(
    planDates.withProductionPlanDate('/przygotowanie-produkcji?view=work-plan', '2026-09-03'),
    '/przygotowanie-produkcji?view=work-plan&date=2026-09-03'
  );
  assert.equal(
    planDates.withProductionPlanDate('/przygotowanie-produkcji', '2026-09-03'),
    '/przygotowanie-produkcji?date=2026-09-03'
  );
  assert.equal(planDates.withProductionPlanDate('/spis', '2026-09-03'), '/spis');
});

test('work plan is split into technology and production preparation teams', () => {
  assert.deepEqual(
    [...workPlan.teamsForProductionWorkPlan('work-plan-technology')],
    ['mechanics', 'process', 'graphics']
  );
  assert.deepEqual(
    [...workPlan.teamsForProductionWorkPlan('work-plan-preparation')],
    ['distribution', 'technician', 'additional']
  );
  assert.equal(workPlan.normalizeProductionWorkPlanView('work-plan'), 'work-plan-technology');
  assert.deepEqual(workPlan.teamsForProductionWorkPlan('material'), []);
});

test('work-plan task actions remain touch-friendly and inside each card on phones', () => {
  const pageFile=fileURLToPath(new URL('../../app/(main)/przygotowanie-produkcji/page.tsx',import.meta.url));
  const page=readFileSync(pageFile,'utf8');
  const mobileStart=page.indexOf('@media (max-width: 767px)');
  const mobileEnd=page.indexOf('`}</style>',mobileStart);
  assert.ok(mobileStart>=0&&mobileEnd>mobileStart);
  const mobileCss=page.slice(mobileStart,mobileEnd);
  const globalCss=page.slice(page.indexOf('<style jsx global>'),page.indexOf('`}</style>',page.indexOf('<style jsx global>')));
  assert.match(globalCss,/\.production-queues \.production-task-actions \{[\s\S]*?position: static !important;/);
  assert.match(globalCss,/\.production-queues \.production-task-actions button \{[\s\S]*?height: 2\.75rem !important;[\s\S]*?flex: 1 1 0%;/);
  assert.match(globalCss,/\.production-task-actions \{[\s\S]*?flex-wrap: wrap;/);
  assert.match(globalCss,/\.production-task-actions button \{[\s\S]*?min-width: max-content !important;/);
  assert.match(globalCss,/\.production-task-actions svg \{[\s\S]*?flex-shrink: 0;/);
  assert.match(mobileCss,/\.production-queues select \{[\s\S]*?font-size: 1rem;/);
  assert.doesNotMatch(page,/\.production-queues \.flex\.justify-end/);
  assert.match(page,/!recurring && !done && 'md:hidden'\)\}>\{mobileLabel\}<\/span>/);
  assert.match(page,/recurring \? 'Zrobione' : 'Gotowe'/);
  assert.match(page,/md:hidden">\{editing \? 'Zamknij' : 'Edytuj'\}<\/span>/);
  assert.match(page,/md:hidden">Usuń<\/span>/);
  const queueStart=page.indexOf('const columnCopyId = `column-${team.id}`');
  const queueEnd=page.indexOf("workPlanView === 'work-plan-technology'",queueStart);
  assert.ok(queueStart>=0&&queueEnd>queueStart);
  const queueSource=page.slice(queueStart,queueEnd);
  assert.ok(queueSource.indexOf("team.id === 'process'")<queueSource.indexOf('production-task-actions'));
});

test('queue cards reserve separate space for actions and wrap into a footer in narrow columns', () => {
  const pageFile=fileURLToPath(new URL('../../app/(main)/przygotowanie-produkcji/page.tsx',import.meta.url));
  const page=readFileSync(pageFile,'utf8');
  assert.match(page,/cn\('production-queue-task overflow-hidden/);
  assert.match(page,/\.production-queue-task \{[\s\S]*?display: grid;[\s\S]*?grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(page,/@container production-queue \(min-width: 23rem\)/);
  assert.match(page,/\.production-queue-task \{\s*grid-template-columns: minmax\(0, 1fr\) auto;/);
  assert.match(page,/\.production-queue-task > \.production-task-actions \{\s*grid-column: 2;\s*grid-row: 1;/);
  assert.match(page,/\.production-queue-task > \* \{\s*grid-column: 1 \/ -1;\s*min-width: 0;/);
  assert.match(page,/\.production-queue-task > button:first-child \{[\s\S]*?overflow-wrap: anywhere;/);
  assert.match(page,/\.production-task-actions \.production-team-completion-action \{\s*width: auto !important;/);
  assert.doesNotMatch(page,/position: absolute !important;|padding-right: 6rem|padding: 0\.\d+rem 6rem/);
});

test('actual completion button shows undo for completed work and keeps its toggle callback', () => {
  const pageFile=fileURLToPath(new URL('../../app/(main)/przygotowanie-produkcji/page.tsx',import.meta.url));
  const page=readFileSync(pageFile,'utf8');
  const source=ts.createSourceFile(pageFile,page,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  const declarations=source.statements.filter(statement => ts.isVariableStatement(statement)
    && statement.declarationList.declarations.some(item => ['TeamDoneButton','productionWaitingLabels'].includes(item.name.getText(source))));
  assert.equal(declarations.length,2);
  const buttonModule=new Module(pageFile);
  buttonModule.require=id => {
    if(id==='./productionWorkProgress') return workProgress;
    if(id==='./productionRecurringTasks') return recurring;
    if(id==='./productionToolroomTasks') return toolroom;
    return require(id);
  };
  buttonModule._compile(ts.transpileModule(`
    const { Check, LockKeyhole, RotateCcw } = require('lucide-react');
    const { isProductionTeamDone, productionWaitingTeams, productionWaitsForToolroomReturn, canProductionTeamStart } = require('./productionWorkProgress');
    const { RECURRING_TASK_STATION } = require('./productionRecurringTasks');
    const { TOOLROOM_RETURN_LABEL } = require('./productionToolroomTasks');
    const cn = (...values) => values.filter(Boolean).join(' ');
    const teamLabel = team => team;
    ${declarations.map(declaration => declaration.getText(source)).join('\n')}
    module.exports = TeamDoneButton;
  `,{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX}
  }).outputText,pageFile);
  const Button=buttonModule.exports;
  const { renderToStaticMarkup }=require('react-dom/server');
  let toggles=0;
  const onToggle=() => { toggles+=1; };
  for(const station of ['WTR 22',recurring.RECURRING_TASK_STATION]) {
    const task={station,teams:['technician'],kinds:['rozruch'],teamProgress:{}};
    const pending=Button({task,team:'technician',onToggle});
    assert.match(renderToStaticMarkup(pending),/lucide-check/);
    assert.doesNotMatch(renderToStaticMarkup(pending),/lucide-rotate-ccw/);
    const completed={...task,teamProgress:{technician:{completedAt:'2026-09-28T09:00:00Z',completedBy:'Technik'}}};
    const done=Button({task:completed,team:'technician',onToggle});
    const markup=renderToStaticMarkup(done);
    assert.match(markup,/lucide-rotate-ccw/);
    assert.doesNotMatch(markup,/lucide-check/);
    assert.match(markup,/>Cofnij<\/span>/);
    assert.doesNotMatch(markup,/md:hidden/);
    assert.equal(done.props['aria-pressed'],true);
    assert.equal(done.props.disabled,false);
    done.props.onClick();
  }
  assert.equal(toggles,2);
  assert.equal(Button({task:{station:'WTR 22',kinds:['anulowane']},team:'technician',onToggle}),null);
});

test('task notes are highlighted separately from work labels in regular and compact cards', () => {
  const pageFile=fileURLToPath(new URL('../../app/(main)/przygotowanie-produkcji/page.tsx',import.meta.url));
  const page=readFileSync(pageFile,'utf8');
  const source=ts.createSourceFile(pageFile,page,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  const declaration=source.statements.find(statement => ts.isVariableStatement(statement)
    && statement.declarationList.declarations.some(item => item.name.getText(source)==='TaskWorkSummary'));
  assert.ok(declaration);
  const componentModule=new Module(pageFile);
  componentModule.require=id => id==='./productionWorkProgress' ? workProgress : require(id);
  componentModule._compile(ts.transpileModule(`
    const { RotateCcw } = require('lucide-react');
    const { productionReopenedNoteDiff } = require('./productionWorkProgress');
    const cn = (...values) => values.filter(Boolean).join(' ');
    ${declaration.getText(source)}
    module.exports = TaskWorkSummary;
  `,{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX}
  }).outputText,pageFile);
  const Summary=componentModule.exports;
  const { renderToStaticMarkup }=require('react-dom/server');
  for(const compact of [false,true]) {
    const props={team:'technician',kindLabels:'Rozruch',compact};
    const task={notes:{technician:'Podstawic kartony'}};
    const markup=renderToStaticMarkup(Summary({...props,task}));
    assert.match(markup,/Rozruch: <span class="production-task-note">Podstawic kartony<\/span>/);
    const empty=renderToStaticMarkup(Summary({...props,task:{notes:{}}}));
    assert.doesNotMatch(empty,/production-task-note/);
    assert.match(empty,/Rozruch/);
    const revised={notes:{...task.notes,[workProgress.productionReopenedNoteKey('technician')]:workProgress.encodeProductionReopenedNoteBase('Podstawic')}};
    const updated=renderToStaticMarkup(Summary({...props,task:revised}));
    assert.match(updated,/class="production-task-note"><span>Podstawic<\/span>/);
    assert.doesNotMatch(updated,/text-fuchsia-200/);
  }
  assert.match(page,/\.production-preparation \{\s*--production-task-note: #b45aff;/);
  assert.match(page,/html\.light \.production-preparation \{\s*--production-task-note: #7e22ce;/);
  assert.match(page,/\[data-team-done='true'\],[\s\S]*?--production-task-note: #bd66ff;/);
  assert.match(page,/\.production-preparation \.production-task-note \{\s*color: var\(--production-task-note\);/);
});

test('process engineer cards use red blocked, amber ready and green completed states', () => {
  const pageFile=fileURLToPath(new URL('../../app/(main)/przygotowanie-produkcji/page.tsx',import.meta.url));
  const page=readFileSync(pageFile,'utf8');
  assert.match(page,/process-status-blocked text-red-300/);
  assert.match(page,/process-status-ready text-amber-300/);
  assert.match(page,/process-status-done/);
  assert.match(page,/<style jsx global>/);
  assert.match(page,/:has\(\.process-status-blocked\)[\s\S]*?border-color: rgba\(239, 68, 68, 0\.82\)/);
  assert.match(page,/:has\(\.process-status-ready\)[\s\S]*?border-color: rgba\(251, 191, 36, 0\.88\)/);
  assert.match(page,/border-red-500\/65 bg-red-500\/15 text-red-300/);
  assert.match(page,/border-amber-400\/70 bg-amber-500\/15 text-amber-200/);
  assert.match(page,/border-emerald-400\/70 bg-emerald-500\/25 text-emerald-200/);
});

test('work progress unlocks startup teams only after assigned preparation teams finish', () => {
  const task = {
    teams: ['mechanics', 'distribution', 'technician', 'process', 'graphics', 'additional'],
    kinds: ['zmiana-formy'],
    teamProgress: {},
    done: false
  };
  assert.equal(workProgress.canProductionTeamStart(task, 'mechanics'), true);
  assert.equal(workProgress.canProductionTeamStart(task, 'distribution'), true);
  assert.equal(workProgress.canProductionTeamStart(task, 'technician'), true);
  assert.equal(workProgress.canProductionTeamStart(task, 'additional'), true);
  assert.equal(workProgress.canProductionTeamStart(task, 'process'), false);
  assert.equal(workProgress.canProductionTeamStart(task, 'graphics'), false);
  assert.deepEqual(workProgress.productionWaitingTeams(task, 'process'), ['mechanics', 'distribution', 'technician']);

  for (const team of ['mechanics', 'distribution', 'technician']) {
    task.teamProgress = workProgress.setProductionTeamCompletion(task.teamProgress, team, true);
  }
  assert.equal(workProgress.canProductionTeamStart(task, 'process'), true);
  assert.equal(workProgress.canProductionTeamStart(task, 'graphics'), true);
  assert.equal(workProgress.isProductionTaskDone(task), false);
  task.teamProgress = workProgress.setProductionTeamCompletion(task.teamProgress, 'process', true);
  task.teamProgress = workProgress.setProductionTeamCompletion(task.teamProgress, 'graphics', true);
  assert.equal(workProgress.isProductionTaskDone(task), true);
  assert.equal(workProgress.isProductionTeamDone(task, 'additional'), false);
  task.teamProgress = workProgress.setProductionTeamCompletion(task.teamProgress, 'additional', true);
  assert.equal(workProgress.isProductionTeamDone(task, 'additional'), true);
  assert.equal(workProgress.isProductionTaskDone(task), true);
  task.teamProgress = workProgress.productionTeamProgressForTask({
    ...task,
    teamProgress: workProgress.setProductionTeamCompletion(task.teamProgress, 'technician', false),
    done: false
  });
  assert.equal(workProgress.isProductionTeamDone(task, 'process'), false);
  assert.equal(workProgress.isProductionTeamDone(task, 'graphics'), false);
  assert.equal(workProgress.isProductionTeamDone(task, 'additional'), true);

  const additionalOnly = { teams: ['additional'], kinds: ['inne'], teamProgress: {}, done: false };
  assert.equal(workProgress.canProductionTeamStart(additionalOnly, 'additional'), true);
  assert.equal(workProgress.isProductionTaskDone(additionalOnly), false);
  additionalOnly.teamProgress = workProgress.setProductionTeamCompletion(additionalOnly.teamProgress, 'additional', true);
  assert.equal(workProgress.isProductionTaskDone(additionalOnly), true);

  const legacyMixed = { teams: ['mechanics', 'additional'], kinds: ['inne'], teamProgress: {}, done: true };
  assert.equal(workProgress.isProductionTeamDone(legacyMixed, 'mechanics'), true);
  assert.equal(workProgress.isProductionTeamDone(legacyMixed, 'additional'), false);
  assert.equal(workProgress.isProductionTaskDone(legacyMixed), true);
  const legacyAdditionalOnly = { teams: ['additional'], kinds: ['inne'], teamProgress: {}, done: true };
  assert.equal(workProgress.isProductionTeamDone(legacyAdditionalOnly, 'additional'), true);

  const technicianOnly = { teams: ['technician', 'process'], kinds: ['inne'], teamProgress: {}, done: false };
  assert.deepEqual(workProgress.productionWaitingTeams(technicianOnly, 'process'), ['technician']);
  technicianOnly.teamProgress = workProgress.setProductionTeamCompletion(technicianOnly.teamProgress, 'technician', true);
  assert.equal(workProgress.canProductionTeamStart(technicianOnly, 'process'), true);
  assert.equal(workProgress.canProductionTeamStart({ teams: ['process'], kinds: ['inne'], teamProgress: {} }, 'process'), true);
  assert.equal(workProgress.canProductionTeamStart({ ...task, kinds: ['anulowane'] }, 'process'), false);
});

test('dispatcher material stage unlocks process before packaging and station are ready', () => {
  const task = { teams: ['mechanics', 'distribution', 'technician', 'process', 'graphics'], kinds: ['zmiana-formy'], teamProgress: {}, done: false };
  task.teamProgress = workProgress.setProductionTeamCompletion(task.teamProgress, 'mechanics', true);
  task.teamProgress = workProgress.setProductionTeamCompletion(task.teamProgress, 'technician', true);
  assert.deepEqual(workProgress.productionWaitingTeams(task, 'process'), ['distribution']);

  task.teamProgress = workProgress.setProductionDistributionStageCompletion(task.teamProgress, 'materials', true);
  assert.equal(workProgress.isProductionDistributionStageDone(task, 'materials'), true);
  assert.equal(workProgress.isProductionDistributionStageDone(task, 'station'), false);
  assert.equal(workProgress.isProductionTeamDone(task, 'distribution'), false);
  assert.equal(workProgress.canProductionTeamStart(task, 'process'), true);
  assert.equal(workProgress.canProductionTeamStart(task, 'graphics'), false);

  task.teamProgress = workProgress.setProductionTeamCompletion(task.teamProgress, 'process', true);
  assert.equal(workProgress.isProductionTaskDone(task), false);
  task.teamProgress = workProgress.setProductionDistributionStageCompletion(task.teamProgress, 'station', true);
  assert.equal(workProgress.isProductionTeamDone(task, 'distribution'), true);
  assert.equal(workProgress.canProductionTeamStart(task, 'graphics'), true);

  task.teamProgress = workProgress.productionTeamProgressForTask({
    ...task,
    teamProgress: workProgress.setProductionDistributionStageCompletion(task.teamProgress, 'materials', false),
    done: false
  });
  assert.equal(workProgress.isProductionTeamDone(task, 'distribution'), false);
  assert.equal(workProgress.isProductionDistributionStageDone(task, 'station'), true);
  assert.equal(workProgress.isProductionTeamDone(task, 'process'), false);
  assert.deepEqual(workProgress.productionWaitingTeams(task, 'process'), ['distribution']);

  const legacy = { teams: ['distribution', 'process'], kinds: ['inne'], teamProgress: {
    distribution: { completedAt: '2026-09-16T08:00:00.000Z', completedBy: 'Rozdzielca' }
  }, done: false };
  assert.equal(workProgress.isProductionDistributionStageDone(legacy, 'materials'), true);
  assert.equal(workProgress.isProductionDistributionStageDone(legacy, 'station'), true);
});

test('toolroom return is a separate mechanic gate for process startup', () => {
  const task = {
    teams: ['mechanics', 'process'],
    kinds: ['forma-narzedziownia'],
    teamProgress: {
      mechanics: {completedAt: '2026-09-06T08:00:00.000Z', completedBy: 'Mechanik'},
      process: {completedAt: '2026-09-06T08:05:00.000Z', completedBy: 'Inżynier'}
    },
    toolroomReturnDone: false,
    done: true
  };
  assert.equal(workProgress.productionWaitsForToolroomReturn(task, 'process'), true);
  assert.deepEqual(workProgress.productionWaitingTeams(task, 'process'), ['mechanics']);
  assert.equal(workProgress.canProductionTeamStart(task, 'process'), false);
  assert.equal(workProgress.productionTeamProgressForTask(task).process, undefined);
  assert.equal(workProgress.isProductionTaskDone(task), false);

  const returned = {...task, toolroomReturnDone: true, done: false};
  assert.equal(workProgress.productionWaitsForToolroomReturn(returned, 'process'), false);
  assert.deepEqual(workProgress.productionWaitingTeams(returned, 'process'), []);
  assert.equal(workProgress.canProductionTeamStart(returned, 'process'), true);
  assert.ok(workProgress.productionTeamProgressForTask(returned).process);
});

// Exercise the real route against an isolated in-memory database, never Supabase.
function testApi() {
  const db = {przygotowanie_produkcji_sessions:[],przygotowanie_produkcji_tasks:[],przygotowanie_produkcji_history:[]};
  const state = {
    user:{name:'Test'},
    isAdmin:true,
    preparationTeams:[...comments.PRODUCTION_TEAMS],
    materialAccess:'none',
    allowed:true,
    failWrite:false,
    writeCount:0, fullTaskReads:0
  };
  let sequence=0;
  const clone=value=>structuredClone(value);
  class Query {
    constructor(table) {this.table=table;this.filters=[];this.mode='select';}
    select(fields) {this.fields=fields;return this;}
    eq(key,value) {this.filters.push(row=>key==='tasks' && typeof value==='string'
      ? JSON.stringify(row[key])===value : key==='notes->>toolroomParentId' ? row.notes?.toolroomParentId===value : row[key]===value);return this;}
    neq(key,value) {this.filters.push(row=>row[key]!==value);return this;}
    lt(key,value) {this.filters.push(row=>row[key]<value);return this;}
    gte(key,value) {this.filters.push(row=>row[key]>=value);return this;}
    lte(key,value) {this.filters.push(row=>row[key]<=value);return this;}
    is(key,value) {
      this.filters.push(row=>(key==='tasks->0->__productionSummary'
        ? row.tasks?.[0]?.__productionSummary ?? null : row[key] ?? null)===value);
      return this;
    }
    in(key,values) {this.filters.push(row=>values.includes(row[key]));return this;}
    order(key, options = {}) {this.ordering ??= [];this.ordering.push({key,ascending:options.ascending!==false});return this;}
    limit(count) {this.maxRows=count;return this;}
    insert(values) {this.mode='insert';this.values=values;return this;}
    upsert(values,options) {this.mode='upsert';this.values=values;this.options=options;return this;}
    update(values) {this.mode='update';this.values=values;return this;}
    delete() {this.mode='delete';return this;}
    maybeSingle() {return this.run(true);}
    single() {return this.run(true);}
    then(resolve,reject) {return this.run(false).then(resolve,reject);}
    async run(single) {
      const table=db[this.table];
      assert.ok(table, `Unexpected table ${this.table}`);
      if(this.mode!=='select')state.writeCount+=1;
      if(state.failWrite&&this.mode!=='select')return {data:null,error:new Error('Testowy błąd zapisu')};
      let result=table.filter(row=>this.filters.every(filter=>filter(row)));
      if(this.mode==='select') {
        if(this.table==='przygotowanie_produkcji_tasks' && this.fields==='*' && this.ordering?.some(x=>x.key==='position_no')) state.fullTaskReads++;
        if(this.fields==='task_key,kinds,parent:notes->>toolroomParentId') result=result.map(row=>({task_key:row.task_key,kinds:row.kinds,parent:row.notes?.toolroomParentId}));
        result.sort((left,right)=>{
          for(const {key,ascending} of this.ordering??[]) {
            const direction=left[key]<right[key]?-1:left[key]>right[key]?1:0;
            if(direction) return ascending?direction:-direction;
          }
          return 0;
        });
        if(this.maxRows!==undefined) result=result.slice(0,this.maxRows);
      }
      if(this.mode==='update')result.forEach(row=>Object.assign(row,clone(this.values)));
      if(this.mode==='delete') {
        for(const row of result) table.splice(table.indexOf(row),1);
        if(this.table==='przygotowanie_produkcji_sessions') {
          db.przygotowanie_produkcji_tasks=db.przygotowanie_produkcji_tasks.filter(row=>!result.some(session=>session.id===row.session_id));
        }
      }
      if(this.mode==='insert'||this.mode==='upsert') {
        result=[];
        for(const value of Array.isArray(this.values)?this.values:[this.values]) {
          const existing=this.mode==='upsert'?table.find(row=>row[this.options.onConflict]===value[this.options.onConflict]):undefined;
          if(existing) {if(!this.options.ignoreDuplicates)Object.assign(existing,clone(value));result.push(existing);}
          else {
            if(value.id&&table.some(row=>row.id===value.id)) return {data:null,error:{code:'23505'}};
            const row={id:`id-${++sequence}`,updated_at:'initial',...clone(value)};table.push(row);result.push(row);
          }
        }
      }
      return {data:clone(single?result[0]??null:result),error:null};
    }
  }
  const routeFile=fileURLToPath(new URL('../../app/api/przygotowanie-produkcji/route.ts',import.meta.url));
  const mod=new Module(routeFile);
  const stubs={
    'node:crypto':require('node:crypto'),
    'next/server':{NextResponse:{json:(data,options)=>new Response(JSON.stringify(data),{status:options?.status??200,headers:{'Content-Type':'application/json'}})}},
    '@/lib/auth/access':{
      canSeeTab:()=>state.allowed,
      getProductionPreparationTeams:()=>state.isAdmin?[...comments.PRODUCTION_TEAMS]:[...state.preparationTeams],
      getProductionPreparationMaterialAccess:()=>state.isAdmin?'edit':state.materialAccess,
      canManageProductionPreparation:()=>Boolean(state.user&&state.isAdmin),
      canEditProductionPreparationMaterials:()=>Boolean(state.user)&&(state.isAdmin||state.materialAccess==='edit'),
      canCompleteProductionPreparationTeam:(_user,team)=>Boolean(state.user)&&workProgress.isProductionCompletableTeam(team)&&(state.isAdmin||state.preparationTeams.includes(team))
    },
    '@/lib/auth/session':{getAuthenticatedUser:async()=>({user:state.user,code:'UNAUTHORIZED'})},
    '@/lib/supabase/trafficMeter': trafficMeter,
    '@/lib/supabase/admin':{supabaseAdmin:{from:table=>new Query(table)}},
    '@/lib/utils/productionPlanDate':planDates,
    '@/lib/utils/productionRecurringTasks':recurring,
    '@/lib/utils/productionTaskReference':taskReference,
    '@/lib/utils/productionTeamComments':comments,
    '@/lib/utils/productionWorkComments':workComments,
    '@/lib/utils/productionWorkProgress':workProgress,
    '@/lib/utils/productionToolroomTasks':toolroom,
    '@/lib/utils/productionTaskLifecycle':taskLifecycle,
    '@/lib/utils/productionWorkRestore':workRestore
  };
  mod.require=(id)=>{assert.ok(id in stubs,`Unmocked route dependency ${id}`);return stubs[id];};
  mod._compile(ts.transpileModule(readFileSync(routeFile,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,routeFile);
  const get=async(query='?sync=1')=>mod.exports.GET({nextUrl:new URL(`http://test/api/przygotowanie-produkcji${query}`)});
  const post=async(body)=>mod.exports.POST({json:async()=>body});
  const save=(team,comment)=>post({action:'saveTeamComment',team,comment});
  return {db,state,get,post,save};
}

const restorationTask = (extra = {}) => ({
  id: 'restore-source', station: 'WTR 10', detail: 'PRODUCT A (1234)', quantity: '1000', norm: '500',
  isCurrentPlan: true, planGroup: 'standard', highlighted: false, kinds: ['zmiana-formy'], teams: ['mechanics'],
  notes: { mechanics: 'Można już' }, teamProgress: {}, done: false,
  material: '', materialType: '', source: '', dryer: '', temperature: '', ...extra
});
const completeRestorationTask = async (api, task, date, team = 'mechanics') => {
  assert.equal((await api.post({ action: 'savePlan', planDate: date, tasks: [task] })).status, 200);
  assert.equal((await api.post({ action: 'mutateTask', planDate: date, taskId: task.id,
    mutation: { setTeamDone: { team, done: true } } })).status, 200);
  const { completed } = await (await api.get('?recentCompleted=1')).json();
  return completed.find(event => event.taskId === task.id && event.team === team);
};
const restorePayload = event => ({ action: 'restoreCompletedWork', sourceDate: event.planDate,
  taskId: event.taskId, eventId: event.id, team: event.team });

test('comment on ordinary work reads the complete session once; a linked return retains its pre-sync', async () => {
  const api=testApi(), day='2026-12-07';
  const ordinary=restorationTask({id:'ordinary'}), linked=restorationTask({id:'linked',kinds:['forma-narzedziownia']});
  assert.equal((await api.post({action:'savePlan',planDate:day,tasks:[ordinary,linked]})).status,200);
  for(const [id,expected] of [[ordinary.id,1],[linked.id,2],[toolroom.toolroomReturnId(linked.id),2]]){
    api.state.fullTaskReads=0;
    const response=await api.post({action:'mutateTask',planDate:day,taskId:id,mutation:{setWorkComment:{team:'mechanics',text:'Nowy komentarz'}}});
    assert.equal(response.status,200);
    assert.equal((await response.json()).task.id,id);
    assert.equal(api.state.fullTaskReads,expected,id);
  }
  assert.ok(api.db.przygotowanie_produkcji_history.length>0);
});

test('restoring current work returns it to pending, preserves other work and counts recompletion once', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-28T08:00:00Z') });
  const api = testApi();
  const task = restorationTask({ kinds: ['zmiana-formy', 'inne'], teams: ['mechanics', 'additional'] });
  const event = await completeRestorationTask(api, task, '2026-09-28');
  context.mock.timers.setTime(Date.parse('2026-09-28T08:01:00Z'));
  assert.equal((await api.post({ action: 'mutateTask', planDate: '2026-09-28', taskId: task.id,
    mutation: { setTeamDone: { team: 'additional', done: true } } })).status, 200);
  api.state.isAdmin = false;
  api.state.preparationTeams = ['mechanics'];
  assert.equal((await api.post(restorePayload(event))).status, 200);
  let { tasks } = await (await api.get('?date=2026-09-28&sync=1')).json();
  assert.equal(tasks.length, 1);
  assert.equal(workProgress.isProductionTeamDone(tasks[0], 'mechanics'), false);
  assert.equal(workProgress.isProductionTeamDone(tasks[0], 'additional'), true);
  assert.ok(taskLifecycle.productionWorkEvents(tasks[0].notes).find(item => item.id === event.id).revertedAt);
  assert.equal((await (await api.get('?recentCompleted=1')).json()).completed.length, 0);
  assert.equal(taskLifecycle.summarizeProductionDay(api.db.przygotowanie_produkcji_history[0].tasks, '2026-09-28').completedEvents, 1);
  context.mock.timers.setTime(Date.parse('2026-09-28T09:00:00Z'));
  assert.equal((await api.post({ action: 'mutateTask', planDate: '2026-09-28', taskId: task.id,
    mutation: { setTeamDone: { team: 'mechanics', done: true } } })).status, 200);
  ({ tasks } = await (await api.get('?date=2026-09-28&sync=1')).json());
  assert.equal(workProgress.isProductionTeamDone(tasks[0], 'mechanics'), true);
  const summary = taskLifecycle.summarizeProductionDay(api.db.przygotowanie_produkcji_history[0].tasks, '2026-09-28');
  assert.equal(summary.completedEvents, 2);
  assert.equal(summary.kinds['zmiana-formy'].done, 1);
});

test('restoring an older occurrence does not undo a later occurrence and retry never duplicates work', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-25T08:00:00Z') });
  const api = testApi();
  const task = restorationTask();
  const old = await completeRestorationTask(api, task, '2026-09-25');
  context.mock.timers.setTime(Date.parse('2026-09-28T08:00:00Z'));
  assert.equal((await api.get('?date=2026-09-28')).status, 200);
  assert.equal((await api.post({ action: 'mutateTask', planDate: '2026-09-28', taskId: task.id,
    mutation: { requeueKind: 'zmiana-formy' } })).status, 200);
  context.mock.timers.setTime(Date.parse('2026-09-28T09:00:00Z'));
  assert.equal((await api.post({ action: 'mutateTask', planDate: '2026-09-28', taskId: task.id,
    mutation: { setTeamDone: { team: 'mechanics', done: true } } })).status, 200);
  const laterAt = '2026-09-28T09:00:00.000Z';
  const result = await (await api.post(restorePayload(old))).json();
  assert.ok(result.restoredTaskId.startsWith(workRestore.PRODUCTION_RESTORED_WORK_PREFIX));
  let { tasks } = await (await api.get('?date=2026-09-28&sync=1')).json();
  assert.equal(tasks.length, 2);
  assert.equal(tasks.find(item => item.id === task.id).teamProgress.mechanics.completedAt, laterAt);
  const pending = tasks.find(item => item.id === result.restoredTaskId);
  assert.equal(pending.done, false);
  assert.deepEqual(pending.teams, ['mechanics']);
  assert.deepEqual(pending.kinds, ['zmiana-formy']);
  assert.equal((await api.post(restorePayload(old))).status, 200);
  ({ tasks } = await (await api.get('?date=2026-09-28&sync=1')).json());
  assert.equal(tasks.length, 2);
  const originalDay = api.db.przygotowanie_produkcji_history.find(day => day.plan_date === '2026-09-25');
  assert.equal(taskLifecycle.summarizeProductionDay(originalDay.tasks, '2026-09-25').completedEvents, 0);
  assert.equal(taskLifecycle.summarizeProductionDay(originalDay.tasks, '2026-09-25').kinds['zmiana-formy'].done, 0);
  context.mock.timers.setTime(Date.parse('2026-09-28T10:00:00Z'));
  assert.equal((await api.post({ action: 'mutateTask', planDate: '2026-09-28', taskId: pending.id,
    mutation: { setTeamDone: { team: 'mechanics', done: true } } })).status, 200);
  const currentDay = api.db.przygotowanie_produkcji_history.find(day => day.plan_date === '2026-09-28');
  assert.equal(taskLifecycle.summarizeProductionDay(currentDay.tasks, '2026-09-28').completedEvents, 2);
});

test('restored work stays on its assignment day and does not carry into tomorrow', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-25T08:00:00Z') });
  const api = testApi();
  const old = await completeRestorationTask(api, restorationTask(), '2026-09-25');
  context.mock.timers.setTime(Date.parse('2026-09-28T08:00:00Z'));
  const current = restorationTask({ id: 'new-product', detail: 'PRODUCT B (4321)' });
  assert.equal((await api.post({ action: 'savePlan', planDate: '2026-09-28', tasks: [current] })).status, 200);
  const restored = await (await api.post(restorePayload(old))).json();
  let { tasks } = await (await api.get('?date=2026-09-28&sync=1')).json();
  assert.equal(tasks.find(task => task.id === current.id).detail, current.detail);
  assert.equal(tasks.find(task => task.id === restored.restoredTaskId).detail, 'PRODUCT A (1234)');
  assert.equal((await api.post({ action: 'savePlan', planDate: '2026-09-28', tasks: [current] })).status, 200);
  context.mock.timers.setTime(Date.parse('2026-09-29T08:00:00Z'));
  ({ tasks } = await (await api.get('?date=2026-09-29')).json());
  assert.equal(tasks.some(task => task.id === restored.restoredTaskId), false);
  assert.deepEqual(tasks.find(task => task.id === current.id).teams, []);
});

test('restoring dispatcher completion clears both stages rather than leaving a partially green card', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-28T08:00:00Z') });
  const api = testApi();
  const task = restorationTask({ teams: ['distribution'], kinds: ['rozruch'], notes: { distribution: 'Przygotować stanowisko' } });
  const event = await completeRestorationTask(api, task, '2026-09-28', 'distribution');
  assert.equal((await api.post(restorePayload(event))).status, 200);
  const { tasks } = await (await api.get('?date=2026-09-28&sync=1')).json();
  assert.equal(workProgress.isProductionDistributionStageDone(tasks[0], 'materials'), false);
  assert.equal(workProgress.isProductionDistributionStageDone(tasks[0], 'station'), false);
  assert.equal(workProgress.isProductionTeamDone(tasks[0], 'distribution'), false);
});

test('restoration verifies the actual event team, denies foreign work and rejects old dates before writing', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-28T08:00:00Z') });
  const api = testApi();
  const event = await completeRestorationTask(api, restorationTask(), '2026-09-28');
  api.state.isAdmin = false;
  api.state.preparationTeams = ['process'];
  const writes = api.state.writeCount;
  assert.equal((await api.post(restorePayload(event))).status, 403);
  assert.equal((await api.post({ ...restorePayload(event), team: 'process' })).status, 404);
  assert.equal(api.state.writeCount, writes);
  api.state.isAdmin = true;
  assert.equal((await api.post({ ...restorePayload(event), sourceDate: '2026-09-21' })).status, 400);
  assert.equal((await api.post({ ...restorePayload(event), mutation: { clearWork: true } })).status, 400);
  assert.equal((await api.post({ ...restorePayload(event), eventId: 'missing' })).status, 404);
  assert.equal(api.state.writeCount, writes);
});

test('restoring mechanic work after process completion preserves the completed process and queues only the mechanic', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-28T08:00:00Z') });
  const api = testApi();
  const task = restorationTask({ kinds: ['zmiana-formy', 'rozruch'], teams: ['mechanics', 'process'] });
  const event = await completeRestorationTask(api, task, '2026-09-28');
  context.mock.timers.setTime(Date.parse('2026-09-28T09:00:00Z'));
  assert.equal((await api.post({ action: 'mutateTask', planDate: '2026-09-28', taskId: task.id,
    mutation: { setTeamDone: { team: 'process', done: true } } })).status, 200);
  const restored = await (await api.post(restorePayload(event))).json();
  const { tasks } = await (await api.get('?date=2026-09-28&sync=1')).json();
  assert.equal(workProgress.isProductionTeamDone(tasks.find(item => item.id === task.id), 'process'), true);
  const pending = tasks.find(item => item.id === restored.restoredTaskId);
  assert.deepEqual(pending.teams, ['mechanics']);
  assert.equal(pending.done, false);
  const completed = (await (await api.get('?recentCompleted=1')).json()).completed;
  assert.equal(completed.filter(item => item.team === 'mechanics').length, 0);
  assert.equal(completed.filter(item => item.team === 'process').length, 1);
});

test('parallel restorations create just one pending task and a failed write leaves completion intact', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-28T08:00:00Z') });
  const api = testApi();
  const task = restorationTask();
  const event = await completeRestorationTask(api, task, '2026-09-28');
  api.state.failWrite = true;
  const failed = await api.post(restorePayload(event));
  assert.equal(failed.status, 400);
  assert.equal((await failed.json()).code, 'PREPARATION_SAVE_FAILED');
  api.state.failWrite = false;
  let { tasks } = await (await api.get('?date=2026-09-28&sync=1')).json();
  assert.equal(tasks.length, 1);
  assert.equal(workProgress.isProductionTeamDone(tasks[0], 'mechanics'), true);
  assert.equal(taskLifecycle.productionWorkEvents(tasks[0].notes)[0].revertedAt, undefined);
  const results = await Promise.all([api.post(restorePayload(event)), api.post(restorePayload(event))]);
  assert.ok(results.every(result => result.status === 200));
  ({ tasks } = await (await api.get('?date=2026-09-28&sync=1')).json());
  assert.equal(tasks.length, 1);
  assert.equal(workProgress.isProductionTeamDone(tasks[0], 'mechanics'), false);
});

test('dated legacy completion without a work event can be restored without fabricating another completion', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-28T08:00:00Z') });
  const api = testApi();
  const task = restorationTask({ done: true,
    teamProgress: { mechanics: { completedAt: '2026-09-28T07:00:00Z', completedBy: 'Legacy worker' } } });
  assert.equal((await api.post({ action: 'savePlan', planDate: '2026-09-28', tasks: [task] })).status, 200);
  const event = (await (await api.get('?recentCompleted=1')).json()).completed[0];
  assert.equal(event.completedBy, 'Legacy worker');
  assert.equal((await api.post(restorePayload(event))).status, 200);
  const { tasks } = await (await api.get('?date=2026-09-28&sync=1')).json();
  assert.equal(tasks[0].done, false);
  assert.equal((await (await api.get('?recentCompleted=1')).json()).completed.length, 0);
});

test('old plan rows are removed only after chart summary and machine state survive', async () => {
  const api=testApi();
  const today=planDates.getWarsawProductionPlanDate();
  const reportTasks=[{id:'work-1',station:'WTR 10',kinds:['zmiana-formy'],teams:['mechanics'],notes:{},done:true}];
  for(let day=1;day<=8;day++) api.db.przygotowanie_produkcji_history.push({
    plan_date:`2020-01-${String(day).padStart(2,'0')}`,tasks:structuredClone(reportTasks)
  });
  api.db.przygotowanie_produkcji_sessions.push(
    {id:'old-session',session_date:'2020-01-01',updated_at:'original'},
    {id:'current-session',session_date:today,updated_at:'original'}
  );
  const machine={task_key:'__machine_state__:wtr10',station:'WTR 10',is_current_plan:false,
    kinds:[],teams:[],notes:{__machineAt:'2020-01-01T10:00:00Z'},done:false};
  api.db.przygotowanie_produkcji_tasks.push({id:'old-machine',session_id:'old-session',...machine});

  await api.get('?history=1');
  assert.ok(api.db.przygotowanie_produkcji_sessions.some(session=>session.id==='old-session'));
  const saved=taskLifecycle.productionSummaryFromTasks(api.db.przygotowanie_produkcji_history[0].tasks);
  assert.equal(saved.assignments,1);
  assert.equal(saved.kinds['zmiana-formy'].done,1);
  assert.match(saved.sourceDigest,/^[a-f0-9]{64}$/);

  api.db.przygotowanie_produkcji_tasks.push({id:'current-machine',session_id:'current-session',
    ...machine,notes:{__machineAt:'2026-09-27T10:00:00Z'}});
  await api.get('?history=1');
  assert.equal(api.db.przygotowanie_produkcji_sessions.some(session=>session.id==='old-session'),false);
  assert.equal(api.db.przygotowanie_produkcji_tasks.some(task=>task.session_id==='old-session'),false);
  assert.deepEqual(taskLifecycle.productionSummaryFromTasks(api.db.przygotowanie_produkcji_history[0].tasks),saved);
  assert.equal((await api.post({action:'savePlan',planDate:'2020-01-01',tasks:[]})).status,410);
});

test('history cleanup never retires the permanent settings session', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-28T09:00:00Z') });
  const api = testApi();
  api.db.przygotowanie_produkcji_history.push({
    plan_date: '2000-01-01',
    tasks: [{ id: '__recurring_tasks__', station: 'USTAWIENIA', kinds: [], teams: [], notes: {}, done: false }]
  });
  api.db.przygotowanie_produkcji_sessions.push(
    { id: 'settings-session', session_date: '2000-01-01', updated_at: 'settings-version' },
    { id: 'current-session', session_date: '2026-09-28', updated_at: 'current-version' }
  );
  api.db.przygotowanie_produkcji_tasks.push({
    id: 'recurring-settings',
    session_id: 'settings-session',
    task_key: '__recurring_tasks__',
    station: 'USTAWIENIA',
    kinds: [],
    teams: [],
    notes: { recurringTasks: [{ id: 'weekly', title: 'Kontrola', weekdays: [1], teams: ['technician'], active: true }] },
    done: false
  });

  assert.equal((await api.get('?history=1')).status, 200);
  assert.ok(api.db.przygotowanie_produkcji_sessions.some(session => session.id === 'settings-session'));
  assert.ok(api.db.przygotowanie_produkcji_tasks.some(task => task.id === 'recurring-settings'));
  assert.equal(taskLifecycle.productionSummaryFromTasks(api.db.przygotowanie_produkcji_history[0].tasks), null);
});

test('recent completions exclude old and future days even when only a few production dates exist', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-28T09:00:00Z') });
  const api = testApi();
  for (const day of ['2026-09-01', '2026-09-21', '2026-09-22', '2026-09-28', '2026-09-29']) {
    const event = { id: `task:${day}:mechanics:${day}T10:00:00Z`, team: 'mechanics', kinds: ['zmiana-formy'],
      completedAt: `${day}T10:00:00Z`, completedBy: `Worker ${day}` };
    api.db.przygotowanie_produkcji_history.push({ plan_date: day, tasks: [{
      id: `task:${day}`, station: 'WTR 10', detail: 'Product', kinds: event.kinds, teams: ['mechanics'],
      done: true, teamProgress: { mechanics: event }, notes: taskLifecycle.appendProductionWorkEvent({}, event)
    }] });
  }
  const result = await api.get('?recentCompleted=1');
  assert.equal(result.status, 200);
  const { completed } = await result.json();
  assert.deepEqual(completed.map(item => item.planDate), ['2026-09-28', '2026-09-22']);
  assert.deepEqual(completed.map(item => item.completedBy), ['Worker 2026-09-28', 'Worker 2026-09-22']);
  assert.equal(completed[1].completedAt, '2026-09-22T10:00:00Z');
  api.state.isAdmin = false;
  api.state.preparationTeams = ['process'];
  assert.equal((await (await api.get('?recentCompleted=1')).json()).completed.length, 0);
});

test('selected sessions do not mix plans; a late completion belongs to the actual day', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-08T10:00:00Z') });
  const api = testApi();
  for (const [planDate, id] of [['2026-12-07', 'monday'], ['2026-12-08', 'tuesday']]) {
    const task = { ...toolroomSource(), id, kinds: ['zmiana-formy'], teams: ['mechanics'], notes: {}, teamProgress: {}, done: false };
    assert.equal((await api.post({ action: 'savePlan', planDate, tasks: [task] })).status, 200);
  }
  const get = async query => (await api.get(query)).json();
  assert.deepEqual((await get('?date=2026-12-07')).tasks.map(t => t.id), ['monday']);
  assert.deepEqual((await get('?date=2026-12-08')).tasks.map(t => t.id), ['tuesday']);
  assert.deepEqual((await get('?date=2026-12-06')).tasks, []);
  assert.equal((await api.post({ action: 'mutateTask', planDate: '2026-12-07', taskId: 'monday',
    mutation: { setTeamDone: { team: 'mechanics', done: true } } })).status, 200);
  const query = '?recentCompleted=1&byCompletionDay=1';
  const events = (await get(query)).completed;
  assert.deepEqual(events.map(e => [e.taskId, e.planDate, planDates.getWarsawProductionPlanDate(new Date(e.completedAt))]),
    [['monday', '2026-12-07', '2026-12-08']]);
  assert.deepEqual((await get('?recentCompleted=1')).completed, []);
  api.state.isAdmin = false;
  api.state.preparationTeams = ['graphics'];
  assert.deepEqual((await get(query)).completed, []);
});

test('calendar week cleanup preserves older chart numbers and leaves recent details intact', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-28T09:00:00Z') });
  const api = testApi();
  const event = { id: 'completed-old', team: 'mechanics', kinds: ['zmiana-formy'],
    completedAt: '2026-09-21T10:00:00Z', completedBy: 'Mechanik' };
  const oldTasks = [{ id: 'old-work', station: 'WTR 10', kinds: event.kinds, teams: ['mechanics'],
    done: true, teamProgress: { mechanics: event }, notes: taskLifecycle.appendProductionWorkEvent({}, event)
  }, { id: 'missed', station: 'ZADANIE CYKLICZNE', kinds: ['inne'], teams: ['technician'],
    notes: {}, done: false }];
  const expected = taskLifecycle.summarizeProductionDay(oldTasks, '2026-09-21');
  api.db.przygotowanie_produkcji_history.push(
    { plan_date: '2026-09-21', tasks: structuredClone(oldTasks) },
    { plan_date: '2026-09-22', tasks: structuredClone(oldTasks) }
  );
  api.db.przygotowanie_produkcji_sessions.push({ id: 'current-session', session_date: '2026-09-28', updated_at: 'initial' });
  const response = await api.get('?history=1');
  assert.equal(response.status, 200);
  const history = (await response.json()).history;
  const summary = history.find(day => day.plan_date === '2026-09-21').summary;
  assert.equal(summary.assignments, expected.assignments);
  assert.equal(summary.completedEvents, expected.completedEvents);
  assert.equal(summary.missedRecurring, 1);
  assert.deepEqual(summary.kinds, expected.kinds);
  assert.deepEqual(history.find(day => day.plan_date === '2026-09-21').tasks, []);
  assert.deepEqual(api.db.przygotowanie_produkcji_history[1].tasks, oldTasks);
  const repeated = (await (await api.get('?history=1')).json()).history;
  assert.deepEqual(repeated.find(day => day.plan_date === '2026-09-21').summary, summary);
});

test('bounded history cleanup progresses past already compacted days without losing charts', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-28T09:00:00Z') });
  const api = testApi();
  const tasks = [{ id: 'work', station: 'WTR 10', kinds: ['zmiana-formy'], teams: ['mechanics'], notes: {}, done: true }];
  for (let number = 1; number <= 12; number += 1) {
    api.db.przygotowanie_produkcji_history.push({ plan_date: `2026-09-${String(number).padStart(2, '0')}`, tasks: structuredClone(tasks) });
  }
  await api.get('?history=1');
  const compacted = () => api.db.przygotowanie_produkcji_history
    .filter(day => taskLifecycle.productionSummaryFromTasks(day.tasks));
  assert.equal(compacted().length, 10);
  await api.get('?history=1');
  assert.equal(compacted().length, 12);
  assert.equal(compacted().reduce((total, day) => total + taskLifecycle.productionSummaryFromTasks(day.tasks).kinds['zmiana-formy'].done, 0), 12);
});

test('settings can be saved before any plan exists and are loaded again globally', async () => {
  const api=testApi();
  const response=await api.save('graphics',{enabled:true,text:'Wzór ma być zatwierdzony.'});
  assert.equal(response.status,200);
  const data=await (await api.get()).json();
  assert.equal(data.session,null);
  assert.deepEqual(data.tasks,[]);
  assert.deepEqual(data.teamComments.graphics,{enabled:true,text:'Wzór ma być zatwierdzony.',showQuantity:true});
  assert.equal(api.db.przygotowanie_produkcji_sessions[0].session_date,'2000-01-01');
  assert.equal(api.db.przygotowanie_produkcji_history.length,0);
});

test('saving one group preserves other groups and engineer settings', async () => {
  const api=testApi();
  await api.post({action:'saveProcessEngineers',processEngineerRoster:[{name:'Testowy inżynier',shift:'2',active:true}]});
  const session=api.db.przygotowanie_produkcji_sessions[0];
  const roster=cloneRow(api.db.przygotowanie_produkcji_tasks[0]);
  const savedSession=cloneRow(session);
  await api.save('mechanics',{enabled:true,text:'Komentarz mechanika'});
  await api.save('graphics',{enabled:true,text:'Komentarz grafika'});
  await api.save('mechanics',{enabled:false,text:'Komentarz mechanika'});
  const data=await (await api.get()).json();
  assert.equal(data.teamComments.graphics.text,'Komentarz grafika');
  assert.equal(data.teamComments.mechanics.enabled,false);
  assert.equal(data.teamComments.mechanics.text,'Komentarz mechanika');
  assert.deepEqual(api.db.przygotowanie_produkcji_tasks.find(row=>row.task_key==='__process_engineers__'),roster);
  assert.deepEqual(session,savedSession);
  assert.equal(api.db.przygotowanie_produkcji_tasks.filter(row=>row.task_key===`${TEAM_COMMENT_KEY_PREFIX}mechanics`).length,1);
});

const cloneRow=value=>structuredClone(value);

test('deleted comments stay deleted after reload and roster saves', async () => {
  const api=testApi();
  await api.save('process',{enabled:false,text:''});
  await api.post({action:'saveProcessEngineers',processEngineerRoster:[{name:'Inna osoba',shift:'1',active:true}]});
  const data=await (await api.get()).json();
  assert.deepEqual(data.teamComments.process,{enabled:false,text:'',showQuantity:false});
});

test('unchanged plan polling skips shared settings until the periodic settings refresh', async () => {
  const api=testApi();
  const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Warsaw'}).format(new Date());
  api.db.przygotowanie_produkcji_sessions.push({id:'daily',session_date:date,updated_at:'version-1'});
  await api.save('process',{enabled:true,text:'Nowa wspólna instrukcja'});
  const fastPoll=await (await api.get('?sync=1&since=version-1%7Cedit')).json();
  assert.equal(fastPoll.unchanged,true);
  assert.equal(fastPoll.teamComments,undefined);
  const settingsPoll=await (await api.get('?sync=1&since=version-1%7Cedit&settings=1')).json();
  assert.equal(settingsPoll.unchanged,true);
  assert.equal(settingsPoll.teamComments.process.text,'Nowa wspólna instrukcja');
});

test('invalid requests and access restrictions never write settings', async () => {
  const api=testApi();
  assert.equal((await api.save('unknown',{enabled:true,text:'tekst'})).status,400);
  assert.equal((await api.save('mechanics',{enabled:true,text:' '})).status,400);
  api.state.isAdmin=false;api.state.preparationTeams=['mechanics'];
  assert.equal((await api.save('mechanics',{enabled:true,text:'tekst'})).status,403);
  api.state.isAdmin=true;api.state.allowed=false;
  assert.equal((await api.save('mechanics',{enabled:true,text:'tekst'})).status,403);
  api.state.allowed=true;api.state.user=null;
  assert.equal((await api.save('mechanics',{enabled:true,text:'tekst'})).status,401);
  assert.equal(api.db.przygotowanie_produkcji_sessions.length,0);
  assert.equal(api.db.przygotowanie_produkcji_tasks.length,0);
});

test('API exposes scoped preparation access and protects history from workers without writes', async () => {
  const api=testApi();
  api.state.isAdmin=false;
  api.state.preparationTeams=['mechanics','additional'];
  const data=await(await api.get()).json();
  assert.deepEqual(data.access,{isAdmin:false,teams:['mechanics','additional'],materialAccess:'none'});

  const writesBefore=api.state.writeCount;
  const denied=await api.get('?history=1');
  assert.equal(denied.status,403);
  assert.equal((await denied.json()).code,'FORBIDDEN');
  assert.equal(api.state.writeCount,writesBefore);

  api.state.isAdmin=true;
  const adminResponse=await api.get('?history=1');
  assert.equal(adminResponse.status,200);
  const adminData=await adminResponse.json();
  assert.deepEqual(adminData.access,{isAdmin:true,teams:[...comments.PRODUCTION_TEAMS],materialAccess:'edit'});
});

test('material access separates none, read and edit without broadening worker writes', async () => {
  const api=testApi();
  const active={
    ...toolroomSource(),
    id:'material-active',
    kinds:['inne'],
    teams:[],
    notes:{},
    material:'PP GBX',
    materialType:'PP',
    source:'Silos 1',
    dryer:'S-1',
    temperature:'80'
  };
  const inactive={...active,id:'material-inactive',isCurrentPlan:false};
  const planned={...active,id:'material-planned',planGroup:'planned'};
  const header={...active,id:'material-header',station:'ST 1',detail:'PANELE SE'};
  assert.equal((await api.post({action:'savePlan',tasks:[active,inactive,planned,header]})).status,200);

  api.state.isAdmin=false;
  api.state.preparationTeams=[];
  api.state.materialAccess='none';
  let data=await(await api.get()).json();
  assert.equal(data.access.materialAccess,'none');
  assert.deepEqual(
    ['material','materialType','source','dryer','temperature'].map(key=>data.tasks.find(task=>task.id===active.id)[key]),
    ['','','','','']
  );

  const maskedSyncVersion=data.syncVersion;
  api.state.materialAccess='read';
  data=await(await api.get('?sync=1&since='+encodeURIComponent(maskedSyncVersion))).json();
  assert.notEqual(data.unchanged,true);
  assert.equal(data.tasks.find(task=>task.id===active.id).material,'PP GBX');
  const writesBeforeReadAttempt=api.state.writeCount;
  const readDenied=await api.post({
    action:'mutateTask',
    taskId:active.id,
    mutation:{fields:{material:'ABS'}}
  });
  assert.equal(readDenied.status,403);
  assert.equal((await readDenied.json()).code,'MATERIAL_EDIT_FORBIDDEN');
  assert.equal(api.state.writeCount,writesBeforeReadAttempt);

  api.state.materialAccess='edit';
  const edited=await api.post({
    action:'mutateTask',
    taskId:active.id,
    mutation:{fields:{
      material:'ABS NOVODUR',
      materialType:'ABS',
      source:'Silos 2',
      dryer:'S-2',
      temperature:'80'
    }}
  });
  assert.equal(edited.status,200);
  const editedTask=(await edited.json()).task;
  assert.deepEqual(
    ['material','materialType','source','dryer','temperature'].map(key=>editedTask[key]),
    ['ABS NOVODUR','ABS','Silos 2','S-2','80']
  );

  const writesBeforeSmuggling=api.state.writeCount;
  const invalidBodies=[
    {status:400,body:{action:'mutateTask',taskId:active.id,mutation:{fields:{}}}},
    {status:400,body:{action:'mutateTask',taskId:active.id,mutation:{fields:{material:123}}}},
    {status:400,body:{action:'mutateTask',taskId:active.id,mutation:{fields:{material:'X'.repeat(241)}}}},
    {status:400,body:{action:'mutateTask',taskId:active.id,mutation:{fields:{material:'ABS',detail:'Podmiana'}}}},
    {status:403,body:{action:'mutateTask',taskId:active.id,mutation:{fields:{material:'ABS'},addTeams:['mechanics']}}},
    {status:403,body:{action:'mutateTask',taskId:active.id,mutation:{fields:{material:'ABS'},setTeamDone:{team:'mechanics',done:true}}}},
    {status:403,body:{action:'mutateTask',taskId:active.id,mutation:{fields:{material:'ABS'}},tasks:[]}},
    {status:403,body:{action:'savePlan',tasks:[]}},
    {status:403,body:{action:'updateTask',task:{...active,material:'ABS'}}}
  ];
  for(const entry of invalidBodies) {
    assert.equal((await api.post(entry.body)).status,entry.status,JSON.stringify(entry.body));
  }
  assert.equal(api.state.writeCount,writesBeforeSmuggling);

  for(const taskId of [inactive.id,planned.id,header.id]) {
    const response=await api.post({
      action:'mutateTask',
      taskId,
      mutation:{fields:{material:'Niedozwolone'}}
    });
    assert.equal(response.status,409,taskId);
    assert.equal((await response.json()).code,'MATERIAL_TASK_FORBIDDEN');
  }
});

test('database failures are reported without pretending the comment was saved', async () => {
  const api=testApi();api.state.failWrite=true;
  const result=await api.save('mechanics',{enabled:true,text:'Komentarz'});
  assert.equal(result.status,400);
  assert.match((await result.json()).message,/błąd zapisu/);
});

test('legacy settings retain the existing quantity visibility for each group', () => {
  const settings=normalizeTeamComments({mechanics:{enabled:false,text:'Własny tekst'}});
  assert.deepEqual(Object.keys(settings).filter(team=>settings[team].showQuantity),['distribution','graphics','additional']);
  assert.equal(settings.mechanics.text,'Własny tekst');
  assert.equal(settings.mechanics.enabled,false);
});

test('quantity visibility is independent from automatic comments for every group', () => {
  const task={station:'WTR 45',quantity:'1980',norm:'1120'};
  for(const team of comments.PRODUCTION_TEAMS) {
    for(const enabled of [true,false]) {
      for(const showQuantity of [true,false]) {
        const settings=normalizeTeamComments({[team]:{enabled,text:'Tekst grupy',showQuantity}});
        assert.equal(comments.productionMetricsForTask(settings,team,task),showQuantity?'Ilość: 1980 | Norma: 1120':'');
        assert.equal(teamCommentForTask(settings,team,task.station),enabled?'Tekst grupy':'');
        assert.equal(comments.productionMetricsForTask(settings,team,{...task,station:'ZADANIE DODATKOWE'}),'');
      }
    }
  }
  const settings=defaultTeamComments();
  assert.equal(comments.productionMetricsForTask(settings,'distribution',{...task,quantity:'0',norm:'0'}),'Ilość: 0 | Norma: 0');
  assert.equal(comments.productionMetricsForTask(settings,'distribution',{...task,quantity:'',norm:''}),'Ilość: --- | Norma: ---');
});

test('quantity visibility persists and old clients cannot reset it by editing only the comment', async () => {
  const api=testApi();
  await api.save('mechanics',{enabled:false,text:'',showQuantity:true});
  await api.save('distribution',{enabled:true,text:'Sprawdź materiał',showQuantity:false});
  let data=await(await api.get()).json();
  assert.equal(data.teamComments.mechanics.showQuantity,true);
  assert.equal(data.teamComments.distribution.showQuantity,false);
  assert.equal(data.teamComments.graphics.showQuantity,true);
  await api.save('mechanics',{enabled:true,text:'Nowy tekst ze starszej karty przeglądarki'});
  await api.save('distribution',{enabled:false,text:''});
  data=await(await api.get()).json();
  assert.equal(data.teamComments.mechanics.showQuantity,true);
  assert.equal(data.teamComments.distribution.showQuantity,false);
  assert.equal(data.teamComments.mechanics.text,'Nowy tekst ze starszej karty przeglądarki');
});

test('invalid quantity flags are rejected before writing', async () => {
  const api=testApi();
  for(const showQuantity of ['false',1,null]) {
    assert.equal((await api.save('mechanics',{enabled:false,text:'',showQuantity})).status,400);
  }
  assert.equal(api.db.przygotowanie_produkcji_sessions.length,0);
});

test('all actual copy paths use the same saved quantity switch', async () => {
  const pageFile=fileURLToPath(new URL('../../app/(main)/przygotowanie-produkcji/page.tsx',import.meta.url));
  const page=readFileSync(pageFile,'utf8');
  const start=page.indexOf('  const copyQueueTask =');
  const end=page.indexOf('\n  if (!preparationAccess)',start);
  assert.ok(start>=0&&end>start);
  const source=`export function createCopies(deps) { const { navigator, window, taskMetrics, taskComment, kindsForTeam, workKinds, isManualTask, setCopiedQueueTask } = deps; ${page.slice(start,end)} return {copyQueueTask,copyTeamQueue,copyProcessEngineerQueue}; }`;
  const mod=new Module(pageFile);
  mod.require=id=>{throw Error(`Unexpected copy dependency: ${id}`);};
  mod._compile(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,pageFile);
  const task={id:'test-task',station:'WTR 45',detail:'TEST',quantity:'1980',norm:'1120',kinds:['rozruch'],notes:{}};
  let copied='';
  for(const showQuantity of [false,true]) {
    const settings=normalizeTeamComments(Object.fromEntries(comments.PRODUCTION_TEAMS.map(team=>[team,{enabled:false,text:'',showQuantity}])));
    const api=mod.exports.createCopies({
      navigator:{clipboard:{writeText:async text=>{copied=text;}}},window:{setTimeout:()=>{}},
      taskMetrics:(item,team)=>comments.productionMetricsForTask(settings,team,item),
      taskComment:(item,team)=>teamCommentForTask(settings,team,item.station),
      kindsForTeam:item=>item.kinds,workKinds:[{id:'rozruch',label:'Rozruch'}],
      isManualTask:item=>item.station==='ZADANIE DODATKOWE',setCopiedQueueTask:()=>{}
    });
    for(const team of comments.PRODUCTION_TEAMS) {
      await api.copyQueueTask(task,team);
      assert.equal(copied.includes('Ilość: 1980 | Norma: 1120'),showQuantity,`single: ${team}`);
      await api.copyTeamQueue(team,[task]);
      assert.equal(copied.includes('Ilość: 1980 | Norma: 1120'),showQuantity,`column: ${team}`);
    }
    await api.copyProcessEngineerQueue('Test',[task]);
    assert.equal(copied.includes('Ilość: 1980 | Norma: 1120'),showQuantity,'engineer column');
    await api.copyQueueTask({...task,station:'ZADANIE DODATKOWE'},'process');
    assert.equal(copied.includes('Ilość:'),false);
  }
});

const toolroomSource = () => ({id:'source-1',station:'WTR 49',detail:'MANETA BOSCH (9001434742)',quantity:'1980',norm:'1120',isCurrentPlan:true,planGroup:'standard',highlighted:false,kinds:['forma-narzedziownia'],teams:['mechanics','process'],notes:{mechanics:'Zdjąć formę'},done:false,material:'PP',materialType:'',source:'',dryer:'',temperature:''});

test('mechanic can select sending a form without editing other plan fields', async () => {
  const api = testApi();
  const source = { ...toolroomSource(), kinds: ['rozruch'], teams: ['process'], notes: { process: 'Keep this note' } };
  assert.equal((await api.post({ action: 'savePlan', tasks: [source] })).status, 200);
  api.state.isAdmin = false;
  api.state.preparationTeams = ['mechanics'];
  const response = await api.post({ action: 'mutateTask', taskId: source.id, mutation: { setToolroomWork: { kind: 'forma-narzedziownia', enabled: true } } });
  assert.equal(response.status, 200, await response.clone().text());
  const result = await (await api.get()).json();
  const saved = result.tasks.find(task => task.id === source.id);
  assert.deepEqual(saved.kinds, ['rozruch', 'forma-narzedziownia']);
  assert.deepEqual(saved.teams, ['process', 'mechanics']);
  assert.equal(saved.notes.process, 'Keep this note');
  assert.equal(saved.detail, source.detail);
  assert.equal(saved.done, false);
  assert.equal(result.tasks.filter(toolroom.isToolroomReturnTask).length, 1);
});

test('direct return selection persists once, remains unfinished, and gates process completion', async () => {
  const api = testApi();
  const source = { ...toolroomSource(), kinds: ['rozruch'], teams: ['process'], notes: {} };
  await api.post({ action: 'savePlan', tasks: [source] });
  api.state.isAdmin = false;
  api.state.preparationTeams = ['mechanics'];
  const returnId = toolroom.toolroomReturnId(source.id);
  const select = enabled => api.post({ action: 'mutateTask', taskId: returnId, mutation: { setToolroomWork: { kind: 'powrot-formy-narzedziownia', enabled } } });
  const responses = await Promise.all([select(true), select(true)]);
  for (const response of responses) assert.equal(response.status, 200, await response.clone().text());
  let result = await (await api.get()).json();
  assert.equal(result.tasks.filter(toolroom.isToolroomReturnTask).length, 1);
  assert.equal(result.tasks.find(task => task.id === returnId).done, false);
  assert.deepEqual(result.tasks.find(task => task.id === returnId).teams, ['mechanics']);
  assert.equal(result.tasks.find(task => task.id === source.id).toolroomReturnDone, false);
  assert.deepEqual(result.tasks.find(task => task.id === source.id).kinds, ['rozruch']);
  api.state.preparationTeams = ['process'];
  assert.equal((await api.post({ action: 'mutateTask', taskId: source.id, mutation: { setTeamDone: { team: 'process', done: true } } })).status, 409);
  assert.equal((await api.post({ action: 'mutateTask', taskId: returnId, mutation: { setTeamDone: { team: 'process', done: true } } })).status, 409);
  api.state.preparationTeams = ['mechanics'];
  assert.equal((await api.post({ action: 'mutateTask', taskId: returnId, mutation: { setTeamDone: { team: 'mechanics', done: true } } })).status, 200);
  assert.equal((await select(true)).status, 200);
  result = await (await api.get()).json();
  assert.equal(result.tasks.find(task => task.id === returnId).teamProgress.mechanics, undefined);
  assert.equal(result.tasks.find(task => task.id === returnId).done, false);
  assert.equal(taskLifecycle.productionWorkEvents(result.tasks.find(task => task.id === returnId).notes).filter(event => !event.revertedAt).length, 1);
  assert.equal((await api.post({ action: 'mutateTask', taskId: returnId, mutation: { setTeamDone: { team: 'mechanics', done: true } } })).status, 200);
  api.state.preparationTeams = ['process'];
  assert.equal((await api.post({ action: 'mutateTask', taskId: returnId, mutation: { setTeamDone: { team: 'process', done: true } } })).status, 409);
  assert.equal((await api.post({ action: 'mutateTask', taskId: source.id, mutation: { setTeamDone: { team: 'process', done: true } } })).status, 200);
  api.state.preparationTeams = ['mechanics'];
  assert.equal((await select(false)).status, 200);
  result = await (await api.get()).json();
  assert.deepEqual(result.tasks.find(task => task.id === returnId).teams, []);
  assert.equal((await select(true)).status, 200);
  result = await (await api.get()).json();
  assert.equal(result.tasks.filter(toolroom.isToolroomReturnTask).length, 1);
  assert.equal(result.tasks.find(task => task.id === returnId).done, false);
  assert.equal(result.tasks.find(task => task.id === source.id).done, false);
});

test('toolroom permission rejects other teams and malformed or broadened mutations without writes', async () => {
  const api = testApi();
  api.state.isAdmin = false;
  const valid = { kind: 'forma-narzedziownia', enabled: true };
  for (const team of ['distribution', 'process', 'technician', 'graphics', 'additional']) {
    api.state.preparationTeams = [team];
    assert.equal((await api.post({ action: 'mutateTask', taskId: 'source-1', mutation: { setToolroomWork: valid } })).status, 403);
  }
  api.state.preparationTeams = ['mechanics'];
  for (const invalid of [null, {}, { ...valid, enabled: 'true' }, { ...valid, kind: 'rozruch' }, { ...valid, teams: ['graphics'] }]) {
    assert.equal((await api.post({ action: 'mutateTask', taskId: 'source-1', mutation: { setToolroomWork: invalid } })).status, 400);
  }
  for (const extra of [{ fields: { detail: 'Replaced' } }, { addTeams: ['graphics'] }, { clearWork: true }, { setTeamDone: { team: 'process', done: true } }]) {
    assert.equal((await api.post({ action: 'mutateTask', taskId: 'source-1', mutation: { setToolroomWork: valid, ...extra } })).status, 403);
  }
  assert.equal(api.state.writeCount, 0);
});

test('toolroom selections cannot target cancelled, foreign-day or non-production parents', async () => {
  const api = testApi();
  const tasks = [
    { ...toolroomSource(), id: 'cancelled', kinds: ['anulowane'] },
    { ...toolroomSource(), id: 'manual', kinds: ['inne'], isCurrentPlan: false }
  ];
  await api.post({ action: 'savePlan', tasks });
  api.state.isAdmin = false;
  api.state.preparationTeams = ['mechanics'];
  for (const sourceId of ['cancelled', 'manual', 'missing-other-day']) {
    const response = await api.post({ action: 'mutateTask', taskId: toolroom.toolroomReturnId(sourceId), mutation: { setToolroomWork: { kind: 'powrot-formy-narzedziownia', enabled: true } } });
    assert.equal(response.status, 403);
  }
  assert.equal(api.db.przygotowanie_produkcji_tasks.filter(row => row.task_key.startsWith('toolroom-return:')).length, 0);
});

test('assigning the same station and task key ahead of time does not change yesterday or today', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-08T10:00:00Z') });
  const api = testApi();
  const dates = ['2026-12-07', '2026-12-08', '2026-12-09'];
  const read = async date => (await (await api.get('?date=' + date)).json()).tasks;
  for (const date of dates) {
    const task = { ...toolroomSource(), id: 'Plan-12', station: 'WTR 50', detail: 'MOTOR BRACKET',
      teams: [], kinds: [], notes: {}, teamProgress: {}, done: false };
    assert.equal((await api.post({ action: 'savePlan', planDate: date, fileName: 'Plan.xlsx', sheetName: 'Plan', tasks: [task] })).status, 200);
  }
  for (const [i, team] of ['mechanics', 'process', 'graphics'].entries()) {
    assert.equal((await api.post({ action: 'mutateTask', planDate: dates[i], taskId: 'Plan-12',
      mutation: { addTeams: [team] } })).status, 200);
  }
  for (const [i, team] of ['mechanics', 'process', 'graphics'].entries()) {
    assert.deepEqual((await read(dates[i])).map(t => t.teams), [[team]]);
  }
  context.mock.timers.setTime(Date.parse('2026-12-09T05:00:00Z'));
  assert.deepEqual((await read(dates[2])).map(t => t.teams), [['graphics']]);
});

test('API loads and edits the selected production day without changing another day', async () => {
  const api=testApi();
  const third={...toolroomSource(),detail:'PLAN 3 WRZEŚNIA',kinds:['rozruch'],teams:['process'],notes:{}};
  const fourth={...third,detail:'PLAN 4 WRZEŚNIA'};
  assert.equal((await api.post({action:'savePlan',planDate:'2026-09-03',tasks:[third],fileName:'03.xlsx',sheetName:'Plan'})).status,200);
  assert.equal((await api.post({action:'savePlan',planDate:'2026-09-04',tasks:[fourth],fileName:'04.xlsx',sheetName:'Plan'})).status,200);

  let thirdDay=await(await api.get('?date=2026-09-03')).json();
  let fourthDay=await(await api.get('?date=2026-09-04')).json();
  assert.equal(thirdDay.session.session_date,'2026-09-03');
  assert.equal(thirdDay.tasks[0].detail,'PLAN 3 WRZEŚNIA');
  assert.equal(fourthDay.session.session_date,'2026-09-04');
  assert.equal(fourthDay.tasks[0].detail,'PLAN 4 WRZEŚNIA');

  assert.equal((await api.post({action:'mutateTask',planDate:'2026-09-03',taskId:third.id,mutation:{setNotes:{process:'Edycja starego dnia'}}})).status,200);
  thirdDay=await(await api.get('?date=2026-09-03')).json();
  fourthDay=await(await api.get('?date=2026-09-04')).json();
  assert.equal(thirdDay.tasks[0].notes.process,'Edycja starego dnia');
  assert.equal(fourthDay.tasks[0].notes.process,undefined);
  assert.deepEqual(api.db.przygotowanie_produkcji_sessions.map(row=>row.session_date).sort(),['2026-09-03','2026-09-04']);
});

test('tomorrow inherits the plan and mounted form with a clean daily assignment slate', async (context) => {
  const api = testApi();
  const date = planDates.getWarsawProductionPlanDate();
  const task = { ...toolroomSource(), id: 'daily-form', kinds: ['zmiana-formy', 'rozruch'], teams: ['mechanics', 'process'], notes: {}, teamProgress: {}, done: false };
  assert.equal((await api.post({ action: 'savePlan', planDate: date, tasks: [task], fileName: 'plan.xlsx' })).status, 200);
  assert.equal((await api.post({ action: 'mutateTask', planDate: date, taskId: task.id, mutation: { setTeamDone: { team: 'mechanics', done: true } } })).status, 200);
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  context.mock.timers.enable({ apis: ['Date'], now: next.getTime() });
  const tomorrow = next.toISOString().slice(0, 10);
  const result = await (await api.get(`?date=${tomorrow}`)).json();
  assert.equal(result.session.session_date, tomorrow);
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].id, task.id);
  assert.equal(workProgress.isProductionTeamDone(result.tasks[0], 'mechanics'), false);
  assert.equal(workProgress.isProductionTeamDone(result.tasks[0], 'process'), false);
  assert.deepEqual(result.tasks[0].kinds, []);
  assert.deepEqual(result.tasks[0].teams, []);
  assert.deepEqual(result.tasks[0].notes, {});
  assert.equal(result.machineForms['WTR 49'].stage, 'mounted');
  assert.equal(result.machineForms['WTR 49'].detail, task.detail);
  const recent = await (await api.get('?recentCompleted=1')).json();
  assert.equal(recent.completed.length, 1);
  assert.equal(recent.completed[0].team, 'mechanics');
  assert.equal((await api.post({ action: 'mutateTask', planDate: tomorrow, taskId: task.id, mutation: { requeueKind: 'zmiana-formy' } })).status, 200);
  const requeued = await (await api.get(`?date=${tomorrow}`)).json();
  assert.equal(workProgress.isProductionTeamDone(requeued.tasks[0], 'mechanics'), false);
  assert.equal(taskLifecycle.productionWorkEvents(requeued.tasks[0].notes).length, 0);
  assert.equal((await (await api.get('?recentCompleted=1')).json()).completed.length, 1);
});

test('new day drops manual and toolroom work, generates due recurring tasks, and reload keeps new assignments', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-19T08:00:00Z') });
  const api = testApi();
  const source = { ...toolroomSource(), notes: { productionHall: 'hala-2', mechanics: 'Yesterday' } };
  const manual = { ...source, id: 'manual', isCurrentPlan: false, station: 'ZADANIE DODATKOWE', kinds: ['inne'], teams: ['mechanics'] };
  await api.post({ action: 'savePlan', tasks: [source, manual] });
  const definitions = [
    { id: 'daily', title: 'Daily job', weekdays: [1, 2], teams: ['mechanics'], active: true },
    { id: 'monday', title: 'Monday only', weekdays: [1], teams: ['process'], active: true }
  ];
  assert.equal((await api.post({ action: 'saveRecurringTasks', recurringTasks: definitions })).status, 200);
  const before = await (await api.get()).json();
  assert.equal(before.tasks.filter(task => task.station === 'ZADANIE CYKLICZNE').length, 2);
  assert.equal(before.tasks.filter(toolroom.isToolroomReturnTask).length, 1);
  context.mock.timers.setTime(Date.parse('2026-10-19T22:00:00Z'));
  const next = await (await api.get('?date=2026-10-20')).json();
  assert.equal(next.session.session_date, '2026-10-20');
  assert.deepEqual(next.tasks.map(task => task.id).sort(), [source.id, recurring.recurringTaskInstanceId('daily', '2026-10-20')].sort());
  assert.deepEqual(next.tasks.find(task => task.id === source.id).notes, { productionHall: 'hala-2' });
  assert.deepEqual(next.tasks.find(task => task.id === source.id).kinds, []);
  const mutation = { addKinds: ['regulacja'], addTeams: ['process'], setNotes: { process: 'Today' } };
  assert.equal((await api.post({ action: 'mutateTask', taskId: source.id, mutation })).status, 200);
  for (let repeat = 0; repeat < 2; repeat++) {
    const reload = await (await api.get('?date=2026-10-20')).json();
    assert.deepEqual(reload.tasks.find(task => task.id === source.id).kinds, ['regulacja']);
    assert.equal(reload.tasks.find(task => task.id === source.id).notes.process, 'Today');
    assert.equal(reload.tasks.filter(task => task.station === 'ZADANIE CYKLICZNE').length, 1);
  }
  const history = await (await api.get('?history=1')).json();
  assert.equal(taskLifecycle.summarizeProductionDay(history.history.find(item => item.plan_date === '2026-10-19').tasks, '2026-10-19').missedRecurring, 2);
});

test('new work on the same index preserves each completed occurrence and undo only reverts the last', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-19T08:00:00Z') });
  const api = testApi();
  const task = { ...toolroomSource(), kinds: ['rozruch'], teams: ['process'], notes: {} };
  await api.post({ action: 'savePlan', tasks: [task] });
  const mutate = mutation => api.post({ action: 'mutateTask', taskId: task.id, mutation });
  assert.equal((await mutate({ setTeamDone: { team: 'process', done: true } })).status, 200);
  context.mock.timers.setTime(Date.parse('2026-10-19T09:00:00Z'));
  assert.equal((await mutate({ addKinds: ['regulacja'], addTeams: ['process'] })).status, 200);
  let data = await (await api.get()).json();
  assert.deepEqual(data.tasks[0].kinds, ['regulacja']);
  assert.equal(data.tasks[0].done, false);
  assert.equal((await (await api.get('?recentCompleted=1')).json()).completed.length, 1);
  assert.equal((await mutate({ setTeamDone: { team: 'process', done: true } })).status, 200);
  context.mock.timers.setTime(Date.parse('2026-10-19T10:00:00Z'));
  assert.equal((await mutate({ requeueTeam: 'process' })).status, 200);
  data = await (await api.get()).json();
  assert.equal(data.tasks[0].done, false);
  assert.equal(taskLifecycle.productionWorkEvents(data.tasks[0].notes).filter(event => !event.revertedAt).length, 2);
  assert.equal((await mutate({ setTeamDone: { team: 'process', done: true } })).status, 200);
  data = await (await api.get()).json();
  const report = taskLifecycle.summarizeProductionDay(data.tasks, '2026-10-19');
  assert.equal(report.kinds.rozruch.done, 1);
  assert.equal(report.kinds.regulacja.done, 2);
  assert.equal((await mutate({ setTeamDone: { team: 'process', done: false } })).status, 200);
  assert.equal((await (await api.get('?recentCompleted=1')).json()).completed.length, 2);
  api.state.isAdmin = false;
  api.state.preparationTeams = ['process'];
  assert.equal((await mutate({ requeueTeam: 'process' })).status, 403);
});

test('legacy mounted form is preserved at rollover even without a separate machine-state record', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-20T08:00:00Z') });
  const api = testApi();
  api.db.przygotowanie_produkcji_sessions.push({ id: 'previous', session_date: '2026-10-19', updated_at: 'original' });
  api.db.przygotowanie_produkcji_tasks.push({ id: 'old-task', session_id: 'previous', task_key: 'legacy', station: 'WTR 10', detail: 'Product', is_current_plan: true,
    kinds: ['zmiana-formy', 'rozruch'], teams: ['mechanics', 'process'], done: false,
    notes: { [workProgress.PRODUCTION_TEAM_PROGRESS_NOTE_KEY]: { mechanics: { completedAt: '2026-10-19T08:00:00Z', completedBy: 'Test' } } } });
  const data = await (await api.get('?date=2026-10-20')).json();
  assert.deepEqual(data.tasks[0].teams, []);
  assert.equal(data.machineForms['WTR 10'].stage, 'mounted');
  assert.equal(data.machineForms['WTR 10'].detail, 'Product');
});

test('new colour confirmation replaces the old machine product and repairs an older persisted state', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-11T08:00:00Z') });
  const api = testApi();
  const old = { ...toolroomSource(), id: 'clipped', detail: 'TRAY HANDLE CLIPPED',
    kinds: ['zmiana-formy', 'rozruch'], teams: ['mechanics', 'process'], notes: {}, teamProgress: {}, done: false };
  await api.post({ action: 'savePlan', planDate: '2026-10-11', tasks: [old] });
  for (const team of ['mechanics', 'process']) {
    context.mock.timers.setTime(Date.now() + 1000);
    assert.equal((await api.post({ action: 'mutateTask', planDate: '2026-10-11', taskId: old.id,
      mutation: { setTeamDone: { team, done: true } } })).status, 200);
  }
  const initial = await (await api.get('?date=2026-10-11')).json();
  const oldState = initial.machineForms['WTR 49'];
  context.mock.timers.setTime(Date.parse('2026-10-12T08:00:00Z'));
  await api.get('?date=2026-10-12');
  const black = { ...old, id: 'black', detail: 'TRAY HANDLE BLACK', kinds: ['zmiana-koloru'], teams: ['process'] };
  await api.post({ action: 'savePlan', planDate: '2026-10-12', tasks: [black] });
  assert.equal((await api.post({ action: 'mutateTask', planDate: '2026-10-12', taskId: black.id,
    mutation: { setTeamDone: { team: 'process', done: true } } })).status, 200);
  let result = await (await api.get('?date=2026-10-12')).json();
  assert.equal(result.machineForms['WTR 49'].detail, black.detail);
  assert.equal(result.machineForms['WTR 49'].stage, 'started');
  const machine = api.db.przygotowanie_produkcji_tasks.find(row => row.session_id === result.session.id
    && row.task_key.startsWith('__machine_state__:'));
  machine.detail = old.detail;
  machine.notes.__machineAt = oldState.at;
  result = await (await api.get('?date=2026-10-12')).json();
  assert.equal(result.machineForms['WTR 49'].detail, black.detail);
  assert.equal(machine.detail, black.detail);
  const writes = api.state.writeCount;
  await api.get('?date=2026-10-12');
  assert.equal(api.state.writeCount, writes);
});

test('closing old work on the same station does not overwrite the current machine state', async context => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-13T08:00:00Z') });
  const api = testApi();
  const current = { ...toolroomSource(), id: 'current-product', detail: 'CURRENT PRODUCT',
    kinds: ['zmiana-koloru'], teams: ['process'], notes: {}, teamProgress: {}, done: false };
  const old = { ...current, id: 'old-product', detail: 'OLD PRODUCT', isCurrentPlan: false, kinds: ['rozruch'] };
  await api.post({ action: 'savePlan', planDate: '2026-10-13', tasks: [current, old] });
  for (const task of [current, old]) {
    context.mock.timers.setTime(Date.now() + 1000);
    assert.equal((await api.post({ action: 'mutateTask', planDate: '2026-10-13', taskId: task.id,
      mutation: { setTeamDone: { team: 'process', done: true } } })).status, 200);
  }
  const result = await (await api.get('?date=2026-10-13')).json();
  assert.equal(result.machineForms['WTR 49'].detail, current.detail);
  assert.equal(result.tasks.find(task => task.id === old.id).done, true);
});

test('API rejects impossible selected dates before creating a plan', async () => {
  const api=testApi();
  assert.equal((await api.get('?date=2026-02-30')).status,400);
  assert.equal((await api.post({action:'savePlan',planDate:'2026-02-30',tasks:[]})).status,400);
  assert.equal(api.db.przygotowanie_produkcji_sessions.length,0);
});

test('API saves completion per department and unlocks process only after preparation', async () => {
  const api=testApi();
  const task={
    ...toolroomSource(),
    id:'progress-1',
    kinds:['zmiana-formy'],
    teams:['mechanics','distribution','technician','process'],
    notes:{},
    teamProgress:{},
    done:false
  };
  assert.equal((await api.post({action:'savePlan',tasks:[task]})).status,200);

  const blocked=await api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'process',done:true}}});
  assert.equal(blocked.status,409);
  assert.deepEqual((await blocked.json()).waitingTeams,['mechanics','distribution','technician']);

  const preparationResponses=await Promise.all([
    api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'mechanics',done:true}}}),
    api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'distribution',done:true}}}),
    api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'technician',done:true}}})
  ]);
  assert.deepEqual(preparationResponses.map(response=>response.status),[200,200,200]);
  assert.equal((await api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'process',done:true}}})).status,200);

  let data=await(await api.get()).json();
  let saved=data.tasks.find(item=>item.id===task.id);
  assert.equal(saved.done,true);
  assert.deepEqual(Object.keys(saved.teamProgress).sort(),['distribution','distributionMaterials','distributionStation','mechanics','process','technician']);
  assert.ok(Object.values(saved.teamProgress).every(completion=>completion.completedBy==='Test'));
  assert.equal(saved.notes.__teamProgress,undefined);
  const raw=api.db.przygotowanie_produkcji_tasks.find(item=>item.task_key===task.id);
  assert.ok(raw.notes.__teamProgress.process);

  assert.equal((await api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'technician',done:false}}})).status,200);
  data=await(await api.get()).json();
  saved=data.tasks.find(item=>item.id===task.id);
  assert.equal(saved.done,false);
  assert.equal(saved.teamProgress.technician,undefined);
  assert.equal(saved.teamProgress.process,undefined);
});

test('API stores dispatcher stages independently and protects process readiness', async () => {
  const api=testApi();
  const task={...toolroomSource(),id:'staged-distribution',kinds:['inne'],teams:['distribution','process'],notes:{},teamProgress:{},done:false};
  assert.equal((await api.post({action:'savePlan',tasks:[task]})).status,200);
  api.state.isAdmin=false;
  api.state.preparationTeams=['distribution'];

  const invalid=await api.post({action:'mutateTask',taskId:task.id,mutation:{setDistributionStageDone:{stage:'unknown',done:true}}});
  assert.equal(invalid.status,400);
  const materials=await api.post({action:'mutateTask',taskId:task.id,mutation:{setDistributionStageDone:{stage:'materials',done:true}}});
  assert.equal(materials.status,200);
  let saved=(await materials.json()).task;
  assert.ok(saved.teamProgress.distributionMaterials);
  assert.equal(saved.teamProgress.distributionStation,undefined);
  assert.equal(saved.teamProgress.distribution,undefined);
  assert.equal(workProgress.canProductionTeamStart(saved,'process'),true);

  api.state.preparationTeams=['process'];
  assert.equal((await api.post({action:'mutateTask',taskId:task.id,mutation:{setDistributionStageDone:{stage:'station',done:true}}})).status,403);
  assert.equal((await api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'process',done:true}}})).status,200);

  api.state.preparationTeams=['distribution'];
  const station=await api.post({action:'mutateTask',taskId:task.id,mutation:{setDistributionStageDone:{stage:'station',done:true}}});
  assert.equal(station.status,200);
  saved=(await station.json()).task;
  assert.equal(saved.done,true);
  assert.ok(saved.teamProgress.distribution);
  assert.ok(saved.teamProgress.distributionStation);

  const reopened=await api.post({action:'mutateTask',taskId:task.id,mutation:{setDistributionStageDone:{stage:'materials',done:false}}});
  assert.equal(reopened.status,200);
  saved=(await reopened.json()).task;
  assert.equal(saved.done,false);
  assert.ok(saved.teamProgress.distributionStation);
  assert.equal(saved.teamProgress.distributionMaterials,undefined);
  assert.equal(saved.teamProgress.process,undefined);
  assert.equal((await (await api.get()).json()).tasks.find(item=>item.id===task.id).teamProgress.distributionStation.completedBy,'Test');

  api.state.isAdmin=true;
  const changed=await api.post({action:'mutateTask',taskId:task.id,mutation:{fields:{detail:'Inny produkt'}}});
  assert.equal(changed.status,200);
  saved=(await changed.json()).task;
  assert.equal(saved.teamProgress.distributionStation,undefined);
  assert.equal(saved.teamProgress.distributionMaterials,undefined);
});

test('all preparation columns retain completed green tasks at the end of their own queue', () => {
  for (const team of ['distribution', 'technician', 'additional']) {
    const base = { kinds: ['inne'], teams: [team, 'process'], done: false, teamProgress: {} };
    const completed = workProgress.setProductionTeamCompletion({}, team, true);
    const input = [
      { ...base, id: 'done-1', teamProgress: completed },
      { ...base, id: 'open-1' },
      { ...base, id: 'done-2', teamProgress: completed },
      { ...base, id: 'open-2' },
      { ...base, id: 'cancelled', kinds: ['anulowane'] },
      { ...base, id: 'other-team', teams: ['mechanics'] }
    ];
    assert.equal(workProgress.keepsProductionCompletedWorkInQueue(team), true);
    assert.deepEqual(workProgress.productionWorkQueueForTeam(input, team).map(task => task.id), ['open-1', 'open-2', 'done-1', 'done-2']);
    assert.deepEqual(input.map(task => task.id), ['done-1', 'open-1', 'done-2', 'open-2', 'cancelled', 'other-team']);
    const reopened = { ...input[0], teamProgress: workProgress.setProductionTeamCompletion(completed, team, false) };
    assert.deepEqual(workProgress.productionWorkQueueForTeam([reopened, ...input.slice(1)], team).map(task => task.id), ['done-1', 'open-1', 'open-2', 'done-2']);
  }
  const partial = { id: 'partial', teams: ['distribution', 'process'], kinds: ['inne'], done: false,
    teamProgress: workProgress.setProductionDistributionStageCompletion({}, 'materials', true) };
  assert.deepEqual(workProgress.productionWorkQueueForTeam([partial], 'distribution'), [partial]);
  assert.equal(workProgress.isProductionTeamDone(partial, 'distribution'), false);
  assert.equal(workProgress.canProductionTeamStart(partial, 'process'), true);
});

test('all preparation assignments disappear next day while the previous report stays unchanged', async (context) => {
  context.mock.timers.enable({apis:['Date'],now:Date.parse('2026-09-28T09:00:00Z')});
  const api=testApi();
  const day='2026-09-28';
  const base={...toolroomSource(),kinds:['rozruch'],notes:{distribution:'Przygotowac stanowisko'},teamProgress:{},done:false};
  const tasks=[
    {...base,id:'prepared',teams:['distribution','technician','process']},
    {...base,id:'partial',teams:['distribution','process']},
    {...base,id:'finished-tech',teams:['technician']},
    {...base,id:'pending-tech',teams:['technician']}
  ];
  assert.equal((await api.post({action:'savePlan',planDate:day,tasks})).status,200);
  for (const stage of ['materials','station']) {
    assert.equal((await api.post({action:'mutateTask',planDate:day,taskId:'prepared',mutation:{setDistributionStageDone:{stage,done:true}}})).status,200);
  }
  for (const taskId of ['prepared','finished-tech']) {
    assert.equal((await api.post({action:'mutateTask',planDate:day,taskId,mutation:{setTeamDone:{team:'technician',done:true}}})).status,200);
  }
  assert.equal((await api.post({action:'mutateTask',planDate:day,taskId:'partial',mutation:{setDistributionStageDone:{stage:'materials',done:true}}})).status,200);
  const before=await (await api.get(`?date=${day}`)).json();
  const reportBefore=taskLifecycle.summarizeProductionDay(before.tasks,day);
  assert.equal(reportBefore.completedEvents,3);
  const visible=(input,team,date)=>workProgress.productionWorkQueueForTeam(input.filter(task=>
    taskLifecycle.isProductionCompletionVisibleOnDate(team,workProgress.productionTeamCompletion(task,team),date,task.notes[taskLifecycle.PRODUCTION_LEGACY_COMPLETION_DAY_NOTE])),team);
  assert.deepEqual(visible(before.tasks,'distribution',day).map(task=>task.id),['partial','prepared']);
  assert.deepEqual(visible(before.tasks,'technician',day).map(task=>task.id),['pending-tech','prepared','finished-tech']);
  context.mock.timers.setTime(Date.parse('2026-09-28T22:00:00Z'));
  const nextDay='2026-09-29';
  const after=await (await api.get(`?date=${nextDay}`)).json();
  const snapshot=structuredClone(after.tasks);
  assert.deepEqual(visible(after.tasks,'distribution',nextDay).map(task=>task.id),[]);
  assert.deepEqual(visible(after.tasks,'technician',nextDay).map(task=>task.id),[]);
  assert.deepEqual(after.tasks,snapshot);
  assert.equal(workProgress.canProductionTeamStart(after.tasks.find(task=>task.id==='prepared'),'process'),false);
  assert.equal(workProgress.isProductionDistributionStageDone(after.tasks.find(task=>task.id==='partial'),'materials'),false);
  assert.ok(after.tasks.every(task => task.kinds.length === 0 && task.teams.length === 0));
  assert.equal(taskLifecycle.summarizeProductionDay(after.tasks,nextDay).completedEvents,0);
  const history=await (await api.get('?history=1')).json();
  assert.deepEqual(taskLifecycle.summarizeProductionDay(history.history.find(entry=>entry.plan_date===day).tasks,day),reportBefore);
  const page=readFileSync(fileURLToPath(new URL('../../app/(main)/przygotowanie-produkcji/page.tsx',import.meta.url)),'utf8');
  assert.match(page,/isProductionCompletionVisibleOnDate\(\s*team\.id,\s*productionTeamCompletion\(task, team\.id\),\s*selectedPlanDate,/);
});

test('legacy partial completions are kept on the original day instead of copied into tomorrow', async (context) => {
  context.mock.timers.enable({apis:['Date'],now:Date.parse('2026-09-29T09:00:00Z')});
  const api=testApi();
  api.db.przygotowanie_produkcji_sessions.push({id:'previous',session_date:'2026-09-28',updated_at:'original'});
  api.db.przygotowanie_produkcji_tasks.push({id:'old-task',session_id:'previous',task_key:'legacy-prepared',station:'WTR 10',detail:'Product',is_current_plan:true,
    kinds:['rozruch'],teams:['distribution','technician','process'],done:false,
    notes:{[workProgress.PRODUCTION_TEAM_PROGRESS_NOTE_KEY]:{distribution:true,technician:{completedAt:'2026-09-28T08:00:00Z',completedBy:'Test'}}}});
  const data=await (await api.get('?date=2026-09-29')).json();
  const task=data.tasks.find(item=>item.id==='legacy-prepared');
  assert.deepEqual(task.notes,{});
  assert.deepEqual(task.teamProgress,{});
  assert.equal(task.done,false);
  assert.equal(workProgress.canProductionTeamStart(task,'process'),false);
  const original = api.db.przygotowanie_produkcji_tasks.find(row => row.id === 'old-task');
  assert.equal(original.notes[workProgress.PRODUCTION_TEAM_PROGRESS_NOTE_KEY].distribution, true);
});

test('technology departments still move completed work out of the open queue', () => {
  for (const team of ['mechanics', 'process', 'graphics']) {
    const base = { teams: [team], kinds: ['inne'], done: false, teamProgress: {} };
    const input = [{ ...base, id: 'done', teamProgress: workProgress.setProductionTeamCompletion({}, team, true) }, { ...base, id: 'open' }];
    assert.equal(workProgress.keepsProductionCompletedWorkInQueue(team), false);
    assert.deepEqual(workProgress.productionWorkQueueForTeam(input, team).map(task => task.id), ['open']);
  }
});

test('the entire preparation view has no separate completed list even for an administrator', () => {
  const preparationTeams = workPlan.teamsForProductionWorkPlan('work-plan-preparation');
  assert.deepEqual(preparationTeams, ['distribution', 'technician', 'additional']);
  assert.equal(preparationTeams.every(workProgress.keepsProductionCompletedWorkInQueue), true);
  assert.equal(workPlan.teamsForProductionWorkPlan('work-plan-technology').some(workProgress.keepsProductionCompletedWorkInQueue), false);
  const page = readFileSync(fileURLToPath(new URL('../../app/(main)/przygotowanie-produkcji/page.tsx', import.meta.url)), 'utf8');
  assert.ok(page.includes("const hasSeparateCompletedView = workPlanView === 'work-plan-technology' && visibleWorkPlanTeams.length > 0;"));
  assert.ok(page.includes("const showArchivedWork = hasSeparateCompletedView && workPlanStatus === 'done';"));
  assert.ok(page.includes("activeView === 'work-plan' && hasSeparateCompletedView &&"));
});

test('dispatcher completion uses the second stage timestamp in either order', () => {
  const early = { completedAt: '2026-09-28T08:00:00Z', completedBy: 'First' };
  const late = { completedAt: '2026-09-28T09:00:00Z', completedBy: 'Second' };
  for (const firstStage of ['materials', 'station']) {
    const secondStage = firstStage === 'materials' ? 'station' : 'materials';
    const first = workProgress.setProductionDistributionStageCompletion({}, firstStage, true, early);
    assert.equal(first.distribution, undefined);
    const complete = workProgress.setProductionDistributionStageCompletion(first, secondStage, true, late);
    assert.deepEqual(complete.distribution, late);
    const normalized = workProgress.productionTeamProgressForTask({ teams: ['distribution'], teamProgress: { ...complete, distribution: early }, done: true });
    assert.deepEqual(normalized.distribution, late);
  }
});

test('completed history does not infer dispatcher completion from a stale aggregate and one stage', async () => {
  const api = testApi();
  const completion = { completedAt: new Date().toISOString(), completedBy: 'Test' };
  api.db.przygotowanie_produkcji_history.push({ plan_date: planDates.getWarsawProductionPlanDate(), tasks: [{ ...toolroomSource(), id: 'partial-history', teams: ['distribution'], notes: {}, done: false, teamProgress: { distribution: completion, distributionMaterials: completion } }] });
  const result = await api.get('?recentCompleted=1');
  assert.equal(result.status, 200);
  assert.deepEqual((await result.json()).completed, []);
});

test('a single dispatcher stage stays open and never enters completed work after reload', async () => {
  for (const firstStage of ['materials', 'station']) {
    const api = testApi();
    const task = { ...toolroomSource(), id: `dispatcher-only-${firstStage}`, kinds: ['inne'], teams: ['distribution'], notes: {}, teamProgress: {}, done: false };
    assert.equal((await api.post({ action: 'savePlan', tasks: [task] })).status, 200);
    api.state.isAdmin = false;
    api.state.preparationTeams = ['distribution'];
    const first = await api.post({ action: 'mutateTask', taskId: task.id, mutation: { setDistributionStageDone: { stage: firstStage, done: true } } });
    assert.equal(first.status, 200);
    const saved = (await first.json()).task;
    assert.equal(saved.done, false);
    assert.equal(workProgress.isProductionTeamDone(saved, 'distribution'), false);
    assert.equal(workProgress.isProductionDistributionStageDone(saved, firstStage), true);
    assert.equal(taskLifecycle.productionWorkEvents(saved.notes).filter(event => event.team === 'distribution' && !event.revertedAt).length, 0);
    const reloaded = (await (await api.get()).json()).tasks.find(item => item.id === task.id);
    assert.equal(reloaded.done, false);
    assert.equal(workProgress.isProductionTeamDone(reloaded, 'distribution'), false);
    const recentAfterFirstStage = await api.get('?recentCompleted=1');
    assert.equal(recentAfterFirstStage.status, 200);
    assert.equal((await recentAfterFirstStage.json()).completed.length, 0);
    const secondStage = firstStage === 'materials' ? 'station' : 'materials';
    assert.equal(workProgress.isProductionDistributionStageDone(reloaded, secondStage), false);
    const second = await api.post({ action: 'mutateTask', taskId: task.id, mutation: { setDistributionStageDone: { stage: secondStage, done: true } } });
    assert.equal(second.status, 200);
    const completed = (await second.json()).task;
    assert.equal(completed.done, true);
    assert.equal(taskLifecycle.productionWorkEvents(completed.notes).filter(event => event.team === 'distribution' && !event.revertedAt).length, 1);
    const completedHistory = (await (await api.get('?recentCompleted=1')).json()).completed;
    assert.equal(completedHistory.length, 1);
    const reopened = await api.post({ action: 'mutateTask', taskId: task.id, mutation: { setDistributionStageDone: { stage: firstStage, done: false } } });
    assert.equal(reopened.status, 200);
    const openAgain = (await reopened.json()).task;
    assert.equal(workProgress.isProductionTeamDone(openAgain, 'distribution'), false);
    assert.equal(taskLifecycle.productionWorkEvents(openAgain.notes).filter(event => event.team === 'distribution' && !event.revertedAt).length, 0);
    assert.equal((await (await api.get('?recentCompleted=1')).json()).completed.length, 0);
  }
});

test('only the requester can assign a task hall and reloading preserves it', async () => {
  const api=testApi();
  const task={...toolroomSource(),id:'hall-assignment',kinds:['inne'],teams:['distribution'],notes:{},teamProgress:{},done:false};
  assert.equal((await api.post({action:'savePlan',tasks:[task]})).status,200);
  const mutation={setNotes:{productionHall:'hala-2'}};
  api.state.isAdmin=false;api.state.preparationTeams=['distribution'];
  assert.equal((await api.post({action:'mutateTask',taskId:task.id,mutation})).status,403);
  api.state.isAdmin=true;
  assert.equal((await api.post({action:'mutateTask',taskId:task.id,mutation})).status,200);
  const reloaded=await (await api.get()).json();
  assert.equal(reloaded.tasks.find(t=>t.id===task.id).notes.productionHall,'hala-2');
  assert.equal(reloaded.tasks.find(t=>t.id===task.id).done,false);
  assert.equal((await api.post({action:'mutateTask',taskId:task.id,mutation:{clearWork:true}})).status,200);
  const cleared=await (await api.get()).json();
  assert.equal(cleared.tasks.find(t=>t.id===task.id).notes.productionHall,'hala-2');
});

test('recurring hall is retained on later days and changing the template updates it', async (context) => {
  const api=testApi();
  const planDate=planDates.getWarsawProductionPlanDate();
  const definition={id:'hall-clean',title:'Clean filter',weekdays:[1,2,3,4,5,6,7],teams:['distribution'],active:true,hall:'hala-2'};
  assert.equal((await api.post({action:'saveRecurringTasks',planDate,recurringTasks:[definition]})).status,200);
  const first=await (await api.get(`?date=${planDate}`)).json();
  assert.equal(first.tasks.find(t=>t.id===recurring.recurringTaskInstanceId(definition.id,planDate)).notes.productionHall,'hala-2');
  const next=new Date(`${planDate}T12:00:00Z`);next.setUTCDate(next.getUTCDate()+1);
  const tomorrow=next.toISOString().slice(0,10);
  context.mock.timers.enable({apis:['Date'],now:next.getTime()});
  const second=await (await api.get(`?date=${tomorrow}`)).json();
  assert.equal(second.tasks.find(t=>t.id===recurring.recurringTaskInstanceId(definition.id,tomorrow)).notes.productionHall,'hala-2');
  context.mock.timers.setTime(Date.parse(`${planDate}T12:00:00Z`));
  assert.equal((await api.post({action:'saveRecurringTasks',planDate,recurringTasks:[{...definition,hall:'hala-1'}]})).status,200);
  const updated=await (await api.get(`?date=${planDate}`)).json();
  assert.equal(updated.tasks.find(t=>t.id===recurring.recurringTaskInstanceId(definition.id,planDate)).notes.productionHall,'hala-1');
  assert.ok(recurring.validateRecurringTasks([{...definition,hall:'hala-3'}]));
});

test('shared-hall task has one completion and one record for each assigned team', async () => {
  for (const team of ['distribution', 'technician']) {
    const api = testApi();
    const task = {...toolroomSource(), id:`both-${team}`, kinds:['inne'], teams:[team], notes:{}, teamProgress:{}, done:false};
    assert.equal((await api.post({action:'savePlan', tasks:[task]})).status, 200);
    assert.equal((await api.post({action:'mutateTask', taskId:task.id, mutation:{setNotes:{productionHall:'both'}}})).status, 200);
    api.state.isAdmin = false;
    api.state.preparationTeams = [team];
    assert.equal((await api.post({action:'mutateTask', taskId:task.id, mutation:{setTeamDone:{team,done:true}}})).status, 200);
    let data = await (await api.get()).json();
    for (const hall of ['hala-1', 'hala-2', 'all']) {
      const visible = data.tasks.filter(t => taskReference.productionHallMatchesFilter(taskReference.productionTaskHall(t, []), hall));
      assert.equal(visible.length, 1);
      assert.equal(visible[0].id, task.id);
      assert.equal(visible[0].done, true);
      assert.equal(workProgress.isProductionTeamDone(visible[0], team), true);
    }
    assert.equal(api.db.przygotowanie_produkcji_tasks.length, 1);
    assert.equal((await api.post({action:'mutateTask', taskId:task.id, mutation:{setTeamDone:{team,done:false}}})).status, 200);
    data = await (await api.get()).json();
    assert.equal(data.tasks[0].done, false);
    assert.equal(data.tasks[0].notes.productionHall, 'both');
    api.state.isAdmin = true;
    assert.equal((await api.post({action:'mutateTask', taskId:task.id, mutation:{clearWork:true}})).status, 200);
    data = await (await api.get()).json();
    assert.equal(data.tasks[0].notes.productionHall, 'both');
  }
});

test('recurring task assigned to both halls stays single and resets only on the next day', async (context) => {
  const api = testApi();
  const date = planDates.getWarsawProductionPlanDate();
  const definition = {id:'shared-cycle',title:'Shared work',weekdays:[1,2,3,4,5,6,7],teams:['distribution'],active:true,hall:'hala-1'};
  assert.equal((await api.post({action:'saveRecurringTasks',planDate:date,recurringTasks:[definition]})).status, 200);
  const id = recurring.recurringTaskInstanceId(definition.id, date);
  assert.equal((await api.post({action:'mutateTask',planDate:date,taskId:id,mutation:{setTeamDone:{team:'distribution',done:true}}})).status, 200);
  const shared = {...definition,hall:'both'};
  assert.equal(recurring.validateRecurringTasks([shared]), null);
  assert.deepEqual(recurring.normalizeRecurringTasks([shared]), [shared]);
  assert.equal((await api.post({action:'saveRecurringTasks',planDate:date,recurringTasks:[shared]})).status, 200);
  let data = await (await api.get(`?date=${date}`)).json();
  assert.equal(data.tasks.length, 1);
  assert.equal(data.tasks[0].id, id);
  assert.equal(data.tasks[0].notes.productionHall, 'both');
  assert.equal(data.tasks[0].done, true);
  assert.equal(data.recurringTasks[0].hall, 'both');
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  context.mock.timers.enable({apis:['Date'],now:next.getTime()});
  const tomorrow = next.toISOString().slice(0, 10);
  data = await (await api.get(`?date=${tomorrow}`)).json();
  assert.equal(data.tasks.length, 1);
  assert.equal(data.tasks[0].id, recurring.recurringTaskInstanceId(definition.id, tomorrow));
  assert.equal(data.tasks[0].notes.productionHall, 'both');
  assert.equal(data.tasks[0].done, false);
});

test('dispatcher closes and reopens a recurring task with one action, including legacy partial stages', async () => {
  for (const previousStages of [[], ['materials'], ['station'], ['materials', 'station']]) {
    const api = testApi();
    const date = planDates.getWarsawProductionPlanDate();
    const definition = {id:'single-check',title:'Clean the station',weekdays:[1,2,3,4,5,6,7],teams:['distribution'],active:true,hall:'both'};
    assert.equal((await api.post({action:'saveRecurringTasks',planDate:date,recurringTasks:[definition]})).status, 200);
    const id = recurring.recurringTaskInstanceId(definition.id, date);
    for (const stage of previousStages) {
      assert.equal((await api.post({action:'mutateTask',taskId:id,mutation:{setDistributionStageDone:{stage,done:true}}})).status, 200);
    }
    api.state.isAdmin = false;
    api.state.preparationTeams = ['distribution'];
    const close = await api.post({action:'mutateTask',taskId:id,mutation:{setTeamDone:{team:'distribution',done:true}}});
    assert.equal(close.status, 200);
    assert.equal((await close.json()).task.done, true);
    let saved = (await (await api.get()).json()).tasks.find(t => t.id === id);
    assert.equal(workProgress.isProductionTeamDone(saved, 'distribution'), true);
    assert.equal(saved.notes.productionHall, 'both');
    assert.equal(api.db.przygotowanie_produkcji_tasks.filter(row => row.task_key === id).length, 1);
    const reopen = await api.post({action:'mutateTask',taskId:id,mutation:{setTeamDone:{team:'distribution',done:false}}});
    assert.equal(reopen.status, 200);
    saved = (await (await api.get()).json()).tasks.find(t => t.id === id);
    assert.equal(saved.done, false);
    assert.equal(workProgress.isProductionTeamDone(saved, 'distribution'), false);
    assert.equal(workProgress.isProductionDistributionStageDone(saved, 'materials'), false);
    assert.equal(workProgress.isProductionDistributionStageDone(saved, 'station'), false);
    assert.equal(saved.notes.productionHall, 'both');
  }
});

test('technology reference requires preparation access and only returns the matched product', async () => {
  let user=null,allowed=false;
  const reads=[];
  const routeFile=fileURLToPath(new URL('../../app/api/przygotowanie-produkcji/reference/route.ts',import.meta.url));
  const mod=new Module(routeFile);
  const stubs={
    'next/server':{NextResponse:{json:(data,options)=>new Response(JSON.stringify(data),{status:options?.status??200,headers:{'Content-Type':'application/json'}})}},
    '@/lib/auth/access':{canSeeTab:()=>allowed},
    '@/lib/auth/session':{getAuthenticatedUser:async()=>({user,code:'UNAUTHORIZED'})},
    '@/lib/utils/productionTaskReference':taskReference,
    '@/lib/supabase/trafficMeter': trafficMeter,
    '@/lib/supabase/admin':{supabaseAdmin:{from:()=>({select:field=>{reads.push(field);return {
      eq:()=>({maybeSingle:async()=>({data:{value:field.includes('stationMappings')?[{station:'WTR 1',areaId:'hala-1'}]:[{id:'a',productIndex:'A1000',productName:'Product',variant:'base',materials:[]},{id:'b',productIndex:'B2000',productName:'Other',variant:'base',materials:[]}]},error:null})}),
      like:()=>({order:()=>({range:async()=>({data:[{id:'workspace:planner',version:1,preview:[{index:'A1000',name:'Product',station:'WTR 1',areaId:'hala-1',technologyId:'a',changedAt:'2026-09-21T08:00:00.000Z'}]}],error:null})})})
    };}})}}
  };
  attachReferenceField(stubs);
  mod.require=id=>{assert.ok(id in stubs,id);return stubs[id];};
  mod._compile(ts.transpileModule(readFileSync(routeFile,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,routeFile);
  const get=query=>mod.exports.GET({nextUrl:new URL(`http://test/api/przygotowanie-produkcji/reference${query}`)});
  assert.equal((await get('')).status,401);
  user={id:'worker'};
  assert.equal((await get('')).status,403);
  assert.equal(reads.length,0);
  allowed=true;
  assert.deepEqual((await (await get('')).json()).stationMappings,[{station:'WTR 1',areaId:'hala-1'}]);
  assert.equal(reads.length,1);
  assert.equal((await get('?detail=Product%20(A1000)')).status,400);
  const query='?detail=Product%20(A1000)&station=WTR%201&date=2026-09-21&area=hala-1';
  const result=await (await get(query)).json();
  assert.deepEqual(result.items.map(item=>item.id),['a']);
  await Promise.all(Array.from({length:25},()=>get(query)));
  assert.equal(reads.length,3);
  allowed=false;
  assert.equal((await get('?detail=Product%20(A1000)')).status,403);
});

test('recurring task definitions validate days, groups and matching dates', () => {
  const valid=[{id:'kontrola-srodowa',title:'Sprawdzić stan suszarek',weekdays:[3],teams:['distribution','technician'],active:true}];
  assert.equal(recurring.validateRecurringTasks(valid),null);
  assert.equal(recurring.isoWeekdayForDate('2026-09-16'),3);
  assert.equal(recurring.recurringTasksForDate(valid,'2026-09-16').length,1);
  assert.equal(recurring.recurringTasksForDate(valid,'2026-09-17').length,0);
  assert.match(recurring.validateRecurringTasks([{...valid[0],weekdays:[]}]),/dzień tygodnia/);
  assert.match(recurring.validateRecurringTasks([{...valid[0],teams:[]}]),/grupę/);
});

test('recurring settings materialize exactly one normal task for the current day', async () => {
  const api=testApi();
  const planDate=planDates.getWarsawProductionPlanDate();
  const weekday=recurring.isoWeekdayForDate(planDate);
  assert.ok(weekday);
  const definition={
    id:'cotygodniowa-kontrola',
    title:'Sprawdzić poziom oleju w wtryskarkach',
    weekdays:[weekday],
    teams:['distribution','technician'],
    active:true
  };

  const savedResponse=await api.post({action:'saveRecurringTasks',planDate,recurringTasks:[definition]});
  assert.equal(savedResponse.status,200);
  assert.deepEqual((await savedResponse.json()).recurringTasks,[definition]);

  const first=await (await api.get(`?date=${planDate}`)).json();
  const taskId=recurring.recurringTaskInstanceId(definition.id,planDate);
  const generated=first.tasks.filter(task=>task.id===taskId);
  assert.equal(generated.length,1);
  assert.equal(generated[0].station,recurring.RECURRING_TASK_STATION);
  assert.equal(generated[0].detail,definition.title);
  assert.deepEqual(generated[0].teams,definition.teams);
  assert.deepEqual(generated[0].kinds,['inne']);
  assert.equal(generated[0].isCurrentPlan,false);
  assert.deepEqual(first.recurringTasks,[definition]);

  await api.get(`?date=${planDate}`);
  assert.equal(api.db.przygotowanie_produkcji_tasks.filter(row=>row.task_key===taskId).length,1);
});

test('editing a completed recurring task reopens it and marks the added content', async () => {
  const api=testApi();
  const planDate=planDates.getWarsawProductionPlanDate();
  const definition={
    id:'cotygodniowe-czyszczenie',
    title:'Czyszczenie',
    weekdays:[recurring.isoWeekdayForDate(planDate)],
    teams:['distribution'],
    active:true
  };
  await api.post({action:'saveRecurringTasks',planDate,recurringTasks:[definition]});
  const taskId=recurring.recurringTaskInstanceId(definition.id,planDate);
  assert.equal((await api.post({action:'mutateTask',taskId,mutation:{setTeamDone:{team:'distribution',done:true}}})).status,200);

  const title='Czyszczenie i podstawić pojemnik pod maszynę';
  assert.equal((await api.post({
    action:'saveRecurringTasks',
    planDate,
    recurringTasks:[{...definition,title}]
  })).status,200);
  const changed=(await(await api.get(`?date=${planDate}`)).json()).tasks.find(task=>task.id===taskId);
  assert.equal(changed.detail,title);
  assert.equal(changed.done,false);
  assert.equal(changed.teamProgress.distribution,undefined);
  assert.deepEqual(workProgress.productionReopenedDetailDiff(changed.notes,'distribution',changed.detail),{
    unchanged:'Czyszczenie',
    changed:' i podstawić pojemnik pod maszynę',
    wasChanged:true
  });

  const completed=await api.post({action:'mutateTask',taskId,mutation:{setTeamDone:{team:'distribution',done:true}}});
  assert.equal(completed.status,200);
  assert.equal(workProgress.productionReopenedDetailDiff((await completed.json()).task.notes,'distribution',title),null);
});

test('editing a completed team note reopens the task and marks only the added text', async () => {
  const api=testApi();
  const task={
    ...toolroomSource(),
    id:'reopened-note',
    kinds:['inne'],
    teams:['distribution'],
    notes:{distribution:'Czyszczenie'},
    teamProgress:{},
    done:false
  };
  assert.equal((await api.post({action:'savePlan',tasks:[task]})).status,200);
  assert.equal((await api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'distribution',done:true}}})).status,200);

  const changedResponse=await api.post({
    action:'mutateTask',
    taskId:task.id,
    mutation:{setNotes:{distribution:'Czyszczenie i podstawić pojemnik pod maszynę'}}
  });
  assert.equal(changedResponse.status,200);
  const changed=(await changedResponse.json()).task;
  assert.equal(changed.done,false);
  assert.equal(changed.teamProgress.distribution,undefined);
  assert.deepEqual(workProgress.productionReopenedNoteDiff(changed.notes,'distribution'),{
    unchanged:'Czyszczenie',
    changed:' i podstawić pojemnik pod maszynę',
    wasChanged:true
  });

  const completedResponse=await api.post({
    action:'mutateTask',
    taskId:task.id,
    mutation:{setTeamDone:{team:'distribution',done:true}}
  });
  assert.equal(completedResponse.status,200);
  const completed=(await completedResponse.json()).task;
  assert.ok(completed.teamProgress.distribution);
  assert.equal(workProgress.productionReopenedNoteDiff(completed.notes,'distribution'),null);
});

test('API rejects invalid or unassigned department confirmations', async () => {
  const api=testApi();
  const task={...toolroomSource(),id:'progress-invalid',kinds:['inne'],teams:['technician'],notes:{},teamProgress:{},done:false};
  await api.post({action:'savePlan',tasks:[task]});
  assert.equal((await api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'technician',done:'yes'}}})).status,400);
  assert.equal((await api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'process',done:true}}})).status,409);
  const unassignedAdditional=await api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'additional',done:true}}});
  assert.equal(unassignedAdditional.status,409);
  assert.equal((await unassignedAdditional.json()).code,'TEAM_NOT_ASSIGNED');
});

test('worker can only toggle completion for an allowed assigned section', async () => {
  const api=testApi();
  const task={
    ...toolroomSource(),
    id:'worker-scope',
    kinds:['inne'],
    teams:['mechanics','process','additional'],
    notes:{mechanics:'Praca mechanika',process:'Praca procesu',additional:'Informacja'},
    teamProgress:{},
    done:false
  };
  assert.equal((await api.post({action:'savePlan',tasks:[task]})).status,200);

  api.state.isAdmin=false;
  api.state.preparationTeams=['mechanics','additional'];
  const writesBeforeDenied=api.state.writeCount;
  const forbiddenBodies=[
    {action:'savePlan',tasks:[]},
    {action:'updateTask',task:{...task,detail:'Niedozwolona zmiana'}},
    {action:'saveProcessEngineers',processEngineerRoster:[]},
    {action:'saveRecurringTasks',recurringTasks:[],planDate:planDates.getWarsawProductionPlanDate()},
    {action:'saveTeamComment',team:'mechanics',comment:{enabled:true,text:'Niedozwolony komentarz',showQuantity:false}},
    {action:'deleteHistoryDay',planDate:'2026-09-01'},
    {action:'mutateTask',taskId:task.id,mutation:{fields:{detail:'Niedozwolona zmiana'}}},
    {action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'mechanics',done:true},fields:{detail:'Niedozwolona zmiana'}}},
    {action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'mechanics',done:true}},tasks:[]}
  ];
  for(const body of forbiddenBodies) {
    const response=await api.post(body);
    assert.equal(response.status,403,JSON.stringify(body));
  }
  const otherTeam=await api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'process',done:true}}});
  assert.equal(otherTeam.status,403);
  assert.equal((await otherTeam.json()).code,'TEAM_COMPLETION_FORBIDDEN');
  const nestedExtra=await api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'mechanics',done:true,unexpected:true}}});
  assert.equal(nestedExtra.status,400);
  assert.equal(api.state.writeCount,writesBeforeDenied);
  assert.equal(api.db.przygotowanie_produkcji_tasks.find(row=>row.task_key===task.id).detail,task.detail);

  const additional=await api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'additional',done:true}}});
  assert.equal(additional.status,200);
  assert.equal((await additional.json()).task.teamProgress.additional.completedBy,'Test');
  const revertedAdditional=await api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'additional',done:false}}});
  assert.equal(revertedAdditional.status,200);
  assert.equal((await revertedAdditional.json()).task.teamProgress.additional,undefined);

  const allowed=await api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'mechanics',done:true}}});
  assert.equal(allowed.status,200);
  const allowedTask=(await allowed.json()).task;
  assert.equal(allowedTask.teamProgress.mechanics.completedBy,'Test');
  assert.equal(allowedTask.teamProgress.process,undefined);

  api.state.isAdmin=true;
  assert.equal((await api.post({action:'mutateTask',taskId:task.id,mutation:{setTeamDone:{team:'process',done:true}}})).status,200);
  const saved=(await(await api.get()).json()).tasks.find(item=>item.id===task.id);
  assert.equal(saved.done,true);
  assert.equal(saved.teamProgress.additional,undefined);
});

test('dispatcher work comment is attributed and visible to the process engineer', async () => {
  const api=testApi();
  const task={
    ...toolroomSource(),
    id:'dispatcher-comment',
    kinds:['inne'],
    teams:['distribution','process'],
    notes:{distribution:'Przygotuj suszarkę',process:'Uruchom maszynę'},
    teamProgress:{},
    done:false
  };
  assert.equal((await api.post({action:'savePlan',tasks:[task]})).status,200);
  assert.equal((await api.post({
    action:'mutateTask',
    taskId:task.id,
    mutation:{setTeamDone:{team:'distribution',done:true}}
  })).status,200);

  api.state.isAdmin=false;
  api.state.preparationTeams=['distribution'];
  const response=await api.post({
    action:'mutateTask',
    taskId:task.id,
    mutation:{setWorkComment:{team:'distribution',text:'Suszarka gotowa o 10:35'}}
  });
  assert.equal(response.status,200);
  const updated=(await response.json()).task;
  assert.equal(updated.notes.distribution,'Przygotuj suszarkę');
  const comment=workComments.productionWorkCommentFromNotes(updated.notes,'distribution');
  assert.equal(comment.text,'Suszarka gotowa o 10:35');
  assert.equal(comment.author,'Test');
  assert.ok(Number.isFinite(Date.parse(comment.updatedAt)));
  assert.equal(updated.teamProgress.distribution.completedBy,'Test');

  api.state.preparationTeams=['process'];
  const visible=(await(await api.get()).json()).tasks.find(item=>item.id===task.id);
  assert.equal(workComments.productionWorkCommentFromNotes(visible.notes,'distribution').text,'Suszarka gotowa o 10:35');
  const forbidden=await api.post({
    action:'mutateTask',
    taskId:task.id,
    mutation:{setWorkComment:{team:'distribution',text:'Podszyty wpis'}}
  });
  assert.equal(forbidden.status,403);
  assert.equal((await forbidden.json()).code,'WORK_COMMENT_FORBIDDEN');
});

test('API stores two linked work tasks and snapshots both, with just one production row', async()=>{
  const api=testApi();const source=toolroomSource();
  assert.equal((await api.post({action:'savePlan',tasks:[source],fileName:'plan.xlsx',sheetName:'Plan'})).status,200);
  const data=await(await api.get()).json();
  assert.deepEqual(data.tasks.map(task=>task.id),[source.id,toolroom.toolroomReturnId(source.id)]);
  assert.equal(data.tasks.filter(task=>task.isCurrentPlan).length,1);
  assert.equal(api.db.przygotowanie_produkcji_history[0].tasks.length,2);
  assert.deepEqual(data.tasks[1].teams,['mechanics']);
});

test('API migrates an existing dual-assigned return to mechanic-only without losing its completion', async()=>{
  const api=testApi();const source=toolroomSource();
  assert.equal((await api.post({action:'savePlan',tasks:[source]})).status,200);
  const childId=toolroom.toolroomReturnId(source.id);
  const row=api.db.przygotowanie_produkcji_tasks.find(task=>task.task_key===childId);
  row.teams=['mechanics','process'];
  row.notes={...row.notes,process:'Stara uwaga',
    [workProgress.PRODUCTION_TEAM_PROGRESS_NOTE_KEY]:{
      mechanics:{completedAt:'2026-09-06T08:00:00.000Z',completedBy:'Mechanik'}
    }};
  row.done=false;

  const response=await api.get();
  assert.equal(response.status,200);
  const data=await response.json();
  assert.deepEqual(data.tasks.find(task=>task.id===childId).teams,['mechanics']);
  assert.equal(data.tasks.find(task=>task.id===childId).done,true);
  assert.equal(data.tasks.find(task=>task.id===source.id).toolroomReturnDone,true);
  assert.deepEqual(workProgress.productionWorkQueueForTeam(data.tasks,'process').map(task=>task.id),[source.id]);
  assert.equal((await api.post({action:'mutateTask',taskId:childId,mutation:{setTeamDone:{team:'process',done:true}}})).status,409);
  assert.deepEqual(row.teams,['mechanics']);
  assert.equal(row.done,true);
  assert.equal(row.notes.process,'Stara uwaga');
});

test('API unlocks process only after the mould returns and never resurrects a reverted completion', async()=>{
  const api=testApi();
  const source={...toolroomSource(),id:'toolroom-gate',teamProgress:{}};
  const childId=toolroom.toolroomReturnId(source.id);
  assert.equal((await api.post({action:'savePlan',tasks:[source]})).status,200);
  assert.equal((await api.post({action:'mutateTask',taskId:source.id,mutation:{setTeamDone:{team:'mechanics',done:true}}})).status,200);

  const blocked=await api.post({action:'mutateTask',taskId:source.id,mutation:{setTeamDone:{team:'process',done:true}}});
  assert.equal(blocked.status,409);
  const blockedData=await blocked.json();
  assert.equal(blockedData.waitingForToolroomReturn,true);
  assert.match(blockedData.message,/Powrót formy z narzędziowni/);

  assert.equal((await api.post({action:'mutateTask',taskId:childId,mutation:{setTeamDone:{team:'mechanics',done:true}}})).status,200);
  assert.equal((await api.post({action:'mutateTask',taskId:source.id,mutation:{setTeamDone:{team:'process',done:true}}})).status,200);
  let data=await(await api.get()).json();
  assert.equal(data.tasks.find(task=>task.id===source.id).toolroomReturnDone,true);
  assert.ok(data.tasks.find(task=>task.id===source.id).teamProgress.process);

  assert.equal((await api.post({action:'mutateTask',taskId:childId,mutation:{setTeamDone:{team:'mechanics',done:false}}})).status,200);
  data=await(await api.get()).json();
  assert.equal(data.tasks.find(task=>task.id===childId).done,false);
  assert.equal(data.tasks.find(task=>task.id===source.id).toolroomReturnDone,false);
  assert.equal(data.tasks.find(task=>task.id===source.id).teamProgress.process,undefined);

  assert.equal((await api.post({action:'mutateTask',taskId:childId,mutation:{setTeamDone:{team:'mechanics',done:true}}})).status,200);
  data=await(await api.get()).json();
  assert.equal(data.tasks.find(task=>task.id===source.id).toolroomReturnDone,true);
  assert.equal(data.tasks.find(task=>task.id===source.id).teamProgress.process,undefined);
  assert.equal(data.tasks.find(task=>task.id===source.id).done,false);
  assert.equal((await api.post({action:'mutateTask',taskId:source.id,mutation:{setTeamDone:{team:'process',done:true}}})).status,200);
});

test('API return notes and removal do not modify sending work; old imports do not recreate it', async()=>{
  const api=testApi();const source=toolroomSource();
  await api.post({action:'savePlan',tasks:[source]});
  const childId=toolroom.toolroomReturnId(source.id);
  assert.equal((await api.post({action:'mutateTask',taskId:childId,mutation:{setNotes:{mechanics:'Zawiesić po naprawie'},fields:{done:true}}})).status,200);
  let data=await(await api.get()).json();
  assert.equal(data.tasks[0].notes.mechanics,'Zdjąć formę');assert.equal(data.tasks[0].done,false);
  assert.equal(data.tasks[1].notes.mechanics,'Zawiesić po naprawie');assert.equal(data.tasks[1].done,true);
  await api.post({action:'mutateTask',taskId:childId,mutation:{removeTeams:['mechanics']}});
  await api.post({action:'savePlan',tasks:[{...source,quantity:'3000'}]});
  data=await(await api.get()).json();
  assert.equal(data.tasks.length,2);assert.deepEqual(data.tasks[1].teams,[]);
  assert.equal(data.tasks[1].notes.mechanics,'Zawiesić po naprawie');assert.equal(data.tasks[1].quantity,'3000');
  assert.ok(data.tasks[0].teams.includes('mechanics'));
});

test('API creates return when toolroom work is selected and retains it if original work is removed',async()=>{
  const api=testApi();const source={...toolroomSource(),kinds:[],teams:[]};
  await api.post({action:'savePlan',tasks:[source]});
  await api.post({action:'mutateTask',taskId:source.id,mutation:{addKinds:['forma-narzedziownia'],addTeams:['mechanics','process']}});
  await api.post({action:'mutateTask',taskId:source.id,mutation:{removeTeams:['mechanics']}});
  const data=await(await api.get()).json();
  assert.equal(data.tasks.length,2);assert.deepEqual(data.tasks[0].teams,['process']);
  assert.deepEqual(data.tasks[1].teams,['mechanics']);
});

test('API repeated and simultaneous saves create one return record',async()=>{
  const api=testApi();const source={...toolroomSource(),kinds:[],teams:[]};
  await api.post({action:'savePlan',tasks:[source]});
  const row=api.db.przygotowanie_produkcji_tasks.find(task=>task.task_key===source.id);
  row.kinds=['forma-narzedziownia'];row.teams=['mechanics'];
  await Promise.all([api.post({action:'mutateTask',taskId:source.id,mutation:{setNotes:{mechanics:'Pierwsza'}}}),api.post({action:'mutateTask',taskId:source.id,mutation:{setNotes:{mechanics:'Druga'}}})]);
  for(let i=0;i<3;i++)await api.post({action:'savePlan',tasks:[toolroomSource()]});
  assert.equal(api.db.przygotowanie_produkcji_tasks.filter(task=>task.task_key===toolroom.toolroomReturnId(source.id)).length,1);
});
