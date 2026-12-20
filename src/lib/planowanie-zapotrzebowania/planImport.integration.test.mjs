import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as imports from './planImport.ts';
import * as fixedDevices from './fixedInventoryDevices.ts';
import * as palletSets from './palletSets.ts';
import * as pickingRows from './pickingDocumentRows.ts';
import * as manualIssues from './manualIssueQuantities.ts';
import * as catalogSearch from './productCatalogSearch.ts';
import { buildZoneStockSummary } from './zoneStock.ts';
import { shouldInvalidatePlanDocument } from './stateScopes.ts';
import { isMaterialPlanningDateRetained, MATERIAL_PLANNING_HISTORY_DAYS, pruneMaterialPlanningHistory } from './historyRetention.ts';

const pageFile = process.env.PLANNING_TEST_PAGE_PATH || fileURLToPath(new URL('../../app/(main)/planowanie-zapotrzebowania/page.tsx', import.meta.url));
const require = createRequire(pageFile);
const ts = require('typescript');
const source = readFileSync(pageFile,'utf8');
const ast = ts.createSourceFile('page.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const directQuantityEditing = source.includes('const updatePlanQuantity =');
const names = ['uid','numberValue','normalize','CATEGORIES','normalizeReturnExclusions','productIdentityMatches','MATERIAL_WAREHOUSE_PRIORITY','MATERIAL_WAREHOUSE_RANK','inferPickingWarehouseCode','pickingWarehouseCode','sortPickingDocumentRows','PACKAGING_CATEGORIES','splitProductFields','stationKey','applyStationMappings','materialKey','materialMatches','materialIdentityMatches','isPackagingMaterial','technologyMaterialsForMode','migrateLegacyEmergencyTechnologies','normalizedMaterialUnit','isKilogramUnit','isGramUnit','isThousandPiecesUnit','technologyResultUnit','technologyResultQuantity','roundTechnologyMaterialQuantity','canonicalProductIndex','linkedProductKey','linkedProductMatchesPlanItem','linkedSourceSelectionForItem','linkedMachineProductQuantity','linkedWarehouseProductQuantity','linkedSurplusQuantity','normalizeLinkedSources','technologyUsageInputUnit','technologyUsageForEditor','technologyUsageFromEditor','technologyMaterialWithUnit','clonePlanItems','cloneMaterials','applyDefaultTechnologyAssignments','preparePlanningAutosaveState','technologyLabel','latestPriorPlanVersion','planningStateForDate','documentStatusLabel','pickingRowWasWritten','cleanImportedTechnologyDescription','technologyMatchesProduct','updateBaseTechnologyFromWorkingCopy','findExactCatalogItem','parseStoredState','parsePlanRows','planItemSignature',
  'handleWorkbook','importSelectedSheet','selectPlanDate','selectPlanningArea',directQuantityEditing ? 'updatePlanQuantity' : 'applyQuantityCorrection','undoLastCorrection','scopeForItem','shiftNormForItem','scopedItemProductionQty','plannedItemProductionQty','itemProductionQty','planQuantityNeedsReview','createOrRefreshPickingDocument','changePickingDocumentStatus','togglePickingConfirmation','updatePickingDocumentWarehouse','deriveReturnsForDate','syncOriginalInventory'];
if (directQuantityEditing) names.push('updatePlanNorm');
names.push('returnMaterialKey');
names.push('updateIssueQuantity');
names.push('planNormNeedsReview');
names.push('handleImportSelectedSheet');
const definitions = new Map();
const areaCalculationNames = ['technologyForItem','materialsForItem','technologyLinksForItem','linkedProducerCandidates','linkedProducerFor','linkedAllocationByProducer','selectedLinkedAllocationByProducer','fullLinkedAllocationByProducer','materialDemandContributionsForItem','demandByArea','sharedAreaIds','materialSupply','requirementsForArea','linkedSourceIssuesForArea'];
const areaCalculationDefinitions = new Map();
areaCalculationNames.push('manualIssueForItem');
function visit(node) {
  if(ts.isVariableDeclaration(node) && names.includes(node.name.getText(ast))) definitions.set(node.name.getText(ast),`const ${node.getText(ast)};`);
  if(ts.isVariableDeclaration(node) && areaCalculationNames.includes(node.name.getText(ast))) areaCalculationDefinitions.set(node.name.getText(ast),`const ${node.getText(ast)};`);
  ts.forEachChild(node,visit);
}
visit(ast);
assert.equal(definitions.size,names.length, `Missing source functions: ${names.filter(name=>!definitions.has(name)).join(', ')}`);
const compiled = ts.transpileModule([...definitions.values()].join('\n')+'\nObject.assign(exports,{'+names.join(',')+'});',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const domainFile=fileURLToPath(new URL('./domain.ts',new URL('file:///'+pageFile.replaceAll('\\','/').split('/src/')[0]+'/src/lib/planowanie-zapotrzebowania/')));
const domain={exports:{}};
vm.runInNewContext(ts.transpileModule(readFileSync(domainFile,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,domain);
const rows=[['Lp.','','Ilość','ST.','Norma','','Uwagi'],['1','LEFT + RIGHT (A100, A200)','L - 3 594 P - 3 775','WTR 34',1400],['2','HOUSING (B100)','','WTR 40',612],['3','Unknown (C100)','DO RANA','WTR 20',1400]];

function setup() {
  const messages=[];
  const ctx=vm.createContext({exports:{},...imports,...fixedDevices,...palletSets,...pickingRows,...manualIssues,...catalogSearch,...domain.exports,shouldInvalidatePlanDocument,isMaterialPlanningDateRetained,MATERIAL_PLANNING_HISTORY_DAYS,
    state:{plan:[],technologies:[],archive:[],planVersions:[],documents:[],quantityCorrections:[],stationMappings:[],selectedPlanDate:'2026-08-31',selectedAreaId:'hala-2',dailyPlans:{},returnStatuses:{},returnExclusions:[],inventory:[],areas:[],calculationMode:'all',horizonShifts:3.5,continuationBufferPercent:0},
    pending:{fileName:'test.xlsx',purpose:'plan',workbook:{SheetNames:['Plan'],Sheets:{Plan:{rows}}}},sheetName:'Plan',currentUserName:'Test',quantityInputs:{},readOnly:false,
    calculationEditorOpen:false,calculationEditorSaving:false,closeCalculationEditorIfAllowed:()=>true,inventorySyncRequestRef:{current:0},headAdmin:false,today:'2026-09-01',
    technologyById:{get:(id)=>ctx?.state?.technologies?.find((technology)=>technology.id===id)},
    XLSX:{read:(data)=>data,utils:{sheet_to_json:(sheet)=>sheet.rows,decode_range:()=>({s:{r:0}})}},
    flash:(message)=>messages.push(message),nowLabel:()=>new Date().toISOString(),localDateKey:()=>'2026-08-31',formatPlanDate:(date)=>date,
    areaName:(areaId)=>ctx?.state?.areas?.find((area)=>area.id===areaId)?.name ?? 'Brak przypisu',
    mergeAreas:(areas)=>areas,emptyState:()=>({plan:[],technologies:[]}),cloneMaterials:(items)=>JSON.parse(JSON.stringify(items)),technologyForItem:()=>undefined,
    materialsForItem:()=>[{code:'MAT',unit:'kg',usage:1}],materialKey:()=> 'MAT',requirementsForArea:()=>[],
    selectedLinkedAllocationByProducer:new Map(),fullLinkedAllocationByProducer:new Map(),linkedSourceIssuesForArea:()=>[]
  });
  ctx.updateState=(update)=>{ctx.state=update(ctx.state);};
  ctx.setState=(update)=>{ctx.state=update(ctx.state);};
  ctx.setExpandedPlan=()=>{};
  ctx.setExpandedCalculation=()=>{};
  ctx.setQuantityInputs=(update)=>{ctx.quantityInputs=update(ctx.quantityInputs);};
  ctx.setPending=(value)=>{ctx.pending=value;};
  ctx.setLastPlanWorkbook=(value)=>{ctx.lastPlanWorkbook=value;};
  ctx.planImportInFlightRef={current:false};
  ctx.planImportRequestRef={current:0};
  ctx.setIsImportingPlan=value=>{ctx.isImportingPlan=value;};
  ctx.ensurePlanTechnologies=async()=>true;
  ctx.setSheetName=(value)=>{ctx.sheetName=value;};
  ctx.setShowChanges=()=>{};
  ctx.technologyForItem=(item)=>ctx.state.technologies.find((technology)=>technology.id===item.technologyId);
  vm.runInContext(compiled,ctx);
  return {ctx,messages,...ctx.exports};
}

const setQuantity = (h,item,value) => {
  if(directQuantityEditing) h.updatePlanQuantity(item.id,value,'edit-'+item.id);
  else { h.ctx.quantityInputs[item.id]=String(value); h.applyQuantityCorrection(item,'exact'); }
};

test('the UI import waits for matching technology recipes before assigning a new product',async()=>{
  const h=setup();
  let release;
  h.ctx.ensurePlanTechnologies=products=>new Promise(resolve=>{
    assert.ok(products.some(row=>row.index==='A100'));
    release=()=>{h.ctx.state.technologies=[{id:'late-base',productIndex:'A100',productName:'LEFT',variant:'base',materials:[],shiftNorm:1400,archived:false}];resolve(true);};
  });
  const importing=h.handleImportSelectedSheet();
  assert.equal(h.ctx.state.plan.length,0);
  assert.equal(h.ctx.isImportingPlan,true);
  release();
  await importing;
  assert.equal(h.ctx.state.plan.find(row=>row.index==='A100').technologyId,'late-base');
  assert.equal(h.ctx.isImportingPlan,false);
});

test('failed lazy technology loading leaves the existing plan and uploaded workbook untouched',async()=>{
  const h=setup();
  const before=h.ctx.state;
  const pending=h.ctx.pending;
  h.ctx.ensurePlanTechnologies=async()=>{throw new Error('offline');};
  await h.handleImportSelectedSheet();
  assert.equal(h.ctx.state,before);
  assert.equal(h.ctx.pending,pending);
  assert.equal(h.ctx.isImportingPlan,false);
  assert.match(h.messages.at(-1),/Plan nie zostal zmieniony/);
});

test('a changed plan date or card cancels a late lazy import and repeated clicks do not duplicate it',async()=>{
  const h=setup();
  let release,reads=0;
  h.ctx.ensurePlanTechnologies=()=>{reads++;return new Promise(resolve=>{release=resolve;});};
  const importing=h.handleImportSelectedSheet();
  await h.handleImportSelectedSheet();
  assert.equal(reads,1);
  h.ctx.planImportRequestRef.current++;
  release(true);
  await importing;
  assert.equal(h.ctx.state.plan.length,0);
  assert.equal(h.ctx.isImportingPlan,false);
});

test('product technologies match by index, not by a shared name',()=>{
  const h=setup();
  const technology={
    id:'tech-a',productIndex:'A100',productName:'CONTROL PANEL',variant:'base',alternativeNo:0,
    description:'',notes:'',shiftNorm:500,materials:[],archived:false
  };

  assert.equal(h.technologyMatchesProduct(technology,'A100','OTHER NAME'),true);
  assert.equal(h.technologyMatchesProduct(technology,'B200','CONTROL PANEL'),false);
  assert.equal(h.productIdentityMatches('','','','CONTROL PANEL'),false);
  assert.equal(h.productIdentityMatches('','CONTROL PANEL','','CONTROL PANEL'),true);
  assert.equal(h.productIdentityMatches('1882','SYSTEM 300X300','01882','SYSTEM 300X300'),true);
  assert.equal(h.productIdentityMatches('01882','SYSTEM 300X300','01883','SYSTEM 300X300'),false);
  assert.equal(h.productIdentityMatches('M-10-1882','SYSTEM 300X300','01882','SYSTEM 300X300'),false);

  const numericTechnology={
    ...technology,id:'tech-1882',productIndex:'1882',productName:'SYSTEM 300X300',shiftNorm:410
  };
  const numericAssigned=h.applyDefaultTechnologyAssignments([
    {id:'plan-01882',index:'01882',name:'SYSTEM 300X300',technologyId:'',continuationCandidateId:'',shiftNorm:0}
  ],[numericTechnology]);
  assert.equal(numericAssigned[0].technologyId,'tech-1882');
  assert.equal(numericAssigned[0].shiftNorm,410);

  const assigned=h.applyDefaultTechnologyAssignments([
    {id:'plan-b',index:'B200',name:'CONTROL PANEL',technologyId:'',continuationCandidateId:'',shiftNorm:0}
  ],[technology]);
  assert.equal(assigned[0].technologyId,'');
});

test('MAX products with identical names retain separate technology assignments by index',()=>{
  const h=setup();
  const name='MAX CP+TH PRINTED F1_WQ33G2D00';
  const codes=['9001970413','9001972083'];
  const technologies=codes.map(code=>({id:'tech-'+code,productIndex:code,productName:name,variant:'base',
    alternativeNo:0,description:'',notes:'',shiftNorm:0,materials:[],archived:false}));
  const plan=codes.map(code=>({id:'plan-'+code,index:code,name,technologyId:'',shiftNorm:380}));
  const assigned=h.applyDefaultTechnologyAssignments(plan,technologies);
  for(let i=0;i<codes.length;i++) {
    assert.equal(assigned[i].technologyId,technologies[i].id);
    assert.equal(assigned[i].shiftNorm,380);
    assert.equal(h.technologyMatchesProduct(technologies[1-i],codes[i],name),false);
  }
});

test('a continuation candidate still receives its base technology automatically',()=>{
  const h=setup();
  const material={id:'material-source',code:'MAT-1',name:'Material 1',category:'Tworzywo',usage:0.25,unit:'kg',logisticQty:1};
  const technology={
    id:'tech-base',productIndex:'8563',productName:'MAINT. DOOR CUBIC POPIEL',variant:'base',alternativeNo:0,
    description:'',notes:'',shiftNorm:550,materials:[material],archived:false
  };

  const [assigned]=h.applyDefaultTechnologyAssignments([{
    id:'plan-8563',index:'8563',name:'MAINT. DOOR CUBIC POPIEL',technologyId:'',
    continuationCandidateId:'previous-run',shiftNorm:0
  }],[technology]);

  assert.equal(assigned.technologyId,'tech-base');
  assert.equal(assigned.continuationCandidateId,'previous-run');
  assert.equal(assigned.shiftNorm,550);
  assert.equal(assigned.workingMaterials,null,'library materials are resolved by technology id without duplicating them in the plan');

  const [missingLibraryTechnology]=h.applyDefaultTechnologyAssignments([{
    ...assigned,technologyId:'removed-tech',workingMaterials:[material]
  }],[]);
  assert.equal(missingLibraryTechnology.workingMaterials[0].code,'MAT-1','a legacy snapshot remains available if its library technology was removed');
});

test('technology mass factors are edited in grams without changing stored kilograms',()=>{
  const h=setup();
  const material={id:'mat',code:'MAT',name:'Material',category:'Tworzywo',usage:0.075,unit:'kg',logisticQty:1000};
  assert.equal(h.technologyUsageInputUnit(material),'g');
  assert.equal(h.technologyUsageForEditor(material),75);
  assert.ok(Math.abs(h.technologyUsageFromEditor(material,138.2)-0.1382)<1e-12);

  const storedInGrams={...material,usage:7.11,unit:'g'};
  const converted=h.technologyMaterialWithUnit(storedInGrams,'kg');
  assert.ok(Math.abs(converted.usage-0.00711)<1e-12);
  assert.equal(h.technologyUsageForEditor(converted),7.11);

  const counted={...material,usage:2,unit:'szt.'};
  assert.equal(h.technologyUsageInputUnit(counted),'szt.');
  assert.equal(h.technologyUsageForEditor(counted),2);
  assert.equal(h.technologyUsageFromEditor(counted,3),3);

  const labels={...material,usage:0.0000083,unit:'1000szt.'};
  assert.equal(h.technologyUsageInputUnit(labels),'szt.');
  assert.ok(Math.abs(h.technologyUsageForEditor(labels)-0.0083)<1e-12);
  assert.ok(Math.abs(h.technologyUsageFromEditor(labels,0.0083)-0.0000083)<1e-12);
  assert.equal(h.technologyResultUnit(labels.unit),'szt.');
  assert.ok(Math.abs(h.technologyResultQuantity(0.007968,labels.unit)-7.968)<1e-12);
  assert.equal(h.technologyResultQuantity(7.968,counted.unit),7.968);
});

test('discrete technology materials round up while mass remains exact',()=>{
  const h=setup();
  assert.equal(h.roundTechnologyMaterialQuantity(673.4,'kg'),673.4);
  assert.equal(h.roundTechnologyMaterialQuantity(77.77,'szt.'),78);
  assert.equal(h.roundTechnologyMaterialQuantity(21.6,'opak'),22);
  assert.equal(h.roundTechnologyMaterialQuantity(3.64,'szt.'),4);
  assert.equal(h.roundTechnologyMaterialQuantity(7.000000000000001,'opak'),7);
  assert.equal(h.roundTechnologyMaterialQuantity(0.0492,'1000szt.'),0.05);
  assert.equal(h.roundTechnologyMaterialQuantity(0.6,'kpl.','ETYKIETA BML NA KONEWKĘ 14L KPL./AWERS+REWERS/ ZIELONA'),0.6);
  assert.equal(h.roundTechnologyMaterialQuantity(0.6,'kpl.','POKRYWA TOP SECTION (KPL. 2 SZT.)'),1);
  assert.equal(h.technologyResultQuantity(h.roundTechnologyMaterialQuantity(0.0492,'1000szt.'),'1000szt.'),50);
});

test('20 percent mode expands only production that continues beyond the selected range',()=>{
  const h=setup();
  h.ctx.state.calculationMode='horizon';
  h.ctx.state.horizonShifts=3.5;
  const item={
    id:'long-run',index:'LONG',name:'Long production',technologyId:'',shiftNorm:1000,
    totalQty:30000,remainingQty:30000,scopeMode:'global',included:true
  };

  assert.equal(h.itemProductionQty(item),3500,'ordinary mode uses the selected 3.5 shifts');
  h.ctx.state.continuationBufferPercent=20;
  assert.equal(h.itemProductionQty(item),4200,'a continuing order receives the 20 percent buffer');
  assert.equal(h.itemProductionQty({...item,totalQty:3200,remainingQty:3200}),3200,'an order completed inside the range receives no buffer');
  assert.equal(h.itemProductionQty({...item,totalQty:3800,remainingQty:3800}),3800,'the buffer never exceeds the remaining order');
  assert.equal(h.itemProductionQty({...item,scopeMode:'all'}),30000,'the complete-production scope is not inflated');
});

test('plan import preserves a yellow Excel marker on the calculation row',()=>{
  const h=setup();
  const sheet=h.ctx.pending.workbook.Sheets.Plan;
  sheet['!ref']='A1:H4';
  sheet.B2={s:{fill:{fgColor:{rgb:'FFFFFF00'}}}};
  h.importSelectedSheet();
  assert.equal(h.ctx.state.plan[0].sourceHighlighted,true);
  assert.equal(h.ctx.state.plan[1].sourceHighlighted,true);
  assert.equal(h.ctx.state.plan[2].sourceHighlighted,false);
});

test('zone hint uses effective working materials and each other product selected scope',()=>{
  const h=setup();
  h.importSelectedSheet();
  const material={id:'pp',code:'PP',name:'Regranulat PP',category:'Tworzywo',unit:'kg',usage:0.02,logisticQty:1};
  const base={...h.ctx.state.plan[0],quantityStatus:'parsed',technologyId:'tech',workingMaterials:null,
    totalQty:10000,remainingQty:10000,scopeMode:'shifts',scopeShifts:2,shiftNorm:1000,included:true,areaId:'hala-1'};
  h.ctx.state.plan=[
    {...base,id:'A'},
    {...base,id:'B',manualOverride:true,workingMaterials:[{...material,usage:0.03}]},
    {...base,id:'C',scopeMode:'quantity',scopeQuantity:500},
    {...base,id:'D',manualOverride:true,workingMaterials:[{...material,code:'ABS',name:'ABS'}]},
    {...base,id:'E',areaId:'hala-2'},
    {...base,id:'F',included:false}
  ];
  h.ctx.state.technologies=[{id:'tech',materials:[material]}];
  h.ctx.needsMaterialBalances=true;
  h.ctx.documentLedger=new Map();
  const code=ts.transpileModule('(()=>{'+[...areaCalculationDefinitions.values()].join('\n')+
    ';return state.plan.map(item=>({...item,contributions:materialDemandContributionsForItem(item)}));})()',
    {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const result=buildZoneStockSummary({material,areaId:'hala-1',currentItemId:'A',inventory:[],
    sources:vm.runInContext(code,h.ctx),matchesMaterial:h.materialIdentityMatches});
  assert.equal(result.otherDemand,70);
  assert.deepEqual(result.others.map(row=>[row.id,row.demand]),[['B',60],['C',10]]);
});

test('one silo pool covers three halls without multiplying its quantity in issue calculations',()=>{
  const h=setup();
  h.importSelectedSheet();
  const base={...h.ctx.state.plan[0],quantityStatus:'parsed',technologyId:'tech',workingMaterials:null,
    totalQty:100,remainingQty:100,scopeMode:'all',included:true};
  const material={id:'pp',code:'PP',name:'PP',category:'Tworzywo',unit:'kg',usage:1};
  h.ctx.state.areas=[1,2,3].map(number=>({id:'hala-'+number,name:'Hala '+number}));
  h.ctx.state.plan=h.ctx.state.areas.map(area=>({...base,id:area.id,areaId:area.id}));
  h.ctx.state.inventory=h.ctx.state.areas.map(area=>({...material,areaId:area.id,qty:10}));
  h.ctx.state.areas.push({id:'silosy',name:'Silosy',shared:true});
  h.ctx.state.inventory.push({...material,areaId:'silosy',qty:150});
  h.ctx.state.technologies=[{id:'tech',materials:[material]}];
  h.ctx.needsMaterialBalances=true;
  h.ctx.documentLedger=new Map();
  h.ctx.CATEGORY_ORDER=new Map();
  const code=ts.transpileModule('(()=>{'+[...areaCalculationDefinitions.values()].join('\n')+';return requirementsForArea;})()',
    {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const requirementsForArea=vm.runInContext(code,h.ctx);
  const requirements=[1,2,3].map(number=>requirementsForArea('hala-'+number)[0]);
  assert.ok(requirements.every(row=>row.sharedStock===150 && row.globalSharedDemand===270));
  assert.ok(requirements.every(row=>Math.abs(row.toIssue-40)<1e-9));
  assert.equal(requirements.reduce((sum,row)=>sum+row.toIssue,0),120);
});

test('requirements round every discrete product source before aggregation',()=>{
  const h=setup();
  h.importSelectedSheet();
  const base={
    ...h.ctx.state.plan[0],quantityStatus:'parsed',technologyId:'carton-tech',workingMaterials:null,
    totalQty:10,remainingQty:10,scopeMode:'all',included:true,areaId:'hala-2'
  };
  h.ctx.state.plan=[{...base,id:'product-a'},{...base,id:'product-b'}];
  h.ctx.state.areas=[{id:'hala-2',name:'Hala 2'}];
  h.ctx.state.inventory=[];
  h.ctx.state.technologies=[{
    id:'carton-tech',materials:[{id:'carton',code:'KAR',name:'Karton',category:'Karton',unit:'szt.',usage:0.125,logisticQty:1}]
  }];
  h.ctx.needsMaterialBalances=true;
  h.ctx.documentLedger=new Map();
  h.ctx.CATEGORY_ORDER=new Map();
  const code=ts.transpileModule('(()=>{'+[...areaCalculationDefinitions.values()].join('\n')+';return requirementsForArea;})()',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const requirementsForArea=vm.runInContext(code,h.ctx);
  const [requirement]=requirementsForArea('hala-2');
  assert.deepEqual(Array.from(requirement.sources,(source)=>source.demand),[2,2]);
  assert.equal(requirement.demand,4);
  assert.equal(requirement.toIssue,4);
});

function metalBoxScenario({ sameProduct = false } = {}) {
  const h = setup();
  h.importSelectedSheet();
  const base = { ...h.ctx.state.plan[0], quantityStatus: 'parsed', technologyId: 'metal-tech', manualOverride: true,
    totalQty: 1, remainingQty: 1, scopeMode: 'all', included: true, areaId: 'hala-2' };
  const material = { id: 'metal', code: 'M-4-BSHL-786-015', name: 'METAL BOX 1230X830X730',
    category: 'Inne', unit: 'szt', usage: 6, logisticQty: 1 };
  const second = { ...material, id: 'metal-2', unit: 'szt.', usage: 18 };
  h.ctx.state.plan = sameProduct
    ? [{ ...base, id: 'A', workingMaterials: [material, second] }]
    : [{ ...base, id: 'A', index: 'A100', workingMaterials: [material] },
      { ...base, id: 'B', index: 'B200', workingMaterials: [second] }];
  h.ctx.state.areas = [{ id: 'hala-2', name: 'Hala 2' }];
  h.ctx.state.inventory = [{ ...material, areaId: 'hala-2', qty: 6, unit: 'szt.' }];
  h.ctx.state.technologies = [{ id: 'metal-tech', materials: [material] }];
  h.ctx.needsMaterialBalances = true;
  h.ctx.documentLedger = new Map();
  h.ctx.CATEGORY_ORDER = new Map();
  const code = ts.transpileModule('(()=>{' + [...areaCalculationDefinitions.values()].join('\n') + ';return requirementsForArea;})()',
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  h.requirementsForArea = vm.runInContext(code, h.ctx);
  return h;
}

test('metal boxes in szt and szt. use one stock pool and one document row', () => {
  const h = metalBoxScenario();
  const rows = h.requirementsForArea('hala-2');
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].demand, rows[0].fullDemand, rows[0].areaStock, rows[0].toIssue], [24, 24, 6, 18]);
  assert.deepEqual(Array.from(rows[0].sources, source => [source.index, source.demand]), [['A100', 6], ['B200', 18]]);
  h.ctx.requirementsForArea = h.requirementsForArea;
  h.ctx.setExpandedDocument = () => {};
  h.createOrRefreshPickingDocument();
  assert.equal(h.ctx.state.documents[0].rows.length, 1);
  assert.equal(h.ctx.state.documents[0].rows[0].toIssue, 18);
  assert.equal(h.ctx.state.documents[0].rows[0].unit, 'szt.');
});

test('alias contributions within one detail do not multiply full-plan demand', () => {
  const h = metalBoxScenario({ sameProduct: true });
  const [row] = h.requirementsForArea('hala-2');
  assert.deepEqual([row.demand, row.fullDemand, row.toIssue], [24, 24, 18]);
  assert.equal(row.sources.length, 1);
  assert.equal(row.sources[0].demand, 24);
});

test('confirmed legacy unit keys reduce new requirements exactly once', () => {
  const h = metalBoxScenario();
  const requirement = h.requirementsForArea('hala-2')[0];
  h.ctx.state.documents = [{ id: 'old', areaId: 'hala-2', planDate: h.ctx.state.selectedPlanDate, status: 'issued', rows: [
    { key: requirement.key.replace(/szt\.$/, 'szt'), toIssue: 6 }, { key: requirement.key, toIssue: 12 }
  ] }];
  const start = source.indexOf('const documentLedger =');
  const end = source.indexOf('const demandByArea =', start);
  const code = ts.transpileModule('(()=>{' + source.slice(start, end) + ';return documentLedger;})()',
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  h.ctx.documentLedger = vm.runInContext(code, h.ctx);
  const [row] = h.requirementsForArea('hala-2');
  assert.equal(row.issued, 18);
  assert.ok(row.toIssue === 0);
});

test('combined saved document toggles and warehouse changes cover every original member', () => {
  const h = metalBoxScenario();
  const base = { ...h.requirementsForArea('hala-2')[0], warehouseCode: 'M-4', issuedBefore: 0, pendingBefore: 0 };
  h.ctx.state.documents = [{ id: 'doc', status: 'draft', rows: [
    { ...base, key: 'metal|szt', unit: 'szt', confirmed: true, demand: 6, areaStock: 0, toIssue: 6 },
    { ...base, key: 'metal|szt.', unit: 'szt.', confirmed: false, demand: 18, areaStock: 6, toIssue: 12 }
  ] }];
  h.togglePickingConfirmation('doc', 'metal|szt');
  assert.ok(h.ctx.state.documents[0].rows.every(row => row.confirmed));
  h.togglePickingConfirmation('doc', 'metal|szt');
  assert.ok(h.ctx.state.documents[0].rows.every(row => !row.confirmed));
  h.updatePickingDocumentWarehouse('doc', 'metal|szt', 'm-51');
  assert.ok(h.ctx.state.documents[0].rows.every(row => row.warehouseCode === 'M-51'));
  assert.deepEqual(Array.from(h.ctx.state.documents[0].rows, row => row.toIssue), [6, 12]);
  assert.equal(h.ctx.state.documents[0].rows.length, 2, 'stored document history is not rewritten');
});

test('recalculating an old unit alias keeps its manually selected warehouse', () => {
  const h = metalBoxScenario();
  const row = h.requirementsForArea('hala-2')[0];
  h.ctx.state.documents = [{ id: 'doc', areaId: 'hala-2', planDate: h.ctx.state.selectedPlanDate,
    createdBy: 'Test', createdAt: '2026-08-31', status: 'draft', kind: 'base', rows: [
      { ...row, key: row.key.replace(/szt\.$/, 'szt'), unit: 'szt', warehouseCode: 'M-51', confirmed: false }
    ] }];
  h.ctx.requirementsForArea = h.requirementsForArea;
  h.ctx.setExpandedDocument = () => {};
  h.createOrRefreshPickingDocument();
  assert.equal(h.ctx.state.documents.length, 1);
  assert.equal(h.ctx.state.documents[0].rows.length, 1);
  assert.equal(h.ctx.state.documents[0].rows[0].warehouseCode, 'M-51');
  assert.equal(h.ctx.state.documents[0].rows[0].toIssue, 18);
});

test('picking unit aliases do not reset existing return decisions or exclusions', () => {
  const h = setup();
  h.importSelectedSheet();
  h.ctx.materialsForItem = () => [{ code: 'USED', name: 'Used material', unit: 'kg' }];
  h.ctx.state.areas = [{ id: 'hala-2', name: 'Hala 2' }];
  h.ctx.state.inventory = [{ code: 'METAL', name: 'Metal box', unit: 'szt', areaId: 'hala-2', qty: 6 }];
  h.ctx.state.returnStatuses = { '2026-08-31|hala-2|metal|szt|return': 'completed' };
  const [returned] = h.deriveReturnsForDate('2026-08-31');
  assert.equal(returned.status, 'completed');
  h.ctx.state.returnExclusions = h.normalizeReturnExclusions([{ areaId: 'hala-2', code: 'METAL', name: 'Metal box', unit: 'szt' }]);
  assert.equal(h.ctx.state.returnExclusions[0].id, 'hala-2|metal|szt');
  assert.equal(h.deriveReturnsForDate('2026-08-31').length, 0);
});

test('manual issue quantity survives reload, sums with other details and leaves technology untouched', () => {
  const h = metalBoxScenario();
  const material = h.ctx.state.plan[0].workingMaterials[0];
  const technologyBefore = JSON.stringify(h.ctx.state.technologies);
  const materialsBefore = JSON.stringify(h.ctx.state.plan[0].workingMaterials);
  h.updateIssueQuantity('A', material, 40);
  const [row] = h.requirementsForArea('hala-2');
  assert.equal(row.demand, 24);
  assert.equal(row.toIssue, 54, '40 manual plus the other detail automatic share of 13.5, rounded to pieces');
  assert.equal(row.sources[0].toIssue, 40);
  assert.equal(row.sources[1].toIssue, 14);
  assert.equal(JSON.stringify(h.ctx.state.technologies), technologyBefore);
  assert.equal(JSON.stringify(h.ctx.state.plan[0].workingMaterials), materialsBefore);
  const restored = h.parseStoredState(JSON.parse(JSON.stringify(h.ctx.state)));
  assert.equal(restored.plan[0].issueQuantityOverrides[row.key].quantity, 40);
  const cloned = h.clonePlanItems(h.ctx.state.plan);
  cloned[0].issueQuantityOverrides[row.key].quantity = 999;
  assert.equal(h.ctx.state.plan[0].issueQuantityOverrides[row.key].quantity, 40);
  h.updateIssueQuantity('A', material, null);
  assert.equal(h.requirementsForArea('hala-2')[0].toIssue, 18);
});

test('manual zero, positive quantity over covered stock and display unit conversion are supported', () => {
  const h = metalBoxScenario({ sameProduct: true });
  const material = h.ctx.state.plan[0].workingMaterials[0];
  h.updateIssueQuantity('A', material, 0);
  assert.equal(h.requirementsForArea('hala-2')[0].toIssue, 0);
  h.ctx.state.inventory[0].qty = 100;
  h.updateIssueQuantity('A', material, 100);
  assert.equal(h.requirementsForArea('hala-2')[0].toIssue, 100);
  const labels = { ...material, code: 'LABEL', unit: '1000szt.' };
  h.updateIssueQuantity('A', labels, 100);
  assert.equal(h.ctx.state.plan[0].issueQuantityOverrides[h.materialKey(labels)].quantity, 0.1);
  h.updateIssueQuantity('A', labels, -1);
  assert.equal(h.ctx.state.plan[0].issueQuantityOverrides[h.materialKey(labels)].quantity, 0.1);
});

test('manual issue is credited after the grouped document was written and restored after undo', () => {
  const h = metalBoxScenario();
  const material = h.ctx.state.plan[0].workingMaterials[0];
  h.updateIssueQuantity('A', material, 100);
  h.ctx.requirementsForArea = h.requirementsForArea;
  h.ctx.setExpandedDocument = () => {};
  h.createOrRefreshPickingDocument();
  const doc = h.ctx.state.documents[0];
  const row = doc.rows[0];
  assert.equal(row.toIssue, 114);
  assert.equal(row.sources[0].toIssue, 100);
  h.togglePickingConfirmation(doc.id, row.key);
  h.ctx.documentLedger.set(`hala-2|${row.key}`, { issued: 0, pending: row.toIssue });
  assert.equal(h.requirementsForArea('hala-2')[0].toIssue, 0);
  h.togglePickingConfirmation(doc.id, row.key);
  h.ctx.documentLedger.clear();
  assert.equal(h.requirementsForArea('hala-2')[0].toIssue, 114);
  h.ctx.state.selectedPlanDate = '2026-09-01';
  assert.equal(h.requirementsForArea('hala-2')[0].toIssue, 18, 'manual reserve belongs only to its day');
});

test('manual edits invalidate only the author draft in that area and honor read-only access', () => {
  const h = metalBoxScenario();
  const material = h.ctx.state.plan[0].workingMaterials[0];
  h.ctx.state.documents = ['draft', 'issued', 'handed'].map(status => ({ id: status, status,
    planDate: h.ctx.state.selectedPlanDate, areaId: 'hala-2', createdBy: 'Test', rows: [] }));
  h.ctx.state.documents.push({ ...h.ctx.state.documents[0], id: 'other', areaId: 'hala-1' });
  h.ctx.readOnly = true;
  h.updateIssueQuantity('A', material, 40);
  assert.equal(h.ctx.state.plan[0].issueQuantityOverrides, undefined);
  h.ctx.readOnly = false;
  h.updateIssueQuantity('A', material, 40);
  assert.deepEqual(Array.from(h.ctx.state.documents, row => row.status), ['outdated', 'issued', 'handed', 'draft']);
});

function mixedSourceScenario({ remaining = 30000, usage = 1, mode = 'mixed', buffer = 0 } = {}) {
  const h = setup();
  h.importSelectedSheet();
  h.ctx.state.calculationMode = 'horizon';
  h.ctx.state.horizonShifts = 3.5;
  h.ctx.state.continuationBufferPercent = buffer;
  const panel = {
    ...h.ctx.state.plan[0], id: 'panel', index: '8001128772', name: 'MAX BO',
    quantityStatus: 'parsed', technologyId: 'panel-tech', totalQty: remaining, remainingQty: remaining,
    shiftNorm: 700, scopeMode: 'global', included: true, areaId: 'hala-2', workingMaterials: null,
    linkedSources: { '8001128941': { mode, producerPlanItemId: 'tray', productionQuantity: 0 } }
  };
  const tray = {
    ...panel, id: 'tray', index: 'M-10-8001128941', name: 'TRAY HANDLE',
    technologyId: 'tray-tech', totalQty: 0, remainingQty: 0, shiftNorm: 1600,
    quantityStatus: 'missing', sourceQuantity: '', linkedSources: {}
  };
  const material = (code, category, amount, unit = 'szt.') => ({ id: code, code, name: code, category, usage: amount, unit, logisticQty: 1 });
  h.ctx.state.plan = [panel, tray];
  h.ctx.state.areas = [{ id: 'hala-2', name: 'Hala 2' }, { id: 'shared', name: 'Wspólne', shared: true }];
  h.ctx.state.technologies = [
    { id: 'panel-tech', productIndex: panel.index, productName: panel.name,
      materials: [material('INSERT', 'Półwyrób', 1)],
      linkedProducts: [{ id: 'tray-link', productIndex: tray.index, productName: tray.name, usage, unit: 'szt.' }] },
    { id: 'tray-tech', productIndex: tray.index, productName: tray.name, productionMode: 'continuous', shiftNorm: 1600,
      materials: [material('ABS', 'Tworzywo', 0.1, 'kg')], surplusMaterials: [material('BOX', 'Karton', 0.01)] }
  ];
  h.ctx.needsMaterialBalances = true;
  h.ctx.CATEGORY_ORDER = new Map();
  h.ctx.fmt = String;
  // Exercise the real quantity/allocation closure and document ledger, not stubbed totals.
  const ledgerCode = source.slice(source.indexOf('  const documentLedger ='), source.indexOf('  const demandByArea ='));
  assert.match(ledgerCode, /documentLedger\.set/);
  const engineCode = [
    ...['scopeForItem', 'shiftNormForItem', 'scopedItemProductionQty', 'plannedItemProductionQty', 'itemProductionQty', 'planQuantityNeedsReview'].map((name) => definitions.get(name)),
    ledgerCode, ...areaCalculationDefinitions.values()
  ].join('\n');
  const code = ts.transpileModule('(()=>{' + engineCode + ';return {requirementsForArea,linkedSourceIssuesForArea,itemProductionQty,planQuantityNeedsReview,selectedLinkedAllocationByProducer};})()', {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText;
  const calculate = () => {
    const engine = vm.runInContext(code, h.ctx);
    Object.assign(h.ctx, engine);
    return { ...engine, rows: new Map(engine.requirementsForArea('hala-2').map((row) => [row.code, row])) };
  };
  return { h, panel, tray, calculate };
}

test('mixed source covers full machine and warehouse scope, ignoring legacy split quantities', () => {
  const h = setup();
  for (const productionQuantity of [0, 1, 700, 2450, 99999]) {
    const selection = { mode: 'mixed', producerPlanItemId: 'tray', productionQuantity };
    assert.equal(h.linkedMachineProductQuantity(2450, selection), 2450);
    assert.equal(h.linkedWarehouseProductQuantity(2450, selection), 2450);
  }
  for (const [mode, machine, warehouse] of [['unselected', 0, 0], ['production', 2450, 0], ['warehouse', 0, 2450]]) {
    const selection = { mode, productionQuantity: 0 };
    assert.equal(h.linkedMachineProductQuantity(2450, selection), machine);
    assert.equal(h.linkedWarehouseProductQuantity(2450, selection), warehouse);
  }
  for (const value of [0, -1, NaN, Infinity]) {
    assert.equal(h.linkedMachineProductQuantity(value, { mode: 'mixed' }), 0);
    assert.equal(h.linkedWarehouseProductQuantity(value, { mode: 'mixed' }), 0);
  }
});

for (const [label, options, expected] of [
  ['3.5 shifts', {}, 2450],
  ['remaining order cap', { remaining: 1200 }, 1200],
  ['two components per product', { usage: 2 }, 4900],
  ['continuation buffer', { buffer: 20 }, 2940],
  ['buffer capped at remaining order', { remaining: 2600, buffer: 20 }, 2600]
]) test('mixed standby demand follows ' + label, () => {
  const { panel, tray, calculate } = mixedSourceScenario(options);
  const result = calculate();
  assert.equal(result.rows.get(tray.index).demand, expected);
  assert.equal(result.rows.get(tray.index).toIssue, expected);
  assert.equal(result.selectedLinkedAllocationByProducer.get(tray.id), expected);
  assert.equal(result.rows.get('INSERT').demand, expected / (options.usage ?? 1));
  assert.equal(result.itemProductionQty(panel), expected / (options.usage ?? 1), 'backup must not double finished production');
  assert.equal(result.linkedSourceIssuesForArea('hala-2').length, 0, 'no manual split is required');
});

test('mixed standby follows per-item quantity and changes with the selected shift range', () => {
  const { h, panel, tray, calculate } = mixedSourceScenario();
  panel.scopeMode = 'quantity'; panel.scopeQuantity = 800;
  assert.equal(calculate().rows.get(tray.index).demand, 800);
  panel.scopeMode = 'global'; h.ctx.state.horizonShifts = 2;
  assert.equal(calculate().rows.get(tray.index).demand, 1400);
  h.ctx.state.calculationMode = 'all';
  assert.equal(calculate().rows.get(tray.index).demand, 30000);
});

test('mixed source keeps machine raw materials and surplus packaging unchanged', () => {
  const { h, panel, tray, calculate } = mixedSourceScenario();
  const backup = calculate();
  panel.linkedSources['8001128941'].mode = 'production';
  h.ctx.state.technologies[0].linkedProducts[0].sourcePolicy = 'production';
  const machine = calculate();
  for (const code of ['ABS', 'BOX', 'INSERT']) assert.equal(backup.rows.get(code).demand, machine.rows.get(code).demand);
  assert.equal(backup.rows.get('ABS').demand, 560);
  assert.equal(backup.rows.get('BOX').demand, 32, 'packaging covers 3150 excess trays, not the standby package');
  assert.equal(machine.rows.has(tray.index), false);
  assert.equal(backup.rows.get(tray.index).demand, 2450);
});

test('mixed standby uses normal floor-stock and previously-written-package balances', () => {
  const { h, tray, calculate } = mixedSourceScenario();
  h.ctx.state.inventory = [{ code: tray.index, name: tray.name, qty: 400, unit: 'szt.', areaId: 'hala-2' }];
  let result = calculate();
  const key = result.rows.get(tray.index).key;
  assert.equal(result.rows.get(tray.index).toIssue, 2050);
  h.ctx.state.documents = [{ id: 'prepared', planDate: h.ctx.state.selectedPlanDate, areaId: 'hala-2', status: 'draft',
    rows: [{ key, toIssue: 500, confirmed: true }] }];
  result = calculate();
  assert.equal(result.rows.get(tray.index).pending, 500);
  assert.equal(result.rows.get(tray.index).toIssue, 1550);
  h.ctx.state.documents[0].status = 'issued';
  assert.equal(calculate().rows.get(tray.index).toIssue, 1550);
  h.ctx.state.documents[0].status = 'cancelled';
  assert.equal(calculate().rows.get(tray.index).toIssue, 2050);
  h.ctx.state.inventory[0].qty = 2500;
  assert.ok(calculate().rows.get(tray.index).toIssue === 0);
});

test('mixed source creates an ordinary picking package without increasing physical stock or altering production', () => {
  const { h, tray, calculate } = mixedSourceScenario();
  h.ctx.state.inventory = [{ code: tray.index, name: tray.name, qty: 400, unit: 'szt.', areaId: 'hala-2' }];
  calculate();
  const beforePlan = JSON.stringify(h.ctx.state.plan);
  const beforeInventory = JSON.stringify(h.ctx.state.inventory);
  assert.equal(h.createOrRefreshPickingDocument(), true);
  const doc = h.ctx.state.documents[0];
  const row = doc.rows.find((row) => row.code === tray.index);
  assert.equal(doc.kind, 'base');
  assert.equal(doc.status, 'draft');
  assert.equal(row.demand, 2450);
  assert.equal(row.toIssue, 2050);
  assert.equal(row.confirmed, false);
  assert.equal(JSON.stringify(h.ctx.state.plan), beforePlan);
  assert.equal(JSON.stringify(h.ctx.state.inventory), beforeInventory);
  calculate();
  assert.equal(h.createOrRefreshPickingDocument(), true);
  assert.equal(h.ctx.state.documents.length, 1, 'refreshes the same package rather than duplicating it');
  assert.equal(h.ctx.state.documents[0].rows.find((row) => row.code === tray.index).toIssue, 2050);
});

test('mixed source still validates an included producer and its sufficient output', () => {
  const { h, tray, calculate } = mixedSourceScenario();
  tray.included = false;
  assert.match(calculate().linkedSourceIssuesForArea('hala-2')[0], /nie znaleziono jednoznacznej pozycji/);
  tray.included = true;
  h.ctx.state.technologies[1].productionMode = 'planned';
  tray.quantityStatus = 'parsed'; tray.remainingQty = 1000; tray.totalQty = 1000;
  assert.match(calculate().linkedSourceIssuesForArea('hala-2')[0], /przypisano 2450.*1000/);
});

test('legacy manual machine choices now include standby, without modifying saved state or historical documents', () => {
  const { h, tray, calculate } = mixedSourceScenario({ mode: 'production' });
  h.ctx.state.documents = [{ id: 'past', planDate: '2026-08-30', areaId: 'hala-2', status: 'issued', rows: [{ key: 'old', toIssue: 100 }] }];
  const before = JSON.stringify(h.ctx.state);
  const result = calculate();
  assert.equal(result.rows.get(tray.index).demand, 2450);
  assert.equal(result.rows.get(tray.index).toIssue, 2450);
  assert.equal(result.selectedLinkedAllocationByProducer.get(tray.id), 2450);
  assert.equal(JSON.stringify(h.ctx.state), before);
});

test('fixed technology sources override both current and legacy manual choices', () => {
  const h = setup();
  const link = { id: 'link', productIndex: 'TRAY', productName: 'Tray', usage: 1, unit: 'szt.' };
  for (const mode of ['unselected', 'production', 'mixed', 'warehouse']) {
    const item = { linkedSources: { tray: { mode, producerPlanItemId: 'producer', productionQuantity: 700 } } };
    const before = JSON.stringify(item);
    const free = h.linkedSourceSelectionForItem(item, link);
    assert.equal(free.mode, mode === 'production' ? 'mixed' : mode);
    const direct = h.linkedSourceSelectionForItem(item, { ...link, sourcePolicy: 'production' });
    assert.equal(direct.mode, 'production');
    assert.equal(h.linkedMachineProductQuantity(2450, direct), 2450);
    assert.equal(h.linkedWarehouseProductQuantity(2450, direct), 0);
    const warehouse = h.linkedSourceSelectionForItem(item, { ...link, sourcePolicy: 'warehouse' });
    assert.equal(warehouse.mode, 'warehouse');
    assert.equal(h.linkedMachineProductQuantity(2450, warehouse), 0);
    assert.equal(h.linkedWarehouseProductQuantity(2450, warehouse), 2450);
    assert.equal(JSON.stringify(item), before);
  }
});

test('linked tray production uses full resin output and packages only the warehouse surplus',()=>{
  const h=setup(); h.importSelectedSheet();
  h.ctx.state.calculationMode='horizon';
  h.ctx.state.horizonShifts=1;
  const panel={
    ...h.ctx.state.plan[0],id:'panel',index:'8001128772',name:'MAX BO VG1 CP BODY',quantityStatus:'parsed',
    technologyId:'panel-tech',totalQty:1400,remainingQty:1400,shiftNorm:700,scopeMode:'global',included:true,areaId:'hala-2',
    linkedSources:{'8001128941':{mode:'production',producerPlanItemId:'tray',productionQuantity:0}}
  };
  const tray={
    ...panel,id:'tray',index:'M-10-8001128941',name:'TRAY HANDLE BO CLIPPED VG1 VZF07020',quantityStatus:'missing',sourceQuantity:'',
    technologyId:'tray-tech',totalQty:0,remainingQty:0,shiftNorm:0,linkedSources:{}
  };
  const material=(id,code,name,category,usage,unit='szt.')=>({id,code,name,category,usage,unit,logisticQty:1});
  h.ctx.state.plan=[panel,tray];
  h.ctx.state.areas=[{id:'hala-2',name:'Hala 2'}];
  h.ctx.state.inventory=[];
  h.ctx.state.technologies=[
    {id:'panel-tech',productIndex:'8001128772',productName:panel.name,materials:[material('insert','M-10-8001103471','INSERT','Półwyrób',1)],linkedProducts:[{id:'tray-link',productIndex:'M-10-8001128941',productName:tray.name,usage:1,unit:'szt.',sourcePolicy:'production'}]},
    {id:'tray-tech',productIndex:'M-10-8001128941',productName:tray.name,productionMode:'continuous',shiftNorm:1600,materials:[material('resin','ABS-ELIX','ABS ELIX','Tworzywo',0.1092,'kg')],surplusMaterials:[material('carton','CARTON','Karton','Karton',0.0333),material('separator','SEP','Przekładka','Przekładka',10/60)]}
  ];
  assert.equal(h.planQuantityNeedsReview(tray),false,'missing final quantity is valid for continuous production');
  assert.equal(h.itemProductionQty(tray),1600,'continuous output follows rate multiplied by selected shifts');
  h.ctx.needsMaterialBalances=true;
  h.ctx.documentLedger=new Map();
  h.ctx.CATEGORY_ORDER=new Map();
  const code=ts.transpileModule('(()=>{'+[...areaCalculationDefinitions.values()].join('\n')+';return requirementsForArea;})()',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const requirementsForArea=vm.runInContext(code,h.ctx);
  const requirements=new Map(requirementsForArea('hala-2').map((row)=>[row.code,row]));
  assert.equal(requirements.get('M-10-8001103471').demand,700,'insert follows panel quantity only');
  assert.equal(requirements.get('M-10-8001103471').fullDemand,1400,'the finite panel still keeps its complete-plan demand');
  assert.ok(Math.abs(requirements.get('ABS-ELIX').demand-174.72)<1e-12,'resin follows all 1600 trays');
  assert.equal(requirements.get('CARTON').demand,30,'cartons follow the 900-piece surplus');
  assert.equal(requirements.get('CARTON').fullDemand,30,'continuous surplus has no artificial complete-plan quantity');
  assert.equal(requirements.get('SEP').demand,150,'separators follow the 900-piece surplus');
  assert.equal(requirements.has('M-10-8001128941'),false,'machine-fed tray is not issued from warehouse');
});

test('linked handle follows basket demand and uses packaging only for a future semifinished surplus',()=>{
  const h=setup(); h.importSelectedSheet();
  h.ctx.state.calculationMode='all';
  const basket={
    ...h.ctx.state.plan[0],id:'basket',index:'A23587002',name:'IRIS CUTLERY BASKET SPLITABLE ASM',quantityStatus:'parsed',
    technologyId:'basket-tech',totalQty:100,remainingQty:100,shiftNorm:0,scopeMode:'all',included:true,areaId:'hala-2',
    linkedSources:{
      a23586802:{mode:'warehouse',producerPlanItemId:'handle',productionQuantity:0},
      a23586602:{mode:'production',producerPlanItemId:'',productionQuantity:0}
    }
  };
  const handle={
    ...basket,id:'handle',index:'A23586802',name:'IRIS CB SPLITABLE HANDLE',quantityStatus:'missing',sourceQuantity:'',
    technologyId:'handle-tech',totalQty:0,remainingQty:0,linkedSources:{}
  };
  const material=(id,code,name,category,usage,unit='szt.')=>({id,code,name,category,usage,unit,logisticQty:1});
  h.ctx.state.plan=[basket,handle];
  h.ctx.state.areas=[{id:'hala-2',name:'Hala 2'}];
  h.ctx.state.inventory=[];
  h.ctx.state.technologies=[
    {
      id:'basket-tech',productIndex:'A23587002',productName:basket.name,
      materials:[material('basket-resin','PP-GREY','PP COMPOUND GREY','Tworzywo',0.412,'kg')],
      linkedProducts:[
        {id:'handle-link',productIndex:'A23586802',productName:handle.name,usage:2,unit:'szt.',sourcePolicy:'production'},
        {id:'lid-link',productIndex:'A23586602',productName:'IRIS CB SPLITABLE LID',usage:2,unit:'szt.',sourcePolicy:'warehouse'}
      ]
    },
    {
      id:'handle-tech',productIndex:'A23586802',productName:handle.name,productionMode:'linked',
      materials:[material('handle-resin','PP-GREY','PP COMPOUND GREY','Tworzywo',0.03865,'kg')],
      surplusMaterials:[
        material('handle-carton','HANDLE-CARTON','Karton półwyrobu','Karton',0.003),
        material('handle-separator','HANDLE-SEP','Przekładka półwyrobu','Przekładka',0.1429)
      ]
    }
  ];
  h.ctx.selectedLinkedAllocationByProducer=new Map([['handle',200]]);
  h.ctx.fullLinkedAllocationByProducer=new Map([['handle',200]]);
  assert.equal(h.linkedSourceSelectionForItem(basket,h.ctx.state.technologies[0].linkedProducts[0]).mode,'production','handle source is fixed by technology');
  assert.equal(h.linkedSourceSelectionForItem(basket,h.ctx.state.technologies[0].linkedProducts[1]).mode,'warehouse','lid source is fixed by technology');
  assert.equal(h.itemProductionQty(handle),200,'missing own quantity is filled by basket demand');
  assert.equal(h.planQuantityNeedsReview(handle),false,'linked demand resolves the missing plan quantity');

  h.ctx.needsMaterialBalances=true;
  h.ctx.documentLedger=new Map();
  h.ctx.CATEGORY_ORDER=new Map();
  const code=ts.transpileModule('(()=>{'+[...areaCalculationDefinitions.values()].join('\n')+';return requirementsForArea;})()',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const requirementsForArea=vm.runInContext(code,h.ctx);
  let requirements=new Map(requirementsForArea('hala-2').map((row)=>[row.code,row]));
  assert.ok(Math.abs(requirements.get('PP-GREY').demand-48.93)<1e-12,'resin includes the basket and exactly two handles per basket');
  assert.equal(requirements.has('HANDLE-CARTON'),false,'direct-fed handles need no semifinished carton');
  assert.equal(requirements.has('HANDLE-SEP'),false,'direct-fed handles need no semifinished separators');
  assert.equal(requirements.has('A23586802'),false,'direct-fed handles are not issued from warehouse');
  assert.equal(requirements.get('A23586602').demand,200,'lids still come from the warehouse');

  Object.assign(handle,{quantityStatus:'parsed',sourceQuantity:'250',totalQty:250,remainingQty:250});
  requirements=new Map(requirementsForArea('hala-2').map((row)=>[row.code,row]));
  assert.ok(Math.abs(requirements.get('PP-GREY').demand-50.8625)<1e-12,'resin also covers the 50-piece own-plan surplus');
  assert.equal(requirements.get('HANDLE-CARTON').demand,1,'only the surplus is packed into cartons');
  assert.equal(requirements.get('HANDLE-SEP').demand,8,'only the surplus receives separators');
});

test('legacy emergency packaging becomes a complete, described technology variant',()=>{
  const h=setup();
  const row=(id,name,category)=>({id,code:id,name,category,usage:1,unit:'szt.',logisticQty:1});
  const technology={
    id:'door',productIndex:'8001188309',productName:'DOOR END',variant:'base',alternativeNo:0,
    description:'',notes:'',shiftNorm:0,archived:false,
    materials:[
      row('abs','ABS','Tworzywo'),
      row('container','Pojemnik KTP','Opakowanie'),
      row('label','Etykieta','Opakowanie'),
      row('separator','Przekładka bazowa','Przekładka')
    ],
    emergencyMaterials:[
      row('carton','Karton awaryjny','Karton'),
      row('emergency-separator','Przekładka awaryjna','Przekładka')
    ]
  };

  const migration=h.migrateLegacyEmergencyTechnologies([technology]);
  assert.equal(migration.technologies.length,2);
  const base=migration.technologies.find((item)=>item.variant==='base');
  const emergency=migration.technologies.find((item)=>item.variant==='alternative');
  assert.deepEqual(Array.from(base.emergencyMaterials),[]);
  assert.equal(emergency.alternativeNo,1);
  assert.match(emergency.description,/Karton awaryjny/);
  assert.deepEqual(Array.from(emergency.materials,(material)=>material.name),[
    'ABS','Karton awaryjny','Przekładka awaryjna'
  ]);
  assert.equal(migration.alternativeByBaseId.door,emergency.id);
  assert.equal(technology.materials.length,4,'migration must not mutate the saved base set');
});

test('uploading a plan waits for card selection and imports only that card',async()=>{
  const h=setup();
  const workbook={SheetNames:['First','Selected','Last'],Sheets:{
    First:{rows:[rows[0],['1','FIRST (F100)',10,'WTR 1',100]]},
    Selected:{rows:[rows[0],['1','SELECTED (S100)',20,'WTR 2',200]]},
    Last:{rows:[rows[0],['1','LAST (L100)',30,'WTR 3',300]]}
  }};
  await h.handleWorkbook({name:'plans.xlsx',arrayBuffer:async()=>workbook},'plan');
  assert.equal(h.ctx.sheetName,'');
  h.importSelectedSheet();
  assert.equal(h.ctx.state.plan.length,0);
  h.ctx.sheetName='Selected';
  h.importSelectedSheet();
  assert.equal(h.ctx.state.plan.length,1);
  assert.equal(h.ctx.state.plan[0].sourceDetail,'SELECTED (S100)');
  assert.equal(h.ctx.state.planSheet,'Selected');
  assert.equal(h.ctx.pending,null);
  assert.equal(h.ctx.lastPlanWorkbook.workbook,workbook);
});

test('update preselects the current card only if it exists in the new workbook',async()=>{
  const h=setup();
  const file={name:'update.xlsx',arrayBuffer:async()=>({SheetNames:['Plan','Other'],Sheets:{Plan:{rows},Other:{rows:[]}}})};
  await h.handleWorkbook(file,'plan','Plan');
  assert.equal(h.ctx.sheetName,'Plan');
  assert.equal(h.ctx.state.plan.length,0);
  await h.handleWorkbook(file,'plan','Missing');
  assert.equal(h.ctx.sheetName,'');
});

test('selected zone drives real material calculations and separate picking documents',()=>{
  const h=setup(); h.importSelectedSheet();
  const base={...h.ctx.state.plan[0],quantityStatus:'parsed',sourceQuantity:'100',technologyId:'tech',workingMaterials:null,totalQty:100,remainingQty:100,scopeMode:'global'};
  h.ctx.state.plan=[
    {...base,id:'h1',areaId:'hala-1'},
    {...base,id:'emergency',areaId:'hala-1',planGroup:'emergency',totalQty:50,remainingQty:50},
    {...base,id:'planned',areaId:'hala-1',planGroup:'planned',included:false},
    {...base,id:'h2',areaId:'hala-2',totalQty:200,remainingQty:200},
    {...base,id:'unassigned',areaId:''}
  ];
  h.ctx.state.areas=[{id:'hala-1',name:'Hala 1'},{id:'hala-2',name:'Hala 2'}];
  h.ctx.state.inventory=[];
  h.ctx.state.technologies=[{id:'tech',materials:[{code:'MAT',name:'Material',category:'Tworzywo',unit:'kg',usage:2}]}];
  h.ctx.needsMaterialBalances=true;
  h.ctx.documentLedger=new Map();
  h.ctx.CATEGORY_ORDER=new Map();
  assert.equal(areaCalculationDefinitions.size,areaCalculationNames.length);
  const code=ts.transpileModule('(()=>{'+[...areaCalculationDefinitions.values()].join('\n')+';return requirementsForArea;})()',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  h.ctx.requirementsForArea=vm.runInContext(code,h.ctx);
  const planBefore=JSON.stringify(h.ctx.state.plan);
  h.selectPlanningArea('hala-1');
  const requirements=h.ctx.requirementsForArea(h.ctx.state.selectedAreaId);
  assert.equal(requirements[0].demand,300);
  assert.equal(requirements[0].toIssue,300);
  assert.deepEqual(Array.from(requirements[0].sources,(source)=>source.planItemId),['h1','emergency']);
  h.createOrRefreshPickingDocument();
  assert.equal(h.ctx.state.documents[0].areaId,'hala-1');
  assert.equal(h.ctx.state.documents[0].rows[0].demand,300);
  const currentVersion=h.ctx.state.planVersions[0];
  h.ctx.state.planVersions=[
    {...currentVersion,id:'newest',versionNo:2,status:'draft'},
    {...currentVersion,status:'active'}
  ];
  h.ctx.state.activePlanVersionId=currentVersion.id;
  h.selectPlanningArea('hala-2');
  h.createOrRefreshPickingDocument();
  assert.equal(h.ctx.state.documents.length,2);
  assert.equal(h.ctx.state.documents[0].areaId,'hala-2');
  assert.equal(h.ctx.state.documents[0].rows[0].demand,400);
  assert.equal(h.ctx.state.documents[0].planVersionId,'newest');
  assert.equal(h.ctx.state.documents[0].planVersionNo,2);
  assert.equal(h.ctx.state.documents[1].areaId,'hala-1');
  assert.equal(h.ctx.state.documents[1].planVersionId,currentVersion.id);
  assert.equal(JSON.stringify(h.ctx.state.plan),planBefore);
});

test('reload chooses latest version without changing plan data or historical documents',()=>{
  const h=setup(); h.importSelectedSheet();
  const old=h.ctx.state.planVersions[0];
  const documents=[{id:'historical',planVersionId:old.id,planVersionNo:1,status:'issued',rows:[]}];
  const state={...h.ctx.state,activePlanVersionId:old.id,documents,planVersions:[
    {...old,status:'active'},
    {...old,id:'latest',versionNo:2,status:'ready'},
    {...old,id:'other-day',versionNo:3,planDate:'2026-09-01',status:'active'}
  ]};
  const restored=h.parseStoredState(state);
  assert.equal(restored.activePlanVersionId,'latest');
  assert.equal(JSON.stringify(restored.plan),JSON.stringify(state.plan));
  assert.equal(JSON.stringify(restored.documents),JSON.stringify(documents));
  assert.equal(restored.planVersions.length,3);
});

const productLabels = [
  { raw:'T27SC1R LID HEX NUPS WELDED (MUCELL) 303022445', name:'T27SC1R LID HEX NUPS WELDED (MUCELL)', index:'303022445' },
  { raw:'DOCKING STATION SET MUH NG (8001382818) (CARRIER PART BASIS STATION)', name:'DOCKING STATION SET MUH NG (CARRIER PART BASIS STATION)', index:'8001382818' },
  { raw:'LEFT + RIGHT (A28963702, A28963701 )', name:'LEFT + RIGHT', index:'A28963702, A28963701' },
  { raw:'DOOR END (R4 600) WHITE (8001053776)', name:'DOOR END (R4 600) WHITE', index:'8001053776' },
  { raw:'HOUSING (1.605.806.6AP)', name:'HOUSING', index:'1.605.806.6AP' },
  { raw:'LID (M-10-8001238076)', name:'LID', index:'M-10-8001238076' }
];

for (const expected of productLabels) test(`separates product label without discarding qualifiers: ${expected.index}`,()=>{
  const h=setup();
  for(const [name,index] of [[expected.raw,expected.raw],[expected.raw,''],['',expected.raw],[expected.raw,expected.index],[expected.name,expected.raw],[expected.name,expected.index]]) {
    const result=h.splitProductFields(name,index);
    assert.deepEqual({...result},{name:expected.name,index:expected.index});
    assert.deepEqual({...h.splitProductFields(result.name,result.index)},{...result},'reopening must be idempotent');
  }
});

test('does not guess indices from short model numbers, descriptive brackets or ambiguous groups',()=>{
  const h=setup();
  for(const raw of ['DOOR END R4 600','MATERIAL PA66','LID (R4 600)','BOX (ROZMIAR 500)','PART (1234567) (7654321)']) {
    assert.deepEqual({...h.splitProductFields(raw,raw)},{name:raw,index:raw});
  }
  const name=productLabels[1].raw;
  assert.deepEqual({...h.splitProductFields(name,'EXPLICIT-999')},{name,index:'EXPLICIT-999'},'keep an independent explicit index');
});

test('actual import separates both screenshot labels and preserves original source text and both rows',()=>{
  const h=setup();
  h.ctx.pending.workbook.Sheets.Plan.rows=[rows[0],...productLabels.slice(0,2).map((product,i)=>[String(i+1),product.raw,120,`WTR ${i+1}`,100,'','Original note'])];
  h.importSelectedSheet();
  assert.equal(h.ctx.state.plan.length,2);
  h.ctx.state.plan.forEach((item,i)=>{
    assert.equal(item.index,productLabels[i].index);
    assert.equal(item.name,productLabels[i].name);
    assert.equal(item.sourceDetail,productLabels[i].raw);
    assert.equal(item.notes,'Original note');
    assert.equal(item.totalQty,120);
  });
});

test('reopening repairs legacy duplicate labels in daily plans, versions, archive and technologies without reimport',()=>{
  const h=setup(); h.importSelectedSheet();
  const product=productLabels[1];
  const legacy={...h.ctx.state.plan[0],name:product.raw,index:product.raw,remainingQty:37,shiftNorm:123,technologyId:'tech-kept',workingMaterials:[{id:'mat-kept',usage:0.15}],manualOverride:true,notes:'Keep this note',sourceDetail:product.raw};
  const state={...h.ctx.state,plan:[legacy],dailyPlans:{'2026-08-31':[legacy],'2026-08-30':[legacy]},planVersions:[{...h.ctx.state.planVersions[0],items:[legacy]}],archive:[{id:'archive-kept',status:'suspended',planItem:legacy}],technologies:[{id:'tech-kept',productName:product.raw,productIndex:product.raw,description:'Import: WĘGRY',shiftNorm:123,materials:legacy.workingMaterials}]};
  const reloaded=h.parseStoredState(JSON.parse(JSON.stringify(state)));
  for(const item of [reloaded.plan[0],reloaded.dailyPlans['2026-08-31'][0],reloaded.dailyPlans['2026-08-30'][0],reloaded.planVersions[0].items[0],reloaded.archive[0].planItem]) {
    assert.equal(item.name,product.name);
    assert.equal(item.index,product.index);
    for(const key of ['id','runId','remainingQty','totalQty','shiftNorm','technologyId','manualOverride','notes','sourceDetail']) assert.equal(item[key],legacy[key],key);
    assert.deepEqual(JSON.parse(JSON.stringify(item.workingMaterials)),legacy.workingMaterials);
  }
  assert.equal(reloaded.technologies[0].productName,product.name);
  assert.equal(reloaded.technologies[0].productIndex,product.index);
  assert.equal(reloaded.technologies[0].id,'tech-kept');
  assert.equal(reloaded.technologies[0].description,'');
  assert.equal(state.plan[0].name,product.raw,'do not mutate the original state');
});

test('saving a working copy updates the existing base without creating an alternative',()=>{
  const h=setup();
  const technologies=[
    {id:'base',productIndex:'A100',productName:'PART',variant:'base',alternativeNo:0,shiftNorm:100,materials:[{id:'old'}],archived:false},
    {id:'selected',productIndex:'A100',productName:'PART',variant:'alternative',alternativeNo:1,shiftNorm:120,materials:[{id:'selected'}],archived:false},
    {id:'other',productIndex:'B200',productName:'OTHER',variant:'base',alternativeNo:0,shiftNorm:90,materials:[],archived:false}
  ];
  const materials=[{id:'new-material',usage:0.25}];
  const result=h.updateBaseTechnologyFromWorkingCopy(technologies,'selected',materials,250);
  assert.equal(result.baseId,'base');
  assert.equal(result.technologies.length,technologies.length);
  assert.equal(result.technologies.find((technology)=>technology.id==='base').variant,'base');
  assert.equal(result.technologies.find((technology)=>technology.id==='base').shiftNorm,250);
  assert.equal(result.technologies.find((technology)=>technology.id==='base').materials[0].usage,0.25);
  assert.equal(result.technologies.find((technology)=>technology.id==='selected').variant,'alternative');
  assert.equal(technologies[0].shiftNorm,100,'do not mutate the original library');
});

test('an exact material name resolves its index using warehouse priority',()=>{
  const h=setup();
  const items=[
    {id:'m51',name:'POKRYWA WYMIENNIKÓW CIEPŁA T27SCO',index:'M-51-OLD',warehouseCode:'M-51'},
    {id:'m4',name:'POKRYWA WYMIENNIKÓW CIEPŁA T27SCO',index:'M-4-INDEX',warehouseCode:'M-4'},
    {id:'m1',name:'POKRYWA WYMIENNIKÓW CIEPŁA T27SCO',index:'M-1-INDEX',warehouseCode:'M-1'}
  ];
  assert.equal(h.findExactCatalogItem(items,'name','pokrywa wymienników ciepła t27sco').index,'M-1-INDEX');
  assert.equal(h.findExactCatalogItem(items,'name','pokrywa wymienników'),undefined);
});

test('actual import handler retains every row, source text and version snapshot',()=>{
  const h=setup(); h.importSelectedSheet();
  const [left,right,housing,unknown]=h.ctx.state.plan;
  assert.equal(h.ctx.state.plan.length,4);
  assert.equal(h.ctx.state.planVersions[0].items.length,4);
  assert.deepEqual(Array.from(h.ctx.state.plan,(item)=>item.index),['A100','A200','B100','C100']);
  assert.deepEqual(Array.from(h.ctx.state.plan,(item)=>item.totalQty),[3594,3775,0,0]);
  assert.ok(left.productionGroupId);
  assert.equal(left.productionGroupId,right.productionGroupId);
  assert.deepEqual([left.productionOutputOrder,right.productionOutputOrder],[0,1]);
  assert.ok([left,right].every((item)=>item.productionSourceQuantity===rows[1][2]));
  assert.equal(housing.quantityStatus,'missing');
  assert.equal(unknown.quantityStatus,'unrecognized');
  assert.match(h.messages.at(-1),/3 produkcji, 4 detali/);
});

test('planned order changes stay selectable but do not inflate current demand for the same station and product', () => {
  for (const heading of ['PLANOWANE ZMIANY ZLECEŃ', 'PLANOWANE ZMIANY FORM']) {
    const h = setup();
    const pending = h.ctx.pending;
    pending.workbook.Sheets.Plan.rows = [
      rows[0],
      ['1', 'POKRYWA (8001312017)', 200, 'ST 27', 1000],
      ['', heading],
      ['21.12', 'POKRYWA (8001312017)', 6000, 'ST 27', 1000]
    ];
    h.importSelectedSheet();
    const plan = h.ctx.state.plan;
    assert.equal(plan.length, 2, heading);
    assert.deepEqual(Array.from(plan, item => [item.planGroup, item.included, item.totalQty]), [
      ['standard', true, 200],
      ['planned', false, 6000]
    ]);
    assert.equal(plan[1].sourceSection, heading);
    assert.equal(plan[1].plannedDate, '21.12');

    plan[1].included = true;
    h.ctx.pending = pending;
    h.importSelectedSheet();
    assert.equal(h.ctx.state.plan[1].included, true, 'same-day reimport keeps an explicit selection');
  }
});

test('one mould run assigns each output its own base technology and aggregates shared material demand',()=>{
  const h=setup();
  const mouldRows=[rows[0],[
    '1',
    'PLV QUICK LIFT SLIDER LEFT + WHEEL DORIS 229, PLV QUICK LIFT SLIDER RIGHT + WHEEL DORIS 229 (A18208403, A18208404)',
    '10 950, 10 950',
    'WTR 18',
    1300
  ]];
  h.ctx.pending={...h.ctx.pending,workbook:{SheetNames:['Plan'],Sheets:{Plan:{rows:mouldRows}}}};
  const material=(id,usage)=>({id,code:'ABS-01',name:'ABS',category:'Tworzywo',usage,unit:'kg',logisticQty:1});
  h.ctx.state.technologies=[
    {id:'left-tech',productIndex:'A18208403',productName:'PLV QUICK LIFT SLIDER LEFT + WHEEL DORIS 229',variant:'base',shiftNorm:100,materials:[material('left-mat',0.1)],archived:false},
    {id:'right-tech',productIndex:'A18208404',productName:'PLV QUICK LIFT SLIDER RIGHT + WHEEL DORIS 229',variant:'base',shiftNorm:200,materials:[material('right-mat',0.2)],archived:false},
    {id:'combined-tech',productIndex:'A18208403, A18208404',productName:'PLV QUICK LIFT SLIDER LEFT + WHEEL DORIS 229, PLV QUICK LIFT SLIDER RIGHT + WHEEL DORIS 229',variant:'base',shiftNorm:999,materials:[],archived:false}
  ];
  h.importSelectedSheet();
  const [left,right]=h.ctx.state.plan;
  assert.deepEqual([left.index,right.index],['A18208403','A18208404']);
  assert.deepEqual([left.technologyId,right.technologyId],['left-tech','right-tech']);
  assert.deepEqual([left.shiftNorm,right.shiftNorm],[1300,1300]);
  assert.equal(left.productionGroupId,right.productionGroupId);
  assert.ok(!h.ctx.state.plan.some((item)=>item.technologyId==='combined-tech'));

  h.ctx.state.calculationMode='horizon';
  h.ctx.state.horizonShifts=1;
  left.areaId='hala-2';
  right.areaId='hala-2';
  h.ctx.state.areas=[{id:'hala-2',name:'Hala 2'}];
  h.ctx.state.inventory=[];
  h.ctx.needsMaterialBalances=true;
  h.ctx.documentLedger=new Map();
  h.ctx.CATEGORY_ORDER=new Map();
  const code=ts.transpileModule('(()=>{'+[...areaCalculationDefinitions.values()].join('\n')+';return requirementsForArea;})()',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const requirementsForArea=vm.runInContext(code,h.ctx);
  const [requirement]=requirementsForArea('hala-2');
  assert.equal(h.itemProductionQty(left),1300);
  assert.equal(h.itemProductionQty(right),1300);
  assert.ok(Math.abs(requirement.demand-390)<1e-9);
  assert.deepEqual(Array.from(requirement.sources,(source)=>source.planItemId),[left.id,right.id]);
});

test('reopening upgrades an unissued legacy composite row but preserves issued document references',()=>{
  const h=setup();
  const legacy={
    id:'legacy',runId:'legacy-run',index:'A100, A200',name:'LEFT + RIGHT',station:'WTR 34',areaId:'hala-2',
    included:true,technologyId:'combined-tech',workingMaterials:[],manualOverride:false,continuationCandidateId:'',
    totalQty:7369,remainingQty:3684.5,shiftNorm:1400,quantityStatus:'parsed',sourceQuantity:'L - 3 594 P - 3 775',
    quantityParts:[{label:'L',quantity:3594},{label:'P',quantity:3775}],planGroup:'standard',plannedDate:'',notes:''
  };
  const technology=(id,index,name,norm)=>({id,productIndex:index,productName:name,variant:'base',shiftNorm:norm,materials:[],archived:false});
  const technologies=[technology('left-tech','A100','LEFT',100),technology('right-tech','A200','RIGHT',200)];
  const rawState={...h.ctx.state,plan:[legacy],technologies,dailyPlans:{'2026-08-31':[legacy]},planVersions:[],documents:[]};
  const restored=h.preparePlanningAutosaveState(h.parseStoredState(JSON.parse(JSON.stringify(rawState))));
  assert.deepEqual(Array.from(restored.plan,(item)=>item.index),['A100','A200']);
  assert.deepEqual(Array.from(restored.plan,(item)=>item.technologyId),['left-tech','right-tech']);
  assert.deepEqual(Array.from(restored.plan,(item)=>item.remainingQty),[1797,1887.5]);
  assert.ok(restored.plan.every((item)=>item.shiftNorm===1400));
  assert.equal(restored.plan[0].productionGroupId,restored.plan[1].productionGroupId);
  assert.equal(restored.dailyPlans['2026-08-31'].length,2);
  assert.equal(restored.planVersions[0].items.length,2);

  const issuedState={...rawState,documents:[{status:'issued',rows:[{sources:[{planItemId:'legacy'}]}]}]};
  const protectedState=h.parseStoredState(JSON.parse(JSON.stringify(issuedState)));
  assert.equal(protectedState.plan.length,1);
  assert.equal(protectedState.plan[0].id,'legacy');

  const writtenDraftState={...rawState,documents:[{status:'draft',rows:[{confirmed:true,sources:[{planItemId:'legacy'}]}]}]};
  const protectedWrittenDraft=h.parseStoredState(JSON.parse(JSON.stringify(writtenDraftState)));
  assert.equal(protectedWrittenDraft.plan.length,1);
  assert.equal(protectedWrittenDraft.plan[0].id,'legacy');
});

test('first import is a baseline and only later additions are marked as new',()=>{
  const h=setup();
  const originalPending=h.ctx.pending;
  h.importSelectedSheet();
  assert.equal(h.ctx.state.planVersions[0].differences.length,0);
  h.ctx.pending={
    ...originalPending,
    workbook:{Sheets:{Plan:{rows:[...rows,['4','New detail (D100)',100,'WTR 1',100]]}}}
  };
  h.importSelectedSheet();
  const version=h.ctx.state.planVersions[0];
  assert.equal(version.versionNo,2);
  assert.equal(version.differences.length,1);
  assert.equal(version.differences[0].kind,'new');
});

test('same-sheet reimport keeps IDs, working technology, exclusions and manual interpretation without duplicates',()=>{
  const h=setup(); const originalPending=h.ctx.pending; h.importSelectedSheet();
  h.ctx.state.plan[0].included=false;
  h.ctx.state.plan[0].technologyId='tech-1';
  h.ctx.state.plan[0].workingMaterials=[{id:'mat-1',usage:0.2}];
  const id=h.ctx.state.plan[0].id;
  setQuantity(h,h.ctx.state.plan.find((item)=>item.index==='B100'),500);
  h.ctx.pending=originalPending; h.importSelectedSheet();
  assert.equal(h.ctx.state.plan.length,4);
  assert.equal(h.ctx.state.plan[0].id,id);
  assert.equal(h.ctx.state.plan[0].included,false);
  assert.equal(h.ctx.state.plan[0].technologyId,'tech-1');
  assert.equal(h.ctx.state.plan[0].workingMaterials[0].usage,0.2);
  const housing=h.ctx.state.plan.find((item)=>item.index==='B100');
  assert.equal(housing.totalQty,500);
  assert.equal(housing.sourceQuantity,'');
  assert.equal(housing.quantityStatus,'manual');
  assert.equal(h.ctx.state.plan[0].productionGroupId,h.ctx.state.plan[1].productionGroupId);
  assert.equal(h.ctx.state.archive.length,0);
});

test('a continuing production keeps its selected technology across plan days, then returns to base after disappearing',()=>{
  const h=setup();
  h.ctx.state.technologies=[
    {id:'base-a',productIndex:'A100',productName:'DETAIL A',variant:'base',alternativeNo:0,description:'',shiftNorm:500,materials:[],archived:false},
    {id:'alternate-a',productIndex:'A100',productName:'DETAIL A',variant:'alternative',alternativeNo:1,description:'',shiftNorm:500,materials:[],archived:false},
    {id:'base-b',productIndex:'B200',productName:'DETAIL B',variant:'base',alternativeNo:0,description:'',shiftNorm:500,materials:[],archived:false}
  ];
  const upload=(date,index,quantity)=>{
    if(h.ctx.state.selectedPlanDate!==date) h.selectPlanDate(date);
    h.ctx.pending={fileName:`${date}.xlsx`,purpose:'plan',workbook:{Sheets:{Plan:{rows:[
      ['Lp.','','Ilość','ST.','Norma','','Uwagi'],['1',`DETAIL ${index === 'A100' ? 'A' : 'B'} (${index})`,quantity,'WTR 34',500]
    ]}}}};
    h.importSelectedSheet();
    return h.ctx.state.plan[0];
  };
  const first=upload('2026-08-31','A100',1000);
  assert.equal(first.technologyId,'base-a');
  h.ctx.state.plan[0]={...first,technologyId:'alternate-a'};
  h.selectPlanDate('2026-09-01');
  assert.equal(h.ctx.state.plan[0].technologyId,'alternate-a','the plan is visible before a new Excel import');
  assert.equal(h.ctx.state.planVersions.some(version=>version.planDate==='2026-09-01'),false);

  const continuing=upload('2026-09-01','A100',800);
  assert.equal(continuing.technologyId,'alternate-a');
  assert.equal(continuing.id,first.id);
  assert.equal(continuing.runId,first.runId);
  assert.equal(continuing.totalQty,800,'the new Excel quantity is not copied from yesterday');

  const replacement=upload('2026-09-02','B200',400);
  assert.equal(replacement.technologyId,'base-b');
  const restarted=upload('2026-09-03','A100',600);
  assert.equal(restarted.technologyId,'base-a');
  assert.notEqual(restarted.runId,first.runId);
});

test('seven daily imports, reloads and two-day retention preserve a working recipe and new Excel quantities',()=>{
  const h=setup();
  const baseMaterial={id:'base-resin',code:'BASE',name:'Base resin',category:'Tworzywo',usage:0.2,unit:'kg',logisticQty:1};
  const workingMaterial={...baseMaterial,id:'working-resin',code:'ALT',name:'Working resin',usage:0.5};
  h.ctx.state.technologies=[{id:'base-a',productIndex:'A100',productName:'DETAIL A',variant:'base',alternativeNo:0,
    description:'',notes:'',shiftNorm:500,materials:[baseMaterial],linkedProducts:[],surplusMaterials:[],archived:false}];
  let first;
  for(let day=1;day<=7;day++) {
    const date=`2026-09-0${day}`;
    h.selectPlanDate(date);
    h.ctx.pending={fileName:`${date}.xlsx`,purpose:'plan',workbook:{Sheets:{Plan:{rows:[
      ['Lp.','','Ilość','ST.','Norma','','Uwagi'],['1','DETAIL A (A100)',8000-day*500,'WTR 34',500]
    ]}}}};
    h.importSelectedSheet();
    if(day===1) {
      first=h.ctx.state.plan[0];
      h.ctx.state.plan=[{...first,manualOverride:true,workingMaterials:[workingMaterial],packagingMode:'base'}];
    }
    const item=h.ctx.state.plan[0];
    assert.equal(item.id,first.id);
    assert.equal(item.runId,first.runId);
    assert.equal(item.technologyId,'base-a');
    assert.equal(item.manualOverride,true);
    assert.equal(item.packagingMode,'base');
    assert.equal(item.totalQty,8000-day*500);
    assert.deepEqual(JSON.parse(JSON.stringify(item.workingMaterials)),[workingMaterial]);
    const restored=h.parseStoredState(JSON.parse(JSON.stringify(h.ctx.state)));
    assert.equal(restored.plan[0].workingMaterials[0].code,'ALT');
    assert.equal(restored.plan[0].workingMaterials[0].usage,0.5);
    h.ctx.state=pruneMaterialPlanningHistory(h.preparePlanningAutosaveState(restored),date);
    assert.equal(h.ctx.state.plan[0].manualOverride,true);
    assert.equal(h.ctx.state.technologies[0].materials[0].code,'BASE','working changes do not rewrite the library');
  }
  assert.deepEqual(Array.from(h.ctx.state.planVersions,version=>version.planDate).sort(),['2026-09-05','2026-09-06','2026-09-07']);
});

test('on Sunday the Friday plan and stock remain selectable after autosave, but Thursday is out of range',async()=>{
  const h=setup();
  h.ctx.today='2026-12-20';
  h.ctx.state.selectedPlanDate=h.ctx.today;
  for(const [date,qty] of [['2026-12-18',200],['2026-12-20',700]]) {
    h.selectPlanDate(date);
    h.ctx.pending={fileName:date+'.xlsx',purpose:'plan',workbook:{Sheets:{Plan:{rows:[
      ['Lp.','','Ilość','ST.','Norma','','Uwagi'],['1','DETAIL A (A100)',qty,'WTR 34',500]
    ]}}}};
    h.importSelectedSheet();
  }
  h.ctx.state=pruneMaterialPlanningHistory(h.preparePlanningAutosaveState(h.ctx.state),h.ctx.today);
  h.selectPlanDate('2026-12-18');
  assert.equal(h.ctx.state.selectedPlanDate,'2026-12-18');
  assert.equal(h.ctx.state.plan[0].totalQty,200);
  h.ctx.fetch=async(url)=>{
    const dateKey=new URL(String(url),'http://localhost').searchParams.get('date');
    return {ok:true,json:async()=>({dateKey,rows:[{id:'fri',areaId:'hala-2',code:'MAT',name:'Material',qty:21,unit:'szt.'}]})};
  };
  await h.syncOriginalInventory(false,h.ctx.state.selectedPlanDate);
  assert.equal(h.ctx.state.inventorySourceDate,'2026-12-18');
  assert.equal(h.ctx.state.inventory[0].areaId,'hala-2');
  assert.equal(h.ctx.state.inventory[0].qty,21);
  h.selectPlanDate('2026-12-17');
  assert.equal(h.ctx.state.selectedPlanDate,'2026-12-18');
  h.selectPlanDate(h.ctx.today);
  assert.equal(h.ctx.state.selectedPlanDate,'2026-12-20');
  assert.equal(h.ctx.state.plan[0].totalQty,700);
});

test('opening today keeps yesterday available and manual date selection remains reversible',()=>{
  const h=setup();
  h.ctx.state.technologies=[{id:'base-a',productIndex:'A100',productName:'DETAIL A',variant:'base',alternativeNo:0,description:'',shiftNorm:500,materials:[],archived:false}];
  h.ctx.pending.workbook.Sheets.Plan.rows=[['Lp.','','Ilość','ST.','Norma','','Uwagi'],['1','DETAIL A (A100)',1000,'WTR 34',500]];
  h.importSelectedSheet();
  const yesterday={...h.ctx.state.plan[0],manualOverride:true,workingMaterials:[{id:'mat',code:'ALT',name:'Alternative',category:'Tworzywo',usage:0.5,unit:'kg',logisticQty:1}]};
  h.ctx.state.plan=[yesterday];

  const today=h.planningStateForDate(h.ctx.state,'2026-09-01');
  assert.equal(today.selectedPlanDate,'2026-09-01');
  assert.equal(today.plan[0].workingMaterials[0].code,'ALT');
  assert.equal(today.dailyPlans['2026-08-31'][0].workingMaterials[0].code,'ALT');
  assert.equal(today.planVersions.some(version=>version.planDate==='2026-09-01'),false);
  assert.equal(h.planningStateForDate(today,'2026-09-01'),today);

  const selectedYesterday=h.planningStateForDate(today,'2026-08-31');
  assert.equal(selectedYesterday.selectedPlanDate,'2026-08-31');
  assert.equal(selectedYesterday.plan[0].workingMaterials[0].code,'ALT');
  assert.equal(h.planningStateForDate(selectedYesterday,'2026-09-01').selectedPlanDate,'2026-09-01');
});

test('a working recipe survives the day boundary without carrying daily scope or manual quantity',()=>{
  const h=setup();
  h.ctx.state.technologies=[{id:'base-a',productIndex:'A100',productName:'DETAIL A',variant:'base',alternativeNo:0,description:'',shiftNorm:500,materials:[],archived:false}];
  h.ctx.pending.workbook.Sheets.Plan.rows=[['Lp.','','Ilość','ST.','Norma','','Uwagi'],['1','DETAIL A (A100)',1000,'WTR 34',500]];
  h.importSelectedSheet();
  const first=h.ctx.state.plan[0];
  const working={...first,manualOverride:true,workingMaterials:[{id:'material-1',code:'ALT',name:'Alternative',category:'Tworzywo',usage:0.5,unit:'kg',logisticQty:1}],
    scopeMode:'quantity',scopeQuantity:250,quantityStatus:'manual',totalQty:900,remainingQty:900};
  h.ctx.state.plan=[working];
  h.selectPlanDate('2026-09-01');
  assert.equal(h.ctx.state.plan[0].workingMaterials[0].code,'ALT');
  h.ctx.pending={fileName:'tomorrow.xlsx',purpose:'plan',workbook:{Sheets:{Plan:{rows:[['Lp.','','Ilość','ST.','Norma','','Uwagi'],['1','DETAIL A (A100)',700,'WTR 34',500]]}}}};
  h.importSelectedSheet();
  const tomorrow=h.ctx.state.plan[0];
  assert.equal(tomorrow.technologyId,'base-a');
  assert.equal(tomorrow.manualOverride,true);
  assert.equal(tomorrow.workingMaterials[0].code,'ALT');
  assert.equal(tomorrow.totalQty,700);
  assert.equal(tomorrow.scopeMode,'global');
  assert.equal(tomorrow.scopeQuantity,0);
});

test('reopening an already saved empty today restores the last imported plan',()=>{
  const h=setup();
  h.ctx.state.technologies=[{id:'base-a',productIndex:'A100',productName:'DETAIL A',variant:'base',alternativeNo:0,description:'',shiftNorm:500,materials:[],archived:false}];
  h.ctx.pending.workbook.Sheets.Plan.rows=[['Lp.','','Ilość','ST.','Norma','','Uwagi'],['1','DETAIL A (A100)',1000,'WTR 34',500]];
  h.importSelectedSheet();
  const changed={...h.ctx.state.plan[0],manualOverride:true,workingMaterials:[{id:'mat',code:'ALT',name:'Alternative',category:'Tworzywo',usage:0.5,unit:'kg',logisticQty:1}]};
  const persisted=JSON.parse(JSON.stringify({
    ...h.ctx.state,selectedPlanDate:'2026-09-01',plan:[],
    dailyPlans:{'2026-08-31':[changed],'2026-09-01':[]}
  }));
  const restored=h.parseStoredState(persisted);
  assert.equal(restored.plan.length,1);
  assert.equal(restored.plan[0].manualOverride,true);
  assert.equal(restored.plan[0].workingMaterials[0].code,'ALT');
  assert.equal(restored.planName,'test.xlsx');
  assert.equal(restored.activePlanVersionId,'');
});

test('the carried plan remains visible after old import versions are pruned and state reloads',()=>{
  const h=setup();
  h.ctx.state.technologies=[{id:'base-a',productIndex:'A100',productName:'DETAIL A',variant:'base',alternativeNo:0,description:'',shiftNorm:500,materials:[],archived:false}];
  h.ctx.pending.workbook.Sheets.Plan.rows=[['Lp.','','Ilość','ST.','Norma','','Uwagi'],['1','DETAIL A (A100)',1000,'WTR 34',500]];
  h.importSelectedSheet();
  const working={...h.ctx.state.plan[0],manualOverride:true,workingMaterials:[{id:'mat',code:'ALT',name:'Alternative',category:'Tworzywo',usage:0.5,unit:'kg',logisticQty:1}]};
  const oldState={...h.ctx.state,plan:[working],dailyPlans:{'2026-08-31':[working]},pickingDone:{}};
  const rolled=pruneMaterialPlanningHistory(oldState,'2026-09-12');
  const reopened=h.parseStoredState(JSON.parse(JSON.stringify(rolled)));
  assert.equal(reopened.plan.length,1);
  assert.equal(reopened.plan[0].workingMaterials[0].code,'ALT');
  assert.equal(reopened.activePlanVersionId,'');
  assert.deepEqual(Array.from(reopened.planVersions),[]);
});

test('actual quantity correction can confirm explicit zero and undo it back to an unresolved amount',()=>{
  const h=setup(); h.importSelectedSheet();
  const item=h.ctx.state.plan.find((entry)=>entry.index==='B100');
  setQuantity(h,item,0);
  const updated=h.ctx.state.plan.find((entry)=>entry.index==='B100');
  assert.equal(updated.quantityStatus,'manual');
  assert.equal(updated.sourceQuantity,'');
  assert.equal(updated.totalQty,0);
  h.undoLastCorrection(updated);
  assert.equal(h.ctx.state.plan.find((entry)=>entry.index==='B100').quantityStatus,'missing');
});

test('actual reload cleaner preserves quantities, raw fields and warning state',()=>{
  const h=setup(); h.importSelectedSheet();
  const reloaded=h.parseStoredState(JSON.parse(JSON.stringify(h.ctx.state)));
  assert.equal(reloaded.plan.length,4);
  assert.deepEqual(Array.from(reloaded.plan.slice(0,2),(item)=>item.sourceQuantity),['L - 3594','P - 3775']);
  assert.ok(reloaded.plan.slice(0,2).every((item)=>item.productionSourceQuantity===rows[1][2]));
  assert.ok(reloaded.plan.slice(0,2).every((item)=>item.quantityParts.length===0));
  assert.equal(reloaded.plan[3].sourceQuantity,'DO RANA');
  assert.equal(reloaded.plan[3].quantityStatus,'unrecognized');
});

test('actual calculation never counts unknown quantity or restores a finished zero balance',()=>{
  const h=setup(); h.importSelectedSheet();
  assert.equal(h.itemProductionQty(h.ctx.state.plan[0]),3594);
  assert.equal(h.itemProductionQty(h.ctx.state.plan[1]),3775);
  assert.equal(h.itemProductionQty(h.ctx.state.plan[2]),0);
  assert.equal(h.itemProductionQty(h.ctx.state.plan[3]),0);
  assert.equal(h.itemProductionQty({...h.ctx.state.plan[0],remainingQty:0}),0);
});

test('document warehouses are inferred from material codes and can be sorted with unassigned rows last',()=>{
  const h=setup();
  const rows=[
    {key:'1',code:'M-10-ABC',name:'Beta',category:'Karton'},
    {key:'2',code:'123',name:'Alpha',category:'Tworzywo',warehouseCode:'M-4'},
    {key:'3',code:'456',name:'Gamma',category:'Pozostałe',warehouseCode:''}
  ];
  assert.equal(h.inferPickingWarehouseCode('m-10-abc'),'M-10');
  assert.equal(h.pickingWarehouseCode(rows[1]),'M-4');
  assert.equal(h.pickingWarehouseCode(rows[2]),'');
  assert.deepEqual(Array.from(h.sortPickingDocumentRows(rows,'warehouse'),(row)=>row.key),['2','1','3']);
});

test('actual Excel import carries merged ST 27 norms but leaves WTR 18 missing for validation', () => {
  const h = setup();
  const xlsx = require('xlsx');
  const sheet = xlsx.utils.aoa_to_sheet([
    ['Lp.', '', 'Ilość', 'ST.', 'Norma'],
    [1, 'T27SC1R (8001227999)', 660, 'ST 27', 1000],
    ['', 'POKRYWA (8001312017)', 6000],
    [2, 'INNY DETAL (OTHER)', 100, 'WTR 18'],
  ]);
  sheet['!merges'] = [xlsx.utils.decode_range('D2:D3'), xlsx.utils.decode_range('E2:E3')];
  h.ctx.XLSX = xlsx;
  h.ctx.pending.workbook.Sheets.Plan = sheet;
  h.importSelectedSheet();
  assert.deepEqual(Array.from(h.ctx.state.plan, item => item.shiftNorm), [1000, 1000, 0]);
  assert.deepEqual(Array.from(h.ctx.state.plan, item => item.totalQty), [660, 6000, 100]);
  assert.equal(h.planNormNeedsReview(h.ctx.state.plan[1]), false);
  assert.equal(h.planNormNeedsReview(h.ctx.state.plan[2]), true);
  const importedIds = Array.from(h.ctx.state.plan, item => item.id);
  h.ctx.state.plan[1].shiftNorm = 0; // previously saved by the old importer
  h.ctx.pending = {fileName:'test.xlsx', purpose:'plan', workbook:{Sheets:{Plan:sheet}}};
  h.importSelectedSheet();
  assert.deepEqual(Array.from(h.ctx.state.plan, item => item.id), importedIds);
  assert.equal(h.ctx.state.plan[1].shiftNorm, 1000);
  assert.equal(h.ctx.state.plan[1].remainingQty, 6000);
});

test('missing, zero, negative and invalid norms block document creation in every calculation scope', () => {
  for (const norm of [undefined, '', 0, -1, NaN, Infinity, 'brak']) {
    for (const scopeMode of ['all', 'shifts', 'quantity', 'global']) {
      const h = setup(); h.importSelectedSheet();
      h.ctx.state.plan = [{...h.ctx.state.plan[0], station:'WTR 18', areaId:'hala-2', technologyId:'known', shiftNorm:norm, scopeMode, scopeQuantity:100}];
      let calculated = false;
      h.ctx.requirementsForArea = () => { calculated = true; return []; };
      const before = h.ctx.state;
      assert.equal(h.createOrRefreshPickingDocument(), false);
      assert.match(h.messages.at(-1), /Brak normy.*WTR 18/);
      assert.equal(calculated, false);
      assert.equal(h.ctx.state, before);
    }
  }
});

test('a missing norm also blocks refreshing an existing draft and handing off or issuing it', () => {
  const h = setup(); h.importSelectedSheet();
  h.ctx.state.plan = [{...h.ctx.state.plan[0], areaId:'hala-2', technologyId:'known', shiftNorm:0}];
  h.ctx.state.documents = [{id:'doc', planDate:'2026-08-31', areaId:'hala-2', status:'draft', kind:'base', createdBy:'Test', rows:[{key:'MAT', confirmed:true, toIssue:15}]}];
  const before = JSON.stringify(h.ctx.state.documents);
  assert.equal(h.createOrRefreshPickingDocument(), false);
  for (const status of ['handed', 'issued']) {
    h.changePickingDocumentStatus('doc', status);
    assert.equal(JSON.stringify(h.ctx.state.documents), before);
    assert.match(h.messages.at(-1), /Brak normy/);
  }
  h.updatePlanNorm(h.ctx.state.plan[0].id, 1000);
  assert.equal(h.planNormNeedsReview(h.ctx.state.plan[0]), false);
  assert.equal(h.ctx.state.documents[0].status, 'outdated', 'the old document still requires recalculation after editing its norm');
  h.ctx.requirementsForArea = () => [{key:'MAT', code:'PP', name:'PP', category:'Tworzywo', unit:'kg', toIssue:15, sources:[]}];
  assert.equal(h.createOrRefreshPickingDocument(), true);
  h.ctx.state.documents[0].rows.forEach(row => { row.confirmed = true; });
  h.changePickingDocumentStatus('doc', 'handed');
  assert.equal(h.ctx.state.documents[0].status, 'handed');
});

test('excluded or other-zone rows do not block a valid zone; unassigned missing norms do', () => {
  for (const patch of [{included:false}, {areaId:'hala-1'}]) {
    const h = setup(); h.importSelectedSheet();
    h.ctx.state.plan = [{...h.ctx.state.plan[0], areaId:'hala-2', technologyId:'known', shiftNorm:0, ...patch}];
    h.ctx.requirementsForArea = () => [{key:'MAT', code:'PP', name:'PP', category:'Tworzywo', unit:'kg', toIssue:10, sources:[]}];
    assert.equal(h.createOrRefreshPickingDocument(), true);
  }
  const h = setup(); h.importSelectedSheet();
  h.ctx.state.plan = [{...h.ctx.state.plan[0], areaId:'', technologyId:'known', shiftNorm:0}];
  assert.equal(h.createOrRefreshPickingDocument(), false);
  assert.match(h.messages.at(-1), /Brak normy/);
});

test('continuous and linked modes cannot bypass missing norms; valid continuous library capacity is accepted', () => {
  const h = setup(); h.importSelectedSheet();
  const item = {...h.ctx.state.plan[0], shiftNorm:0, technologyId:'tech'};
  for (const productionMode of ['continuous', 'linked', 'planned']) {
    h.ctx.state.technologies = [{id:'tech', productionMode, shiftNorm:0}];
    assert.equal(h.planNormNeedsReview(item), true);
  }
  h.ctx.state.technologies = [{id:'tech', productionMode:'continuous', shiftNorm:1600}];
  assert.equal(h.planNormNeedsReview(item), false);
  assert.equal(h.shiftNormForItem(item), 1600);
});

test('actual document actions reject unresolved included rows, but allow deliberate exclusion',()=>{
  const h=setup(); h.importSelectedSheet();
  h.createOrRefreshPickingDocument();
  assert.match(h.messages.at(-1),/Nie można utworzyć kompletnego/);
  h.ctx.state.documents=[{id:'doc-1',areaId:'hala-2',status:'draft',rows:[]}];
  h.changePickingDocumentStatus('doc-1','handed');
  assert.equal(h.ctx.state.documents[0].status,'draft');
  h.ctx.state.plan.forEach(item=>{if(imports.quantityNeedsReview(item))item.included=false;});
  h.changePickingDocumentStatus('doc-1','handed');
  assert.equal(h.ctx.state.documents[0].status,'handed');
});

test('document checklist must be complete before handoff and issued document can return to editing',()=>{
  const h=setup();
  const rows=[
    {key:'MAT-1',name:'Material 1',confirmed:false,toIssue:10},
    {key:'MAT-2',name:'Material 2',confirmed:false,toIssue:20}
  ];
  h.ctx.state.documents=[{id:'doc-1',documentNo:'DOC-1',planDate:'2026-08-31',areaId:'hala-2',status:'draft',rows}];

  h.changePickingDocumentStatus('doc-1','handed');
  assert.equal(h.ctx.state.documents[0].status,'draft');
  assert.match(h.messages.at(-1),/zaznacz po lewej wszystkie pozycje/i);

  h.togglePickingConfirmation('doc-1','MAT-1');
  assert.deepEqual(Array.from(h.ctx.state.documents[0].rows,(row)=>row.confirmed),[true,false]);
  h.changePickingDocumentStatus('doc-1','handed');
  assert.equal(h.ctx.state.documents[0].status,'draft');

  h.togglePickingConfirmation('doc-1','MAT-2');
  h.changePickingDocumentStatus('doc-1','handed');
  assert.equal(h.ctx.state.documents[0].status,'handed');
  h.changePickingDocumentStatus('doc-1','issued');
  assert.equal(h.ctx.state.documents[0].status,'issued');

  h.changePickingDocumentStatus('doc-1','draft');
  assert.equal(h.ctx.state.documents[0].status,'draft');
  assert.match(h.messages.at(-1),/cofnięty do edycji/i);
  assert.deepEqual(Array.from(h.ctx.state.documents[0].rows,(row)=>row.confirmed),[true,true]);
  h.togglePickingConfirmation('doc-1','MAT-1');
  assert.deepEqual(Array.from(h.ctx.state.documents[0].rows,(row)=>row.confirmed),[false,true]);
});

test('a completed draft document can be marked as issued directly',()=>{
  const h=setup();
  h.ctx.state.documents=[{
    id:'doc-1',
    documentNo:'DOC-1',
    planDate:'2026-08-31',
    areaId:'hala-2',
    status:'draft',
    rows:[{key:'MAT',name:'Material',confirmed:true,toIssue:10}]
  }];
  h.changePickingDocumentStatus('doc-1','issued');
  assert.equal(h.ctx.state.documents[0].status,'issued');
});

test('head admin can recalculate another users draft without creating a duplicate or losing warehouse assignments',()=>{
  for (const status of ['draft','outdated']) {
    const h=setup();
    h.ctx.headAdmin=true;
    h.ctx.requirementsForArea=()=>[{
      key:'MAT',code:'M-1-PP',name:'PP',category:'Tworzywo',unit:'kg',
      demand:150,areaStock:50,issued:0,pending:0,toIssue:100,sources:[]
    }];
    h.ctx.state.documents=[{
      id:'existing-doc',documentNo:'DOC-1',planDate:'2026-08-31',areaId:'hala-2',
      status,kind:'base',createdBy:'Other planner',
      rows:[{key:'MAT',warehouseCode:'M-4',toIssue:20}]
    }];
    assert.equal(h.createOrRefreshPickingDocument(),true);
    assert.equal(h.ctx.state.documents.length,1);
    const document=h.ctx.state.documents[0];
    assert.equal(document.id,'existing-doc');
    assert.equal(document.documentNo,'DOC-1');
    assert.equal(document.createdBy,'Test');
    assert.equal(document.status,'draft');
    assert.equal(document.rows[0].toIssue,100);
    assert.equal(document.rows[0].warehouseCode,'M-4');
  }
});

test('ordinary planners still cannot recalculate another users draft',()=>{
  const h=setup();
  h.ctx.requirementsForArea=()=>[{
    key:'MAT',code:'PP',name:'PP',category:'Tworzywo',unit:'kg',toIssue:100,sources:[]
  }];
  const document={
    id:'existing-doc',planDate:'2026-08-31',areaId:'hala-2',status:'draft',
    kind:'base',createdBy:'Other planner',rows:[{key:'MAT',toIssue:20}]
  };
  h.ctx.state.documents=[document];
  assert.equal(h.createOrRefreshPickingDocument(),false);
  assert.equal(h.ctx.state.documents[0],document);
  assert.match(h.messages.at(-1),/przygotowuje już Other planner/);
});

test('warehouse assignment remains editable after a document is issued',()=>{
  const h=setup();
  h.ctx.state.documents=[{
    id:'doc-1',
    status:'issued',
    rows:[{key:'MAT',code:'10905',name:'Karton',warehouseCode:'',confirmed:true,toIssue:10}]
  }];
  h.updatePickingDocumentWarehouse('doc-1','MAT',' m-4 ');
  assert.equal(h.ctx.state.documents[0].rows[0].warehouseCode,'M-4');
});

test('reopening cannot change a read-only, cancelled or older document',()=>{
  const h=setup();
  const row={key:'MAT',name:'Material',confirmed:true,toIssue:10};
  const newer={id:'newer',planDate:'2026-08-31',areaId:'hala-2',status:'draft',rows:[row]};
  const older={id:'older',planDate:'2026-08-31',areaId:'hala-2',status:'issued',rows:[row]};
  h.ctx.state.documents=[newer,older];
  h.changePickingDocumentStatus('older','draft');
  assert.equal(h.ctx.state.documents[1].status,'issued');
  assert.match(h.messages.at(-1),/nowszy dokument/i);

  h.ctx.state.documents=[{...older,status:'cancelled'}];
  h.changePickingDocumentStatus('older','draft');
  assert.equal(h.ctx.state.documents[0].status,'cancelled');

  h.ctx.state.documents=[older];
  h.ctx.readOnly=true;
  h.changePickingDocumentStatus('older','draft');
  h.togglePickingConfirmation('older','MAT');
  assert.equal(h.ctx.state.documents[0].status,'issued');
  assert.equal(h.ctx.state.documents[0].rows[0].confirmed,true);
});

test('document table exposes warehouse organization, Excel export and edit rollback',()=>{
  const documentSource=source.slice(source.indexOf('const renderDocumentV2 ='),source.indexOf('const renderReturnsV2 ='));
  const tableSource=documentSource.slice(documentSource.indexOf('<table'),documentSource.indexOf('</table>'));
  assert.ok(tableSource.indexOf('>Wypisane<')>=0);
  assert.ok(tableSource.indexOf('>Wypisane<')<tableSource.indexOf('>Materiał<'));
  assert.ok(tableSource.indexOf('aria-pressed={row.confirmed}')<tableSource.indexOf("title={sourcesExpanded ?"));
  assert.ok(!tableSource.includes('>Potwierdzenie<'));
  assert.ok(!tableSource.includes('>Już wydano<'));
  assert.ok(!tableSource.includes('>Oczekuje<'));
  assert.match(tableSource,/>Magazyn</);
  assert.match(tableSource,/colSpan=\{8\}/);
  assert.ok(!documentSource.includes('Do wydania teraz'));
  assert.ok(!documentSource.includes('Dokumenty dla strefy'));
  assert.ok(!documentSource.includes('Aktualna wersja planu'));
  assert.match(documentSource,/Wszystko wypisane/);
  assert.match(documentSource,/Filtr magazynu/);
  assert.match(documentSource,/Eksportuj Excel/);
  assert.match(documentSource,/Usuń dokument/);
  assert.ok(!documentSource.includes('>Przekaż<'));
  assert.ok(!documentSource.includes('>Anuluj<'));
  assert.match(documentSource,/Cofnij do edycji/);
  assert.match(documentSource,/changePickingDocumentStatus\(document\.id, 'draft'\)/);
});

test('an inventoried material absent from every current technology is returned in full',()=>{
  const h=setup(); h.importSelectedSheet();
  h.ctx.materialsForItem=()=>[{id:'used',code:'USED',name:'Potrzebny materiał',category:'Tworzywo',unit:'kg',usage:0.1,logisticQty:1}];
  h.ctx.state.areas=[{id:'hala-2',name:'Hala 2'},{id:'silosy',name:'Silosy',shared:true}];
  h.ctx.state.inventory=[
    {id:'unused',areaId:'hala-2',code:'UNUSED',name:'Materiał niepotrzebny',category:'Tworzywo',qty:75,unit:'kg'},
    {id:'used',areaId:'hala-2',code:'USED',name:'Potrzebny materiał',category:'Tworzywo',qty:300,unit:'kg'},
    {id:'shared',areaId:'silosy',code:'OTHER',name:'Stan wspólny',category:'Tworzywo',qty:900,unit:'kg'}
  ];

  const returns=h.deriveReturnsForDate('2026-08-31');
  assert.equal(returns.length,1);
  const [returned]=returns;
  assert.equal(returned.code,'UNUSED');
  assert.equal(returned.surplus,75);
  assert.equal(returned.inventoried,75);
  assert.equal(returned.reason,'Brak w technologiach aktualnego planu');
});

test('unused hall stock covers another hall shortage before the remainder returns to warehouse',()=>{
  const h=setup();
  const planItem={
    index:'PRODUCT',name:'Product',station:'WTR',included:true,totalQty:100,remainingQty:100,
    shiftNorm:100,scopeMode:'all',quantityStatus:'parsed',workingMaterials:null,linkedSources:{}
  };
  h.ctx.state.areas=[{id:'hala-1',name:'Hala 1'},{id:'hala-2',name:'Hala 2'}];
  h.ctx.state.plan=[
    {...planItem,id:'source-job',areaId:'hala-1',technologyId:'other-tech'},
    {...planItem,id:'target-job',areaId:'hala-2',technologyId:'material-tech'}
  ];
  h.ctx.state.technologies=[
    {id:'other-tech',productionMode:'planned',materials:[{id:'other',code:'OTHER',name:'Inny materiał',category:'Tworzywo',unit:'kg',usage:0.1}]},
    {id:'material-tech',productionMode:'planned',materials:[{id:'material',code:'MAT',name:'Potrzebny materiał',category:'Tworzywo',unit:'kg',usage:1}]}
  ];
  h.ctx.state.inventory=[
    {id:'source-stock',areaId:'hala-1',code:'MAT',name:'Potrzebny materiał',category:'Tworzywo',qty:90,unit:'kg'},
    {id:'target-stock',areaId:'hala-2',code:'MAT',name:'Potrzebny materiał',category:'Tworzywo',qty:30,unit:'kg'}
  ];
  h.ctx.materialsForItem=(item)=>h.ctx.state.technologies.find((technology)=>technology.id===item.technologyId)?.materials ?? [];
  h.ctx.needsMaterialBalances=true;
  h.ctx.documentLedger=new Map();
  h.ctx.CATEGORY_ORDER=new Map();
  const code=ts.transpileModule('(()=>{'+[...areaCalculationDefinitions.values()].join('\n')+';return requirementsForArea;})()',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  h.ctx.requirementsForArea=vm.runInContext(code,h.ctx);

  const rows=h.deriveReturnsForDate('2026-08-31');
  assert.equal(rows.length,2);
  assert.deepEqual(Array.from(rows,({action,surplus})=>({action,surplus})),[
    {action:'transfer',surplus:70},
    {action:'warehouse_return',surplus:20}
  ]);
  assert.equal(rows[0].areaId,'hala-1');
  assert.equal(rows[0].destinationAreaId,'hala-2');
  assert.equal(rows[0].destination,'Przesunięcie do: Hala 2');
  assert.equal(rows[1].destination,'Zwrot do magazynu');

  h.ctx.state.plan[0].technologyId='material-tech';
  assert.equal(h.deriveReturnsForDate('2026-08-31').length,0,'active use in the source hall keeps its whole stock there');
});

test('a permanent return exclusion is scoped to one area and survives state reload',()=>{
  const h=setup(); h.importSelectedSheet();
  h.ctx.materialsForItem=()=>[{id:'used',code:'USED',name:'Materiał planowany',category:'Tworzywo',unit:'kg',usage:0.1,logisticQty:1}];
  h.ctx.state.areas=[{id:'hala-1',name:'Hala 1'},{id:'hala-2',name:'Hala 2'}];
  h.ctx.state.inventory=[
    {id:'keep-h1',areaId:'hala-1',code:'KEEP',name:'Etykieta stale na hali',category:'Opakowanie',qty:7,unit:'szt.'},
    {id:'keep-h2',areaId:'hala-2',code:'KEEP',name:'Etykieta stale na hali',category:'Opakowanie',qty:9,unit:'szt.'}
  ];
  h.ctx.state.returnExclusions=h.normalizeReturnExclusions([{
    id:'legacy-id',areaId:'hala-1',materialKey:'',code:'KEEP',name:'Etykieta stale na hali',category:'Opakowanie',unit:'szt.',createdAt:'2026-09-08',createdBy:'Test'
  }]);

  const returns=h.deriveReturnsForDate('2026-08-31');
  assert.equal(returns.length,1);
  assert.equal(returns[0].areaId,'hala-2');
  assert.equal(returns[0].code,'KEEP');

  const restored=h.parseStoredState(JSON.parse(JSON.stringify(h.ctx.state)));
  assert.equal(restored.returnExclusions.length,1);
  assert.equal(restored.returnExclusions[0].id,'hala-1|keep|szt.');
  assert.equal(restored.returnExclusions[0].createdBy,'Test');
});

test('an inventoried material still present in technology never becomes a quantity surplus',()=>{
  const h=setup(); h.importSelectedSheet();
  h.ctx.materialsForItem=()=>[{id:'needed',code:'TECH-CODE',name:'Ten sam materiał',category:'Tworzywo',unit:'g',usage:0.001,logisticQty:1}];
  h.ctx.state.inventory=[{id:'stock',areaId:'hala-2',code:'SPIS-CODE',name:'Ten sam materiał',category:'Tworzywo',qty:1000,unit:'kg'}];
  assert.equal(h.deriveReturnsForDate('2026-08-31').length,0);

  h.ctx.materialsForItem=()=>[];
  assert.equal(h.deriveReturnsForDate('2026-08-31').length,0,'incomplete technologies must not mark the whole inventory for return');
});

test('inventory synchronization follows the selected plan date and ignores an older late response',async()=>{
  const h=setup();
  const pending=new Map();
  h.ctx.fetch=(url)=>new Promise((resolve)=>pending.set(new URL(String(url),'http://localhost').searchParams.get('date'),resolve));

  const friday=h.syncOriginalInventory(false,'2026-09-04');
  const saturday=h.syncOriginalInventory(false,'2026-09-05');
  pending.get('2026-09-05')({ok:true,json:async()=>({dateKey:'2026-09-05',syncedAt:'2026-09-05T12:00:00.000Z',rows:[{id:'sat',areaId:'hala-2',code:'SAT',name:'Stan sobotni',qty:5,unit:'kg'}]})});
  await saturday;
  pending.get('2026-09-04')({ok:true,json:async()=>({dateKey:'2026-09-04',syncedAt:'2026-09-04T12:00:00.000Z',rows:[{id:'fri',areaId:'hala-2',code:'FRI',name:'Stan piątkowy',qty:4,unit:'kg'}]})});
  await friday;

  assert.equal(h.ctx.state.inventorySourceDate,'2026-09-05');
  assert.equal(h.ctx.state.inventory[0].code,'SAT');
  const syncEffectStart=source.indexOf('void syncOriginalInventory(false, state.selectedPlanDate)');
  assert.ok(syncEffectStart>=0);
  assert.match(source.slice(syncEffectStart,syncEffectStart+300),/\[hydrated, state\.selectedPlanDate, view\]/);
});

test('direct quantity editing groups typed digits and preserves the source and issued documents', {skip: !directQuantityEditing},()=>{
  const h=setup(); h.importSelectedSheet();
  const id=h.ctx.state.plan[0].id;
  h.updatePlanQuantity(id,90,'set-90');
  h.ctx.state.documents=[
    {id:'draft',planDate:h.ctx.state.selectedPlanDate,status:'draft',createdBy:'Test'},
    {id:'issued',planDate:h.ctx.state.selectedPlanDate,status:'issued',createdBy:'Test'},
    {id:'other-users-draft',planDate:h.ctx.state.selectedPlanDate,status:'draft',createdBy:'Other'}
  ];
  for(const quantity of [1,12,120])h.updatePlanQuantity(id,quantity,'set-120');
  const edited=h.ctx.state.plan[0];
  assert.equal(edited.remainingQty,120);
  assert.equal(edited.sourceQuantity,'L - 3594');
  assert.equal(edited.productionSourceQuantity,rows[1][2]);
  assert.equal(h.itemProductionQty(edited),120);
  assert.equal(h.ctx.state.quantityCorrections.length,2);
  assert.equal(h.ctx.state.quantityCorrections[0].previousValue,90);
  assert.equal(h.ctx.state.quantityCorrections[0].newValue,120);
  assert.equal(h.ctx.state.documents[0].status,'outdated');
  assert.equal(h.ctx.state.documents[1].status,'issued');
  assert.equal(h.ctx.state.documents[2].status,'draft');
  h.undoLastCorrection(edited);
  assert.equal(h.ctx.state.plan[0].remainingQty,90);
  assert.equal(h.ctx.state.plan[0].quantityStatus,'manual');
});

test('direct norm editing affects only the production and respects an explicit zero', {skip: !directQuantityEditing},()=>{
  const h=setup(); h.importSelectedSheet();
  const id=h.ctx.state.plan[0].id;
  h.ctx.state.technologies=[{id:'tech',shiftNorm:1400}];
  h.ctx.state.plan[0].technologyId='tech';
  h.ctx.state.calculationMode='horizon';
  h.updatePlanNorm(id,500);
  assert.equal(h.ctx.state.plan[0].shiftNorm,500);
  assert.equal(h.ctx.state.plan[1].shiftNorm,500);
  assert.equal(h.ctx.state.technologies[0].shiftNorm,1400);
  assert.equal(h.itemProductionQty(h.ctx.state.plan[0]),1750);
  assert.equal(h.itemProductionQty(h.ctx.state.plan[1]),1750);
  h.updatePlanNorm(id,0);
  assert.equal(h.itemProductionQty(h.ctx.state.plan[0]),0);
  assert.equal(h.itemProductionQty(h.ctx.state.plan[1]),0);
  h.updatePlanNorm(id,-100);
  assert.equal(h.ctx.state.plan[0].shiftNorm,0);
});


test('fixed-device stock counts in the hall but is never proposed as a return',()=>{
  const h=setup();
  h.ctx.state.plan=[{id:'plan-1',included:true}];
  h.ctx.state.areas=[{id:'hala-2',name:'Hala 2'}];
  h.ctx.state.inventory=[{
    id:'inventory-old',areaId:'hala-2',code:'OLD',name:'Material poza planem',category:'Tworzywo',
    qty:900,protectedQty:400,unit:'kg'
  }];
  const rows=h.deriveReturnsForDate('2026-08-31');
  assert.equal(rows.length,1);
  assert.equal(rows[0].inventoried,900);
  assert.equal(rows[0].protectedQty,400);
  assert.equal(rows[0].surplus,500);
});
