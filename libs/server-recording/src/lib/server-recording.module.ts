import { Module } from '@nestjs/common';
import { RecordingService } from './recording.service';

/**
 * Provides {@link RecordingService}. Relies on the global `ConfigModule` (set up
 * by the app) for `RECORD_SCRIPT_PATH`. Imported by the runs module so a run can
 * record its app on settling to `awaiting_review`.
 */
@Module({
  providers: [RecordingService],
  exports: [RecordingService],
})
export class ServerRecordingModule {}
