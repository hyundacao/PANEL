'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { duringStocktakeMeasurement } from '@/lib/supabase/trafficWindow.mjs';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { CellObject, WorkBook } from 'xlsx';
import { CalendarClock, CalendarDays, Check, ChevronDown, Copy, LockKeyhole, MessageSquare, Pencil, Plus, RotateCcw, Search, Settings2, ShieldCheck, Trash2, Upload, Wrench, X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { SelectField } from '@/components/ui/Select';
import { Tabs, TabsContent } from '@/components/ui/Tabs';
import { PersonalTasksPanel } from '@/components/production-preparation/PersonalTasksPanel';
import { RecurringTasksSettings } from '@/components/production-preparation/RecurringTasksSettings';
import { TeamCommentsSettings } from '@/components/production-preparation/TeamCommentsSettings';
import { TaskTechnologyPreview } from '@/components/production-preparation/TaskTechnologyPreview';
import { TaskHallSelect } from '@/components/production-preparation/TaskHallSelect';
import { PRODUCTION_HALL_NOTE, isProductionTaskReferenceTeam, normalizeProductionHallAssignment, normalizeProductionHallFilter, productionHallLabel, productionHallMatchesFilter, productionTaskHall, type ProductionHallAssignment, type ProductionStationMapping } from '@/lib/utils/productionTaskReference';
import type { PreparationMaterialAccess } from '@/lib/api/types';
import { useUiStore } from '@/lib/store/ui';
import { defaultTeamComments, normalizeTeamComments, productionMetricsForTask, teamCommentForTask, type ProductionTeam, type TeamComment, type TeamComments } from '@/lib/utils/productionTeamComments';
import { cn } from '@/lib/utils/cn';
import { getWarsawProductionPlanDate, isProductionPlanDate, shiftProductionPlanDate } from '@/lib/utils/productionPlanDate';
import { PRODUCTION_LEGACY_COMPLETION_DAY_NOTE, PRODUCTION_TASK_DUE_DATE_NOTE, isProductionCompletionVisibleOnDate, isRecentProductionHistoryDate, mergeProductionCompletedWork, productionKindOwner, productionKindsForNewWork, productionTaskDoneOnDate, productionTaskDueDate, productionWorkEvents, summarizeProductionDay, type ProductionCompletedWork, type ProductionDaySummary } from '@/lib/utils/productionTaskLifecycle';
import { matchesProductionPlanStation } from '@/lib/utils/productionPlanSearch';
import { PRODUCTION_RESTORED_WORK_PREFIX } from '@/lib/utils/productionWorkRestore';
import { RECURRING_TASK_STATION, normalizeRecurringTasks, validateRecurringTasks, type RecurringTaskDefinition } from '@/lib/utils/productionRecurringTasks';
import { PRODUCTION_WORK_COMMENT_MAX_LENGTH, normalizeProductionWorkCommentText, productionWorkCommentFromNotes, withProductionWorkComment } from '@/lib/utils/productionWorkComments';
import { normalizeProductionWorkPlanView, teamsForProductionWorkPlan } from '@/lib/utils/productionWorkPlan';
import {
  canProductionTeamStart,
  encodeProductionReopenedNoteBase,
  isProductionDistributionStageDone,
  isProductionStartupTeam,
  isProductionTaskDone,
  isProductionTeamDone,
  keepsProductionCompletedWorkInQueue,
  productionReopenedDetailBase,
  productionReopenedDetailDiff,
  productionReopenedDetailKey,
  productionReopenedNoteBase,
  productionReopenedNoteDiff,
  productionReopenedNoteKey,
  productionTeamCompletion,
  productionTeamProgressForTask,
  productionWaitingTeams,
  productionWaitsForToolroomReturn,
  productionWorkQueueForTeam,
  setProductionDistributionStageCompletion,
  setProductionTeamCompletion,
  type ProductionDistributionStage,
  type ProductionTeamProgress
} from '@/lib/utils/productionWorkProgress';
import { TOOLROOM_RETURN_LABEL, createToolroomReturnTask, isToolroomWorkKind, isToolroomReturnTask, toolroomLinkNotes, toolroomParentId, toolroomReturnId, toolroomWorkMutation, withToolroomReturnTasks, type ToolroomWorkSelection } from '@/lib/utils/productionToolroomTasks';
import type { ProductionPlanWorkbook } from '@/lib/utils/productionPlanWorkbook';

const ProductionActivityChart = dynamic(
  () => import('@/components/production-preparation/ProductionReportCharts').then((module) => module.ProductionActivityChart),
  { ssr: false, loading: () => <div className="h-full animate-pulse bg-[rgba(255,255,255,0.03)]" /> }
);
const ProductionTrendCharts = dynamic(
  () => import('@/components/production-preparation/ProductionReportCharts').then((module) => module.ProductionTrendCharts),
  { ssr: false, loading: () => <div className="h-48 animate-pulse border border-border bg-[rgba(255,255,255,0.03)]" /> }
);
let XLSX: typeof import('xlsx') | null = null;
let productionPlanWorkbookTools: typeof import('@/lib/utils/productionPlanWorkbook') | null = null;
const loadProductionPlanWorkbookTools = async () => {
  productionPlanWorkbookTools ??= await import('@/lib/utils/productionPlanWorkbook');
  return productionPlanWorkbookTools;
};

type Team = ProductionTeam;
type WorkKind = 'zmiana-formy' | 'forma-narzedziownia' | 'powrot-formy-narzedziownia' | 'rozruch' | 'wznowienie' | 'zmiana-koloru' | 'zmiana-grafiki' | 'regulacja' | 'proby' | 'przeglad-a' | 'anulowane' | 'inne';
type ReportKind = WorkKind | 'przygotowanie-stanowiska' | 'wznowienie-procesu';
type PlanGroup = 'standard' | 'emergency' | 'toolroom' | 'paintshop' | 'planned';
type TaskNotes = Partial<Record<Team, string>> & Record<string, string | undefined> & { processAssignee?: string; toolroomParentId?: string };

type Task = {
  id: string;
  isCurrentPlan: boolean;
  planGroup: PlanGroup;
  station: string;
  detail: string;
  quantity: string;
  norm: string;
  highlighted: boolean;
  kinds: WorkKind[];
  teams: Team[];
  notes: TaskNotes;
  teamProgress: ProductionTeamProgress;
  toolroomReturnDone?: boolean;
  done: boolean;
  material: string;
  materialType: string;
  source: string;
  dryer: string;
  temperature: string;
};

type QueueTaskDraft = Pick<Task, 'station' | 'detail' | 'quantity' | 'norm'>;

type TaskFieldPatch = Partial<Pick<Task,
  | 'isCurrentPlan'
  | 'planGroup'
  | 'station'
  | 'detail'
  | 'quantity'
  | 'norm'
  | 'highlighted'
  | 'done'
  | 'material'
  | 'materialType'
  | 'source'
  | 'dryer'
  | 'temperature'
>>;

type MaterialTaskFieldPatch = Partial<Pick<Task,
  | 'material'
  | 'materialType'
  | 'source'
  | 'dryer'
  | 'temperature'
>>;

type TaskMutation = {
  setToolroomWork?: ToolroomWorkSelection;
  fields?: TaskFieldPatch;
  addKinds?: WorkKind[];
  removeKinds?: WorkKind[];
  addTeams?: Team[];
  removeTeams?: Team[];
  setNotes?: Record<string, string | null>;
  setNotesIfMissing?: Record<string, string>;
  setTeamDone?: { team: Team; done: boolean };
  setDistributionStageDone?: { stage: ProductionDistributionStage; done: boolean };
  setWorkComment?: { team: Team; text: string };
  requeueKind?: WorkKind;
  requeueTeam?: Team;
  clearWork?: boolean;
};

type StoredPlan = {
  session: { session_date?: string; file_name?: string | null; plan_sheet?: string | null; updated_at?: string | null } | null;
  tasks: Task[];
  machineForms?: Record<string, { detail: string; stage: string; at: string }>;
  access?: { isAdmin: boolean; teams: Team[]; materialAccess: PreparationMaterialAccess };
  unchanged?: boolean;
  syncVersion?: string;
  processEngineers?: string[];
  processEngineerRoster?: ProcessEngineerRosterEntry[];
  teamComments?: TeamComments;
  recurringTasks?: RecurringTaskDefinition[];
};

type ProcessEngineerRosterEntry = {
  name: string;
  shift: '1' | '2';
  active: boolean;
};

type ProcessEngineerDraft = {
  id: string;
  originalName: string | null;
  name: string;
  shift: '1' | '2';
  active: boolean;
};

type PlanHistory = {
  plan_date: string;
  file_name?: string | null;
  plan_sheet?: string | null;
  tasks: Task[];
  summary?: ProductionDaySummary | null;
  archived_at: string;
};

type ProductionWorkHistoryRow = {
  id: string;
  station: string;
  detail: string;
  team: string;
  work: string;
  note?: string;
  status: 'done' | 'open' | 'partial' | 'missed' | 'cancelled';
  completedBy?: string;
  completedAt?: string;
  restore?: { taskId: string; eventId: string; sourceDate: string; team: Team };
};

type WorkKindSeries = {
  id: ReportKind;
  label: string;
  total: number;
  data: Array<{ date: string; value: number }>;
};

const teamOptions: Array<{ id: Team; label: string; color: string }> = [
  { id: 'mechanics', label: 'Mechanik', color: '#ff7900' },
  { id: 'process', label: 'Inżynier procesu', color: '#2fb5f0' },
  { id: 'distribution', label: 'Rozdzielca', color: '#36c875' },
  { id: 'graphics', label: 'Grafik', color: '#a969ef' },
  { id: 'technician', label: 'Technik uruchomienia', color: '#20c8cc' },
  { id: 'additional', label: 'Informacja dodatkowa', color: '#f2c14a' }
];

const teamLabel = (team: Team) => teamOptions.find((option) => option.id === team)?.label ?? team;

const normalizePreparationAccess = (value: StoredPlan['access']) => {
  const validTeams = new Set(teamOptions.map((team) => team.id));
  const isAdmin = value?.isAdmin === true;
  return {
    isAdmin,
    teams: [...new Set((Array.isArray(value?.teams) ? value.teams : []).filter((team): team is Team => validTeams.has(team)))],
    materialAccess: isAdmin || value?.materialAccess === 'edit'
      ? 'edit' as const
      : value?.materialAccess === 'read'
        ? 'read' as const
        : 'none' as const
  };
};

const samePreparationAccess = (
  left: ReturnType<typeof normalizePreparationAccess> | null,
  right: ReturnType<typeof normalizePreparationAccess>
) => Boolean(
  left
  && left.isAdmin === right.isAdmin
  && left.materialAccess === right.materialAccess
  && left.teams.length === right.teams.length
  && left.teams.every((team, index) => team === right.teams[index])
);

const productionWaitingLabels = (task: Task, team: Team) => {
  const waitsForReturn = productionWaitsForToolroomReturn(task, team);
  const labels = productionWaitingTeams(task, team)
    .filter((waitingTeam) => !(waitsForReturn && waitingTeam === 'mechanics' && isProductionTeamDone(task, 'mechanics')))
    .map((waitingTeam) => team === 'process' && waitingTeam === 'distribution'
      ? 'Rozdzielca: tworzywo i barwnik'
      : teamLabel(waitingTeam));
  if (waitsForReturn) labels.push(TOOLROOM_RETURN_LABEL);
  return labels;
};

const TeamProgressStatus = ({ task, team }: { task: Task; team: Team }) => {
  if (task.kinds.includes('anulowane')) return null;
  const completion = productionTeamCompletion(task, team);
  if (completion) {
    const details = [completion.completedBy, completion.completedAt
      ? new Date(completion.completedAt).toLocaleString('pl-PL')
      : ''].filter(Boolean).join(' · ');
    return <p className={cn('mt-2 inline-flex w-fit items-center gap-1.5 rounded border border-emerald-300/80 bg-emerald-500/35 px-2 py-1 text-xs font-extrabold uppercase tracking-wide text-emerald-50', team === 'process' && 'process-status-done')} title={details || 'Praca wykonana'}><Check className="h-4 w-4" />Wykonane</p>;
  }
  const waitingLabels = productionWaitingLabels(task, team);
  if (waitingLabels.length > 0) {
    return <p className={cn('mt-2 flex items-start gap-1.5 text-xs font-bold', team === 'process' ? 'process-status-blocked text-red-300' : 'text-slate-400')}><LockKeyhole className="mt-0.5 h-3.5 w-3.5 shrink-0" />Czeka na: {waitingLabels.join(', ')}</p>;
  }
  const reopenedRevision = productionReopenedNoteDiff(task.notes, team);
  const reopenedDetail = productionReopenedDetailDiff(task.notes, team, task.detail);
  if (reopenedRevision?.wasChanged || reopenedDetail?.wasChanged) {
    return <p className="mt-2 flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-fuchsia-300"><RotateCcw className="h-4 w-4" />Do zrobienia ponownie</p>;
  }
  if (isProductionStartupTeam(team)) {
    return <p className={cn('mt-2 flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide', team === 'process' ? 'process-status-ready text-amber-300' : 'text-emerald-300')}><Check className="h-4 w-4" />Można zacząć</p>;
  }
  if (team === 'distribution' && task.station !== RECURRING_TASK_STATION && isProductionDistributionStageDone(task, 'materials')) {
    return <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-emerald-300">Tworzywo i barwnik gotowe · opakowania i stanowisko w toku</p>;
  }
  if (team === 'distribution' && task.station !== RECURRING_TASK_STATION && isProductionDistributionStageDone(task, 'station')) {
    return <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-emerald-300">Opakowania i stanowisko gotowe · tworzywo i barwnik w toku</p>;
  }
  return <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-dim">Do zrobienia</p>;
};

const ProcessMaterialStatus = ({ task }: { task: Task }) => {
  if (task.kinds.includes('anulowane')
    || task.station === RECURRING_TASK_STATION
    || !task.teams.includes('distribution')
    || !isProductionDistributionStageDone(task, 'materials')
    || isProductionDistributionStageDone(task, 'station')) return null;
  return <p className="mt-2 text-xs font-semibold text-emerald-300">Tworzywo i barwnik gotowe. Można przygotowywać proces; opakowania, półprodukty i stanowisko są w toku.</p>;
};

const TaskTitle = ({ task, team, compact = false }: { task: Task; team: Team; compact?: boolean }) => {
  const revision = productionReopenedDetailDiff(task.notes, team, task.detail);
  return <>
    <p className={cn('production-task-title break-words font-bold text-[var(--brand)]', compact ? 'text-[11px] leading-snug' : 'text-[12px]')}>
      - {task.station}{' '}
      {revision?.wasChanged ? <><span>{revision.unchanged}</span>{revision.changed && <span className="rounded bg-fuchsia-500/15 px-1 text-fuchsia-200 ring-1 ring-inset ring-fuchsia-400/30">{revision.changed}</span>}</> : task.detail}
    </p>
    {revision?.wasChanged && <p className={cn('mt-1 flex items-center gap-1 font-bold uppercase tracking-wide text-fuchsia-300', compact ? 'text-[9px]' : 'text-[10px]')}><RotateCcw className="h-3 w-3" />Nowe po wykonaniu</p>}
  </>;
};

const MachineConfirmation = ({ state, detail }: {
  state?: { detail: string; stage: string; at: string };
  detail: string;
}) => {
  if (!state || normalize(state.detail) !== normalize(detail)) return null;
  const at = new Date(state.at);
  return <p className="text-[11px] text-dim">
    Ostatnie potwierdzenie: {state.detail}
    {!Number.isNaN(at.getTime()) && <> · <time dateTime={state.at}>{at.toLocaleString('pl-PL', {
      timeZone: 'Europe/Warsaw', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
    })}</time></>}
    {' · '}{state.stage === 'started' ? 'proces potwierdzony' : 'zawieszenie formy potwierdzone'}
  </p>;
};

const TaskWorkSummary = ({ task, team, kindLabels, compact = false }: { task: Task; team: Team; kindLabels: string; compact?: boolean }) => {
  const note = task.notes[team] ?? '';
  const revision = productionReopenedNoteDiff(task.notes, team);
  return <>
    <p className={cn('mt-1 font-bold leading-snug text-title', compact ? 'break-words text-[10px] font-normal text-body' : 'text-sm')}>
      {kindLabels}{kindLabels && note ? ': ' : ''}
      {note && <span className="production-task-note">
        {revision?.wasChanged ? <><span>{revision.unchanged}</span>{revision.changed && <span className="rounded bg-fuchsia-500/15 px-1 ring-1 ring-inset ring-fuchsia-400/30">{revision.changed}</span>}</> : note}
      </span>}
    </p>
    {revision?.wasChanged && <p className={cn('mt-1 flex items-center gap-1 font-bold uppercase tracking-wide text-fuchsia-300', compact ? 'text-[9px]' : 'text-[10px]')}><RotateCcw className="h-3 w-3" />Nowe po wykonaniu</p>}
  </>;
};

const DistributionWorkComment = ({ task, compact = false, footer = false }: { task: Task; compact?: boolean; footer?: boolean }) => {
  const comment = productionWorkCommentFromNotes(task.notes, 'distribution');
  if (!comment) return null;
  const timestamp = Date.parse(comment.updatedAt);
  const details = [
    comment.author,
    Number.isFinite(timestamp)
      ? new Date(timestamp).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
      : ''
  ].filter(Boolean).join(' · ');
  return <div className={cn(
    'rounded border border-emerald-500/35 bg-emerald-500/[0.08] px-2.5 py-2',
    !footer && 'mt-2',
    compact && 'px-2 py-1.5'
  )}>
    <p className={cn('flex items-center gap-1.5 font-bold text-emerald-300', compact ? 'text-[9px]' : 'text-[10px]')}>
      <MessageSquare className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
      Rozdzielca{details ? ` · ${details}` : ''}
    </p>
    <p className={cn('mt-1 whitespace-pre-line break-words text-title', compact ? 'text-[10px] leading-snug' : 'text-xs leading-relaxed')}>
      {comment.text}
    </p>
  </div>;
};

const DistributionWorkCommentEditor = ({
  task,
  editing,
  draft,
  onBegin,
  onCancel,
  onChange,
  onSave
}: {
  task: Task;
  editing: boolean;
  draft: string;
  onBegin: () => void;
  onCancel: () => void;
  onChange: (value: string) => void;
  onSave: () => void;
}) => {
  const existing = productionWorkCommentFromNotes(task.notes, 'distribution');
  if (!editing) {
    return <button
      className={cn('flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/45 px-3 text-xs font-bold text-emerald-300 transition hover:border-emerald-300 hover:bg-emerald-500/10 md:min-h-8', existing && 'mt-3')}
      onClick={onBegin}
      type="button"
    >
      <MessageSquare className="h-4 w-4" />
      {existing ? 'Edytuj komentarz' : 'Dodaj komentarz'}
    </button>;
  }
  return <div className={cn('space-y-2 rounded-lg bg-emerald-500/[0.04]', existing && 'mt-3')}>
    <label className="block text-xs font-bold text-emerald-300">
      Komentarz dla inżyniera procesu
      <textarea
        autoFocus
        className="mt-1 min-h-20 w-full resize-y rounded-lg border border-emerald-500/40 bg-bg px-3 py-2 text-sm font-normal text-title outline-none focus:border-emerald-300"
        maxLength={PRODUCTION_WORK_COMMENT_MAX_LENGTH}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Np. Suszarka gotowa o 10:35"
        value={draft}
      />
    </label>
    <div className="flex items-center justify-between gap-2">
      <span className="text-[10px] text-dim">{draft.length}/{PRODUCTION_WORK_COMMENT_MAX_LENGTH}</span>
      <div className="flex gap-2">
        <Button className="min-h-9 px-3 py-2 text-xs" onClick={onCancel} type="button" variant="ghost">Anuluj</Button>
        <Button className="min-h-9 px-3 py-2 text-xs" onClick={onSave} type="button" variant="primaryEmber">
          <Check className="mr-1.5 h-3.5 w-3.5" />
          {draft.trim() ? 'Zapisz' : 'Usuń'}
        </Button>
      </div>
    </div>
  </div>;
};

const TeamDoneButton = ({ task, team, onToggle }: { task: Task; team: Team; onToggle: () => void }) => {
  if (task.kinds.includes('anulowane')) return null;
  const recurring = task.station === RECURRING_TASK_STATION;
  const done = isProductionTeamDone(task, team);
  const waitingLabels = productionWaitingLabels(task, team);
  const disabled = !done && !canProductionTeamStart(task, team);
  const mobileLabel = done ? 'Cofnij' : disabled ? 'Czeka' : recurring ? 'Zrobione' : 'Gotowe';
  const title = done
    ? `Cofnij wykonanie: ${teamLabel(team)}`
    : disabled
      ? `Najpierw: ${waitingLabels.join(', ')}`
      : `Oznacz jako wykonane: ${teamLabel(team)}`;
  return <button
    aria-label={title}
    aria-pressed={done}
    className={cn(
      'production-team-completion-action flex h-11 w-auto min-w-11 shrink-0 touch-manipulation items-center justify-center rounded-lg border px-3 transition active:scale-[0.98]',
      !recurring && !done && 'md:h-8 md:w-8 md:min-w-0 md:rounded md:px-0',
      done
        ? 'border-emerald-400/70 bg-emerald-500/25 text-emerald-200 hover:bg-emerald-500/35'
        : disabled
          ? team === 'process'
            ? 'cursor-not-allowed border-red-500/65 bg-red-500/15 text-red-300'
            : 'cursor-not-allowed border-border bg-surface2 text-slate-600 opacity-70'
          : team === 'process'
            ? 'border-amber-400/70 bg-amber-500/15 text-amber-200 hover:border-amber-300 hover:bg-amber-500/25'
            : 'border-emerald-500/55 bg-emerald-500/10 text-emerald-300 hover:border-emerald-300 hover:bg-emerald-500/20'
    )}
    disabled={disabled}
    onClick={onToggle}
    title={title}
    type="button"
  >
    {done ? <RotateCcw className="h-5 w-5 md:h-4 md:w-4" /> : disabled ? <LockKeyhole className="h-5 w-5 md:h-4 md:w-4" /> : <Check className="h-5 w-5 md:h-4 md:w-4" />}
    <span className={cn('ml-1.5 text-[11px] font-bold', !recurring && !done && 'md:hidden')}>{mobileLabel}</span>
  </button>;
};

const DistributionStageControls = ({ task, canEdit, onToggle, onToggleTask }: {
  task: Task;
  canEdit: boolean;
  onToggle: (stage: ProductionDistributionStage) => void;
  onToggleTask: () => void;
}) => task.station === RECURRING_TASK_STATION
  ? <div className="flex justify-end border-t border-border px-3 py-2">
    {canEdit && <TeamDoneButton task={task} team="distribution" onToggle={onToggleTask} />}
  </div>
  : <div className="divide-y divide-border border-t border-border">
  {([
    ['materials', 'Tworzywo i barwnik'],
    ['station', 'Opakowania, półprodukty i stanowisko']
  ] as const).map(([stage, label]) => {
    const done = isProductionDistributionStageDone(task, stage);
    return <div className="flex min-h-12 items-center gap-2 px-3 py-1.5" key={stage}>
      <span className={cn('min-w-0 flex-1 text-xs font-semibold', done ? 'text-emerald-300' : 'text-body')}>{label}</span>
      <button
        aria-label={`${done ? 'Cofnij' : 'Potwierdź'}: ${label}`}
        aria-pressed={done}
        className={cn('flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50', done ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200' : 'border-border text-dim hover:border-emerald-500/60 hover:text-emerald-300')}
        disabled={!canEdit || task.kinds.includes('anulowane')}
        onClick={() => onToggle(stage)}
        type="button"
      >{done ? <RotateCcw className="h-4 w-4" /> : <Check className="h-4 w-4" />}{done ? 'Cofnij' : 'Gotowe'}</button>
    </div>;
  })}
</div>;

const defaultProcessEngineers = ['Adam', 'Mirek', 'Zbyszek', 'Paweł', 'Bogdan'];
const defaultProcessEngineerRoster: ProcessEngineerRosterEntry[] = defaultProcessEngineers.map((name) => ({ name, shift: '1', active: true }));

const workKinds: Array<{ id: WorkKind; label: string }> = [
  { id: 'zmiana-formy', label: 'Zmiana formy' },
  { id: 'forma-narzedziownia', label: 'Forma na narzędziownię' },
  { id: 'powrot-formy-narzedziownia', label: 'Powrót formy z narzędziowni' },
  { id: 'rozruch', label: 'Rozruch' },
  { id: 'wznowienie', label: 'Wznowienie' },
  { id: 'zmiana-koloru', label: 'Zmiana koloru' },
  { id: 'zmiana-grafiki', label: 'Zmiana grafiki' },
  { id: 'regulacja', label: 'Regulacja' },
  { id: 'proby', label: 'Próby' },
  { id: 'przeglad-a', label: 'Przegląd A' },
  { id: 'anulowane', label: 'Anulowane' },
  { id: 'inne', label: 'Inne' }
];

const reportKinds: Array<{ id: ReportKind; label: string }> = [
  ...workKinds,
  { id: 'przygotowanie-stanowiska', label: 'Przygotowanie stanowiska' },
  { id: 'wznowienie-procesu', label: 'Wznowienie procesu po narzędziowni' }
];

const editableWorkKinds = (task: Task) => workKinds.filter((kind) => isToolroomReturnTask(task)
  ? kind.id === 'powrot-formy-narzedziownia' || kind.id === 'anulowane'
  : kind.id !== 'powrot-formy-narzedziownia' || task.isCurrentPlan);

const automaticTeams: Partial<Record<WorkKind, Team[]>> = {
  rozruch: ['process', 'distribution'],
  wznowienie: ['process'],
  'zmiana-koloru': ['process', 'distribution', 'technician'],
  'zmiana-grafiki': ['process', 'distribution', 'graphics'],
  'zmiana-formy': ['mechanics', 'process', 'distribution', 'technician'],
  'forma-narzedziownia': ['mechanics', 'process'],
  'powrot-formy-narzedziownia': ['mechanics'],
  regulacja: ['process'],
  proby: ['process'],
  'przeglad-a': ['process']
};

const isManualTask = (task: Pick<Task, 'station'>) =>
  task.station === 'ZADANIE DODATKOWE' || task.station === RECURRING_TASK_STATION;
const isPanelGroupHeader = (task: Pick<Task, 'station' | 'detail'>) =>
  /^ST\s*[12]$/.test(normalize(task.station)) && /^PANELE\s+(SE|BO)$/.test(normalize(task.detail));
const kindsForTeam = (task: Pick<Task, 'kinds'>, team: Team) => team === 'mechanics'
  ? task.kinds.filter((kind) => kind === 'zmiana-formy' || kind === 'forma-narzedziownia' || kind === 'powrot-formy-narzedziownia' || kind === 'anulowane')
  : team === 'process'
    ? task.kinds.filter((kind) => kind !== 'zmiana-formy')
  : task.kinds;
const planGroupLabel: Record<PlanGroup, string> = {
  standard: 'Plan bieżący',
  emergency: 'Awaryjnie',
  toolroom: 'Narzędziownia',
  paintshop: 'Lakiernia',
  planned: 'Planowane zmiany zleceń'
};

const cellText = (value: unknown) => (value == null ? '' : String(value).replace(/\s+/g, ' ').trim());
const normalize = (value: string) => value.replace(/\s+/g, ' ').trim().toUpperCase();

const workbookDatabase = () => new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open('przygotowanie-produkcji', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('workbooks');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const saveWorkbookLocally = async (buffer: ArrayBuffer, fileName: string) => {
  const database = await workbookDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction('workbooks', 'readwrite');
    transaction.objectStore('workbooks').put({ buffer, fileName }, 'active');
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
};

const loadWorkbookLocally = async (): Promise<{ buffer: ArrayBuffer; fileName: string } | null> => {
  const database = await workbookDatabase();
  const item = await new Promise<{ buffer: ArrayBuffer; fileName: string } | null>((resolve, reject) => {
    const request = database.transaction('workbooks', 'readonly').objectStore('workbooks').get('active');
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error);
  });
  database.close();
  return item;
};

const temperatureFor = (type: string) => {
  const normalized = type.trim().toUpperCase();
  if (normalized === 'PC' || normalized === 'PET') return '120';
  if (['PP', 'ABS', 'PA', 'PS', 'PMMA', 'SAN', 'PC+ABS'].includes(normalized)) return '80';
  return '';
};

const taskChoiceBackground = (active: boolean) => ({
  backgroundImage: active
    ? 'var(--task-choice-active-bg)'
    : 'var(--task-choice-bg)',
  backgroundPosition: 'center',
  backgroundSize: 'cover'
});

const WorkReportDashboard = ({
  period,
  onPeriodChange,
  dayCount,
  report,
  chart,
  series
}: {
  period: 'week' | 'month' | 'all';
  onPeriodChange: (period: 'week' | 'month' | 'all') => void;
  dayCount: number;
  report: Record<ReportKind, { total: number; done: number }>;
  chart: Array<{ date: string; prace: number }>;
  series: WorkKindSeries[];
}) => {
  const total = Object.values(report).reduce((sum, item) => sum + item.total, 0);
  const done = Object.values(report).reduce((sum, item) => sum + item.done, 0);
  const breakdown = reportKinds.map((kind) => ({ label: kind.label, value: report[kind.id].done }));
  const maxValue = Math.max(1, ...breakdown.map((item) => item.value));
  const periodLabel = period === 'week' ? 'Ostatnie 7 dni' : period === 'month' ? 'Ostatnie 30 dni' : 'Cała historia';

  return <div className="work-report-dashboard space-y-4">
    <section className="overflow-hidden rounded-xl border border-[rgba(255,122,0,0.3)] bg-[var(--surface-1)]" style={{ backgroundImage: 'var(--report-hero-bg)', backgroundPosition: 'center', backgroundSize: 'cover' }}>
      <div className="flex flex-col gap-4 px-5 py-5 lg:flex-row lg:items-center lg:justify-between"><div><p className="text-xs font-semibold uppercase tracking-wide text-[var(--brand)]">Przygotowanie produkcji</p><h2 className="mt-1 text-2xl font-semibold text-title">Raport prac</h2><p className="mt-1 text-sm text-dim">{periodLabel}</p></div><div className="grid grid-cols-3 gap-2">{([{ id: 'week', label: 'Tydzień' }, { id: 'month', label: 'Miesiąc' }, { id: 'all', label: 'Wszystko' }] as const).map((item) => <Button className={cn('min-h-10 px-3 py-2 text-xs', period === item.id && 'bg-[rgba(255,122,0,0.18)] text-title')} key={item.id} onClick={() => onPeriodChange(item.id)} type="button" variant={period === item.id ? 'secondary' : 'outline'}>{item.label}</Button>)}</div></div>
    </section>
    <div className="grid gap-3 md:grid-cols-3"><div className="rounded-xl border border-[rgba(255,122,0,0.3)] bg-[linear-gradient(135deg,rgba(255,122,0,0.15),rgba(255,255,255,0.02))] p-4"><p className="text-xs font-semibold uppercase tracking-wide text-dim">Zlecone prace</p><p className="mt-2 text-4xl font-bold text-[var(--brand)]">{total}</p></div><div className="rounded-xl border border-border bg-surface p-4"><p className="text-xs font-semibold uppercase tracking-wide text-dim">Dni z planem</p><p className="mt-2 text-4xl font-bold text-title">{dayCount}</p></div><div className="rounded-xl border border-border bg-surface p-4"><p className="text-xs font-semibold uppercase tracking-wide text-dim">Wykonane</p><p className="mt-2 text-4xl font-bold text-title">{done}</p></div></div>
    <div className="grid gap-4 xl:grid-cols-[1.1fr_1fr]"><section className="rounded-xl border border-border bg-surface p-5"><div className="mb-5 flex items-center justify-between"><div><p className="font-semibold text-title">Rozkład prac</p><p className="mt-1 text-sm text-dim">Najczęściej wykonane działania</p></div><span className="text-sm font-semibold text-[var(--brand)]">{done}</span></div>{breakdown.length === 0 ? <p className="py-10 text-center text-sm text-dim">Brak prac w wybranym okresie.</p> : <div className="space-y-4">{breakdown.map((item) => <div key={item.label}><div className="mb-1.5 flex items-center justify-between text-sm"><span className="font-semibold text-title">{item.label}</span><span className="font-bold text-[var(--brand)]">{item.value}</span></div><div className="h-2 overflow-hidden rounded-full bg-[rgba(255,255,255,0.07)]"><div className="h-full rounded-full bg-[linear-gradient(90deg,#ff7a00,#ffad4d)]" style={{ width: `${(item.value / maxValue) * 100}%` }} /></div></div>)}</div>}</section><section className="rounded-xl border border-border bg-surface p-5"><p className="font-semibold text-title">Aktywność w czasie</p><p className="mt-1 text-sm text-dim">Liczba prac wykonanych każdego dnia</p>{chart.length < 2 ? <div className="flex h-64 flex-col items-center justify-center text-center"><p className="text-5xl font-bold text-[var(--brand)]">{done}</p><p className="mt-2 text-sm text-dim">Zbieramy kolejne dni, aby pokazać trend.</p></div> : <div className="mt-4 h-60"><ProductionActivityChart data={chart} /></div>}</section></div>
    <WorkKindTrendCharts series={series} />
  </div>;
};

const WorkKindTrendCharts = ({ series }: { series: WorkKindSeries[] }) => <ProductionTrendCharts series={series} />;

const workHistoryRowsForDay = (entry: PlanHistory, today: string): ProductionWorkHistoryRow[] => entry.tasks.flatMap(task => {
  const rows: ProductionWorkHistoryRow[] = [];
  const events = productionWorkEvents(task.notes).filter(event => {
    const date = new Date(event.completedAt);
    return !event.revertedAt && !Number.isNaN(date.getTime())
      && getWarsawProductionPlanDate(date) === entry.plan_date;
  });
  for (const event of events) {
    if (!teamOptions.some(team => team.id === event.team)) continue;
    rows.push({
      id: `${entry.plan_date}:${event.id}`, station: task.station, detail: task.detail,
      team: teamLabel(event.team as Team),
      work: [...new Set(kindsForTeam({ kinds: event.kinds as WorkKind[] }, event.team as Team))]
        .map(id => workKinds.find(kind => kind.id === id)?.label ?? id).join(', '),
      note: task.notes[event.team], status: 'done',
      completedAt: event.completedAt, completedBy: event.completedBy,
      restore: { taskId: task.id, eventId: event.id, sourceDate: entry.plan_date, team: event.team as Team }
    });
  }
  for (const team of teamOptions.filter(team => task.teams.includes(team.id))) {
    const done = isProductionTeamDone(task, team.id);
    const completion = productionTeamCompletion(task, team.id);
    const completedAt = new Date(completion?.completedAt ?? '');
    const completedDate = !Number.isNaN(completedAt.getTime())
      ? getWarsawProductionPlanDate(completedAt)
      : task.notes[PRODUCTION_LEGACY_COMPLETION_DAY_NOTE] || entry.plan_date;
    if (done && (completedDate !== entry.plan_date || productionWorkEvents(task.notes).some(event => event.team === team.id
      && event.completedAt === completion?.completedAt))) continue;
    const partial = team.id === 'distribution' && !done
      && (isProductionDistributionStageDone(task, 'materials') || isProductionDistributionStageDone(task, 'station'));
    rows.push({
      id: `${entry.plan_date}:${task.id}:${team.id}`, station: task.station, detail: task.detail,
      team: team.label,
      work: [...new Set(kindsForTeam(task, team.id))]
        .map(id => workKinds.find(kind => kind.id === id)?.label ?? id).join(', '),
      note: task.notes[team.id],
      status: done ? 'done' : task.kinds.includes('anulowane') ? 'cancelled'
        : task.station === RECURRING_TASK_STATION && entry.plan_date < today ? 'missed' : partial ? 'partial' : 'open',
      completedAt: completion?.completedAt, completedBy: completion?.completedBy,
      restore: done && completion?.completedAt ? {
        taskId: task.id, eventId: `${task.id}:${team.id}:${completion.completedAt}`, sourceDate: entry.plan_date, team: team.id
      } : undefined
    });
  }
  return rows;
});

const historyCompletionFormatter = new Intl.DateTimeFormat('pl-PL', {
  dateStyle: 'short', timeStyle: 'medium', timeZone: 'Europe/Warsaw'
});

const WorkHistoryBoard = ({ rows, teams = teamOptions, emptyLabel = 'Brak przypisanych prac.', onRestore, canRestore, restoringId }: {
  rows: readonly ProductionWorkHistoryRow[];
  teams?: typeof teamOptions;
  emptyLabel?: string;
  onRestore?: (row: ProductionWorkHistoryRow) => void;
  canRestore?: (row: ProductionWorkHistoryRow) => boolean;
  restoringId?: string | null;
}) => <div className="production-history-queues production-queues grid w-full gap-2 text-[11px] lg:grid-cols-3">
  {teams.map(team => {
    const queue = rows.filter(row => row.team === team.label)
      .sort((left, right) => (right.completedAt ?? '').localeCompare(left.completedAt ?? ''));
    return <Card className="overflow-hidden p-0" key={team.id}>
      <div className="h-[3px]" style={{ backgroundColor: team.color }} />
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Wrench className="h-4 w-4 shrink-0" style={{ color: team.color }} /><h4 className="font-semibold text-title">{team.label}</h4>
        </div>
        <Badge>{queue.length}</Badge>
      </div>
      <div className="space-y-2 p-3 outlined-task-list" role="list" aria-label={`Historia prac: ${team.label}`}>
        {queue.length === 0 ? <p className="text-sm text-dim">{emptyLabel}</p> : queue.map(row => {
          const completed = row.status === 'done';
          const date = new Date(row.completedAt ?? '');
          const status = { done: 'Wykonane', open: 'Do zrobienia', partial: 'W toku', missed: 'Niewykonane', cancelled: 'Anulowane' }[row.status];
          return <div className={cn('production-queue-task overflow-hidden rounded-lg border bg-bg', completed ? 'border-emerald-500/65 bg-emerald-500/[0.08]' : 'border-border')}
            data-team-done={completed || undefined} data-cancelled={row.status === 'cancelled' || undefined} role="listitem" key={row.id}>
            <div className="min-w-0 p-3">
              <p className="production-task-title break-words text-[12px] font-bold leading-relaxed text-[var(--brand)]">- {row.station} {row.detail}</p>
              <p className="mt-1 break-words text-xs font-semibold leading-relaxed text-title">{row.work || 'Zadanie'}{row.note && <>: <span className="production-task-note whitespace-pre-line">{row.note}</span></>}</p>
              <p className={cn('mt-2 inline-flex w-fit items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide',
                completed ? 'rounded border border-emerald-300/80 bg-emerald-500/35 px-2 py-1 text-emerald-50' : row.status === 'missed' || row.status === 'cancelled' ? 'text-[var(--danger)]' : 'text-dim')}>
                {completed && <Check className="h-4 w-4 shrink-0" />}{status}
              </p>
            </div>
            {completed && <div className="min-w-0 space-y-1 border-t border-emerald-300/30 bg-emerald-500/[0.08] px-3 py-2.5">
              <p className="break-words text-sm font-semibold text-emerald-50">Wykonał: {row.completedBy?.trim() || 'Nieznany użytkownik'}</p>
              <p className="text-xs font-semibold text-emerald-100">{Number.isNaN(date.getTime()) ? 'Brak zapisu czasu'
                : <time dateTime={row.completedAt}>{historyCompletionFormatter.format(date)}</time>}</p>
              {row.restore && onRestore && canRestore?.(row) && <Button variant="outline"
                className="mt-2 min-h-11 w-full gap-2 border-emerald-300/60 text-xs text-emerald-50"
                disabled={Boolean(restoringId)} onClick={() => onRestore(row)}>
                <RotateCcw className="h-4 w-4 shrink-0" />
                {restoringId === row.id ? 'Przywracanie…' : 'Przywróć zadanie'}
              </Button>}
            </div>}
          </div>;
        })}
      </div>
    </Card>;
  })}
</div>;

const WorkHistoryDashboard = ({ history, today, onDeleteDay, onRestore, canRestore, restoringId }: {
  history: PlanHistory[]; today: string; onDeleteDay: (planDate: string) => void;
  onRestore: (row: ProductionWorkHistoryRow) => void;
  canRestore: (row: ProductionWorkHistoryRow) => boolean;
  restoringId: string | null;
}) => {
  const days = history.map(entry => ({ entry, rows: workHistoryRowsForDay(entry, today) }))
    .filter(day => day.rows.length > 0);
  return <section className="work-history-dashboard space-y-5">
  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
    <h2 className="font-semibold text-title">Historia prac</h2>
    <span className="text-sm text-dim">Ostatnie 7 dni</span>
  </div>
  {days.length === 0
    ? <EmptyState title="Brak historii prac" description="Brak zapisanych zadań z ostatnich 7 dni." />
    : days.map(({ entry, rows }) => {
      const dateLabel = new Date(`${entry.plan_date}T12:00:00Z`).toLocaleDateString('pl-PL', {
        weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC'
      });
      return <section key={entry.plan_date}>
        <div className="mb-4 flex items-center justify-between gap-3 border-y border-border bg-surface2 px-4 py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="font-bold text-title">{dateLabel}</h3><Badge>Pozycje: {rows.length}</Badge>
          </div>
          <button aria-label={`Usuń dzień ${entry.plan_date} z historii`} className="flex h-11 w-11 shrink-0 items-center justify-center rounded border border-red-500/45 text-[var(--danger)] transition hover:bg-red-500/10" onClick={() => onDeleteDay(entry.plan_date)} title="Usuń cały dzień z historii" type="button"><Trash2 className="h-4 w-4" /></button>
        </div>
        <WorkHistoryBoard rows={rows} onRestore={onRestore} canRestore={canRestore} restoringId={restoringId} />
      </section>;
    })}
</section>;
};

const hasYellowFill = (cell: CellObject | undefined) => {
  const style = cell?.s as { fill?: { fgColor?: { rgb?: string } }; fgColor?: { rgb?: string } } | undefined;
  return [style?.fill?.fgColor?.rgb, style?.fgColor?.rgb].some((color) => {
    if (typeof color !== 'string' || !/^(?:[0-9a-f]{2})?[0-9a-f]{6}$/i.test(color)) return false;
    const rgb = color.slice(-6);
    const red = parseInt(rgb.slice(0, 2), 16);
    const green = parseInt(rgb.slice(2, 4), 16);
    const blue = parseInt(rgb.slice(4, 6), 16);
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const chroma = max - min;
    if (red < 180 || green < 150 || chroma < 30) return false;
    const hue = max === red
      ? 60 * ((green - blue) / chroma)
      : max === green ? 60 * (2 + (blue - red) / chroma) : 240;
    return hue >= 42 && hue <= 70;
  });
};

const parseTasks = (workbook: WorkBook, sheetName: string): Task[] => {
  const xlsx = XLSX;
  if (!xlsx) return [];
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) return [];
  if (!sheet['!ref']) return [];
  const range = xlsx.utils.decode_range(sheet['!ref']);
  const merges = sheet['!merges'] ?? [];
  const cellAt = (row: number, column: number) => {
    const direct = sheet[xlsx.utils.encode_cell({ r: row, c: column })];
    const merge = merges.find((item) => row >= item.s.r && row <= item.e.r && column >= item.s.c && column <= item.e.c);
    return merge ? sheet[xlsx.utils.encode_cell({ r: merge.s.r, c: merge.s.c })] : direct;
  };
  const valueAt = (row: number, column: number) => {
    const cell = cellAt(row, column);
    return cellText(cell?.w ?? cell?.v);
  };
  const plannedDateAt = (row: number) => {
    const date = cellAt(row, 0);
    if (date?.t !== 'n' || typeof date.v !== 'number' || !xlsx.SSF.is_date(date.z ?? '')) {
      return cellText(date?.w ?? date?.v);
    }
    // Excel may supply an American display string for a Polish date format.
    return xlsx.SSF.format('dd/mm/yyyy', date.v, { date1904: workbook.Workbook?.WBProps?.date1904 }).replaceAll('/', '.');
  };
  let planGroup: PlanGroup = 'standard';
  let lastProductionStation = '';
  let lastPanelNorm = '';
  let lastPlannedDate = '';
  const tasks: Task[] = [];
  // Keep the original row numbers for merged cells, highlights and saved task IDs.
  for (let row = range.s.r; row <= range.e.r; row += 1) {
    const detail = valueAt(row, 1);
    const sectionLabel = normalize(detail);
    const heading = sectionLabel.replace(/\s*:$/, '');
    const group = heading === 'AWARYJNIE' ? 'emergency'
      : heading === 'NARZĘDZIOWNIA' ? 'toolroom'
      : heading === 'LAKIERNIA' ? 'paintshop'
      : /^PLANOWANE ZMIANY ZLECE[ŃN]$/.test(heading) || heading.includes('PLANOWANE ZMIANY FORM') ? 'planned'
      : null;
    if (group) {
      planGroup = group;
      lastProductionStation = '';
      lastPanelNorm = '';
      lastPlannedDate = '';
      continue;
    }
    if (sheet['!rows']?.[row]?.hidden) continue;
    const explicitStation = valueAt(row, 3);
    const quantity = valueAt(row, 2);
    const explicitNorm = valueAt(row, 4);
    if (/^ILO[ŚS][ĆC]\s*:?$/.test(normalize(quantity)) && /^ST\.?$/.test(normalize(explicitStation))) continue;
    const hasProductionValues = Boolean(quantity && explicitNorm);
    const plannedDate = planGroup === 'planned' ? plannedDateAt(row) : '';
    const continuesPlannedStation = Boolean(plannedDate && plannedDate === lastPlannedDate);
    const continuesPanelStation = Boolean(quantity && /^ST\s*[12]$/.test(normalize(lastProductionStation)));
    const station = explicitStation || (hasProductionValues || continuesPlannedStation || continuesPanelStation ? lastProductionStation : '');
    const norm = explicitNorm || (continuesPanelStation ? lastPanelNorm : '');
    if (explicitStation) {
      lastProductionStation = explicitStation;
      lastPanelNorm = /^ST\s*[12]$/.test(normalize(explicitStation)) ? explicitNorm : '';
    }
    if (plannedDate) lastPlannedDate = plannedDate;
    if (/^PANELE\s+(SE|BO)$/.test(sectionLabel)) continue;
    const header = `${detail} ${station}`.toUpperCase();
    if (!detail || !station || header.includes('NAZWA INDEKSU') || header.includes('STÓŁ LUB MASZYNA')) continue;
    const highlighted = Array.from({ length: 8 }, (_, column) => hasYellowFill(cellAt(row, column))).some(Boolean);
    tasks.push({
      id: `${sheetName}-${row}`,
      isCurrentPlan: true,
      planGroup, station, detail, quantity, norm, highlighted,
      kinds: [],
      teams: [],
      notes: {},
      teamProgress: {},
      done: false,
      // Planned rows are informational and do not enter the material schedule.
      material: plannedDate,
      materialType: '',
      source: '',
      dryer: '',
      temperature: ''
    });
  }
  return tasks;
};

const assignedForTheDay = (task: Task) => task.kinds.length > 0 || task.teams.length > 0 || Object.keys(task.notes).some((key) => key !== 'toolroomParentId') || task.done;

const ManagementSection = ({ title, description, icon: Icon, summary, children }: {
  title: string;
  description: string;
  icon: typeof Settings2;
  summary?: ReactNode;
  children: ReactNode;
}) => {
  const [open, setOpen] = useState(false);
  return <Card className="overflow-hidden p-0">
    <button aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-4 text-left transition-colors hover:bg-surface2 sm:px-5" onClick={() => setOpen((current) => !current)} type="button">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[rgba(47,181,240,0.35)] bg-[rgba(47,181,240,0.08)]"><Icon className="h-5 w-5 text-[#2fb5f0]" /></span>
      <span className="min-w-0 flex-1"><span className="block font-semibold text-title">{title}</span><span className="mt-1 block text-sm text-dim">{description}</span></span>
      {summary && <span className="hidden shrink-0 text-xs font-semibold text-dim sm:block">{summary}</span>}
      <ChevronDown className={cn('h-5 w-5 shrink-0 text-dim transition-transform', open && 'rotate-180')} />
    </button>
    {open && <div className="border-t border-border">{children}</div>}
  </Card>;
};

const ensureUniqueTaskIds = (items: Task[], newRows: ReadonlySet<Task>) => {
  // A reused worksheet row must not take the key of a saved task or its linked return.
  const used = new Set(items.filter(task => !newRows.has(task)).map(task => task.id));
  return items.map((task, index) => {
    if (!newRows.has(task)) return task;
    const baseId = String(task.id || `pozycja-${index + 1}`);
    let id = baseId;
    let suffix = index + 1;
    while (used.has(id)) id = `${baseId}-pozycja-${suffix++}`;
    used.add(id);
    return id === task.id ? task : { ...task, id };
  });
};

const mergeImportedTasks = (
  importedTasks: Task[],
  existingTasks: Task[],
  machineForms: Record<string, { detail: string; stage: string; at: string }>
) => {
  const remaining = [...existingTasks];
  const newRows = new Set<Task>();
  const currentTasks = importedTasks.map((imported) => {
    const matchesImportedTask = (task: Task) =>
      !isToolroomReturnTask(task) && !task.id.startsWith(PRODUCTION_RESTORED_WORK_PREFIX) && normalize(task.station) === normalize(imported.station)
      && normalize(task.detail) === normalize(imported.detail);
    let matchIndex = remaining.findIndex((task) =>
      matchesImportedTask(task)
      && (imported.planGroup === 'planned' ? task.planGroup === 'planned' : task.planGroup !== 'planned')
    );
    if (matchIndex < 0 && imported.planGroup !== 'planned') {
      matchIndex = remaining.findIndex((task) => matchesImportedTask(task) && task.planGroup === 'planned');
    }
    // Older imports treated the new order section as current production.
    if (matchIndex < 0 && imported.planGroup === 'planned') {
      matchIndex = remaining.findIndex((task) => task.id === imported.id && task.isCurrentPlan
        && task.planGroup === 'standard' && !task.material && matchesImportedTask(task)
        && task.quantity === imported.quantity && task.norm === imported.norm);
    }
    if (matchIndex < 0) {
      newRows.add(imported);
      return imported;
    }
    const previous = remaining.splice(matchIndex, 1)[0];
    let teamProgress = previous.teamProgress;
    if (!previous.isCurrentPlan) {
      teamProgress = setProductionTeamCompletion(teamProgress, 'process', false);
      if (machineForms[imported.station]?.detail !== imported.detail) {
        teamProgress = setProductionTeamCompletion(teamProgress, 'mechanics', false);
      }
    }
    const next = {
      ...previous,
      ...imported,
      id: previous.id,
      isCurrentPlan: true,
      // Keep assigned work, but replace the color with the new worksheet's value.
      highlighted: imported.highlighted,
      kinds: previous.isCurrentPlan ? previous.kinds : previous.kinds.filter((kind) => kind !== 'anulowane'),
      teams: previous.teams,
      notes: previous.notes,
      teamProgress,
      done: false,
      material: imported.planGroup === 'planned' || previous.planGroup === 'planned'
        ? imported.material
        : previous.material,
      materialType: previous.materialType,
      source: previous.source,
      dryer: previous.dryer,
      temperature: previous.temperature
    };
    return { ...next, done: isProductionTaskDone(next) };
  });
  const retainedWork = remaining
    .filter((task) => assignedForTheDay(task) || isToolroomReturnTask(task))
    // Cancel only on leaving the plan. A manual restore outside the plan stays active.
    .map((task) => !task.isCurrentPlan || isToolroomReturnTask(task) || isManualTask(task) || task.id.startsWith(PRODUCTION_RESTORED_WORK_PREFIX) || task.planGroup === 'planned'
      ? { ...task, isCurrentPlan: false }
      : { ...task, isCurrentPlan: false, kinds: [...new Set([...task.kinds, 'anulowane' as WorkKind])] });
  return withToolroomReturnTasks(ensureUniqueTaskIds([...currentTasks, ...retainedWork], newRows));
};

export default function PrzygotowanieProdukcjiPage() {
  const searchParams = useSearchParams();
  const [liveTodayDate, setLiveTodayDate] = useState(getWarsawProductionPlanDate);
  const [workPlanStatus, setWorkPlanStatus] = useState<'open' | 'done'>('open');
  useEffect(() => {
    const timer = window.setInterval(() => setLiveTodayDate(getWarsawProductionPlanDate()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const requestedPlanDate = searchParams.get('date');
  const selectedPlanDate = isProductionPlanDate(requestedPlanDate)
    ? requestedPlanDate
    : liveTodayDate;
  return <ProductionDay key={selectedPlanDate} selectedPlanDate={selectedPlanDate} todayPlanDate={liveTodayDate}
    workPlanStatus={workPlanStatus} setWorkPlanStatus={setWorkPlanStatus} />;
}

function ProductionDay({ selectedPlanDate, todayPlanDate, workPlanStatus, setWorkPlanStatus }: {
  selectedPlanDate: string; todayPlanDate: string;
  workPlanStatus: 'open' | 'done'; setWorkPlanStatus: (status: 'open' | 'done') => void;
}) {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const currentUser = useUiStore((state) => state.user);
  const selectedPlanDateLabel = useMemo(
    () => new Date(`${selectedPlanDate}T12:00:00`).toLocaleDateString('pl-PL', {
      weekday: 'long',
      day: '2-digit',
      month: 'long',
      year: 'numeric'
    }),
    [selectedPlanDate]
  );
  const [workbookSource, setWorkbookSource] = useState<ProductionPlanWorkbook | null>(null);
  const [selectedSheetName, setSelectedSheetName] = useState('');
  const [readingWorkbook, setReadingWorkbook] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [sheetName, setSheetName] = useState('');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [machineForms, setMachineForms] = useState<Record<string, { detail: string; stage: string; at: string }>>({});
  const [stationSearch, setStationSearch] = useState('');
  const [history, setHistory] = useState<PlanHistory[]>([]);
  const [reportPeriod, setReportPeriod] = useState<'week' | 'month' | 'all'>('month');
  const [importing, setImporting] = useState(false);
  const [loadingSavedPlan, setLoadingSavedPlan] = useState(true);
  const [loadedPlanDate, setLoadedPlanDate] = useState('');
  const [preparationAccess, setPreparationAccess] = useState<ReturnType<typeof normalizePreparationAccess> | null>(null);
  const [accessLoadError, setAccessLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copiedQueueTask, setCopiedQueueTask] = useState<string | null>(null);
  const [editingQueueTask, setEditingQueueTask] = useState<string | null>(null);
  const [queueTaskDraft, setQueueTaskDraft] = useState<QueueTaskDraft | null>(null);
  const [editingDistributionCommentTask, setEditingDistributionCommentTask] = useState<string | null>(null);
  const [distributionCommentDraft, setDistributionCommentDraft] = useState('');
  const [expandedPlannedTasks, setExpandedPlannedTasks] = useState<string[]>([]);
  const [showManualTaskForm, setShowManualTaskForm] = useState(false);
  const [manualTaskText, setManualTaskText] = useState('');
  const queryClient = useQueryClient();
  const [restoringWorkId, setRestoringWorkId] = useState<string | null>(null);
  const restoreWorkInFlightRef = useRef(false);
  const [manualTaskHall, setManualTaskHall] = useState<ProductionHallAssignment>('');
  const [manualTaskTeams, setManualTaskTeams] = useState<Team[]>([]);
  const [processEngineerRoster, setProcessEngineerRoster] = useState<ProcessEngineerRosterEntry[]>(defaultProcessEngineerRoster);
  const [processEngineerDrafts, setProcessEngineerDrafts] = useState<ProcessEngineerDraft[]>([]);
  const [editingProcessEngineers, setEditingProcessEngineers] = useState(false);
  const [savingProcessEngineers, setSavingProcessEngineers] = useState(false);
  const [processEngineersError, setProcessEngineersError] = useState<string | null>(null);
  const [recurringTasks, setRecurringTasks] = useState<RecurringTaskDefinition[]>([]);
  const [recurringTaskDrafts, setRecurringTaskDrafts] = useState<RecurringTaskDefinition[]>([]);
  const [editingRecurringTasks, setEditingRecurringTasks] = useState(false);
  const [savingRecurringTasks, setSavingRecurringTasks] = useState(false);
  const [recurringTasksError, setRecurringTasksError] = useState<string | null>(null);
  const [teamComments, setTeamComments] = useState<TeamComments>(defaultTeamComments);
  const [teamCommentsReady, setTeamCommentsReady] = useState(false);
  const [teamCommentsLoadError, setTeamCommentsLoadError] = useState<string | null>(null);
  const teamCommentsSaveVersionRef = useRef(0);
  const teamCommentsSavingRef = useRef(0);
  const recurringTasksSaveVersionRef = useRef(0);
  const recurringTasksSavingRef = useRef(0);
  const pendingTaskSavesRef = useRef(new Map<string, number>());
  const taskSaveQueuesRef = useRef(new Map<string, Promise<void>>());
  const pendingSaveTotalRef = useRef(0);
  const taskSaveFailedRef = useRef(false);
  const sessionVersionRef = useRef('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const workbookReadVersionRef = useRef(0);
  const planImportInFlightRef = useRef(false);
  const planImportVersionRef = useRef(0);
  const processEngineers = useMemo(() => processEngineerRoster
    .filter((engineer) => engineer.active)
    .sort((left, right) => left.shift.localeCompare(right.shift))
    .map((engineer) => engineer.name), [processEngineerRoster]);
  const requestedView = searchParams.get('view');
  const requestedWorkPlanView = normalizeProductionWorkPlanView(requestedView);
  const isPreparationAdmin = preparationAccess?.isAdmin === true;
  const grantedTeamIds = useMemo(() => preparationAccess?.teams ?? [], [preparationAccess?.teams]);
  const canViewPlan = isPreparationAdmin || grantedTeamIds.includes('mechanics');
  const canAssignToolroomWork = isPreparationAdmin || grantedTeamIds.includes('mechanics');
  const materialAccess = isPreparationAdmin ? 'edit' : preparationAccess?.materialAccess ?? 'none';
  const canViewMaterials = materialAccess !== 'none';
  const canEditMaterials = materialAccess === 'edit';
  const hasAccessToWorkPlan = (view: typeof requestedWorkPlanView) => Boolean(
    view && teamsForProductionWorkPlan(view).some((team) => grantedTeamIds.includes(team))
  );
  const defaultExecutorWorkPlanView = hasAccessToWorkPlan('work-plan-technology')
    ? 'work-plan-technology' as const
    : hasAccessToWorkPlan('work-plan-preparation')
      ? 'work-plan-preparation' as const
      : null;
  const workPlanView = isPreparationAdmin
    ? requestedWorkPlanView
    : requestedWorkPlanView && hasAccessToWorkPlan(requestedWorkPlanView)
      ? requestedWorkPlanView
      : defaultExecutorWorkPlanView;
  const executorActiveView = (!requestedView || requestedView === 'plan') && canViewPlan
    ? 'plan'
    : requestedView === 'personal'
      ? 'personal'
      : requestedView === 'material' && canViewMaterials
        ? 'material'
        : requestedWorkPlanView && hasAccessToWorkPlan(requestedWorkPlanView)
          ? 'work-plan'
          : defaultExecutorWorkPlanView
            ? 'work-plan'
            : canViewMaterials
              ? 'material'
              : 'personal';
  const activeView = preparationAccess && !isPreparationAdmin
    ? executorActiveView
    : requestedView === 'personal' ? 'personal' : requestedView === 'material' ? 'material' : requestedWorkPlanView ? 'work-plan' : requestedView === 'history' ? 'history' : requestedView === 'report' ? 'report' : requestedView === 'management' ? 'management' : 'plan';
  const visibleWorkPlanTeamIds = teamsForProductionWorkPlan(workPlanView);
  const visibleWorkPlanTeams = teamOptions.filter((team) => visibleWorkPlanTeamIds.includes(team.id) && (isPreparationAdmin || grantedTeamIds.includes(team.id)));
  const hasSeparateCompletedView = workPlanView === 'work-plan-technology' && visibleWorkPlanTeams.length > 0;
  const showArchivedWork = hasSeparateCompletedView && workPlanStatus === 'done';
  const completedDayAvailable = isRecentProductionHistoryDate(selectedPlanDate, todayPlanDate);
  const completedQueryKey = ['preparation-completed-work', currentUser?.id, isPreparationAdmin, grantedTeamIds, todayPlanDate] as const;
  const completedQuery = useQuery<ProductionCompletedWork[]>({
    queryKey: completedQueryKey,
    enabled: activeView === 'work-plan' && showArchivedWork && completedDayAvailable,
    queryFn: async ({ signal }) => {
      const response = await fetch('/api/przygotowanie-produkcji?recentCompleted=1&byCompletionDay=1', { cache: 'no-store', signal });
      if (!response.ok) throw new Error('Nie udało się wczytać wykonanych prac.');
      return (await response.json()).completed;
    },
    staleTime: 30_000, refetchOnWindowFocus: false, retry: 1
  });
  const queueWorkPlanTeams = visibleWorkPlanTeams.filter(team => !showArchivedWork || keepsProductionCompletedWorkInQueue(team.id));
  const selectedManualTaskTeams = manualTaskTeams.filter((team) => visibleWorkPlanTeamIds.includes(team));
  const showTaskReferences = activeView === 'work-plan' && queueWorkPlanTeams.some(team => isProductionTaskReferenceTeam(team.id));
  const canAssignManualTaskHall = selectedManualTaskTeams.some(isProductionTaskReferenceTeam);
  const hallFilter = normalizeProductionHallFilter(searchParams.get('hall'));
  const stationReference = useQuery<{ stationMappings: ProductionStationMapping[] }>({
    queryKey: ['production-task-stations', currentUser?.id],
    queryFn: async ({ signal }) => {
      const response = await fetch('/api/przygotowanie-produkcji/reference', { signal });
      if (!response.ok) throw new Error('Nie udało się wczytać przypisania stanowisk do hal.');
      return response.json();
    },
    enabled: showTaskReferences && preparationAccess !== null,
    staleTime: 30_000, retry: 1
  });
  const hallByTask = useMemo(() => new Map(showTaskReferences ? tasks.map(task => [task.id, productionTaskHall(task, stationReference.data?.stationMappings ?? [])]) : []), [tasks, stationReference.data, showTaskReferences]);
  const hallFilteredTasks = useMemo(() => tasks.filter(task => productionHallMatchesFilter(hallByTask.get(task.id), hallFilter)), [tasks, hallFilter, hallByTask]);
  const changeHallFilter = (value: string) => {
    const query = new URLSearchParams(searchParams.toString());
    const hall = normalizeProductionHallFilter(value);
    if (hall === 'all') query.delete('hall'); else query.set('hall', hall);
    router.replace(`${pathname}?${query}`, { scroll: false });
  };
  const workPlanTitle = workPlanView === 'work-plan-preparation' ? 'Przygotowanie produkcji' : 'Technologia';
  const workPlanDescription = !isPreparationAdmin && visibleWorkPlanTeams.length > 0
    ? 'Twoje sekcje: ' + visibleWorkPlanTeams.map((team) => team.label).join(', ') + '.'
    : workPlanView === 'work-plan-preparation'
      ? 'Rozdzielcy, technicy uruchomienia i informacje dodatkowe.'
      : 'Mechanicy, inżynierowie procesu i graficy.';
  const activeViewRef = useRef(activeView);
  const measuredView = preparationAccess ? (activeView === 'work-plan' ? workPlanView : activeView) : null;
  const measuredViewRef = useRef(measuredView);
  useEffect(() => { measuredViewRef.current = measuredView; }, [measuredView]);
  const refreshCurrentPlanRef = useRef<(() => void) | null>(null);
  const lastSyncAttemptRef = useRef(0);
  const lastSharedSettingsSyncRef = useRef(0);

  const apiRequest = async <T,>(body?: unknown) => {
    const response = await fetch('/api/przygotowanie-produkcji', body ? {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    } : undefined);
    if (!response.ok) {
      const error = await response.json().catch(() => null) as { message?: string } | null;
      throw new Error(error?.message ?? 'Nie udało się zapisać przygotowania produkcji.');
    }
    return response.json() as Promise<T>;
  };

  useEffect(() => {
    let active = true;
    let initialized = false;
    let requestInFlight = false;
    sessionVersionRef.current = '';
    lastSyncAttemptRef.current = 0;
    lastSharedSettingsSyncRef.current = 0;
    setLoadingSavedPlan(true);
    setPreparationAccess(null);
    setAccessLoadError(null);
    setSaveState('saved');
    setSaveError(null);
    setFileName('');
    setSheetName('');
    setTasks([]);
    setEditingQueueTask(null);
    setQueueTaskDraft(null);
    setEditingDistributionCommentTask(null);
    setDistributionCommentDraft('');
    setExpandedPlannedTasks([]);
    setShowManualTaskForm(false);
    setManualTaskText('');
    setManualTaskTeams([]);
    const loadCurrentPlan = async () => {
      if (planImportInFlightRef.current || requestInFlight || (initialized && document.visibilityState !== 'visible')) return;
      const importVersion = planImportVersionRef.current;
      const commentsVersion = teamCommentsSaveVersionRef.current;
      const recurringVersion = recurringTasksSaveVersionRef.current;
      const syncInterval = activeViewRef.current === 'plan' || activeViewRef.current === 'work-plan' ? 5000 : 60000;
      if (initialized && Date.now() - lastSyncAttemptRef.current < syncInterval) return;
      lastSyncAttemptRef.current = Date.now();
      requestInFlight = true;
      try {
        const query = new URLSearchParams({ date: selectedPlanDate });
        if (initialized) {
          query.set('sync', '1');
          if (sessionVersionRef.current) query.set('since', sessionVersionRef.current);
          if (Date.now() - lastSharedSettingsSyncRef.current >= 60000) query.set('settings', '1');
        }
        const screen = measuredViewRef.current;
        const response = await fetch(`/api/przygotowanie-produkcji?${query.toString()}`, {
          cache: 'no-store',
          headers: screen && duringStocktakeMeasurement() ? { 'x-prep-screen': screen } : undefined
        });
        if (!response.ok) throw new Error('Nie udało się wczytać ustawień komentarzy. Odśwież widok, aby spróbować ponownie.');
        const data = await response.json() as StoredPlan;
        if (!active || planImportInFlightRef.current || importVersion !== planImportVersionRef.current) return;
        if (data.access) {
          const nextAccess = normalizePreparationAccess(data.access);
          setPreparationAccess((current) => samePreparationAccess(current, nextAccess) ? current : nextAccess);
          setAccessLoadError(null);
        } else if (!initialized) {
          throw new Error('Serwer nie zwrócił informacji o dostępie do przygotowania produkcji.');
        }
        if (data.teamComments && commentsVersion === teamCommentsSaveVersionRef.current && teamCommentsSavingRef.current === 0) {
          setTeamComments(normalizeTeamComments(data.teamComments));
          setTeamCommentsReady(true);
          setTeamCommentsLoadError(null);
        } else if (!initialized && !data.teamComments) {
          setTeamCommentsLoadError('Serwer nie zwrócił ustawień komentarzy. Odśwież aplikację po aktualizacji.');
        }
        if (data.recurringTasks && recurringVersion === recurringTasksSaveVersionRef.current && recurringTasksSavingRef.current === 0) {
          setRecurringTasks(normalizeRecurringTasks(data.recurringTasks));
        }
        if (data.teamComments || data.recurringTasks) lastSharedSettingsSyncRef.current = Date.now();
        if (data.unchanged) return;
        if (!initialized) {
          const roster = Array.isArray(data.processEngineerRoster)
            ? data.processEngineerRoster
            : (data.processEngineers ?? defaultProcessEngineers).map((name) => ({ name, shift: '1' as const, active: true }));
          setProcessEngineerRoster(roster);
          setProcessEngineerDrafts(roster.map((engineer, index) => ({ ...engineer, id: `engineer-${index}-${engineer.name}`, originalName: engineer.name })));
        }
        if (data.session?.session_date && data.session.session_date !== selectedPlanDate) return;
        setLoadedPlanDate(selectedPlanDate);
        if (!data.session) {
          sessionVersionRef.current = '';
          setFileName('');
          setSheetName('');
          setTasks([]);
          setMachineForms({});
          return;
        }
        sessionVersionRef.current = data.syncVersion ?? data.session.updated_at ?? '';
        setFileName(data.session.file_name ?? '');
        setSheetName(data.session.plan_sheet ?? '');
        setTasks((current) => {
          if (!initialized || current.length === 0) return withToolroomReturnTasks(data.tasks ?? []);
          const localById = new Map(current.map((task) => [task.id, task]));
          return withToolroomReturnTasks((data.tasks ?? []).map((remoteTask) =>
            (pendingTaskSavesRef.current.get(remoteTask.id) ?? 0) > 0
              ? localById.get(remoteTask.id) ?? remoteTask
              : remoteTask
          ));
        });
        setMachineForms(data.machineForms ?? {});
      } catch (error) {
        if (active && !initialized) {
          const message = error instanceof Error ? error.message : 'Nie udało się wczytać przygotowania produkcji.';
          setTeamCommentsLoadError(message);
          setAccessLoadError(message);
        }
        // A temporary refresh failure must not clear the plan already visible on screen.
      } finally {
        requestInFlight = false;
        if (!initialized) {
          initialized = true;
          if (active) setLoadingSavedPlan(false);
        }
      }
    };
    refreshCurrentPlanRef.current = () => void loadCurrentPlan();
    void loadCurrentPlan();
    const interval = window.setInterval(() => void loadCurrentPlan(), 5000);
    const refreshImmediately = () => {
      lastSyncAttemptRef.current = 0;
      void loadCurrentPlan();
    };
    const refreshOnFocus = () => refreshImmediately();
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') refreshImmediately();
    };
    window.addEventListener('focus', refreshOnFocus);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshOnFocus);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
      refreshCurrentPlanRef.current = null;
    };
  }, [selectedPlanDate]);

  useEffect(() => {
    if (!preparationAccess || isPreparationAdmin) return;
    if (activeView === 'plan' && !requestedView) return;
    const normalizedExecutorView = activeView === 'plan' ? 'plan' : activeView === 'personal' ? 'personal' : activeView === 'material' ? 'material' : workPlanView;
    if (!normalizedExecutorView || requestedView === normalizedExecutorView) return;
    const query = new URLSearchParams(searchParams.toString());
    query.set('view', normalizedExecutorView);
    router.replace(pathname + '?' + query.toString(), { scroll: false });
  }, [activeView, isPreparationAdmin, pathname, preparationAccess, requestedView, router, searchParams, workPlanView]);

  useEffect(() => {
    activeViewRef.current = activeView;
    lastSyncAttemptRef.current = 0;
    refreshCurrentPlanRef.current?.();
  }, [activeView]);

  useEffect(() => {
    if (!preparationAccess?.isAdmin) {
      setHistory([]);
      return;
    }
    if (activeView !== 'history' && activeView !== 'report') return;
    fetch('/api/przygotowanie-produkcji?history=1')
      .then((response) => response.ok ? response.json() as Promise<{ history: PlanHistory[] }> : Promise.reject())
      .then((data) => setHistory(data.history ?? []))
      .catch(() => undefined);
  }, [activeView, preparationAccess?.isAdmin]);

  useEffect(() => {
    if (!preparationAccess?.isAdmin || loadingSavedPlan) return;
    let active = true;
    const readVersion = workbookReadVersionRef.current;
    const timer = window.setTimeout(() => {
      void loadWorkbookLocally()
        .then(async (savedWorkbook) => {
          if (!active || !savedWorkbook || readVersion !== workbookReadVersionRef.current) return;
          const workbookTools = await loadProductionPlanWorkbookTools();
          if (!active || readVersion !== workbookReadVersionRef.current) return;
          XLSX = workbookTools.productionPlanXlsx;
          setWorkbookSource(workbookTools.readProductionPlanWorkbook(savedWorkbook.buffer, savedWorkbook.fileName));
        })
        .catch(() => undefined);
    }, 2500);
    return () => {
      active = false;
      window.clearTimeout(timer);
      workbookReadVersionRef.current += 1;
    };
  }, [loadingSavedPlan, preparationAccess?.isAdmin]);

  const savePlan = async (nextTasks: Task[], nextFileName: string, nextSheetName: string) => {
    setSaveState('saving');
    setSaveError(null);
    try {
      const saved = await apiRequest<StoredPlan>({
        action: 'savePlan',
        planDate: selectedPlanDate,
        tasks: nextTasks,
        fileName: nextFileName,
        sheetName: nextSheetName
      });
      sessionVersionRef.current = saved.session?.updated_at ?? '';
      setSaveState('saved');
      return true;
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Nie udało się zapisać przygotowania produkcji.');
      setSaveState('error');
      return false;
    }
  };

  const saveTaskMutation = (taskId: string, mutation: TaskMutation) => {
    const planDate = selectedPlanDate;
    if (pendingSaveTotalRef.current === 0) taskSaveFailedRef.current = false;
    pendingSaveTotalRef.current += 1;
    pendingTaskSavesRef.current.set(taskId, (pendingTaskSavesRef.current.get(taskId) ?? 0) + 1);
    setSaveState('saving');
    setSaveError(null);

    const previous = taskSaveQueuesRef.current.get(taskId) ?? Promise.resolve();
    const parentId = toolroomParentId({ id: taskId, notes: {} });
    const parentSave = parentId ? taskSaveQueuesRef.current.get(parentId) : undefined;
    const request = previous
      .catch(() => undefined)
      .then(async () => {
        if (parentSave) await parentSave;
        await apiRequest({ action: 'mutateTask', planDate, taskId, mutation });
      });
    taskSaveQueuesRef.current.set(taskId, request);

    void request
      .catch((error) => {
        taskSaveFailedRef.current = true;
        setSaveError(error instanceof Error ? error.message : 'Nie udało się zapisać przygotowania produkcji.');
      })
      .finally(() => {
        const remainingForTask = (pendingTaskSavesRef.current.get(taskId) ?? 1) - 1;
        if (remainingForTask > 0) pendingTaskSavesRef.current.set(taskId, remainingForTask);
        else pendingTaskSavesRef.current.delete(taskId);
        pendingSaveTotalRef.current = Math.max(0, pendingSaveTotalRef.current - 1);
        if (taskSaveQueuesRef.current.get(taskId) === request) taskSaveQueuesRef.current.delete(taskId);
        if (pendingSaveTotalRef.current === 0) {
          setSaveState(taskSaveFailedRef.current ? 'error' : 'saved');
        }
      });
  };

  const preparePlanImport = async (file: File | null) => {
    if (!file || loadingSavedPlan || planImportInFlightRef.current) return;
    const readVersion = ++workbookReadVersionRef.current;
    setReadingWorkbook(true);
    setImportError(null);
    setWorkbookSource(null);
    setSelectedSheetName('');
    try {
      const [buffer, workbookTools] = await Promise.all([
        file.arrayBuffer(),
        loadProductionPlanWorkbookTools()
      ]);
      if (readVersion !== workbookReadVersionRef.current) return;
      XLSX = workbookTools.productionPlanXlsx;
      setWorkbookSource(workbookTools.readProductionPlanWorkbook(buffer, file.name));
    } catch (error) {
      if (readVersion === workbookReadVersionRef.current) {
        setImportError(error instanceof Error ? error.message : 'Nie udało się odczytać pliku Excel.');
      }
    } finally {
      if (readVersion === workbookReadVersionRef.current) setReadingWorkbook(false);
    }
  };

  const cancelPlanImport = () => {
    if (planImportInFlightRef.current) return;
    workbookReadVersionRef.current += 1;
    setWorkbookSource(null);
    setSelectedSheetName('');
    setReadingWorkbook(false);
    setImportError(null);
  };

  const importSelectedSheet = async () => {
    if (!workbookSource || !selectedSheetName || loadingSavedPlan || readingWorkbook || planImportInFlightRef.current) return;
    if (pendingSaveTotalRef.current > 0 || saveState === 'saving') {
      setImportError('Poczekaj na zapis bieżących zmian i spróbuj ponownie.');
      return;
    }
    planImportInFlightRef.current = true;
    planImportVersionRef.current += 1;
    setImporting(true);
    setImportError(null);
    try {
      const workbookTools = await loadProductionPlanWorkbookTools();
      XLSX = workbookTools.productionPlanXlsx;
      const selectedWorkbook = workbookTools.readProductionPlanSheet(workbookSource, selectedSheetName);
      const importedTasks = parseTasks(selectedWorkbook, selectedSheetName);
      if (importedTasks.length === 0) {
        setImportError('Wybrany arkusz nie zawiera pozycji planu. Wybierz inną zakładkę.');
        return;
      }
      const nextTasks = mergeImportedTasks(importedTasks, tasks, machineForms);
      const saved = await savePlan(nextTasks, workbookSource.fileName, selectedSheetName);
      if (!saved) return;
      setExpandedPlannedTasks([]);
      setFileName(workbookSource.fileName);
      setSheetName(selectedSheetName);
      setTasks(nextTasks);
      setSelectedSheetName('');
      try {
        await saveWorkbookLocally(workbookSource.buffer, workbookSource.fileName);
      } catch {
        setImportError('Plan został zapisany, ale nie udało się zachować pliku na tym urządzeniu.');
      }
    } catch (error) {
      setImportError(error instanceof Error ? error.message : 'Nie udało się wczytać wybranego arkusza.');
    } finally {
      planImportInFlightRef.current = false;
      setImporting(false);
    }
  };

  const mutateTask = (id: string, mutation: TaskMutation, optimisticUpdate: (task: Task) => Task) => {
    setTasks((current) => withToolroomReturnTasks(withToolroomReturnTasks(current).map((task) => task.id === id ? optimisticUpdate(task) : task)));
    saveTaskMutation(id, mutation);
  };
  const updateTask = (id: string, fields: TaskFieldPatch) => {
    mutateTask(id, { fields }, (task) => {
      const detail = fields.detail === undefined ? task.detail : fields.detail;
      if (detail === task.detail) return { ...task, ...fields };

      const notes = { ...task.notes };
      let teamProgress = task.teamProgress;
      for (const team of task.teams) {
        const base = productionReopenedDetailBase(task.notes, team);
        if (base !== null && detail === base) delete notes[productionReopenedDetailKey(team)];
        if (!isProductionTeamDone(task, team)
          && !(team === 'distribution' && (
            isProductionDistributionStageDone(task, 'materials')
            || isProductionDistributionStageDone(task, 'station')
          ))) continue;
        if (base === null) notes[productionReopenedDetailKey(team)] = encodeProductionReopenedNoteBase(task.detail);
        teamProgress = setProductionTeamCompletion(teamProgress, team, false);
      }
      const nextTask = { ...task, ...fields, notes, teamProgress };
      const normalizedProgress = productionTeamProgressForTask({ ...nextTask, done: false });
      const normalizedTask = { ...nextTask, teamProgress: normalizedProgress };
      return { ...normalizedTask, done: isProductionTaskDone({ ...normalizedTask, done: false }) };
    });
  };
  const closeQueueTaskEditor = () => {
    setEditingQueueTask(null);
    setQueueTaskDraft(null);
  };
  const beginQueueTaskEditor = (task: Task, editorId: string) => {
    setEditingQueueTask(editorId);
    setQueueTaskDraft({ station: task.station, detail: task.detail, quantity: task.quantity, norm: task.norm });
  };
  const saveQueueTaskDetails = (task: Task) => {
    if (!queueTaskDraft) return;
    const station = cellText(queueTaskDraft.station);
    const detail = cellText(queueTaskDraft.detail);
    if (!station || !detail) return;
    updateTask(toolroomParentId(task) ?? task.id, {
      station,
      detail,
      quantity: cellText(queueTaskDraft.quantity),
      norm: cellText(queueTaskDraft.norm)
    });
    closeQueueTaskEditor();
  };
  const updateMaterialTask = (id: string, fields: MaterialTaskFieldPatch) => {
    if (!canEditMaterials) return;
    updateTask(id, fields);
  };
  const updateTaskNote = (id: string, team: Team, value: string) => {
    if (!isPreparationAdmin) return;
    mutateTask(id, { setNotes: { [team]: value } }, (task) => {
      const previous = task.notes[team] ?? '';
      const revisionKey = productionReopenedNoteKey(team);
      const existingBase = productionReopenedNoteBase(task.notes, team);
      const changedAfterCompletion = previous !== value && isProductionTeamDone(task, team);
      const notes = { ...task.notes };
      if (value) notes[team] = value;
      else delete notes[team];
      if (existingBase !== null && value === existingBase) delete notes[revisionKey];
      else if (changedAfterCompletion && existingBase === null) {
        notes[revisionKey] = encodeProductionReopenedNoteBase(previous);
      }
      const teamProgress = changedAfterCompletion
        ? setProductionTeamCompletion(task.teamProgress, team, false)
        : task.teamProgress;
      const nextTask = { ...task, notes, teamProgress };
      const normalizedProgress = productionTeamProgressForTask({ ...nextTask, done: false });
      const normalizedTask = { ...nextTask, teamProgress: normalizedProgress };
      return { ...normalizedTask, done: isProductionTaskDone({ ...normalizedTask, done: false }) };
    });
  };
  const assignTaskHall = (task: Task, hall: ProductionHallAssignment) => {
    if (!isPreparationAdmin) return;
    mutateTask(task.id, { setNotes: { [PRODUCTION_HALL_NOTE]: hall || null } }, current => {
      const notes = { ...current.notes };
      if (hall) notes[PRODUCTION_HALL_NOTE] = hall; else delete notes[PRODUCTION_HALL_NOTE];
      return { ...current, notes };
    });
  };
  const closeDistributionCommentEditor = () => {
    setEditingDistributionCommentTask(null);
    setDistributionCommentDraft('');
  };
  const beginDistributionCommentEditor = (task: Task) => {
    setEditingDistributionCommentTask(task.id);
    setDistributionCommentDraft(productionWorkCommentFromNotes(task.notes, 'distribution')?.text ?? '');
  };
  const saveDistributionComment = (task: Task) => {
    if (!isPreparationAdmin && !grantedTeamIds.includes('distribution')) return;
    const text = normalizeProductionWorkCommentText(distributionCommentDraft);
    const previous = productionWorkCommentFromNotes(task.notes, 'distribution')?.text ?? '';
    if (text === previous) {
      closeDistributionCommentEditor();
      return;
    }
    const updatedAt = new Date().toISOString();
    mutateTask(
      task.id,
      { setWorkComment: { team: 'distribution', text } },
      (current) => ({
        ...current,
        notes: withProductionWorkComment(
          current.notes,
          'distribution',
          text,
          currentUser?.name ?? '',
          updatedAt
        )
      })
    );
    closeDistributionCommentEditor();
  };
  const addManualTask = async () => {
    const detail = manualTaskText.trim();
    if (!detail || selectedManualTaskTeams.length === 0 || loadedPlanDate !== selectedPlanDate || saveState === 'saving') return;
    const nextTasks = [...tasks, {
      id: `zadanie-reczne-${Date.now()}`,
      isCurrentPlan: false,
      planGroup: 'standard' as PlanGroup,
      station: 'ZADANIE DODATKOWE',
      detail,
      quantity: '',
      norm: '',
      highlighted: false,
      kinds: ['inne' as WorkKind],
      teams: selectedManualTaskTeams,
      notes: {
        ...(canAssignManualTaskHall && manualTaskHall ? { [PRODUCTION_HALL_NOTE]: manualTaskHall } : {}),
        [PRODUCTION_TASK_DUE_DATE_NOTE]: selectedPlanDate
      },
      teamProgress: {},
      done: false,
      material: '',
      materialType: '',
      source: '',
      dryer: '',
      temperature: ''
    }];
    if (!await savePlan(nextTasks, fileName, sheetName)) return;
    setTasks(nextTasks);
    setManualTaskText('');
    setManualTaskHall('');
    setManualTaskTeams([]);
    setShowManualTaskForm(false);
  };
  const canEditWorkKind = (task: Task, kind: WorkKind) => {
    if (!isToolroomWorkKind(kind)) return isPreparationAdmin;
    if (!task.isCurrentPlan && !isToolroomReturnTask(task)) return isPreparationAdmin;
    const target = kind === 'powrot-formy-narzedziownia' && !isToolroomReturnTask(task)
      ? tasks.find(child => toolroomParentId(child) === task.id) ?? task
      : task;
    return canAssignToolroomWork && !task.kinds.includes('anulowane') && !target.kinds.includes('anulowane');
  };
  const isWorkKindSelected = (task: Task, kind: WorkKind) => kind === 'powrot-formy-narzedziownia' && !isToolroomReturnTask(task)
    ? tasks.some(child => toolroomParentId(child) === task.id && child.kinds.includes(kind) && !child.kinds.includes('anulowane') && !isProductionTeamDone(child, 'mechanics'))
    : task.kinds.includes(kind) && (kind === 'anulowane' || !isProductionTeamDone(task, productionKindOwner(kind) as Team));
  const toggleKind = (task: Task, kind: WorkKind) => {
    if (!canEditWorkKind(task, kind)) return;
    if (!isToolroomWorkKind(kind) && task.kinds.includes(kind) && !isWorkKindSelected(task, kind)) {
      mutateTask(task.id, { requeueKind: kind }, (current) => {
        const team = productionKindOwner(kind) as Team;
        const nextTask = {
          ...current,
          kinds: productionKindsForNewWork(current.kinds, [kind], teamOptions.filter(item => isProductionTeamDone(current, item.id)).map(item => item.id)),
          teamProgress: setProductionTeamCompletion(current.teamProgress, team, false)
        };
        return { ...nextTask, done: isProductionTaskDone({ ...nextTask, done: false }) };
      });
      return;
    }
    if (isToolroomWorkKind(kind) && (task.isCurrentPlan || isToolroomReturnTask(task))) {
      const targetId = kind === 'powrot-formy-narzedziownia' && !isToolroomReturnTask(task)
        ? tasks.find(child => toolroomParentId(child) === task.id)?.id ?? toolroomReturnId(task.id)
        : task.id;
      const selection = { kind, enabled: !isWorkKindSelected(task, kind) };
      setTasks(current => {
        const existing = current.find(item => item.id === targetId);
        const target = existing ?? { ...createToolroomReturnTask(task), kinds: [], teams: [] };
        const mutation = toolroomWorkMutation(target, selection);
        const notes = { ...target.notes };
        if (mutation.setNotesIfMissing.process && !notes.process?.trim()) notes.process = mutation.setNotesIfMissing.process;
        const next: Task = {
          ...target,
          kinds: productionKindsForNewWork(target.kinds.filter(item => !mutation.removeKinds.some(removed => removed === item)), mutation.addKinds,
            teamOptions.filter(item => isProductionTeamDone(target, item.id)).map(item => item.id)),
          teams: [...new Set([...target.teams.filter(item => !mutation.removeTeams.some(team => team === item)), ...mutation.addTeams])],
          notes,
          teamProgress: mutation.setTeamDone || mutation.requeueKind ? setProductionTeamCompletion(target.teamProgress, 'mechanics', false) : target.teamProgress,
          done: false
        };
        if (selection.enabled && isProductionTeamDone(target, 'process')) {
          next.teamProgress = setProductionTeamCompletion(next.teamProgress, 'process', false);
        }
        next.teamProgress = productionTeamProgressForTask(next);
        next.done = isProductionTaskDone(next);
        return withToolroomReturnTasks(existing ? current.map(item => item.id === targetId ? next : item) : [...current, next]);
      });
      saveTaskMutation(targetId, { setToolroomWork: selection });
      return;
    }
    if (!isPreparationAdmin) return;
    const adding = !task.kinds.includes(kind);
    const addedKinds = adding && kind === 'zmiana-formy' ? [kind, 'rozruch' as WorkKind] : [kind];
    const addedTeams = adding ? addedKinds.flatMap((item) => automaticTeams[item] ?? []) : [];
    const setNotesIfMissing: Record<string, string> = {};
    if (addedTeams.includes('distribution')) setNotesIfMissing.distribution = 'Przygotować stanowisko';
    if (adding && kind === 'forma-narzedziownia') setNotesIfMissing.process = 'Wznowienie procesu po powrocie z narzędziowni.';
    mutateTask(task.id, {
      ...(adding ? { addKinds: addedKinds, addTeams: addedTeams } : { removeKinds: [kind] }),
      setNotesIfMissing
    }, (currentTask) => {
      const completedTeams = teamOptions.filter(item => isProductionTeamDone(currentTask, item.id)).map(item => item.id);
      const kinds = adding ? productionKindsForNewWork(currentTask.kinds, addedKinds, completedTeams)
        : currentTask.kinds.filter(item => item !== kind);
      const teams = [...new Set([...currentTask.teams, ...addedTeams])];
      let notes = addedTeams.includes('distribution') && !currentTask.notes.distribution
        ? { ...currentTask.notes, distribution: 'Przygotować stanowisko' }
        : currentTask.notes;
      if (adding && kind === 'forma-narzedziownia' && !notes.process) {
        notes = { ...notes, process: 'Wznowienie procesu po powrocie z narzędziowni.' };
      }
      let progress = currentTask.teamProgress;
      if (adding) for (const team of completedTeams) {
        if (addedTeams.includes(team) || addedKinds.some(item => productionKindOwner(item) === team)) {
          progress = setProductionTeamCompletion(progress, team, false);
        }
      }
      const nextTask = { ...currentTask, kinds, teams, notes, teamProgress: progress };
      const teamProgress = productionTeamProgressForTask({ ...nextTask, done: false });
      const normalizedTask = { ...nextTask, teamProgress };
      return { ...normalizedTask, done: isProductionTaskDone({ ...normalizedTask, done: false }) };
    });
  };
  const toggleTeam = (task: Task, team: Team) => {
    if (!isPreparationAdmin) return;
    const adding = !task.teams.includes(team);
    mutateTask(task.id, {
      ...(adding ? { addTeams: [team] } : { removeTeams: [team] }),
      setNotesIfMissing: adding && team === 'distribution' ? { distribution: 'Przygotować stanowisko' } : undefined
    }, (currentTask) => {
      const teams = adding ? [...new Set([...currentTask.teams, team])] : currentTask.teams.filter((item) => item !== team);
      const notes = adding && team === 'distribution' && !currentTask.notes.distribution
        ? { ...currentTask.notes, distribution: 'Przygotować stanowisko' }
        : currentTask.notes;
      const teamProgress = adding
        ? productionTeamProgressForTask({ ...currentTask, teams })
        : setProductionTeamCompletion(currentTask.teamProgress, team, false);
      const nextTask = { ...currentTask, teams, notes, teamProgress };
      return { ...nextTask, done: isProductionTaskDone({ ...nextTask, done: false }) };
    });
  };
  const planTaskWorkItems = (task: Task): Task[] => {
    const linkedReturn = !isToolroomReturnTask(task) && tasks.find(child =>
      toolroomParentId(child) === task.id && child.kinds.includes('powrot-formy-narzedziownia') && !child.kinds.includes('anulowane'));
    return linkedReturn ? [task, linkedReturn] : [task];
  };
  const togglePlanTeam = (task: Task, team: Team) => {
    if (!isPreparationAdmin) return;
    const workItems = planTaskWorkItems(task);
    const assignedItems = workItems.filter(item => item.teams.includes(team));
    if (assignedItems.length) {
      assignedItems.forEach(item => {
        if (!isProductionTeamDone(item, team)) { toggleTeam(item, team); return; }
        mutateTask(item.id, { requeueTeam: team }, current => {
          const next = { ...current, teamProgress: setProductionTeamCompletion(current.teamProgress, team, false), done: false };
          return { ...next, done: isProductionTaskDone(next) };
        });
      });
    } else {
      const target = task.kinds.length ? task : workItems.find(isToolroomReturnTask) ?? task;
      toggleTeam(target, team);
    }
  };
  const togglePlannedTask = (id: string) => setExpandedPlannedTasks((current) =>
    current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
  );
  const activeTasks = useMemo(() => tasks.filter((task) => task.isCurrentPlan && task.station && task.planGroup !== 'planned' && !isPanelGroupHeader(task)), [tasks]);
  const visibleCompleted = useMemo(() => {
    if (!showArchivedWork || !completedDayAvailable || loadedPlanDate !== selectedPlanDate) return [];
    const local = tasks.flatMap(task => productionWorkEvents(task.notes)
      .map(event => ({ ...event, taskId: task.id, station: task.station, detail: task.detail, planDate: selectedPlanDate })));
    return mergeProductionCompletedWork(completedQuery.data ?? [], local)
      .filter(item => {
        const at = new Date(item.completedAt);
        return Number.isFinite(at.getTime()) && getWarsawProductionPlanDate(at) === selectedPlanDate;
      })
      .filter(item => visibleWorkPlanTeamIds.includes(item.team as Team)
        && !keepsProductionCompletedWorkInQueue(item.team as Team)
        && (isPreparationAdmin || grantedTeamIds.includes(item.team as Team)))
      .sort((left, right) => right.completedAt.localeCompare(left.completedAt));
  }, [completedQuery.data, tasks, selectedPlanDate, loadedPlanDate, completedDayAvailable, showArchivedWork, visibleWorkPlanTeamIds, isPreparationAdmin, grantedTeamIds]);
  const completedRows = useMemo(() => visibleCompleted.map((item): ProductionWorkHistoryRow => ({
        id: item.id, station: item.station, detail: item.detail, team: teamLabel(item.team as Team),
        work: [...new Set(kindsForTeam({ kinds: item.kinds as WorkKind[] }, item.team as Team))]
          .map(kind => workKinds.find(option => option.id === kind)?.label ?? kind).join(', '),
        status: 'done', completedAt: item.completedAt, completedBy: item.completedBy,
        restore: item.taskId && item.planDate === selectedPlanDate ? { taskId: item.taskId, eventId: item.id, sourceDate: item.planDate, team: item.team as Team } : undefined
  })), [visibleCompleted, selectedPlanDate]);
  const canRestoreHistoryWork = (row: ProductionWorkHistoryRow) => Boolean(row.restore
    && (isPreparationAdmin || grantedTeamIds.includes(row.restore.team)));
  const restoreHistoryWork = async (row: ProductionWorkHistoryRow) => {
    if (!row.restore || !canRestoreHistoryWork(row) || restoreWorkInFlightRef.current) return;
    if (pendingSaveTotalRef.current > 0 || planImportInFlightRef.current) {
      setSaveError('Poczekaj na zapis bieżących zmian przed przywróceniem zadania.');
      return;
    }
    restoreWorkInFlightRef.current = true;
    setRestoringWorkId(row.id);
    setSaveError(null);
    setSaveState('saving');
    try {
      const restored = await apiRequest<{ planDate: string }>({ action: 'restoreCompletedWork', ...row.restore });
      queryClient.setQueryData<ProductionCompletedWork[]>(completedQueryKey, current => current?.filter(event => event.id !== row.restore?.eventId));
      setWorkPlanStatus('open');
      const query = new URLSearchParams(searchParams.toString());
      query.set('date', restored.planDate);
      if (activeView === 'history') query.set('view', isProductionTaskReferenceTeam(row.restore.team)
        || row.restore.team === 'additional' ? 'work-plan-preparation' : 'work-plan-technology');
      if (selectedPlanDate === restored.planDate) {
        const response = await fetch(`/api/przygotowanie-produkcji?date=${restored.planDate}&sync=1`, { cache: 'no-store' });
        if (response.ok) {
          const data = await response.json() as StoredPlan;
          setTasks(current => {
            const local = new Map(current.map(task => [task.id, task]));
            return withToolroomReturnTasks((data.tasks ?? []).map(task =>
              pendingTaskSavesRef.current.has(task.id) ? local.get(task.id) ?? task : task));
          });
          sessionVersionRef.current = data.syncVersion ?? data.session?.updated_at ?? '';
        } else {
          sessionVersionRef.current = '';
          lastSyncAttemptRef.current = 0;
          refreshCurrentPlanRef.current?.();
        }
      }
      router.replace(`${pathname}?${query}`, { scroll: false });
      setSaveState('saved');
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Nie udało się przywrócić zadania.');
      setSaveState('error');
    } finally {
      restoreWorkInFlightRef.current = false;
      setRestoringWorkId(null);
    }
  };
  const plannedTasks = useMemo(() => tasks.filter((task) => task.isCurrentPlan && task.station && task.planGroup === 'planned'), [tasks]);
  const visibleActiveTasks = useMemo(() => activeTasks.filter(task => matchesProductionPlanStation(task.station, stationSearch)), [activeTasks, stationSearch]);
  const visiblePlannedTasks = useMemo(() => plannedTasks.filter(task => matchesProductionPlanStation(task.station, stationSearch)), [plannedTasks, stationSearch]);
  const visibleHistory = useMemo(() => history
    .filter(entry => !entry.summary && isRecentProductionHistoryDate(entry.plan_date, todayPlanDate))
    .sort((left, right) => right.plan_date.localeCompare(left.plan_date)), [history, todayPlanDate]);
  const reportDays = useMemo(() => {
    if (activeView !== 'report') return [];
    const allDays = [
      ...history
        .filter((entry) => entry.plan_date !== selectedPlanDate)
        .map((entry) => ({ date: entry.plan_date, summary: entry.summary ?? summarizeProductionDay(entry.tasks, entry.plan_date) })),
      { date: selectedPlanDate, summary: summarizeProductionDay(tasks, selectedPlanDate) }
    ];
    if (reportPeriod === 'all') return allDays;
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    from.setDate(from.getDate() - (reportPeriod === 'week' ? 6 : 29));
    return allDays.filter((entry) => new Date(`${entry.date}T12:00:00`) >= from);
  }, [activeView, history, reportPeriod, selectedPlanDate, tasks]);

  const workReport = useMemo(() => {
    const totals = Object.fromEntries(reportKinds.map((kind) => [kind.id, { total: 0, done: 0 }])) as Record<ReportKind, { total: number; done: number }>;
    reportDays.forEach((entry) => {
      Object.entries(entry.summary.kinds).forEach(([kind, counts]) => {
        if (!Object.prototype.hasOwnProperty.call(totals, kind)) return;
        totals[kind as ReportKind].total += counts.total;
        totals[kind as ReportKind].done += counts.done;
      });
    });
    return totals;
  }, [reportDays]);

  const reportChart = useMemo(() => reportDays
    .map((entry) => ({
      dateKey: entry.date,
      date: new Date(`${entry.date}T12:00:00`).toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit' }),
      prace: Object.values(entry.summary.kinds).reduce((total, count) => total + count.done, 0)
    }))
    .sort((left, right) => left.dateKey.localeCompare(right.dateKey)), [reportDays]);

  const workKindSeries = useMemo<WorkKindSeries[]>(() => reportKinds.map((kind) => {
    const data = reportDays
      .map((entry) => ({
        dateKey: entry.date,
        date: new Date(`${entry.date}T12:00:00`).toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit' }),
        value: entry.summary.kinds[kind.id]?.done ?? 0
      }))
      .sort((left, right) => left.dateKey.localeCompare(right.dateKey));
    return { id: kind.id, label: kind.label, total: data.reduce((sum, item) => sum + item.value, 0), data };
  }), [reportDays]);

  const processTasksByEngineer = useMemo(() => {
    const processTasks = productionWorkQueueForTeam(tasks.filter(
      (task) => !isPanelGroupHeader(task) && task.teams.includes('process')
        && !isProductionTeamDone(task, 'process') && !task.kinds.includes('anulowane')
        && (!productionTaskDueDate(task.notes) || productionTaskDueDate(task.notes) <= selectedPlanDate)
    ), 'process');
    return new Map(
      processEngineers.map((engineer) => [
        engineer,
        processTasks.filter((task) => task.notes.processAssignee === engineer)
      ])
    );
  }, [processEngineers, tasks, selectedPlanDate]);

  const removeTaskFromTeam = (task: Task, team: Team) => {
    mutateTask(task.id, {
      removeTeams: [team],
      setNotes: { [team]: null, ...(team === 'process' ? { processAssignee: null } : {}) }
    }, (currentTask) => {
      const notes = { ...currentTask.notes };
      delete notes[team];
      delete notes[productionReopenedNoteKey(team)];
      delete notes[productionReopenedDetailKey(team)];
      if (team === 'process') delete notes.processAssignee;
      const teams = currentTask.teams.filter((item) => item !== team);
      const teamProgress = setProductionTeamCompletion(currentTask.teamProgress, team, false);
      const nextTask = { ...currentTask, teams, notes, teamProgress };
      return { ...nextTask, done: isProductionTaskDone({ ...nextTask, done: false }) };
    });
  };

  const assignProcessEngineer = (task: Task, assignee: string) => {
    mutateTask(task.id, { setNotes: { processAssignee: assignee || null } }, (currentTask) => {
      const notes = { ...currentTask.notes };
      if (assignee) notes.processAssignee = assignee;
      else delete notes.processAssignee;
      return { ...currentTask, notes };
    });
  };

  const beginProcessEngineersEdit = () => {
    setProcessEngineerDrafts(processEngineerRoster.map((engineer, index) => ({
      ...engineer,
      id: `engineer-${index}-${engineer.name}`,
      originalName: engineer.name
    })));
    setProcessEngineersError(null);
    setEditingProcessEngineers(true);
  };

  const saveProcessEngineers = async () => {
    const cleanedDrafts = processEngineerDrafts
      .map((draft) => ({ ...draft, name: draft.name.trim() }))
      .filter((draft) => draft.name);
    const nameKeys = cleanedDrafts.map((draft) => draft.name.toLocaleLowerCase('pl-PL'));
    if (new Set(nameKeys).size !== nameKeys.length) {
      setProcessEngineersError('Każda osoba musi mieć inną nazwę.');
      return;
    }

    const nextRoster = cleanedDrafts.map(({ name, shift, active }) => ({ name, shift, active }));
    const nextNames = nextRoster.filter((engineer) => engineer.active).map((engineer) => engineer.name);
    const renamedByOriginal = new Map(
      cleanedDrafts
        .filter((draft): draft is ProcessEngineerDraft & { originalName: string } => Boolean(draft.originalName))
        .map((draft) => [draft.originalName, draft])
    );
    const currentRosterNames = processEngineerRoster.map((engineer) => engineer.name);
    const unavailableNames = currentRosterNames.filter((name) => {
      const draft = renamedByOriginal.get(name);
      return !draft || !draft.active;
    });
    const unavailableAssignments = tasks.filter((task) => task.notes.processAssignee && unavailableNames.includes(task.notes.processAssignee)).length;
    if (unavailableAssignments > 0 && !window.confirm(`Usuwane lub nieobecne osoby mają ${unavailableAssignments} przypisanych zadań. Przenieść je do Nieprzypisane?`)) return;

    let assignmentsChanged = false;
    const nextTasks = tasks.map((task) => {
      const currentAssignee = task.notes.processAssignee;
      if (!currentAssignee || !currentRosterNames.includes(currentAssignee)) return task;
      const assignedDraft = renamedByOriginal.get(currentAssignee);
      const nextAssignee = assignedDraft?.active ? assignedDraft.name : undefined;
      if (nextAssignee === currentAssignee) return task;
      assignmentsChanged = true;
      const notes = { ...task.notes };
      if (nextAssignee) notes.processAssignee = nextAssignee;
      else delete notes.processAssignee;
      return { ...task, notes };
    });

    setSavingProcessEngineers(true);
    setProcessEngineersError(null);
    setSaveState('saving');
    setSaveError(null);
    try {
      await apiRequest({ action: 'saveProcessEngineers', processEngineers: nextNames, processEngineerRoster: nextRoster });
      if (assignmentsChanged) {
        await apiRequest({ action: 'savePlan', planDate: selectedPlanDate, tasks: nextTasks, fileName, sheetName });
        setTasks(nextTasks);
      }
      setProcessEngineerRoster(nextRoster);
      setProcessEngineerDrafts(cleanedDrafts);
      setEditingProcessEngineers(false);
      setSaveState('saved');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Nie udało się zapisać składu inżynierów.';
      setProcessEngineersError(message);
      setSaveError(message);
      setSaveState('error');
    } finally {
      setSavingProcessEngineers(false);
    }
  };

  const beginRecurringTasksEdit = () => {
    setRecurringTaskDrafts(recurringTasks.map((task) => ({
      ...task,
      weekdays: [...task.weekdays],
      teams: [...task.teams]
    })));
    setRecurringTasksError(null);
    setEditingRecurringTasks(true);
  };

  const addRecurringTaskDraft = () => {
    setRecurringTaskDrafts((current) => [...current, {
      id: `cykl-${Date.now()}-${current.length}`,
      title: '',
      weekdays: [],
      teams: [],
      active: true
    }]);
  };

  const saveRecurringTasks = async () => {
    const validationError = validateRecurringTasks(recurringTaskDrafts);
    if (validationError) {
      setRecurringTasksError(validationError);
      return;
    }

    recurringTasksSaveVersionRef.current += 1;
    recurringTasksSavingRef.current += 1;
    setSavingRecurringTasks(true);
    setRecurringTasksError(null);
    setSaveState('saving');
    setSaveError(null);
    try {
      const result = await apiRequest<{ recurringTasks: RecurringTaskDefinition[] }>({
        action: 'saveRecurringTasks',
        planDate: selectedPlanDate,
        recurringTasks: recurringTaskDrafts
      });
      const saved = normalizeRecurringTasks(result.recurringTasks);
      setRecurringTasks(saved);
      setRecurringTaskDrafts(saved.map((task) => ({ ...task, weekdays: [...task.weekdays], teams: [...task.teams] })));
      setEditingRecurringTasks(false);
      sessionVersionRef.current = '';
      lastSyncAttemptRef.current = 0;
      refreshCurrentPlanRef.current?.();
      setSaveState('saved');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Nie udało się zapisać zadań cyklicznych.';
      setRecurringTasksError(message);
      setSaveError(message);
      setSaveState('error');
    } finally {
      recurringTasksSaveVersionRef.current += 1;
      recurringTasksSavingRef.current -= 1;
      setSavingRecurringTasks(false);
    }
  };

  const saveTeamComment = async (team: Team, comment: TeamComment): Promise<TeamComment> => {
    teamCommentsSaveVersionRef.current += 1;
    teamCommentsSavingRef.current += 1;
    try {
      const result = await apiRequest<{ team: Team; comment: TeamComment }>({ action: 'saveTeamComment', team, comment });
      setTeamComments((current) => ({ ...current, [team]: result.comment }));
      return result.comment;
    } finally {
      teamCommentsSaveVersionRef.current += 1;
      teamCommentsSavingRef.current -= 1;
    }
  };

  const taskComment = (task: Task, team: Team) => teamCommentForTask(teamComments, team, task.station);
  const taskMetrics = (task: Task, team: Team) => productionMetricsForTask(teamComments, team, task);

  const clearTaskWork = (task: Task) => {
    mutateTask(task.id, { clearWork: true }, (currentTask) => ({
      ...currentTask,
      kinds: [],
      teams: [],
      notes: toolroomLinkNotes(currentTask),
      teamProgress: {},
      done: false
    }));
  };

  const clearAllAssignments = () => {
    if (!isPreparationAdmin) return;
    if (!window.confirm('Usunąć wszystkie przypisania, uwagi i statusy wykonania z bieżącego planu?')) return;
    const nextTasks = tasks.map((task) => ({
      ...task,
      kinds: [],
      teams: [],
      notes: {
        ...toolroomLinkNotes(task),
        ...(normalizeProductionHallAssignment(task.notes[PRODUCTION_HALL_NOTE]) ? { [PRODUCTION_HALL_NOTE]: task.notes[PRODUCTION_HALL_NOTE] } : {})
      },
      teamProgress: {},
      done: false
    }));
    setTasks(nextTasks);
    void savePlan(nextTasks, fileName, sheetName);
  };

  const deleteHistoryDay = async (planDate: string) => {
    const displayDate = new Date(`${planDate}T12:00:00`).toLocaleDateString('pl-PL');
    if (!window.confirm(`Usunąć cały dzień ${displayDate} z historii planów i raportów?`)) return;
    setSaveState('saving');
    setSaveError(null);
    try {
      await apiRequest({ action: 'deleteHistoryDay', planDate });
      setHistory((current) => current.filter((entry) => entry.plan_date !== planDate));
      setSaveState('saved');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Nie udało się usunąć dnia z historii.';
      setSaveError(message);
      setSaveState('error');
    }
  };

  const changingPlanDateDisabled =
    loadingSavedPlan || importing || readingWorkbook || saveState === 'saving' || savingProcessEngineers || savingRecurringTasks;
  const selectPlanDate = (nextDate: string) => {
    if (!isProductionPlanDate(nextDate) || nextDate === selectedPlanDate || changingPlanDateDisabled) return;
    if (saveState === 'error' && !window.confirm('Bieżące zmiany nie zostały zapisane. Przejść do innego dnia?')) return;
    const query = new URLSearchParams(searchParams.toString());
    query.set('date', nextDate);
    router.replace(`${pathname}?${query.toString()}`, { scroll: false });
  };

  const toggleTeamDone = (task: Task, team: Team) => {
    if (!isPreparationAdmin && !grantedTeamIds.includes(team)) return;
    const currentlyDone = isProductionTeamDone(task, team);
    if (!currentlyDone && !canProductionTeamStart(task, team)) return;
    const done = !currentlyDone;
    mutateTask(task.id, { setTeamDone: { team, done } }, (currentTask) => {
      const teamProgress = setProductionTeamCompletion(
        productionTeamProgressForTask(currentTask),
        team,
        done,
        { completedAt: done ? new Date().toISOString() : '', completedBy: '' }
      );
      const notes = { ...currentTask.notes };
      if (done) {
        delete notes[productionReopenedNoteKey(team)];
        delete notes[productionReopenedDetailKey(team)];
      }
      const nextTask = { ...currentTask, notes, teamProgress };
      const normalizedProgress = productionTeamProgressForTask({ ...nextTask, done: false });
      const normalizedTask = { ...nextTask, teamProgress: normalizedProgress };
      return { ...normalizedTask, done: isProductionTaskDone({ ...normalizedTask, done: false }) };
    });
  };

  const toggleDistributionStage = (task: Task, stage: ProductionDistributionStage) => {
    if ((!isPreparationAdmin && !grantedTeamIds.includes('distribution')) || !task.teams.includes('distribution')) return;
    const done = !isProductionDistributionStageDone(task, stage);
    if (done && !canProductionTeamStart(task, 'distribution')) return;
    mutateTask(task.id, { setDistributionStageDone: { stage, done } }, (currentTask) => {
      const teamProgress = setProductionDistributionStageCompletion(
        productionTeamProgressForTask(currentTask),
        stage,
        done,
        { completedAt: done ? new Date().toISOString() : '', completedBy: currentUser?.name ?? '' }
      );
      const notes = { ...currentTask.notes };
      if (done && teamProgress.distribution) {
        delete notes[productionReopenedNoteKey('distribution')];
        delete notes[productionReopenedDetailKey('distribution')];
      }
      const nextTask = { ...currentTask, notes, teamProgress };
      const normalizedProgress = productionTeamProgressForTask({ ...nextTask, done: false });
      const normalizedTask = { ...nextTask, teamProgress: normalizedProgress };
      return { ...normalizedTask, done: isProductionTaskDone({ ...normalizedTask, done: false }) };
    });
  };

  const copyQueueTask = async (task: Task, team: Team) => {
    const kindLabels = [...new Set(kindsForTeam(task, team))]
      .map((id) => workKinds.find((item) => item.id === id)?.label)
      .filter(Boolean)
      .join(', ');
    const lines = [
      `- ${task.station} ${task.detail}`,
      taskMetrics(task, team),
      [kindLabels, task.notes[team]].filter(Boolean).join(': '),
      taskComment(task, team)
    ].filter(Boolean);
    await navigator.clipboard.writeText(lines.join('\n'));
    const copyId = `${team}-${task.id}`;
    setCopiedQueueTask(copyId);
    window.setTimeout(() => setCopiedQueueTask((current) => current === copyId ? null : current), 1800);
  };

  const copyTeamQueue = async (team: Team, queue: Task[]) => {
    if (!queue.length) return;
    const rows = queue.map((task) => {
      const kindLabels = [...new Set(kindsForTeam(task, team))]
        .map((id) => workKinds.find((item) => item.id === id)?.label)
        .filter(Boolean)
        .join(', ');
      return [
        `- ${task.station} ${task.detail}`,
        taskMetrics(task, team),
        [kindLabels, task.notes[team]].filter(Boolean).join(': '),
        taskComment(task, team)
      ].filter(Boolean).map((value) => String(value).replace(/\s+/g, ' ').trim()).join(' | ');
    });
    await navigator.clipboard.writeText(rows.join('\r\n'));
    const copyId = `column-${team}`;
    setCopiedQueueTask(copyId);
    window.setTimeout(() => setCopiedQueueTask((current) => current === copyId ? null : current), 1800);
  };

  const copyProcessEngineerQueue = async (engineer: string, queue: Task[]) => {
    if (!queue.length) return;
    const rows = queue.map((task) => {
      const kindLabels = [...new Set(kindsForTeam(task, 'process'))]
        .map((id) => workKinds.find((item) => item.id === id)?.label)
        .filter(Boolean)
        .join(', ');
      return [
        `- ${task.station} ${task.detail}`,
        taskMetrics(task, 'process'),
        [kindLabels, task.notes.process].filter(Boolean).join(': '),
        taskComment(task, 'process')
      ]
        .filter(Boolean)
        .map((value) => String(value).replace(/\s+/g, ' ').trim())
        .join(' | ');
    });
    await navigator.clipboard.writeText(rows.join('\r\n'));
    const copyId = `engineer-column-${engineer}`;
    setCopiedQueueTask(copyId);
    window.setTimeout(() => setCopiedQueueTask((current) => current === copyId ? null : current), 1800);
  };

  if (!preparationAccess) {
    return <div className="production-preparation w-full max-w-none" role={accessLoadError ? 'alert' : 'status'}>
      <Card className="p-6 text-sm text-dim">
        {loadingSavedPlan ? 'Wczytywanie planu i uprawnień…' : accessLoadError ?? 'Nie udało się ustalić zakresu dostępu.'}
      </Card>
    </div>;
  }
  if ((activeView === 'work-plan' || activeView === 'plan' || activeView === 'material') && loadedPlanDate !== selectedPlanDate) {
    return <Card className="p-6 text-sm text-dim"><p role="status">Wczytywanie planu dla wybranego dnia…</p></Card>;
  }

  return (
    <div className="production-preparation w-full max-w-none space-y-4">
      <style jsx>{`
        .production-preparation article input[type='checkbox'] {
          accent-color: #ff7a00;
        }

        .production-queues > div > div:last-child {
          padding: 0.25rem;
        }

        .production-queues > div {
          padding: 0 !important;
        }

        .production-queues > div > div:last-child > div > button {
          padding: 0.75rem;
        }

        .production-queues > div > div:last-child > div {
          position: relative;
          border-color: rgba(255, 255, 255, 0.12);
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.025);
        }

        .production-queues .outlined-task-list > div {
          border: 4px solid rgba(255, 122, 0, 0.78);
          box-shadow: 0 5px 16px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.04);
        }

        .production-queues .outlined-task-list > div + div {
          margin-top: 1rem !important;
        }

        .production-queues > div > .distribution-task-list > div > button:first-child {
          background: rgba(255, 255, 255, 0.025);
          border-bottom: 1px solid rgba(255, 122, 0, 0.3);
        }

        .production-queues .distribution-task-list > div > button:first-child:hover {
          background: rgba(255, 122, 0, 0.075);
        }

        .production-queues .space-y-2 > div {
          position: relative;
        }

        .production-preparation article[data-cancelled='true'],
        .production-queues [data-cancelled='true'],
        .production-queues > div > div:last-child > div[data-cancelled='true'],
        .process-engineer-columns button[data-cancelled='true'] {
          background-color: #343840;
          border-color: #717985;
          opacity: 1;
        }

        .production-preparation .cancelled-task-label {
          margin: 0 0 0.5rem;
          color: #ff8585;
          font-size: 0.9375rem;
          font-weight: 800;
          line-height: 1.25;
          letter-spacing: 0.06em;
        }

        .production-queues .production-queue-task .cancelled-task-label {
          color: var(--t-muted);
          font-size: 0.8125rem;
          letter-spacing: 0;
        }

        .production-queues .production-queue-task[data-cancelled='true'] .production-task-title {
          color: var(--t-title);
        }

        .production-queues [data-cancelled='true'] > button:first-child:hover,
        .production-queues > div > div:last-child > div[data-cancelled='true'] > button:first-child:hover {
          background-color: #3b3f47;
          border-radius: inherit;
        }

        .process-engineer-columns button[data-cancelled='true'] {
          margin-block: 0.25rem;
          border: 1px solid #717985;
          border-radius: 0.5rem;
          padding: 0.625rem;
        }

        .process-engineer-columns {
          grid-template-columns: minmax(0, 1fr);
        }

        @media (min-width: 640px) {
          .process-engineer-columns {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
        }

        @media (min-width: 1024px) {
          .process-engineer-columns {
            grid-template-columns: repeat(var(--process-engineer-count), minmax(0, 1fr));
          }
        }

        @media (max-width: 767px) {
          .production-preparation article {
            padding: 0.75rem;
          }

          .production-preparation article > div:first-child {
            display: block;
          }

          .production-preparation article section {
            border: 0;
            border-radius: 0;
            background: transparent;
            padding: 0.8rem 0;
          }

          .production-preparation article section + section {
            border-top: 1px solid var(--border);
          }

          .production-preparation article section:nth-child(2) > div {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }

          .production-preparation article section:nth-child(3) > div {
            grid-template-columns: minmax(0, 1fr);
          }

          .production-preparation article section:nth-child(2) label,
          .production-preparation article section:nth-child(3) label {
            border-left: 0;
            border-right: 0;
            border-top: 0;
            border-radius: 0;
            padding-left: 0.15rem;
            padding-right: 0.15rem;
          }

          .production-queues {
            width: 100%;
          }

          .production-queues > div {
            min-width: 0;
            width: 100%;
          }

          .production-queues > div > div:last-child {
            padding: 0.25rem;
          }

          .production-queues > div > div:last-child > div > button {
            padding: 0.625rem;
          }

          .production-queues > div > div:last-child > div > button:first-child,
          .production-queues .space-y-2 > div > button:first-child {
            padding: 0.75rem !important;
          }

          .production-queues select {
            min-height: 2.75rem;
            font-size: 1rem;
          }

          .process-engineer-columns .process-team-actions {
            padding: 0.6rem;
          }

          .process-engineer-columns .process-team-actions > button {
            width: 100%;
          }
        }
      `}</style>
      <style jsx global>{`
        .production-preparation {
          --production-task-note: #b45aff;
          --production-completed-bg: #1b4934;
          --production-completed-border: #64b783;
          --production-completed-glow: rgba(100, 183, 131, 0.12);
        }

        html.light .production-preparation {
          --production-task-note: #7e22ce;
        }

        .production-preparation [data-team-done='true'],
        .production-preparation [data-cancelled='true'] {
          --production-task-note: #bd66ff;
        }

        .production-preparation .production-task-note {
          color: var(--production-task-note);
        }

        .production-preparation [data-source-highlighted='true']:not([data-cancelled='true']) {
          border-color: color-mix(in srgb, var(--warning-signal-fill) 50%, var(--border)) !important;
          background: color-mix(in srgb, var(--warning-signal-fill) 10%, var(--surface-2)) !important;
          box-shadow: inset 3px 0 0 color-mix(in srgb, var(--warning-signal-fill) 75%, transparent), inset 0 0 22px rgba(245, 197, 66, 0.08) !important;
        }

        .production-preparation [data-team-done='true'] .production-task-note,
        .production-preparation [data-cancelled='true'] .production-task-note {
          text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);
        }

        .production-queues > div {
          container-name: production-queue;
          container-type: inline-size;
        }

        .production-queues .production-queue-task {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          align-items: start;
        }

        .production-history-queues > div { padding: 0 !important; }
        .production-history-queues .outlined-task-list > div {
          border: 4px solid rgba(255, 122, 0, 0.78);
          box-shadow: 0 5px 16px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.04);
        }

        .production-queues .production-queue-task > * {
          grid-column: 1 / -1;
          min-width: 0;
        }

        .production-queues .production-queue-task > button:first-child {
          padding: 0.75rem !important;
          overflow-wrap: anywhere;
        }

        .production-queues .production-task-actions {
          position: static !important;
          display: flex;
          flex-wrap: wrap;
          width: 100%;
          align-items: stretch;
          gap: 0.5rem !important;
          border-top: 1px solid var(--border) !important;
          background: rgba(255, 255, 255, 0.018);
          padding: 0.6rem !important;
        }

        .production-queues .production-task-actions button {
          width: auto !important;
          min-width: max-content !important;
          height: 2.75rem !important;
          flex: 1 1 0%;
          border-radius: 0.65rem;
        }

        .production-queues .production-task-actions svg {
          width: 1.1rem !important;
          height: 1.1rem !important;
          flex-shrink: 0;
        }

        @media (min-width: 768px) {
          @container production-queue (min-width: 23rem) {
            .production-queues .production-queue-task {
              grid-template-columns: minmax(0, 1fr) auto;
            }

            .production-queues .production-queue-task > button:first-child {
              grid-column: 1;
              grid-row: 1;
            }

            .production-queues .production-queue-task > .production-task-actions {
              grid-column: 2;
              grid-row: 1;
              width: auto;
              align-self: start;
              align-items: center;
              flex-wrap: nowrap;
              gap: 0.25rem !important;
              border: 0 !important;
              background: transparent;
              padding: 0.5rem 0.5rem 0 0 !important;
            }

            .production-queues .production-task-actions button {
              width: 2rem !important;
              min-width: 2rem !important;
              height: 2rem !important;
              flex: 0 0 auto;
              border-radius: 0.25rem;
            }

            .production-queues .production-task-actions .production-team-completion-action {
              width: auto !important;
              padding-inline: 0.625rem !important;
            }

            .production-queues .production-task-actions svg {
              width: 1rem !important;
              height: 1rem !important;
            }
          }
        }

        .production-queues .space-y-2 > div:has(.process-status-blocked),
        .process-engineer-columns .divide-y > div:has(.process-status-blocked) {
          border-color: rgba(239, 68, 68, 0.82) !important;
          background: rgba(127, 29, 29, 0.24) !important;
          box-shadow: inset 3px 0 0 rgba(248, 113, 113, 0.9), 0 0 18px rgba(239, 68, 68, 0.16) !important;
        }

        .production-queues .space-y-2 > div:has(.process-status-ready),
        .process-engineer-columns .divide-y > div:has(.process-status-ready) {
          border-color: rgba(251, 191, 36, 0.88) !important;
          background: rgba(245, 158, 11, 0.12) !important;
          box-shadow: inset 3px 0 0 rgba(251, 191, 36, 0.95), 0 0 18px rgba(245, 158, 11, 0.18) !important;
        }

        .production-queues .space-y-2 > div[data-team-done='true'],
        .process-engineer-columns .divide-y > div[data-team-done='true'] {
          border: 3px solid var(--production-completed-border) !important;
          background: var(--production-completed-bg) !important;
          box-shadow: 0 0 10px var(--production-completed-glow) !important;
        }

        .production-queues .outlined-task-list > div[data-team-done='true'] {
          border-width: 4px !important;
        }

        .production-preparation .production-queues .space-y-2 > div[data-team-done='true'] > *,
        .production-preparation .process-engineer-columns .divide-y > div[data-team-done='true'] > *,
        .production-preparation .production-queues .space-y-2 > div[data-team-done='true'] > section > button {
          background: transparent !important;
        }
      `}</style>
      <Tabs value={activeView} className="space-y-4">
        {(activeView === 'plan' || activeView === 'work-plan' || activeView === 'material') && (
          <Card className="overflow-hidden border-[rgba(255,122,0,0.35)] p-0">
            <div className="flex flex-col gap-4 bg-[linear-gradient(110deg,rgba(255,122,0,0.13),rgba(47,181,240,0.06),transparent)] px-4 py-4 sm:flex-row sm:items-end sm:justify-between sm:px-5">
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[rgba(255,122,0,0.45)] bg-[rgba(255,122,0,0.10)]">
                  <CalendarDays className="h-5 w-5 text-[var(--brand)]" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-dim">Dzień roboczy planu</p>
                  <p className="mt-1 text-lg font-semibold capitalize text-title">{selectedPlanDateLabel}</p>
                  <p className="mt-1 text-xs text-dim">
                    {loadingSavedPlan
                      ? 'Wczytywanie rozpiski...'
                      : fileName
                        ? isPreparationAdmin
                          ? 'Wyświetlasz i edytujesz zapis tego dnia.'
                          : 'Wyświetlasz zapis tego dnia.'
                        : isPreparationAdmin
                          ? 'Brak zapisanej rozpiski — możesz ją utworzyć lub wczytać z Excela.'
                          : 'Brak zapisanej rozpiski dla tego dnia.'}
                  </p>
                </div>
              </div>
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-end">
                <label className="min-w-0 text-xs font-semibold text-dim sm:min-w-56">
                  Wybierz dzień
                  <Input
                    aria-label="Wybierz dzień planu zmian"
                    className="mt-1 min-h-11 [color-scheme:dark]"
                    disabled={changingPlanDateDisabled}
                    onChange={(event) => selectPlanDate(event.target.value)}
                    type="date"
                    value={selectedPlanDate}
                  />
                </label>
                <div className="flex flex-wrap gap-1" role="group" aria-label="Dzień roboczy">
                  {(['Wczoraj', 'Dzisiaj', 'Jutro'] as const).map((label, index) => {
                    const date = shiftProductionPlanDate(todayPlanDate, index - 1);
                    return <Button key={label} type="button" className="min-h-11 px-3" aria-pressed={selectedPlanDate === date}
                      disabled={changingPlanDateDisabled} variant={selectedPlanDate === date ? 'primaryEmber' : 'outline'}
                      onClick={() => selectPlanDate(date)}>{label}</Button>;
                  })}
                </div>
              </div>
            </div>
          </Card>
        )}
        {isPreparationAdmin && (activeView === 'plan' || activeView === 'material') && <div className="w-full space-y-3">
          <input ref={fileInputRef} className="hidden" accept=".xlsx,.xls" disabled={importing || readingWorkbook || loadingSavedPlan} onChange={(event) => {
            const file = event.target.files?.[0] ?? null;
            event.target.value = '';
            void preparePlanImport(file);
          }} type="file" />
          <Button className="w-full" disabled={importing || readingWorkbook || loadingSavedPlan} onClick={() => fileInputRef.current?.click()} type="button" variant="primaryEmber">
            <Upload className="mr-2 h-4 w-4" />{loadingSavedPlan ? 'Wczytywanie zapisanych danych...' : readingWorkbook ? 'Odczytywanie zakładek...' : 'Wybierz plik Excel'}
          </Button>
          {workbookSource && <div className="space-y-3 border-b border-border pb-4">
            <p className="break-all text-sm font-semibold text-title">{workbookSource.fileName}</p>
            <div className="grid grid-cols-[minmax(0,1fr)_48px] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto_48px]">
              <div className="col-span-2 min-w-0 space-y-1 sm:col-span-1">
                <label className="text-xs font-semibold text-dim" htmlFor="production-plan-import-sheet">Arkusz do wczytania</label>
                <SelectField id="production-plan-import-sheet" className="min-w-0 rounded-lg [&>span:first-child]:truncate" disabled={importing || readingWorkbook} onChange={(event) => {
                  setSelectedSheetName(event.target.value);
                  setImportError(null);
                }} value={selectedSheetName}>
                  <option value="" disabled>Wybierz zakładkę</option>
                  {workbookSource.sheetNames.map((name) => <option key={name} value={name}>{name}</option>)}
                </SelectField>
              </div>
              <Button className="min-h-12 whitespace-normal" disabled={!selectedSheetName || importing || readingWorkbook || loadingSavedPlan || saveState === 'saving'} onClick={() => void importSelectedSheet()} type="button" variant="primaryEmber">
                <Upload className="mr-2 h-4 w-4 shrink-0" />{importing ? 'Wczytywanie arkusza...' : `Wczytaj plan na ${selectedPlanDate.split('-').reverse().join('.')}`}
              </Button>
              <Button aria-label="Anuluj wybór pliku" className="h-12 w-12 p-0" disabled={importing} onClick={cancelPlanImport} title="Anuluj wybór pliku" type="button" variant="outline"><X className="h-4 w-4" /></Button>
            </div>
          </div>}
          {fileName && <p className="break-words text-xs text-dim">Wczytany plan: <span className="font-semibold text-title">{fileName}</span>{sheetName && <> · Arkusz: <span className="font-semibold text-title">{sheetName}</span></>}</p>}
          {importError && <p className="text-sm font-semibold text-red-300" role="alert">{importError}</p>}
        </div>}
        {saveState === 'error' && <div className="rounded-lg border border-red-500/60 bg-red-500/10 px-3 py-2 text-sm font-semibold text-red-300">Plan nie został zapisany. {saveError ?? 'Spróbuj ponownie.'}</div>}

        {activeView === 'plan' && <div className="space-y-2 border-b border-border pb-4">
          <label className="text-xs font-semibold text-dim" htmlFor="production-plan-station-search">Wyszukaj maszynę</label>
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-dim" />
            <Input id="production-plan-station-search" className="min-h-11 w-full pl-10 pr-12" type="search" autoComplete="off" placeholder="Np. WTR 34" value={stationSearch} onChange={event => setStationSearch(event.target.value)} />
            {stationSearch && <Button aria-label="Wyczyść wyszukiwanie maszyn" title="Wyczyść wyszukiwanie maszyn" className="absolute right-0 top-0 h-11 w-11 p-0" type="button" variant="ghost" onClick={() => setStationSearch('')}><X className="h-4 w-4" /></Button>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-dim">
            <span role="status">Pozycje: {visibleActiveTasks.length + visiblePlannedTasks.length} z {activeTasks.length + plannedTasks.length}</span>
            {!isPreparationAdmin && <span>{canAssignToolroomWork ? 'Mechanik' : 'Tylko podgląd'}</span>}
          </div>
        </div>}

        <TabsContent value={activeView === 'work-plan' ? 'work-plan' : 'plan'} className="space-y-4" inert={importing || loadingSavedPlan || undefined}>
          {activeView === 'plan' && stationSearch.trim() && !visibleActiveTasks.length && !visiblePlannedTasks.length && !loadingSavedPlan && <p className="py-6 text-sm text-dim">Brak pozycji dla podanej maszyny.</p>}
          {(activeView === 'work-plan' || activeTasks.length > 0 || plannedTasks.length > 0) && <>
            {activeView === 'plan' && visibleActiveTasks.length > 0 && <Card className="border-0 bg-transparent p-0 shadow-none">
              <div className="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between"><p className="font-semibold text-title">Pozycje do omówienia</p>{isPreparationAdmin && <Button className="min-h-10 px-3 py-2 text-xs" onClick={clearAllAssignments} type="button" variant="ghost"><Trash2 className="mr-1.5 h-4 w-4" />Kasuj przypisania</Button>}</div>
              <div className="space-y-3 p-0">
                {visibleActiveTasks.map((task, index) => {
                  const startsGroup = index === 0 || visibleActiveTasks[index - 1].planGroup !== task.planGroup;
                  const workItems = planTaskWorkItems(task);
                  const assignedTeams = new Set(workItems.flatMap(item => item.teams.filter(team => !isProductionTeamDone(item, team))));
                  return <div className="space-y-3" key={task.id}>
                  {startsGroup && task.planGroup !== 'standard' && <h3 className={cn(
                    'rounded-lg border px-3 py-2 text-sm font-bold uppercase',
                    task.planGroup === 'emergency'
                      ? 'border-[rgba(239,68,68,0.65)] bg-[rgba(239,68,68,0.12)] text-red-300'
                      : 'border-[rgba(47,181,240,0.4)] bg-[rgba(47,181,240,0.08)] text-title'
                  )}>{planGroupLabel[task.planGroup]}</h3>}
                <article data-source-highlighted={task.highlighted || undefined} data-cancelled={task.kinds.includes('anulowane') || undefined} className={cn('rounded-lg border border-border bg-surface2 p-4', productionTaskDoneOnDate(task, selectedPlanDate) && !task.kinds.includes('anulowane') && 'border-[rgba(34,197,94,0.65)] bg-[rgba(34,197,94,0.07)]')}>
                  <fieldset className="min-w-0">
                  <div className="grid gap-3 xl:grid-cols-[minmax(280px,1fr)_minmax(420px,1.3fr)_minmax(420px,1.3fr)]">
                    <section className="space-y-2 rounded-lg border border-[rgba(255,122,0,0.35)] bg-[rgba(255,122,0,0.045)] p-3">
                      {task.kinds.includes('anulowane') && <p className="cancelled-task-label">ANULOWANE</p>}
                      <p className="text-[10px] font-bold uppercase tracking-wide text-[var(--brand)]">Indeks</p>
                      <div className="flex min-h-11 w-full items-center justify-center rounded-lg border border-[rgba(255,122,0,0.55)] bg-bg px-3 text-center text-base font-bold text-[var(--brand)]">{task.station}</div>
                      <MachineConfirmation state={machineForms[task.station]} detail={task.detail} />
                      <div><textarea className="min-h-14 w-full resize-y rounded-lg border border-border bg-bg px-3 py-2 text-sm font-semibold text-[var(--brand)] outline-none focus:border-[rgba(255,122,0,0.65)]" readOnly={!isPreparationAdmin} value={task.detail} onChange={(event) => updateTask(task.id, { detail: event.target.value })} /><p className="mt-1 text-xs text-dim">Ilość: <strong className="text-title">{task.quantity || '---'}</strong> &nbsp; Norma: <strong className="text-title">{task.norm || '---'}</strong></p></div>
                    </section>
                    <section className="technical-texture-panel rounded-lg border border-border p-3" style={{ backgroundImage: 'linear-gradient(var(--technical-overlay), var(--technical-overlay)), url(/przygotowanie-produkcji-techniczne-tlo.png)', backgroundPosition: 'center', backgroundSize: 'cover' }}>
                      <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-[var(--brand)]">Praca</p>
                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">{editableWorkKinds(task).map((kind) => <label className={cn('flex min-h-10 items-center justify-start gap-2 rounded-lg border border-border px-3 text-left text-[11px] font-semibold text-dim transition-colors hover:border-[rgba(255,122,0,0.5)]', isWorkKindSelected(task, kind.id) && 'border-[rgba(255,122,0,0.85)] text-title')} key={kind.id} style={taskChoiceBackground(isWorkKindSelected(task, kind.id))}><input disabled={!canEditWorkKind(task, kind.id)} checked={isWorkKindSelected(task, kind.id)} onChange={() => toggleKind(task, kind.id)} type="checkbox" />{kind.label}</label>)}</div>
                    </section>
                    <section className="technical-texture-panel rounded-lg border border-border p-3" style={{ backgroundImage: 'linear-gradient(var(--technical-overlay), var(--technical-overlay)), url(/przygotowanie-produkcji-techniczne-tlo.png)', backgroundPosition: 'right center', backgroundSize: 'cover' }}>
                      <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-[var(--brand)]">Osoby</p>
                      <div className="grid grid-cols-2 gap-1.5">{teamOptions.map((team) => <label className={cn('flex min-h-10 w-full items-center gap-2 rounded-lg border border-border px-3 text-xs font-semibold text-dim transition-colors hover:border-[rgba(255,122,0,0.5)]', assignedTeams.has(team.id) && 'border-[rgba(255,122,0,0.85)] text-title')} key={team.id} style={taskChoiceBackground(assignedTeams.has(team.id))}><input disabled={!isPreparationAdmin} checked={assignedTeams.has(team.id)} onChange={() => togglePlanTeam(task, team.id)} type="checkbox" />{team.label}</label>)}</div>
                    </section>
                  </div>
                  {assignedTeams.size > 0 && <div className="mt-3 grid gap-2 border-t border-border pt-3 md:grid-cols-2 xl:grid-cols-3">{workItems.flatMap(workItem => teamOptions.filter(team => workItem.teams.includes(team.id)).map(team => <label className="text-xs text-dim" key={`${workItem.id}-${team.id}`}>{team.id === 'additional' ? 'Informacja dodatkowa' : `Uwagi dla: ${team.label}`}{isToolroomReturnTask(workItem) && ` · ${TOOLROOM_RETURN_LABEL}`}<Input readOnly={!isPreparationAdmin} className="mt-1" value={workItem.notes[team.id] ?? ''} onChange={event => updateTaskNote(workItem.id, team.id, event.target.value)} placeholder="Dodaj ustalenie" /></label>))}</div>}
                  </fieldset>
                </article>
                  </div>;
                })}
              </div>
            </Card>}
            {activeView === 'plan' && visiblePlannedTasks.length > 0 && <Card className="overflow-hidden border-[rgba(183,122,255,0.45)] bg-[rgba(183,122,255,0.055)] p-0">
              <div className="flex items-center justify-between gap-3 border-b border-[rgba(183,122,255,0.3)] px-4 py-3">
                <h3 className="font-semibold text-[#debaff]">{planGroupLabel.planned}</h3>
                <span className="text-sm font-bold tabular-nums text-title">{visiblePlannedTasks.length}</span>
              </div>
              <div className="divide-y divide-[rgba(183,122,255,0.22)]">{visiblePlannedTasks.map((task) => {
                const expanded = expandedPlannedTasks.includes(task.id);
                const workItems = planTaskWorkItems(task);
                const assignedTeams = new Set(workItems.flatMap(item => item.teams.filter(team => !isProductionTeamDone(item, team))));
                const assigned = workItems.some(assignedForTheDay);
                return <div data-source-highlighted={task.highlighted || undefined} data-cancelled={task.kinds.includes('anulowane') || undefined} className={cn(expanded && 'bg-[rgba(183,122,255,0.055)]')} key={task.id}>
                  <button
                    aria-expanded={expanded}
                    className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3 text-left transition-colors hover:bg-[rgba(183,122,255,0.09)] lg:grid-cols-[92px_110px_minmax(0,1fr)_auto_20px]"
                    onClick={() => togglePlannedTask(task.id)}
                    type="button"
                  >
                    <span className="text-sm font-semibold tabular-nums text-[#debaff]">{task.material || 'Termin —'}</span>
                    <span className="text-sm font-bold text-[var(--brand)]">{task.station}</span>
                    <span className="col-span-full min-w-0 text-sm font-semibold text-title [overflow-wrap:anywhere] lg:col-span-1">{task.detail}</span>
                    <span className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-dim lg:col-span-1 lg:max-w-72 lg:justify-end">
                      <span>Ilość: <strong className="text-title">{task.quantity || '—'}</strong></span>
                      {task.norm && <span>Norma: <strong className="text-title">{task.norm}</strong></span>}
                      {assigned && <span className="rounded border border-[rgba(183,122,255,0.55)] bg-[rgba(183,122,255,0.13)] px-2 py-1 font-semibold text-[#debaff]">Przypisano</span>}
                    </span>
                    <ChevronDown className={cn('col-start-3 row-start-1 h-5 w-5 justify-self-end text-[#debaff] transition-transform lg:col-start-5', expanded && 'rotate-180')} />
                  </button>
                  {expanded && <fieldset className="min-w-0 border-t border-[rgba(183,122,255,0.22)] p-3 sm:p-4">
                    <div className="grid gap-3 xl:grid-cols-2">
                      <section className="technical-texture-panel rounded-lg border border-border p-3" style={{ backgroundImage: 'linear-gradient(var(--technical-overlay), var(--technical-overlay)), url(/przygotowanie-produkcji-techniczne-tlo.png)', backgroundPosition: 'center', backgroundSize: 'cover' }}>
                        <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-[#debaff]">Praca</p>
                        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">{editableWorkKinds(task).map((kind) => <label className={cn('flex min-h-10 items-center justify-start gap-2 rounded-lg border border-border px-3 text-left text-[11px] font-semibold text-dim transition-colors hover:border-[rgba(255,122,0,0.5)]', isWorkKindSelected(task, kind.id) && 'border-[rgba(255,122,0,0.85)] text-title')} key={kind.id} style={taskChoiceBackground(isWorkKindSelected(task, kind.id))}><input disabled={!canEditWorkKind(task, kind.id)} checked={isWorkKindSelected(task, kind.id)} onChange={() => toggleKind(task, kind.id)} type="checkbox" />{kind.label}</label>)}</div>
                      </section>
                      <section className="technical-texture-panel rounded-lg border border-border p-3" style={{ backgroundImage: 'linear-gradient(var(--technical-overlay), var(--technical-overlay)), url(/przygotowanie-produkcji-techniczne-tlo.png)', backgroundPosition: 'right center', backgroundSize: 'cover' }}>
                        <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-[#debaff]">Osoby</p>
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">{teamOptions.map((team) => <label className={cn('flex min-h-10 w-full items-center gap-2 rounded-lg border border-border px-3 text-xs font-semibold text-dim transition-colors hover:border-[rgba(255,122,0,0.5)]', assignedTeams.has(team.id) && 'border-[rgba(255,122,0,0.85)] text-title')} key={team.id} style={taskChoiceBackground(assignedTeams.has(team.id))}><input disabled={!isPreparationAdmin} checked={assignedTeams.has(team.id)} onChange={() => togglePlanTeam(task, team.id)} type="checkbox" />{team.label}</label>)}</div>
                      </section>
                    </div>
                    {assignedTeams.size > 0 && <div className="mt-3 grid gap-2 border-t border-[rgba(183,122,255,0.22)] pt-3 md:grid-cols-2 xl:grid-cols-3">{workItems.flatMap(workItem => teamOptions.filter(team => workItem.teams.includes(team.id)).map(team => <label className="text-xs text-dim" key={`${workItem.id}-${team.id}`}>{team.id === 'additional' ? 'Informacja dodatkowa' : `Uwagi dla: ${team.label}`}{isToolroomReturnTask(workItem) && ` · ${TOOLROOM_RETURN_LABEL}`}<Input readOnly={!isPreparationAdmin} className="mt-1" value={workItem.notes[team.id] ?? ''} onChange={event => updateTaskNote(workItem.id, team.id, event.target.value)} placeholder="Dodaj ustalenie" /></label>))}</div>}
                  </fieldset>}
                </div>;
              })}</div>
            </Card>}
            {activeView === 'work-plan' && <Card className="overflow-hidden border-[rgba(255,122,0,0.35)] bg-[linear-gradient(110deg,rgba(255,122,0,0.11),rgba(47,181,240,0.05),transparent)] p-4"><p className="text-xs font-semibold uppercase tracking-wide text-[var(--brand)]">Plan pracy</p><h1 className="mt-1 text-xl font-bold text-title">{workPlanTitle}</h1><p className="mt-1 text-sm text-dim">{workPlanDescription}</p></Card>}
            {showTaskReferences && <div className="flex flex-wrap items-end gap-3 border-y border-[var(--border)] py-3">
              <label className="min-w-48 text-xs font-semibold text-[var(--t-muted)]">Hala
                <SelectField aria-label="Filtr hali" className="mt-1 w-full" value={hallFilter} onChange={event => changeHallFilter(event.target.value)}>
                  <option value="all">Wszystkie</option><option value="hala-1">Hala 1</option><option value="hala-2">Hala 2</option><option value="unassigned">Nieprzypisane</option>
                </SelectField>
              </label>
              {stationReference.isPending && <p className="py-3 text-xs text-[var(--t-muted)]">Wczytywanie przypisania stanowisk...</p>}
              {stationReference.isError && <button className="inline-flex min-h-11 items-center gap-2 text-xs text-[var(--brand)]" onClick={() => void stationReference.refetch()} type="button"><RotateCcw className="h-4 w-4" />Ponów odczyt przypisania stanowisk</button>}
            </div>}
            {activeView === 'work-plan' && isPreparationAdmin && <Card className="border-border bg-surface2 p-3"><div className="flex items-center justify-between gap-3"><div><p className="font-semibold text-title">Zadania dodatkowe</p><p className="mt-0.5 text-xs text-dim">Dodaj pracę niezwiązaną z konkretnym planem lub maszyną.</p></div><Button className="min-h-9 shrink-0 px-3 py-2 text-xs" onClick={() => setShowManualTaskForm((current) => !current)} type="button" variant="outline"><Plus className="mr-1.5 h-3.5 w-3.5" />Dodaj zadanie</Button></div>{showManualTaskForm && <div className="mt-3 grid gap-2 border-t border-border pt-3 lg:grid-cols-[minmax(0,1fr)_auto]"><textarea className="min-h-20 w-full resize-y rounded-lg border border-border bg-bg px-3 py-2 text-sm text-title outline-none focus:border-[rgba(255,122,0,0.65)]" onChange={(event) => setManualTaskText(event.target.value)} placeholder="Np. Posprzątać magazyn lub przekazać formę do narzędziowni" value={manualTaskText} /><div className="space-y-2">{canAssignManualTaskHall && <TaskHallSelect value={manualTaskHall} onChange={setManualTaskHall} />}<div className="grid grid-cols-2 gap-1.5">{visibleWorkPlanTeams.map((team) => <label className={cn('flex min-h-9 items-center gap-2 rounded border border-border px-2 text-xs font-semibold text-dim', manualTaskTeams.includes(team.id) && 'border-[rgba(255,122,0,0.85)] bg-[rgba(255,122,0,0.12)] text-title')} key={team.id}><input checked={manualTaskTeams.includes(team.id)} onChange={() => setManualTaskTeams((current) => current.includes(team.id) ? current.filter((item) => item !== team.id) : [...current, team.id])} type="checkbox" />{team.label}</label>)}</div><div className="flex justify-end gap-2"><Button className="min-h-9 px-3 py-2 text-xs" onClick={() => { setShowManualTaskForm(false); setManualTaskText(''); setManualTaskTeams([]); }} type="button" variant="ghost">Anuluj</Button><Button className="min-h-9 px-3 py-2 text-xs" disabled={!manualTaskText.trim() || selectedManualTaskTeams.length === 0} onClick={addManualTask} type="button" variant="primaryEmber">Dodaj</Button></div></div></div>}</Card>}
            {activeView === 'work-plan' && isPreparationAdmin && showManualTaskForm && <p className="text-sm text-dim">Dzień zadania: {selectedPlanDateLabel}</p>}
            {activeView === 'work-plan' && hasSeparateCompletedView && <div className="flex items-center gap-2 border-b border-border pb-3" role="group" aria-label="Status prac">
              <Button type="button" variant={workPlanStatus === 'open' ? 'primaryEmber' : 'outline'} onClick={() => setWorkPlanStatus('open')}>Do zrobienia</Button>
              <Button type="button" variant={workPlanStatus === 'done' ? 'primaryEmber' : 'outline'} onClick={() => setWorkPlanStatus('done')}>Wykonane</Button>
            </div>}
            {activeView === 'work-plan' && showArchivedWork && <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold text-title">Wykonane prace</h2>
                <span className="text-sm text-dim">{selectedPlanDateLabel} · Pozycje: {completedRows.length}</span>
              </div>
              {completedQuery.isError && completedDayAvailable && <button type="button" className="text-sm text-[var(--brand)]" onClick={() => void completedQuery.refetch()}>Nie udało się wczytać historii. Ponów odczyt</button>}
              {completedRows.length === 0
                ? (!completedDayAvailable && selectedPlanDate < todayPlanDate
                  ? <EmptyState title="Brak szczegółów dla tego dnia" description="Szczegóły wykonanych prac są dostępne przez 7 dni." />
                  : completedDayAvailable && completedQuery.isPending ? <p role="status">Wczytywanie wykonanych prac…</p>
                  : completedDayAvailable && completedQuery.isError ? null
                  : <EmptyState title="Brak wykonanych prac" description="Brak wykonanych zadań w wybranym dniu." />)
                : <WorkHistoryBoard rows={completedRows} teams={visibleWorkPlanTeams} emptyLabel="Brak wykonanych prac."
                    onRestore={row => void restoreHistoryWork(row)} canRestore={canRestoreHistoryWork} restoringId={restoringWorkId} />}
            </section>}
            {activeView === 'work-plan' && visibleWorkPlanTeams.length === 0 && <EmptyState title="Brak przypisanych sekcji" description="Administrator nie przypisał temu kontu żadnej sekcji przygotowania produkcji." />}
            {activeView === 'work-plan' && queueWorkPlanTeams.length > 0 && <div className="production-queues grid w-full gap-2 text-[11px] lg:grid-cols-3">{queueWorkPlanTeams.map((team) => {
              const showTeamReferences = isProductionTaskReferenceTeam(team.id);
              const teamTasks = (showTeamReferences ? hallFilteredTasks : tasks).filter((task) => {
                if (!task.teams.includes(team.id)) return false;
                if (isPanelGroupHeader(task)) return false;
                const dueDate = productionTaskDueDate(task.notes);
                if (dueDate && dueDate > selectedPlanDate) return false;
                if (!isProductionCompletionVisibleOnDate(
                  team.id,
                  productionTeamCompletion(task, team.id),
                  selectedPlanDate,
                  task.notes[PRODUCTION_LEGACY_COMPLETION_DAY_NOTE]
                )) return false;
                return !(task.kinds.length === 1 && task.kinds[0] === 'przeglad-a' && ['mechanics', 'distribution', 'technician'].includes(team.id));
              });
              const queue = productionWorkQueueForTeam(teamTasks, team.id);
              // Only the screen includes cancellations, never the active count or copied column.
              const visibleQueue = showArchivedWork ? queue : queue.concat(teamTasks.filter(task =>
                task.kinds.includes('anulowane') && !isProductionTeamDone(task, team.id)
              ));
              const columnCopyId = `column-${team.id}`;
              return <Card className="overflow-hidden p-0" key={team.id}><div className="h-[3px]" style={{ backgroundColor: team.color }} /><div className="flex items-center justify-between border-b border-border px-4 py-3"><div className="flex items-center gap-2"><Wrench className="h-4 w-4" style={{ color: team.color }} /><h2 className="font-semibold text-title">{team.label}</h2></div><div className="flex items-center gap-2"><button aria-label={`Kopiuj wszystkie zadania: ${team.label}`} className="flex h-11 w-11 touch-manipulation items-center justify-center rounded-lg border border-border text-dim transition active:scale-[0.98] hover:border-[rgba(255,122,0,0.65)] hover:text-[var(--brand)] disabled:cursor-not-allowed disabled:opacity-40 md:h-8 md:w-8 md:rounded" disabled={queue.length === 0} onClick={() => void copyTeamQueue(team.id, queue)} title="Kopiuj całą kolumnę" type="button"><Copy className="h-5 w-5 md:h-4 md:w-4" /></button><Badge>{queue.filter((task) => !isProductionTeamDone(task, team.id)).length}</Badge></div></div>{copiedQueueTask === columnCopyId && <p className="border-b border-emerald-500/25 bg-emerald-500/10 px-4 py-2 text-xs font-semibold text-emerald-400">Skopiowano całą kolumnę.</p>}<div className={cn('space-y-2 p-3', ['mechanics', 'distribution', 'graphics', 'technician'].includes(team.id) && 'outlined-task-list', team.id === 'distribution' && 'distribution-task-list')}>
                {visibleQueue.length === 0 ? <p className="text-sm text-dim">Brak przypisanych prac.</p> : visibleQueue.map((task) => {
                  const cancelled = task.kinds.includes('anulowane');
                  const copyId = `${team.id}-${task.id}`;
                  const kindLabels = [...new Set(kindsForTeam(task, team.id))].filter((id) => id !== 'anulowane').map((id) => workKinds.find((item) => item.id === id)?.label).filter(Boolean).join(', ');
                  const editing = editingQueueTask === copyId;
                  const teamDone = isProductionTeamDone(task, team.id);
                  const waitingTeams = productionWaitingTeams(task, team.id);
                  const teamReady = isProductionStartupTeam(team.id) && waitingTeams.length === 0 && !teamDone && !cancelled;
                  return <div className={cn('production-queue-task overflow-hidden rounded-lg border bg-bg transition', teamDone ? 'border-emerald-500/65 bg-emerald-500/[0.08]' : 'border-border', teamReady && 'border-emerald-400/80 bg-emerald-500/[0.07] shadow-[0_0_18px_rgba(34,197,94,0.18)]')} data-cancelled={cancelled || undefined} data-team-done={teamDone && !cancelled || undefined} key={task.id}>
                    <button aria-label={`Kopiuj zadanie ${task.station}`} className={cn('w-full select-text p-3 text-left hover:bg-surface2', teamDone && 'bg-emerald-500/[0.04]')} onClick={() => void copyQueueTask(task, team.id)} type="button">{cancelled && <p className="cancelled-task-label">ANULOWANE</p>}<TaskTitle task={task} team={team.id} />{showTeamReferences && <p className="mt-1 text-[11px] font-semibold text-[var(--t-muted)]">{productionHallLabel(hallByTask.get(task.id))}</p>}{taskMetrics(task, team.id) && <p className="mt-1 text-xs text-body">{taskMetrics(task, team.id)}</p>}<TaskWorkSummary kindLabels={kindLabels} task={task} team={team.id} />{team.id === 'process' && <DistributionWorkComment task={task} />}{taskComment(task, team.id) && <p className="mt-1 whitespace-pre-line break-words text-xs text-body">{taskComment(task, team.id)}</p>}{team.id === 'process' && <ProcessMaterialStatus task={task} />}<TeamProgressStatus task={task} team={team.id} />{copiedQueueTask === copyId && <p className="mt-2 text-xs font-semibold text-emerald-400">Skopiowano do schowka.</p>}</button>
                    {isPreparationAdmin && team.id === 'process' && <div className="border-t border-border p-2"><SelectField aria-label={`Przypisz inżyniera do zadania ${task.station}`} className="min-h-9 rounded-lg border-[rgba(47,181,240,0.35)] px-2 py-1.5 text-xs" onChange={(event) => assignProcessEngineer(task, event.target.value)} value={task.notes.processAssignee ?? ''}><option value="">Nieprzypisane</option>{(['1', '2'] as const).map((shift) => { const shiftEngineers = processEngineerRoster.filter((engineer) => engineer.active && engineer.shift === shift); return shiftEngineers.length > 0 ? <optgroup key={shift} label={`Zmiana ${shift}`}>{shiftEngineers.map((engineer) => <option key={engineer.name} value={engineer.name}>{engineer.name}</option>)}</optgroup> : null; })}</SelectField></div>}
                    {!cancelled && team.id === 'distribution' && <DistributionStageControls task={task} canEdit={isPreparationAdmin || grantedTeamIds.includes('distribution')} onToggle={(stage) => toggleDistributionStage(task, stage)} onToggleTask={() => toggleTeamDone(task, 'distribution')} />}
                    {!cancelled && showTeamReferences && !isManualTask(task) && <TaskTechnologyPreview key={`${selectedPlanDate}-${task.station}-${task.detail}`} detail={task.detail} station={task.station} planDate={selectedPlanDate} areaId={hallByTask.get(task.id) === 'hala-1' || hallByTask.get(task.id) === 'hala-2' ? hallByTask.get(task.id) : undefined} />}
                    {team.id === 'distribution' && <div className="distribution-comment-footer border-t border-emerald-500/20 bg-bg px-3 py-3"><DistributionWorkComment footer task={task} />{(isPreparationAdmin || (!cancelled && grantedTeamIds.includes('distribution'))) && <DistributionWorkCommentEditor draft={editingDistributionCommentTask === task.id ? distributionCommentDraft : ''} editing={editingDistributionCommentTask === task.id} onBegin={() => beginDistributionCommentEditor(task)} onCancel={closeDistributionCommentEditor} onChange={setDistributionCommentDraft} onSave={() => saveDistributionComment(task)} task={task} />}</div>}
                    {((!cancelled && team.id !== 'distribution') || isPreparationAdmin) && <div className="production-task-actions flex justify-end gap-1.5 border-t border-border p-2">
                      {!cancelled && team.id !== 'distribution' && <TeamDoneButton onToggle={() => toggleTeamDone(task, team.id)} task={task} team={team.id} />}
                      {isPreparationAdmin && <>
                        {cancelled && <button className="production-team-completion-action flex items-center justify-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-title hover:bg-surface2"
                          title="Przywróć pracę we wszystkich przypisanych działach" type="button" onClick={() => toggleKind(task, 'anulowane')}>
                          <RotateCcw className="h-4 w-4" /> Przywróć
                        </button>}
                        <button aria-label={editing ? 'Zamknij edycję' : 'Edytuj zadanie'} className="flex h-11 w-auto min-w-11 touch-manipulation items-center justify-center rounded-lg border border-border px-3 text-dim transition active:scale-[0.98] hover:border-[rgba(255,122,0,0.65)] hover:text-title md:h-8 md:w-8 md:min-w-0 md:rounded md:px-0" onClick={() => editing ? closeQueueTaskEditor() : beginQueueTaskEditor(task, copyId)} title={editing ? 'Zamknij edycję' : 'Edytuj zadanie'} type="button"><Pencil className="h-5 w-5 md:h-4 md:w-4" /><span className="ml-1.5 text-[11px] font-bold md:hidden">{editing ? 'Zamknij' : 'Edytuj'}</span></button>
                        <button aria-label="Usuń zadanie z tego działu" className="flex h-11 w-auto min-w-11 touch-manipulation items-center justify-center rounded-lg border border-red-500/45 px-3 text-red-300 transition active:scale-[0.98] hover:bg-red-500/10 md:h-8 md:w-8 md:min-w-0 md:rounded md:px-0" onClick={() => { removeTaskFromTeam(task, team.id); closeQueueTaskEditor(); }} title="Usuń zadanie z tego działu" type="button"><X className="h-5 w-5 md:h-4 md:w-4" /><span className="ml-1.5 text-[11px] font-bold md:hidden">Usuń</span></button>
                      </>}
                    </div>}
                    {isPreparationAdmin && editing && <div className="space-y-3 border-t border-border p-3">
                      <div className="space-y-2 border-b border-border pb-3">{showTeamReferences && <TaskHallSelect automatic value={normalizeProductionHallAssignment(task.notes[PRODUCTION_HALL_NOTE])} onChange={hall => assignTaskHall(task, hall)} />}<p className="text-[11px] font-bold uppercase tracking-wide text-title">Dane pozycji</p><label className="block text-xs font-semibold text-dim">Wtryskarka / stanowisko<Input className="mt-1" value={queueTaskDraft?.station ?? ''} onChange={(event) => setQueueTaskDraft((current) => current ? { ...current, station: event.target.value } : current)} /></label><label className="block text-xs font-semibold text-dim">Indeks / nazwa produktu<Input className="mt-1" value={queueTaskDraft?.detail ?? ''} onChange={(event) => setQueueTaskDraft((current) => current ? { ...current, detail: event.target.value } : current)} /></label><div className="grid grid-cols-2 gap-2"><label className="block text-xs font-semibold text-dim">Ilość<Input className="mt-1" inputMode="decimal" value={queueTaskDraft?.quantity ?? ''} onChange={(event) => setQueueTaskDraft((current) => current ? { ...current, quantity: event.target.value } : current)} /></label><label className="block text-xs font-semibold text-dim">Norma<Input className="mt-1" inputMode="decimal" value={queueTaskDraft?.norm ?? ''} onChange={(event) => setQueueTaskDraft((current) => current ? { ...current, norm: event.target.value } : current)} /></label></div><div className="grid grid-cols-2 gap-2"><Button className="min-h-10 px-3 py-2 text-xs" disabled={!queueTaskDraft?.station.trim() || !queueTaskDraft?.detail.trim()} onClick={() => saveQueueTaskDetails(task)} type="button"><Check className="mr-1.5 h-3.5 w-3.5" />Zapisz dane</Button><Button className="min-h-10 px-3 py-2 text-xs" onClick={closeQueueTaskEditor} type="button" variant="outline"><X className="mr-1.5 h-3.5 w-3.5" />Anuluj</Button></div></div>
                      {(cancelled || !task.isCurrentPlan) && !isManualTask(task) && !isToolroomReturnTask(task) && <fieldset className="grid grid-cols-2 gap-1.5">
                        <legend className="mb-1 text-[11px] font-bold uppercase text-title">Przypisane działy</legend>
                        {teamOptions.map(option => <label key={option.id} className="flex min-h-9 items-center gap-2 text-xs text-body">
                          <input type="checkbox" checked={task.teams.includes(option.id)} disabled={option.id === team.id || isProductionTeamDone(task, option.id)}
                            onChange={() => toggleTeam(task, option.id)} />{option.label}
                        </label>)}
                      </fieldset>}
                      <p className="text-[11px] font-bold uppercase tracking-wide text-title">Rodzaj pracy</p><div className="grid grid-cols-2 gap-1.5">{editableWorkKinds(task).map((kind) => <label className={cn('flex min-h-8 items-center gap-2 rounded border border-border px-2 text-[11px] font-semibold text-dim', isWorkKindSelected(task, kind.id) && 'border-[rgba(255,122,0,0.65)] bg-[rgba(255,122,0,0.12)] text-title')} key={kind.id}><input disabled={!canEditWorkKind(task, kind.id)} checked={isWorkKindSelected(task, kind.id)} onChange={() => toggleKind(task, kind.id)} type="checkbox" />{kind.label}</label>)}</div><label className="block text-xs font-semibold text-dim">Uwagi dla: {team.label}<Input readOnly={!isPreparationAdmin} className="mt-1" value={task.notes[team.id] ?? ''} onChange={(event) => updateTaskNote(task.id, team.id, event.target.value)} placeholder="Dodaj ustalenie" /></label><button className="flex w-full items-center justify-center gap-2 rounded border border-red-500/45 px-3 py-2 text-xs font-semibold text-red-300" onClick={() => { clearTaskWork(task); closeQueueTaskEditor(); }} type="button"><Trash2 className="h-3.5 w-3.5" />Usuń całą pracę z kolejek</button>
                    </div>}
                  </div>;
                })}
              </div></Card>;
            })}</div>}
            {isPreparationAdmin && workPlanStatus === 'open' && workPlanView === 'work-plan-technology' && <section className="overflow-hidden border-y border-[rgba(47,181,240,0.3)] bg-[rgba(8,11,16,0.72)]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[rgba(47,181,240,0.25)] px-4 py-3">
                <div className="flex items-center gap-2"><Wrench className="h-4 w-4 text-[#2fb5f0]" /><h2 className="font-semibold text-title">Przydział inżynierów procesu</h2></div>
                <button className="flex min-h-8 items-center gap-1.5 rounded border border-[rgba(47,181,240,0.35)] px-3 text-xs font-semibold text-[#8bd9f8] transition hover:border-[rgba(47,181,240,0.75)] hover:bg-[rgba(47,181,240,0.08)]" onClick={() => editingProcessEngineers ? setEditingProcessEngineers(false) : beginProcessEngineersEdit()} type="button"><Pencil className="h-3.5 w-3.5" />{editingProcessEngineers ? 'Zamknij edycję' : 'Edytuj skład'}</button>
              </div>
              {editingProcessEngineers && <div className="border-b border-[rgba(47,181,240,0.25)] bg-[rgba(47,181,240,0.04)] p-3 sm:p-4">
                <div className="grid gap-2 lg:grid-cols-2">
                  {processEngineerDrafts.map((draft) => <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_90px_auto_36px] items-center gap-1.5 rounded-lg border border-border bg-bg p-1.5" key={draft.id}><Input className="min-w-0" onChange={(event) => setProcessEngineerDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, name: event.target.value } : item))} placeholder="Imię i nazwisko" value={draft.name} /><SelectField aria-label={`Zmiana dla ${draft.name || 'osoby'}`} className="min-h-9 rounded-lg px-2 py-1.5 text-xs" onChange={(event) => setProcessEngineerDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, shift: event.target.value === '2' ? '2' : '1' } : item))} value={draft.shift}><option value="1">Zm. 1</option><option value="2">Zm. 2</option></SelectField><label className="flex h-9 items-center gap-1.5 px-1 text-[11px] font-semibold text-dim"><input checked={draft.active} onChange={(event) => setProcessEngineerDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, active: event.target.checked } : item))} type="checkbox" />Dostępny</label><button aria-label={`Usuń ${draft.name || 'osobę'}`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-red-500/40 text-red-300 hover:bg-red-500/10" onClick={() => setProcessEngineerDrafts((current) => current.filter((item) => item.id !== draft.id))} title="Usuń osobę" type="button"><X className="h-4 w-4" /></button></div>)}
                </div>
                {processEngineersError && <p className="mt-2 text-xs font-semibold text-red-300">{processEngineersError}</p>}
                <div className="mt-3 flex flex-wrap justify-end gap-2"><Button className="min-h-9 px-3 py-2 text-xs" onClick={() => setProcessEngineerDrafts((current) => [...current, { id: `new-engineer-${Date.now()}`, originalName: null, name: '', shift: '1', active: true }])} type="button" variant="outline"><Plus className="mr-1.5 h-3.5 w-3.5" />Dodaj osobę</Button><Button className="min-h-9 px-3 py-2 text-xs" disabled={savingProcessEngineers} onClick={() => void saveProcessEngineers()} type="button" variant="primaryEmber">{savingProcessEngineers ? 'Zapisywanie...' : 'Zapisz skład'}</Button></div>
              </div>}
              {processEngineers.length === 0 ? <p className="px-4 py-6 text-sm text-dim">Brak dostępnych inżynierów. Użyj „Edytuj skład”, aby dodać osoby na zmianę.</p> : <div className="process-engineer-columns grid divide-y divide-border lg:divide-x lg:divide-y-0" style={{ '--process-engineer-count': Math.max(processEngineers.length, 1) } as React.CSSProperties}>{processEngineers.map((engineer) => { const queue = processTasksByEngineer.get(engineer) ?? []; const rosterEntry = processEngineerRoster.find((item) => item.name === engineer); const engineerCopyId = `engineer-column-${engineer}`; return <div className="min-w-0 px-2 py-2.5" key={engineer}><div className="mb-1.5 flex min-w-0 items-start justify-between gap-1 border-b border-border pb-1.5"><button aria-label={`Kopiuj wszystkie zadania: ${engineer}`} className="group flex min-w-0 items-start gap-1.5 text-left disabled:cursor-not-allowed disabled:opacity-55" disabled={queue.length === 0} onClick={() => void copyProcessEngineerQueue(engineer, queue)} title={queue.length > 0 ? 'Kopiuj wszystkie zadania do jednej kolumny Excela' : 'Brak zadań do skopiowania'} type="button"><Copy className="mt-0.5 h-3 w-3 shrink-0 text-[#2fb5f0] transition group-hover:text-[var(--brand)]" /><span className="min-w-0"><span className="block break-words text-xs font-semibold leading-tight text-[#8bd9f8] group-hover:text-[var(--brand)]">{engineer}</span><span className="mt-0.5 block text-[9px] font-semibold uppercase text-dim">Zmiana {rosterEntry?.shift ?? '1'}</span></span></button><Badge>{queue.filter((task) => !isProductionTeamDone(task, 'process')).length}</Badge></div>{copiedQueueTask === engineerCopyId && <p className="border-b border-emerald-500/25 bg-emerald-500/10 px-1.5 py-1.5 text-[9px] font-semibold text-emerald-300">Skopiowano {queue.length} {queue.length === 1 ? 'pracę' : 'prace'} do Excela.</p>}<div className="divide-y divide-border">{queue.length === 0 ? <p className="py-2 text-[10px] leading-snug text-dim">Brak przypisanych prac.</p> : queue.map((task) => { const copyId = `process-${task.id}`; const kindLabels = [...new Set(kindsForTeam(task, 'process'))].filter((id) => id !== 'anulowane').map((id) => workKinds.find((item) => item.id === id)?.label).filter(Boolean).join(', '); const teamDone = isProductionTeamDone(task, 'process'); const waitingTeams = productionWaitingTeams(task, 'process'); const teamReady = waitingTeams.length === 0 && !teamDone && !task.kinds.includes('anulowane'); return <div className={cn('my-1 overflow-hidden rounded border transition', teamDone ? 'border-emerald-500/65 bg-emerald-500/[0.08]' : 'border-transparent', teamReady && 'border-emerald-400/80 bg-emerald-500/[0.07] shadow-[0_0_18px_rgba(34,197,94,0.18)]')} data-cancelled={task.kinds.includes('anulowane') || undefined} data-team-done={teamDone && !task.kinds.includes('anulowane') || undefined} key={task.id}><button aria-label={`Kopiuj zadanie ${task.station}`} className="w-full select-text px-2 py-2 text-left" onClick={() => void copyQueueTask(task, 'process')} type="button">{task.kinds.includes('anulowane') && <p className="cancelled-task-label">ANULOWANE</p>}<TaskTitle compact task={task} team="process" />{taskMetrics(task, 'process') && <p className="mt-1 break-words text-[10px] leading-snug text-body">{taskMetrics(task, 'process')}</p>}<TaskWorkSummary compact kindLabels={kindLabels} task={task} team="process" /><DistributionWorkComment compact task={task} />{taskComment(task, 'process') && <p className="mt-1 whitespace-pre-line break-words text-[10px] leading-snug text-body">{taskComment(task, 'process')}</p>}<ProcessMaterialStatus task={task} /><TeamProgressStatus task={task} team="process" />{copiedQueueTask === copyId && <p className="mt-2 text-[10px] font-semibold text-emerald-400">Skopiowano do schowka.</p>}</button><div className="process-team-actions flex justify-end border-t border-border/80 p-1.5"><TeamDoneButton onToggle={() => toggleTeamDone(task, 'process')} task={task} team="process" /></div></div>; })}</div></div>; })}</div>}
            </section>}
          </>}
        </TabsContent>

        <TabsContent value="personal" className="space-y-4">
          <PersonalTasksPanel />
        </TabsContent>

        <TabsContent value="management" className="space-y-3">
          <ManagementSection description="Ustal treść, dni tygodnia i grupy. Zadanie pojawi się automatycznie w planie pracy danego dnia." icon={CalendarClock} summary={String(recurringTasks.filter((task) => task.active).length) + ' aktywnych'} title="Zadania cykliczne">
            <RecurringTasksSettings
              drafts={recurringTaskDrafts}
              editing={editingRecurringTasks}
              error={recurringTasksError}
              onAdd={addRecurringTaskDraft}
              onBeginEdit={beginRecurringTasksEdit}
              onCancel={() => {
                setEditingRecurringTasks(false);
                setRecurringTasksError(null);
              }}
              onRemove={(id) => setRecurringTaskDrafts((current) => current.filter((task) => task.id !== id))}
              onSave={() => void saveRecurringTasks()}
              onUpdate={(id, patch) => setRecurringTaskDrafts((current) => current.map((task) => task.id === id ? { ...task, ...patch } : task))}
              saving={savingRecurringTasks}
              tasks={recurringTasks}
              teams={teamOptions}
            />
          </ManagementSection>

          <ManagementSection description="Ustaw widoczność ilości i normy oraz automatyczny komentarz osobno dla każdej sekcji." icon={MessageSquare} summary={String(Object.values(teamComments).filter((comment) => comment.enabled || comment.showQuantity).length) + ' skonfigurowanych'} title="Komentarze i ilości">
            <TeamCommentsSettings embedded teams={teamOptions} settings={teamComments} ready={teamCommentsReady} loadError={teamCommentsLoadError} onSave={saveTeamComment} />
          </ManagementSection>

          <ManagementSection description="Ustaw zmianę i osoby dostępne przy przypisywaniu prac inżynierom procesu." icon={Settings2} summary={String(processEngineers.length) + ' dostępnych'} title="Skład inżynierów procesu">
            <div className="flex justify-end border-b border-border bg-surface2 px-4 py-3 sm:px-5"><Button className="min-h-10 shrink-0 px-4 py-2 text-xs" onClick={() => editingProcessEngineers ? setEditingProcessEngineers(false) : beginProcessEngineersEdit()} type="button" variant="outline"><Pencil className="mr-1.5 h-3.5 w-3.5" />{editingProcessEngineers ? 'Zamknij edycję' : 'Edytuj skład'}</Button></div>
            {editingProcessEngineers ? <div className="space-y-3 p-3 sm:p-5">
              <div className="grid gap-2 lg:grid-cols-2">
                {processEngineerDrafts.map((draft) => <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_90px_auto_36px] items-center gap-1.5 rounded-lg border border-border bg-bg p-1.5" key={draft.id}><Input className="min-w-0" onChange={(event) => setProcessEngineerDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, name: event.target.value } : item))} placeholder="Imię i nazwisko" value={draft.name} /><SelectField aria-label={'Zmiana dla ' + (draft.name || 'osoby')} className="min-h-9 rounded-lg px-2 py-1.5 text-xs" onChange={(event) => setProcessEngineerDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, shift: event.target.value === '2' ? '2' : '1' } : item))} value={draft.shift}><option value="1">Zm. 1</option><option value="2">Zm. 2</option></SelectField><label className="flex h-9 items-center gap-1.5 px-1 text-[11px] font-semibold text-dim"><input checked={draft.active} onChange={(event) => setProcessEngineerDrafts((current) => current.map((item) => item.id === draft.id ? { ...item, active: event.target.checked } : item))} type="checkbox" />Dostępny</label><button aria-label={'Usuń ' + (draft.name || 'osobę')} className="flex h-9 w-9 items-center justify-center rounded border border-red-500/40 text-red-300 hover:bg-red-500/10" onClick={() => setProcessEngineerDrafts((current) => current.filter((item) => item.id !== draft.id))} title="Usuń osobę" type="button"><X className="h-4 w-4" /></button></div>)}
              </div>
              {processEngineersError && <p className="text-xs font-semibold text-red-300">{processEngineersError}</p>}
              <div className="flex flex-wrap justify-end gap-2"><Button className="min-h-9 px-3 py-2 text-xs" onClick={() => setProcessEngineerDrafts((current) => [...current, { id: 'new-engineer-' + Date.now(), originalName: null, name: '', shift: '1', active: true }])} type="button" variant="outline"><Plus className="mr-1.5 h-3.5 w-3.5" />Dodaj osobę</Button><Button className="min-h-9 px-3 py-2 text-xs" disabled={savingProcessEngineers} onClick={() => void saveProcessEngineers()} type="button" variant="primaryEmber">{savingProcessEngineers ? 'Zapisywanie...' : 'Zapisz skład'}</Button></div>
            </div> : <div className="grid gap-px bg-border lg:grid-cols-2">
              {(['1', '2'] as const).map((shift) => { const shiftEngineers = processEngineerRoster.filter((engineer) => engineer.shift === shift); return <section className="bg-surface p-4 sm:p-5" key={shift}><div className="mb-3 flex items-center justify-between border-b border-border pb-3"><div><p className="text-xs font-semibold uppercase text-[#8bd9f8]">Zmiana {shift}</p><p className="mt-1 text-sm text-dim">{shiftEngineers.filter((engineer) => engineer.active).length} dostępnych</p></div><Badge>{shiftEngineers.length}</Badge></div><div className="divide-y divide-border">{shiftEngineers.length === 0 ? <p className="py-4 text-sm text-dim">Brak przypisanych osób.</p> : shiftEngineers.map((engineer) => <div className="flex items-center justify-between gap-3 py-3" key={engineer.name}><p className="font-semibold text-title">{engineer.name}</p><span className={cn('rounded-full border px-2.5 py-1 text-[11px] font-semibold', engineer.active ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300' : 'border-slate-500/35 bg-slate-500/10 text-slate-300')}>{engineer.active ? 'Dostępny' : 'Nieobecny'}</span></div>)}</div></section>; })}
            </div>}
          </ManagementSection>

          <ManagementSection description="Administrator zarządza planem, a wykonawca widzi wyłącznie przypisane sekcje i potwierdza wykonanie." icon={ShieldCheck} summary="2 poziomy dostępu" title="Dostępy do sekcji">
            <div className="space-y-4 p-4 sm:p-5">
              <div className="grid gap-3 lg:grid-cols-2">
                <section className="rounded-lg border border-[rgba(255,122,0,0.35)] bg-[rgba(255,122,0,0.07)] p-4"><p className="font-semibold text-title">Administrator</p><p className="mt-1 text-sm text-dim">Wgrywa i edytuje plan, rozdziela prace, zarządza ustawieniami, materiałami, historią i raportami.</p></section>
                <section className="rounded-lg border border-[rgba(47,181,240,0.35)] bg-[rgba(47,181,240,0.07)] p-4"><p className="font-semibold text-title">Wykonawca</p><p className="mt-1 text-sm text-dim">Ma podgląd własnych sekcji i może wyłącznie oznaczyć przypisane zadanie jako wykonane albo cofnąć potwierdzenie.</p></section>
              </div>
              <section className="border-t border-border pt-4"><p className="text-xs font-semibold uppercase tracking-wide text-dim">Dostępne sekcje</p><div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{teamOptions.map((team) => <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-bg px-3 py-2.5" key={team.id}><span className="text-sm font-semibold" style={{ color: team.color }}>{team.label}</span></div>)}</div></section>
            </div>
          </ManagementSection>
        </TabsContent>

        <TabsContent value="material" className="space-y-4" inert={importing || loadingSavedPlan || undefined}>
          {!activeTasks.length ? (
            <EmptyState
              title="Brak rozpiski"
              description={isPreparationAdmin
                ? 'Wgraj plan produkcyjny, aby przygotować rozpiskę materiałową.'
                : 'Brak zapisanej rozpiski materiałowej dla tego dnia.'}
            />
          ) : (
            <Card className="overflow-hidden p-0">
              <div className="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-semibold text-title">Rozpiska materiałowa</p>
                  <p className="mt-1 text-sm text-dim">
                    {canEditMaterials
                      ? 'Materiał, źródło i suszarkę uzupełniasz dla pozycji z importowanego planu.'
                      : 'Masz dostęp do podglądu rozpiski materiałowej bez możliwości zmiany danych.'}
                  </p>
                </div>
                <Badge>{canEditMaterials ? 'Edycja' : 'Tylko podgląd'}</Badge>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-[1050px] w-full text-left text-sm">
                  <thead className="bg-surface2 text-xs uppercase text-dim">
                    <tr>
                      {['Stanowisko', 'Indeks', 'Materiał', 'Rodzaj', 'Źródło', 'Suszarka', 'Temp.'].map((label) => (
                        <th className="border-b border-border px-4 py-3 font-semibold" key={label}>{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {activeTasks.map((task) => {
                      const readonlyValue = (value: string, minWidth: string) => (
                        <span className={cn('block min-h-10 rounded-lg border border-border/70 bg-surface2 px-3 py-2 text-title', minWidth)}>
                          {value || '—'}
                        </span>
                      );
                      return (
                        <tr className={cn('border-b border-border/80', task.highlighted && 'bg-[rgba(245,197,66,0.06)]')} key={task.id}>
                          <td className="px-4 py-3 font-bold text-[var(--brand)]">{task.station}</td>
                          <td className="max-w-[290px] px-4 py-3 font-semibold text-title">{task.detail}</td>
                          <td className="px-2 py-2">
                            {canEditMaterials
                              ? <Input value={task.material} onChange={(event) => updateMaterialTask(task.id, { material: event.target.value })} />
                              : readonlyValue(task.material, 'min-w-[160px]')}
                          </td>
                          <td className="px-2 py-2">
                            {canEditMaterials
                              ? <Input value={task.materialType} onChange={(event) => updateMaterialTask(task.id, { materialType: event.target.value, temperature: temperatureFor(event.target.value) || task.temperature })} />
                              : readonlyValue(task.materialType, 'min-w-[120px]')}
                          </td>
                          <td className="px-2 py-2">
                            {canEditMaterials
                              ? <Input value={task.source} onChange={(event) => updateMaterialTask(task.id, { source: event.target.value })} />
                              : readonlyValue(task.source, 'min-w-[120px]')}
                          </td>
                          <td className="px-2 py-2">
                            {canEditMaterials
                              ? <Input value={task.dryer} onChange={(event) => updateMaterialTask(task.id, { dryer: event.target.value })} />
                              : readonlyValue(task.dryer, 'min-w-[120px]')}
                          </td>
                          <td className="px-2 py-2">
                            {canEditMaterials
                              ? <Input value={task.temperature} onChange={(event) => updateMaterialTask(task.id, { temperature: event.target.value })} />
                              : readonlyValue(task.temperature, 'min-w-[90px]')}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </TabsContent>
        <TabsContent value="history" className="work-history space-y-4">
          <WorkHistoryDashboard history={visibleHistory} today={todayPlanDate} onDeleteDay={(planDate) => void deleteHistoryDay(planDate)}
            onRestore={row => void restoreHistoryWork(row)} canRestore={canRestoreHistoryWork} restoringId={restoringWorkId} />
        </TabsContent>
        <TabsContent value="report" className="production-report space-y-4">
          <WorkReportDashboard chart={reportChart} dayCount={reportDays.length} onPeriodChange={setReportPeriod} period={reportPeriod} report={workReport} series={workKindSeries} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
