import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GuestAuthGuard } from '@agents-hub/server-auth';
import { ServerCatalogModule } from '@agents-hub/server-catalog';
import { buildDataSourceOptions } from '@agents-hub/server-database';
import { ServerPermissionsModule } from '@agents-hub/server-permissions';
import { ServerRealtimeModule } from '@agents-hub/server-realtime';
import { ServerRunsModule } from '@agents-hub/server-runs';
import { ServerSchedulesModule } from '@agents-hub/server-schedules';
import { ServerSettingsModule } from '@agents-hub/server-settings';
import { ServerStatsModule } from '@agents-hub/server-stats';
import { ServerWorkflowsModule } from '@agents-hub/server-workflows';
import { CorrelationIdMiddleware } from './common/correlation-id.middleware';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { HealthModule } from './health/health.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    EventEmitterModule.forRoot(),
    TypeOrmModule.forRootAsync({
      // ConfigModule.forRoot has already loaded .env into process.env; the lib
      // reads its DATABASE_PATH (or the local default) from that env map.
      useFactory: () => buildDataSourceOptions(process.env),
    }),
    HealthModule,
    ServerSettingsModule,
    ServerCatalogModule,
    ServerRunsModule,
    ServerRealtimeModule,
    ServerPermissionsModule,
    ServerStatsModule,
    ServerSchedulesModule,
    ServerWorkflowsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: GuestAuthGuard },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Mint + attach a correlation id to every incoming request.
    consumer.apply(CorrelationIdMiddleware).forRoutes('*');
  }
}
