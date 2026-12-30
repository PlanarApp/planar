import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { CORE, HttpError, parseBody, type CoreServices } from '@planar/server-kit';
import { uuidv7 } from '@planar/shared';
import { COMMAND_MAX, type CommandPlan } from '../shared/index.js';
import { llmInterpret, planCommand } from './command.js';
import { resolveConnection, secretOf } from './connections.js';
import { providerLog } from './llm.js';
import { blocked } from './run.js';

const planBody = z.object({
  text: z.string().trim().min(1).max(2000),
  projectId: z.uuid().nullish(),
  selectedTaskIds: z.array(z.uuid()).max(COMMAND_MAX).optional(),
  today: z.iso.date().optional(),
  /** PLNRAPP-934: a note from phone capture — only new tasks, in `projectId` (required) */
  mode: z.enum(['command', 'capture']).optional(),
});

/**
 * PLNRAPP-932: text commands. `POST /api/ai/commands/plan` — a plan of mutations, nothing is changed: the client
 * applies `plan.mutations` through sync (`via: 'command'`), the server checks the rights of each mutation again.
 */
@Controller('api/ai/commands')
export class CommandController {
  constructor(@Inject(CORE) private core: CoreServices) {}

  @Post('plan')
  @HttpCode(200)
  async plan(@Req() req: object, @Body() body: unknown): Promise<{ plan: CommandPlan }> {
    const a = this.core.auth(req);
    if (a.tokenId && a.tokenScope !== 'write')
      throw new HttpError(403, 'forbidden', 'Нужен токен с правом записи');
    const b = parseBody(planBody, body);
    const db = this.core.db;
    const projectId = b.projectId ?? null;
    if (b.mode === 'capture' && !projectId)
      throw new HttpError(400, 'invalid_request', 'Для захвата нужен проект');
    if (projectId) {
      const p = (
        await db.execute(
          sql`select 'ai' = any(modules) as ai from projects
              where id = ${projectId}::uuid and project_role(${a.userId}::uuid, id) is not null`,
        )
      ).rows[0];
      if (!p) throw new HttpError(404, 'not_found', 'Проект не найден');
      if (!p.ai) throw new HttpError(403, 'module_disabled', 'Модуль «ИИ» выключен в проекте');
    }
    const stop = await blocked(db, projectId);
    if (stop) throw new HttpError(409, 'conflict', stop);
    const row = await resolveConnection(db, projectId);
    if (!row) throw new HttpError(409, 'conflict', 'Не настроено подключение к ИИ');
    const conn = secretOf(row);
    const runId = uuidv7();
    const record = (
      state: string,
      log: string,
      u = { inputTokens: 0, outputTokens: 0, cost: null as number | null },
    ) =>
      db.execute(
        sql`insert into ai_runs (id, project_id, kind, model, state, chain_id, chain_depth, input_tokens, output_tokens, cost, log, started_at)
            values (${runId}, ${projectId}, 'command', ${conn.model}, ${state}, ${runId}, 0,
              ${u.inputTokens}, ${u.outputTokens}, ${u.cost}, ${log}, now())`,
      );
    try {
      const r = await planCommand(
        db,
        {
          userId: a.userId,
          text: b.text,
          projectId,
          selectedTaskIds: b.selectedTaskIds,
          today: b.today,
          mode: b.mode,
        },
        llmInterpret(conn),
      );
      // the spend counts in the daily limits and the usage report, like every AI call
      await record(
        'done',
        `${b.mode === 'capture' ? 'захват' : 'команда'} (${a.userId}): ${b.text}\n${r.plan.summary}\nизменений: ${r.plan.items.length}`,
        r.usage,
      );
      return { plan: r.plan };
    } catch (e) {
      if (e instanceof HttpError) throw e;
      await record('failed', `команда (${a.userId}): ${b.text}\n${providerLog(e)}`);
      throw new HttpError(502, 'unavailable', 'ИИ не ответил — попробуйте ещё раз');
    }
  }
}
