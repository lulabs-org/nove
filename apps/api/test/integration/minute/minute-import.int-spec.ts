import { randomUUID } from 'node:crypto';
import * as request from 'supertest';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import { validationPipeOptions } from '@/configs/app.config';
import {
  MeetingPlatform,
  Platform,
  RecordingSource,
} from '@/generated/prisma/client';
import { MinuteController } from '@/minute/controllers/minute.controller';
import { ImportMinuteTranscriptResponseDto } from '@/minute/dto/minute-import.dto';
import { TranscriptJsonResponseDto } from '@/minute/dto/transcript.dto';
import { MinuteRepository } from '@/minute/repositories/minute.repository';
import { TranscriptRepository } from '@/minute/repositories/transcript.repository';
import { MinuteFileDriveService } from '@/minute/services/minute-file-drive.service';
import { MinuteImportService } from '@/minute/services/minute-import.service';
import { MinuteService } from '@/minute/services/minute.service';
import { TranscriptService } from '@/minute/services/transcript.service';
import { PrismaService } from '@/prisma/prisma.service';

describe('Feishu minute transcript import with PostgreSQL', () => {
  let prisma: PrismaService;
  let app: NestExpressApplication;
  let http: ReturnType<typeof request>;
  let orgId: string;
  let otherOrgId: string;
  let feishuMeetingId: string;
  let secondFeishuMeetingId: string;
  let tencentMeetingId: string;
  let feishuSpeakerId: string;
  let tencentSpeakerId: string;
  let callerOrgId: string;
  let callerPermissions: string[];
  const fixture = randomUUID();

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();

    const createOrg = (label: string) =>
      prisma.org.create({ data: { name: label, code: `${fixture}-${label}` } });
    const createMeeting = (
      targetOrgId: string,
      platform: MeetingPlatform,
      title: string,
      startAt: string,
    ) =>
      prisma.meeting.create({
        data: {
          orgId: targetOrgId,
          platform,
          meetingId: `${fixture}-${title}`,
          title,
          startAt: new Date(startAt),
        },
      });

    orgId = (await createOrg('主组织')).id;
    otherOrgId = (await createOrg('其他组织')).id;
    feishuMeetingId = (
      await createMeeting(
        orgId,
        MeetingPlatform.FEISHU,
        '飞书周会 A',
        '2026-12-01T08:00:00Z',
      )
    ).id;
    secondFeishuMeetingId = (
      await createMeeting(
        orgId,
        MeetingPlatform.FEISHU,
        '飞书周会 B',
        '2026-12-01T08:00:00Z',
      )
    ).id;
    tencentMeetingId = (
      await createMeeting(
        orgId,
        MeetingPlatform.TENCENT_MEETING,
        '腾讯周会',
        '2026-12-01T08:00:00Z',
      )
    ).id;

    feishuSpeakerId = (
      await prisma.platformUser.create({
        data: {
          platform: Platform.FEISHU,
          ptUnionId: `on_feishu_${fixture}`,
          displayName: '张三',
        },
      })
    ).id;
    tencentSpeakerId = (
      await prisma.platformUser.create({
        data: {
          platform: Platform.TENCENT_MEETING,
          ptUnionId: `tm_user_${fixture}`,
          displayName: '李四',
        },
      })
    ).id;

    const module = await Test.createTestingModule({
      controllers: [MinuteController],
      providers: [
        { provide: PrismaService, useValue: prisma },
        MinuteRepository,
        TranscriptRepository,
        MinuteService,
        TranscriptService,
        MinuteImportService,
        {
          provide: MinuteFileDriveService,
          useValue: { list: jest.fn(), attach: jest.fn() },
        },
      ],
    }).compile();

    app = module.createNestApplication<NestExpressApplication>({
      rawBody: true,
    });
    app.useBodyParser('json', { limit: '20mb' });

    callerOrgId = orgId;
    callerPermissions = [
      'meeting:read',
      'minute:read',
      'minute:create',
      'minute:update',
    ];
    app.use((req: unknown, _res: unknown, next: () => void) => {
      Object.assign(req as object, {
        authContext: {
          authMethod: 'jwt',
          userId: 'user_int_test',
          orgId: callerOrgId,
          permissions: callerPermissions,
        },
      });
      next();
    });
    app.useGlobalPipes(new ValidationPipe(validationPipeOptions));
    await app.init();
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    try {
      if (app) await app.close();
      const meetingIds = [
        feishuMeetingId,
        secondFeishuMeetingId,
        tencentMeetingId,
      ].filter(Boolean);
      const minutes = await prisma.minute.findMany({
        where: { meetingId: { in: meetingIds } },
        select: { id: true },
      });
      const minuteIds = minutes.map((m) => m.id);
      if (minuteIds.length > 0) {
        await prisma.transcript.deleteMany({
          where: { minuteId: { in: minuteIds } },
        });
        await prisma.minute.deleteMany({ where: { id: { in: minuteIds } } });
      }
      const speakerIds = [feishuSpeakerId, tencentSpeakerId].filter(Boolean);
      if (speakerIds.length > 0) {
        await prisma.platformUser.deleteMany({
          where: { id: { in: speakerIds } },
        });
      }
      await prisma.meeting.deleteMany({ where: { id: { in: meetingIds } } });
      await prisma.org.deleteMany({
        where: { id: { in: [orgId, otherOrgId].filter(Boolean) } },
      });
    } finally {
      await prisma.$disconnect();
    }
  });

  it('imports a long structured transcript with speakerId and reads it back via existing minute APIs', async () => {
    const totalSegments = 620;
    const segments = Array.from({ length: totalSegments }, (_, idx) => ({
      startTimeMs: idx * 3000,
      endTimeMs: idx * 3000 + 2500,
      ...(idx % 2 === 0
        ? { speakerId: feishuSpeakerId }
        : { speakerName: '外部嘉宾' }),
      text: `第 ${idx + 1} 段逐字稿内容，用于验证长会议不会截断。`,
    }));
    const token = `obcn_${fixture.slice(0, 12)}`;

    const importRes = await http
      .post('/minutes/import')
      .send({
        meetingId: feishuMeetingId,
        sourcePlatform: MeetingPlatform.FEISHU,
        externalRecordId: token,
        startAt: '2026-12-01T08:05:00Z',
        sourceUrl: `https://example.feishu.cn/minutes/${token}?ticket=should-be-stripped`,
        segments,
      })
      .expect(200);

    const importBody = importRes.body as ImportMinuteTranscriptResponseDto;
    expect(importBody).toMatchObject({
      status: 'created',
      meetingId: feishuMeetingId,
      sourcePlatform: MeetingPlatform.FEISHU,
      externalRecordId: token,
      segmentCount: totalSegments,
    });
    const minuteId = importBody.minuteId;

    // 1. Read back via GET /minutes?meetingId=...
    const listRes = await http
      .get('/minutes')
      .query({ meetingId: feishuMeetingId })
      .expect(200);
    const listBody = listRes.body as {
      total: number;
      data: Array<{
        id: string;
        externalId: string;
        source: RecordingSource;
        metadata: { importAudit: { sourceUrl: string } };
      }>;
    };
    expect(listBody.total).toBe(1);
    expect(listBody.data[0]).toMatchObject({
      id: minuteId,
      externalId: token,
      source: RecordingSource.THIRD_PARTY,
    });
    expect(listBody.data[0].metadata.importAudit.sourceUrl).toBe(
      `https://example.feishu.cn/minutes/${token}`,
    );

    // 2. Read back via GET /minutes/:id/transcript
    const transcriptRes = await http
      .get(`/minutes/${minuteId}/transcript`)
      .query({ includeLocalUser: 'true' })
      .expect(200);
    const transcriptBody = transcriptRes.body as TranscriptJsonResponseDto;
    expect(transcriptBody.data).toHaveLength(totalSegments);
    expect(transcriptBody.data[0]).toMatchObject({
      speakerName: '张三',
      startTime: '00:00:00',
      text: '第 1 段逐字稿内容，用于验证长会议不会截断。',
      user: null,
    });
    expect(transcriptBody.data[0].platformUser?.id).toBe(feishuSpeakerId);
    expect(transcriptBody.data[1]).toMatchObject({
      speakerName: '外部嘉宾',
      platformUser: null,
      user: null,
    });
    expect(transcriptBody.data[totalSegments - 1].text).toBe(
      `第 ${totalSegments} 段逐字稿内容，用于验证长会议不会截断。`,
    );

    // 3. Read back via GET /minutes/:id/transcript/text
    const textRes = await http
      .get(`/minutes/${minuteId}/transcript/text`)
      .expect(200);
    const textBody = textRes.body as { text: string };
    expect(textBody.text).toContain('第 1 段逐字稿内容');
    expect(textBody.text).toContain(`第 ${totalSegments} 段逐字稿内容`);

    // 4. Duplicate import with default skip does not create a second minute
    const skipRes = await http
      .post('/minutes/import')
      .send({
        meetingId: feishuMeetingId,
        sourcePlatform: MeetingPlatform.FEISHU,
        externalRecordId: token,
        segments: segments.slice(0, 2),
      })
      .expect(200);
    expect(skipRes.body as ImportMinuteTranscriptResponseDto).toMatchObject({
      status: 'skipped',
      minuteId,
      segmentCount: totalSegments,
    });

    // 5. Same minute_token on a different meeting in same org returns 409
    await http
      .post('/minutes/import')
      .send({
        meetingId: secondFeishuMeetingId,
        sourcePlatform: MeetingPlatform.FEISHU,
        externalRecordId: token,
        segments: segments.slice(0, 1),
      })
      .expect(409);

    // 6. Duplicate import with replace updates segments cleanly
    const replaceRes = await http
      .post('/minutes/import')
      .send({
        meetingId: feishuMeetingId,
        sourcePlatform: MeetingPlatform.FEISHU,
        externalRecordId: token,
        onDuplicate: 'replace',
        segments: [
          {
            startTimeMs: 0,
            endTimeMs: 5000,
            speakerId: feishuSpeakerId,
            text: '覆盖更新后的完整逐字稿。',
          },
        ],
      })
      .expect(200);
    expect(replaceRes.body as ImportMinuteTranscriptResponseDto).toMatchObject({
      status: 'replaced',
      minuteId,
      segmentCount: 1,
    });
    const replacedTranscript = await http
      .get(`/minutes/${minuteId}/transcript`)
      .expect(200);
    const replacedBody = replacedTranscript.body as TranscriptJsonResponseDto;
    expect(replacedBody.data).toHaveLength(1);
    expect(replacedBody.data[0].text).toBe('覆盖更新后的完整逐字稿。');

    // 7. Rejects speakerId from another platform
    await http
      .post('/minutes/import')
      .send({
        meetingId: secondFeishuMeetingId,
        sourcePlatform: MeetingPlatform.FEISHU,
        externalRecordId: `obcn_wrong_speaker_${fixture.slice(0, 8)}`,
        segments: [
          {
            startTimeMs: 0,
            endTimeMs: 1000,
            speakerId: tencentSpeakerId,
            text: '跨平台说话人 ID 校验',
          },
        ],
      })
      .expect(400);

    // 8. Platform mismatch & org isolation
    await http
      .post('/minutes/import')
      .send({
        meetingId: tencentMeetingId,
        sourcePlatform: MeetingPlatform.FEISHU,
        externalRecordId: `obcn_wrong_plat_${fixture.slice(0, 8)}`,
        segments: [
          {
            startTimeMs: 0,
            endTimeMs: 1000,
            speakerName: '张三',
            text: '测试',
          },
        ],
      })
      .expect(400);

    callerOrgId = otherOrgId;
    await http
      .post('/minutes/import')
      .send({
        meetingId: feishuMeetingId,
        sourcePlatform: MeetingPlatform.FEISHU,
        externalRecordId: `obcn_other_org_${fixture.slice(0, 8)}`,
        segments: [
          {
            startTimeMs: 0,
            endTimeMs: 1000,
            speakerName: '张三',
            text: '测试',
          },
        ],
      })
      .expect(404);
    await http.get(`/minutes/${minuteId}/transcript`).expect(404);
    callerOrgId = orgId;
  });
});
