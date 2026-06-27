import { Module } from '@nestjs/common';
import { RealtimeGateway } from './realtime.gateway';

/**
 * Realtime WebSocket fan-out. The gateway listens on the in-process event bus
 * (run.event / run.status) and pushes to subscribed `/ws` clients.
 */
@Module({
  providers: [RealtimeGateway],
})
export class ServerRealtimeModule {}
