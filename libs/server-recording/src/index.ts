export { ServerRecordingModule } from './lib/server-recording.module';
export {
  RecordingService,
  buildRecorderArgs,
  DEFAULT_READY_TIMEOUT_MS,
} from './lib/recording.service';
export type {
  RecordRunOptions,
  RecordedFile,
  RecordedMedia,
  RecordingOps,
  PreviewHandle,
} from './lib/recording.service';
