// PLNRAPP-932: a text command from the palette — the plan from the server, the preview, the batch and its undo.
import { reactive } from 'vue';
import { localToday, mutateMany, toast } from '@planar/web/modules';
import type { CommandPlan, CommandMutation } from '../shared/index.js';
import { call } from './api';
import { tr } from './data';

export interface CommandRequest {
  text: string;
  projectId?: string;
  selectedTaskIds: string[];
}

/** the open command dialog; null — closed */
export const cmd = reactive<{
  req: CommandRequest | null;
  plan: CommandPlan | null;
  error: string | null;
  busy: boolean;
}>({ req: null, plan: null, error: null, busy: false });

const batch = (list: CommandMutation[]) =>
  mutateMany(
    list.map((m) => ({ name: m.name, input: m.args })),
    { via: 'command' },
  );

/** The whole batch in one replica transaction; «Undo» in the toast rolls it back the same way. */
export async function applyPlan(plan: CommandPlan): Promise<void> {
  try {
    await batch(plan.mutations);
  } catch (e) {
    toast(tr('cmdFailed').replace('{message}', (e as Error).message));
    return;
  }
  const undo = plan.undoable && plan.undo.length ? plan.undo : null;
  toast(
    plan.summary,
    10_000,
    undo
      ? {
          label: tr('cmdUndo'),
          run: () =>
            void batch(undo).then(
              () => toast(tr('cmdUndone')),
              (e: Error) => toast(tr('cmdFailed').replace('{message}', e.message)),
            ),
        }
      : undefined,
  );
}

let seq = 0;
/** The palette's command: asks the server for a plan; a small safe one is applied at once, else — the preview. */
export async function runCommand(req: CommandRequest): Promise<void> {
  const my = ++seq;
  Object.assign(cmd, { req, plan: null, error: null, busy: true });
  // closed or replaced meanwhile — the answer is dropped
  const live = () => my === seq && !!cmd.req;
  try {
    const { plan } = await call<{ plan: CommandPlan }>('POST', 'commands/plan', {
      text: req.text,
      projectId: req.projectId ?? null,
      selectedTaskIds: req.selectedTaskIds,
      today: localToday(),
    });
    if (!live()) return;
    if (plan.auto) {
      closeCommand();
      await applyPlan(plan);
      return;
    }
    cmd.plan = plan;
  } catch (e) {
    if (live()) cmd.error = (e as Error).message;
  } finally {
    if (live()) cmd.busy = false;
  }
}

export const closeCommand = () =>
  void Object.assign(cmd, { req: null, plan: null, error: null, busy: false });
