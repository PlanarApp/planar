import {
  Inject,
  Logger,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
  type Type,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CORE, CoreService } from './core.service.js';
import { AUTH_OPTS, type AuthOpts } from './auth/auth.js';
import { AuthController } from './auth/auth.controller.js';
import { MfaController } from './auth/mfa.controller.js';
import { SetupController } from './auth/setup.controller.js';
import { TokensController } from './tokens/tokens.controller.js';
import { UsersController } from './users/users.controller.js';
import { AuthGuard } from './auth/auth.guard.js';
import type { Db } from './db/index.js';
import { FILES_OPTS, FilesController, type FilesOpts } from './files/files.controller.js';
import { MetricsController } from './metrics/metrics.controller.js';
import { HealthController } from './health.controller.js';
import { VersionController } from './version.controller.js';
import { JobsService, PUSH_OPTS } from './jobs/jobs.js';
import type { PushOpts } from './push/push.js';
import { ensureSystemUser } from './users/system.js';
import { ModuleGuard, ModulesController } from './modules/module.guard.js';
import { installed } from './modules/installed.js';
import { McpController } from './mcp/mcp.controller.js';
import {
  OAuthAuthorizeController,
  OAuthTokenController,
  OAuthWellKnownController,
} from './oauth/oauth.controller.js';
import { restControllers, restProviders } from './rest/index.js';
import { syncControllers, syncProviders } from './sync/sync.module.js';
import { DB } from './tokens.js';
import { ensureRootSpace } from './spaces/root.js';
import { CollabService } from './collab/collab.service.js';
import { COLLAB_OPTS, defaultCollabOpts } from './collab/options.js';
import { CloudController } from './cloud/cloud.controller.js';
import { CloudService } from './cloud/cloud.service.js';

@Module({})
export class AppModule implements OnApplicationShutdown {
  constructor(@Inject(DB) private readonly db: Db) {}

  async onModuleInit() {
    // DB unavailable — the app still starts (health returns 503); the user appears on next start
    await ensureSystemUser(this.db).catch((e) => new Logger('app').error(e));
    await ensureRootSpace(this.db).catch((e) => new Logger('app').error(e));
  }

  /** app.close() closes the pool (in tests and on SIGTERM) */
  async onApplicationShutdown() {
    await this.db.$client.end();
  }

  static register(
    db: Db,
    auth: AuthOpts,
    files: FilesOpts,
    push: PushOpts,
    extraControllers: Type[] = [],
  ): DynamicModule {
    return {
      module: AppModule,
      global: true, // DB and JobsService are available to modules without import
      exports: [DB, JobsService, CORE],
      imports: installed.map((m) => m.api.nestModule as Type),
      controllers: [
        HealthController,
        VersionController,
        MetricsController,
        AuthController,
        MfaController,
        SetupController,
        UsersController,
        TokensController,
        FilesController,
        ModulesController,
        ...syncControllers,
        ...restControllers,
        McpController,
        OAuthWellKnownController,
        OAuthTokenController,
        OAuthAuthorizeController,
        CloudController,
        ...extraControllers,
      ],
      providers: [
        { provide: DB, useValue: db },
        { provide: AUTH_OPTS, useValue: auth },
        { provide: FILES_OPTS, useValue: files },
        { provide: PUSH_OPTS, useValue: push },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: ModuleGuard },
        { provide: COLLAB_OPTS, useValue: defaultCollabOpts() },
        CollabService,
        CloudService,
        JobsService,
        CoreService,
        { provide: CORE, useExisting: CoreService },
        ...syncProviders,
        ...restProviders,
      ],
    };
  }
}
