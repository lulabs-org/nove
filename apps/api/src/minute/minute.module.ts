import { Module } from '@nestjs/common';
import { MinuteController } from './controllers/minute.controller';
import { MinuteSummaryController } from './controllers/minute-summary.controller';
import { SpeakerSummaryController } from './controllers/speaker-summary.controller';
import { PlatformUserTranscriptController } from './controllers/platform-user-transcript.controller';
import { MinuteService } from './services/minute.service';
import { MinuteSummaryService } from './services/minute-summary.service';
import { SpeakerSummaryCrudService } from './services/speaker-summary-crud.service';
import { SpeakerSummaryService } from './services/speaker-summary.service';
import { TranscriptService } from './services/transcript.service';
import { PlatformUserTranscriptService } from './services/platform-user-transcript.service';
import { MinuteRepository } from './repositories/minute.repository';
import { MinuteSummaryRepository } from './repositories/minute-summary.repository';
import { SpeakerSummaryRepository } from './repositories/speaker-summary.repository';
import { MinuteFileRepository } from './repositories/minute-file.repository';
import { TranscriptRepository } from './repositories/transcript.repository';
import { PlatformUserTranscriptRepository } from './repositories/platform-user-transcript.repository';
import { LlmModule } from '@/llm/llm.module';
import { PrismaModule } from '@/prisma/prisma.module';
import { HttpModule } from '@nestjs/axios';
import { DriveModule } from '@/drive/drive.module';
import { MinuteFileDriveService } from './services/minute-file-drive.service';
import { MinuteImportService } from './services/minute-import.service';
import { LarkModule } from '@/lark/lark.module';

@Module({
  imports: [PrismaModule, LlmModule, HttpModule, DriveModule, LarkModule],
  controllers: [
    MinuteController,
    MinuteSummaryController,
    SpeakerSummaryController,
    PlatformUserTranscriptController,
  ],
  providers: [
    MinuteService,
    MinuteSummaryService,
    SpeakerSummaryCrudService,
    SpeakerSummaryService,
    TranscriptService,
    PlatformUserTranscriptService,
    MinuteRepository,
    MinuteSummaryRepository,
    SpeakerSummaryRepository,
    MinuteFileRepository,
    TranscriptRepository,
    PlatformUserTranscriptRepository,
    MinuteFileDriveService,
    MinuteImportService,
  ],
  exports: [
    MinuteService,
    MinuteImportService,
    MinuteSummaryService,
    SpeakerSummaryCrudService,
    SpeakerSummaryService,
    TranscriptService,
    PlatformUserTranscriptService,
    MinuteRepository,
    MinuteSummaryRepository,
    SpeakerSummaryRepository,
    MinuteFileRepository,
    TranscriptRepository,
    PlatformUserTranscriptRepository,
  ],
})
export class MinuteModule {}
