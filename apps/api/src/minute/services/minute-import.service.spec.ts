import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MeetingPlatform, Platform } from '@/generated/prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import type { AuthContext } from '@/auth/types/auth-context.interface';
import { MinuteImportService } from './minute-import.service';
import { ImportMinuteTranscriptDto } from '../dto/minute-import.dto';

describe('MinuteImportService', () => {
  const orgId = 'org_1';
  const meetingId = 'c123456789012345678901234';
  const speakerId = 'c223456789012345678901234';
  const authWithCreate: AuthContext = {
    authMethod: 'jwt',
    userId: 'user_1',
    orgId,
    permissions: ['meeting:read', 'minute:create'],
  };
  const authWithUpdate: AuthContext = {
    ...authWithCreate,
    permissions: ['meeting:read', 'minute:create', 'minute:update'],
  };

  let prisma: {
    meeting: { findFirst: jest.Mock };
    $transaction: jest.Mock;
  };
  let service: MinuteImportService;

  const baseDto = (): ImportMinuteTranscriptDto => ({
    meetingId,
    sourcePlatform: MeetingPlatform.FEISHU,
    externalRecordId: 'obcn123456',
    segments: [
      {
        startTimeMs: 1000,
        endTimeMs: 4000,
        speakerId,
        text: '我们先确认方案边界。',
      },
    ],
    startAt: new Date('2026-12-01T08:05:00Z'),
    sourceUrl: 'https://example.feishu.cn/minutes/obcn123456?token=secret',
  });

  beforeEach(() => {
    prisma = {
      meeting: { findFirst: jest.fn() },
      $transaction: jest.fn(),
    };
    service = new MinuteImportService(prisma as unknown as PrismaService);
  });

  it('rejects when segments is empty or invalid', async () => {
    await expect(
      service.importTranscript(
        { ...baseDto(), segments: [] },
        orgId,
        authWithCreate,
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.importTranscript(
        {
          ...baseDto(),
          segments: [{ startTimeMs: 5000, endTimeMs: 1000, text: '倒序时间' }],
        },
        orgId,
        authWithCreate,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('requires minute:update permission when onDuplicate is replace', async () => {
    await expect(
      service.importTranscript(
        { ...baseDto(), onDuplicate: 'replace' },
        orgId,
        authWithCreate,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects when target meeting is not found in current organization', async () => {
    prisma.meeting.findFirst.mockResolvedValue(null);

    await expect(
      service.importTranscript(baseDto(), orgId, authWithCreate),
    ).rejects.toThrow(NotFoundException);
  });

  it('rejects when target meeting platform does not match sourcePlatform', async () => {
    prisma.meeting.findFirst.mockResolvedValue({
      id: meetingId,
      platform: MeetingPlatform.TENCENT_MEETING,
      startAt: new Date('2026-12-01T08:00:00Z'),
      scheduledStartAt: null,
    });

    await expect(
      service.importTranscript(baseDto(), orgId, authWithCreate),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects when recording startAt deviates by more than 6 hours unless allowTimeMismatch is true', async () => {
    prisma.meeting.findFirst.mockResolvedValue({
      id: meetingId,
      platform: MeetingPlatform.FEISHU,
      startAt: new Date('2026-11-28T08:00:00Z'),
      scheduledStartAt: null,
    });

    await expect(
      service.importTranscript(baseDto(), orgId, authWithCreate),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws ConflictException when externalRecordId is already bound to another meeting in the same org', async () => {
    prisma.meeting.findFirst.mockResolvedValue({
      id: meetingId,
      platform: MeetingPlatform.FEISHU,
      startAt: new Date('2026-12-01T08:00:00Z'),
      scheduledStartAt: null,
    });
    const tx = {
      minute: {
        findFirst: jest.fn().mockResolvedValueOnce({
          id: 'minute_other',
          meetingId: 'c999999999999999999999999',
        }),
      },
    };
    prisma.$transaction.mockImplementation(
      (fn: (client: typeof tx) => unknown) => fn(tx),
    );

    await expect(
      service.importTranscript(baseDto(), orgId, authWithCreate),
    ).rejects.toThrow(ConflictException);
  });

  it('skips duplicate import for the same meeting when onDuplicate is skip', async () => {
    prisma.meeting.findFirst.mockResolvedValue({
      id: meetingId,
      platform: MeetingPlatform.FEISHU,
      startAt: new Date('2026-12-01T08:00:00Z'),
      scheduledStartAt: null,
    });
    const tx = {
      minute: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({
            id: 'minute_existing',
            metadata: {},
            transcripts: [
              { id: 'transcript_existing', _count: { segments: 12 } },
            ],
          }),
        create: jest.fn(),
      },
    };
    prisma.$transaction.mockImplementation(
      (fn: (client: typeof tx) => unknown) => fn(tx),
    );

    const result = await service.importTranscript(
      baseDto(),
      orgId,
      authWithCreate,
    );
    expect(result).toEqual({
      status: 'skipped',
      minuteId: 'minute_existing',
      transcriptId: 'transcript_existing',
      meetingId,
      sourcePlatform: MeetingPlatform.FEISHU,
      externalRecordId: 'obcn123456',
      segmentCount: 12,
    });
    expect(tx.minute.create).not.toHaveBeenCalled();
  });

  it('rejects unknown or platform-mismatched speakerId', async () => {
    prisma.meeting.findFirst.mockResolvedValue({
      id: meetingId,
      platform: MeetingPlatform.FEISHU,
      startAt: new Date('2026-12-01T08:00:00Z'),
      scheduledStartAt: null,
    });
    const tx = {
      minute: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(null),
      },
      platformUser: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    prisma.$transaction.mockImplementation(
      (fn: (client: typeof tx) => unknown) => fn(tx),
    );

    await expect(
      service.importTranscript(baseDto(), orgId, authWithUpdate),
    ).rejects.toThrow(BadRequestException);
  });

  it('validates speakerId, backfills speakerName from PlatformUser, and strips URL query parameters', async () => {
    prisma.meeting.findFirst.mockResolvedValue({
      id: meetingId,
      platform: MeetingPlatform.FEISHU,
      startAt: new Date('2026-12-01T08:00:00Z'),
      scheduledStartAt: null,
    });

    const tx = {
      platformUser: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: speakerId, displayName: '张三' }]),
      },
      minute: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(null),
        create: jest.fn().mockResolvedValue({ id: 'minute_new' }),
      },
      transcript: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'transcript_new' }),
      },
      transcriptSegment: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    prisma.$transaction.mockImplementation(
      (fn: (client: typeof tx) => unknown) => fn(tx),
    );

    const result = await service.importTranscript(
      baseDto(),
      orgId,
      authWithUpdate,
    );
    expect(result).toMatchObject({
      status: 'created',
      minuteId: 'minute_new',
      transcriptId: 'transcript_new',
      segmentCount: 1,
    });

    expect(tx.platformUser.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: { in: [speakerId] },
          platform: Platform.FEISHU,
          deletedAt: null,
        },
      }),
    );
    const segmentCalls = tx.transcriptSegment.createMany.mock.calls as Array<
      [
        {
          data: Array<{ speakerId: string | null; speakerName: string | null }>;
        },
      ]
    >;
    expect(segmentCalls[0][0].data[0]).toMatchObject({
      speakerId,
      speakerName: '张三',
    });
    const minuteCreateCalls = tx.minute.create.mock.calls as Array<
      [{ data: { metadata: { importAudit: { sourceUrl: string } } } }]
    >;
    expect(minuteCreateCalls[0][0].data.metadata.importAudit.sourceUrl).toBe(
      'https://example.feishu.cn/minutes/obcn123456',
    );
  });
});
