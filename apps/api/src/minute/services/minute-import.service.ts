import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  MeetingPlatform,
  Platform,
  Prisma,
  RecordingSource,
} from '@/generated/prisma/client';
import { retryVersionTransaction } from '@/common/utils/prisma-transaction-retry';
import { PrismaService } from '@/prisma/prisma.service';
import type { AuthContext } from '@/auth/types/auth-context.interface';
import {
  ImportMinuteTranscriptDto,
  ImportMinuteTranscriptResponseDto,
} from '../dto/minute-import.dto';

const SEGMENT_BATCH_SIZE = 500;
const TIME_MISMATCH_WINDOW_MS = 6 * 60 * 60 * 1000;

interface NormalizedSegment {
  startTimeMs: number;
  endTimeMs: number;
  text: string;
  speakerId: string | null;
  speakerName: string | null;
  confidence: number | null;
}

const MEETING_TO_USER_PLATFORM: Record<MeetingPlatform, Platform> = {
  [MeetingPlatform.TENCENT_MEETING]: Platform.TENCENT_MEETING,
  [MeetingPlatform.ZOOM]: Platform.ZOOM,
  [MeetingPlatform.TEAMS]: Platform.TEAMS,
  [MeetingPlatform.DINGTALK]: Platform.DINGTALK,
  [MeetingPlatform.FEISHU]: Platform.FEISHU,
  [MeetingPlatform.WEBEX]: Platform.WEBEX,
  [MeetingPlatform.VOOV]: Platform.VOOV,
  [MeetingPlatform.OTHER]: Platform.OTHER,
};

function hasPermission(permissions: readonly string[], required: string) {
  if (permissions.includes('*') || permissions.includes(required)) {
    return true;
  }
  const [resource] = required.split(':');
  return Boolean(resource && permissions.includes(`${resource}:*`));
}

function sanitizeSourceUrl(rawUrl?: string): string | null {
  if (!rawUrl?.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return null;
  }
}

function countCodePoints(value: string): number {
  return Array.from(value).length;
}

@Injectable()
export class MinuteImportService {
  private readonly logger = new Logger(MinuteImportService.name);

  constructor(private readonly prisma: PrismaService) {}

  async importTranscript(
    dto: ImportMinuteTranscriptDto,
    orgId: string,
    auth?: AuthContext,
  ): Promise<ImportMinuteTranscriptResponseDto> {
    const sourcePlatform = dto.sourcePlatform ?? MeetingPlatform.FEISHU;
    const externalRecordId = dto.externalRecordId.trim();
    const onDuplicate = dto.onDuplicate ?? 'skip';

    if (!externalRecordId || countCodePoints(externalRecordId) > 100) {
      throw new BadRequestException(
        'externalRecordId 必须为 1–100 个字符的非空字符串',
      );
    }

    if (!Array.isArray(dto.segments) || dto.segments.length === 0) {
      throw new BadRequestException('segments 必须是非空数组');
    }

    if (
      dto.startAt &&
      dto.endAt &&
      dto.endAt.getTime() < dto.startAt.getTime()
    ) {
      throw new BadRequestException('录制结束时间不能早于开始时间');
    }

    if (
      onDuplicate === 'replace' &&
      auth &&
      !hasPermission(auth.permissions, 'minute:update')
    ) {
      throw new ForbiddenException(
        '覆盖更新已有录制转写需要 minute:update 权限',
      );
    }

    const normalizedSegments = this.normalizeInputSegments(dto);

    const meeting = await this.prisma.meeting.findFirst({
      where: { id: dto.meetingId, orgId, deletedAt: null },
      select: {
        id: true,
        platform: true,
        startAt: true,
        scheduledStartAt: true,
      },
    });
    if (!meeting) {
      throw new NotFoundException('当前组织下找不到目标会议');
    }

    if (meeting.platform !== sourcePlatform) {
      throw new BadRequestException(
        `目标会议平台为 ${meeting.platform}，与导入来源平台 ${sourcePlatform} 不匹配`,
      );
    }

    const meetingRefTime = meeting.startAt ?? meeting.scheduledStartAt;
    if (dto.startAt && meetingRefTime && !dto.allowTimeMismatch) {
      const diffMs = Math.abs(dto.startAt.getTime() - meetingRefTime.getTime());
      if (diffMs > TIME_MISMATCH_WINDOW_MS) {
        throw new BadRequestException(
          '录制开始时间与目标会议时间偏差超过 6 小时，请核对是否选择了正确的会议；如已确认无误，请设置 allowTimeMismatch=true',
        );
      }
    }

    const now = new Date();
    const sanitizedUrl = sanitizeSourceUrl(dto.sourceUrl);
    const language = dto.language?.trim() || 'zh-CN';
    const transcriptSource = `${sourcePlatform.toLowerCase()}-minutes:${externalRecordId}`;
    const userPlatform = MEETING_TO_USER_PLATFORM[sourcePlatform];

    const result = await retryVersionTransaction(() =>
      this.prisma.$transaction(
        async (tx) => {
          // 跨会议冲突校验：同一组织、同一平台下同一外部记录不能重复关联到另一场会议
          const otherMeetingMinute = await tx.minute.findFirst({
            where: {
              externalId: externalRecordId,
              deletedAt: null,
              meeting: { orgId, platform: sourcePlatform, deletedAt: null },
              NOT: { meetingId: meeting.id },
            },
            select: { id: true, meetingId: true },
          });
          if (otherMeetingMinute) {
            throw new ConflictException(
              `该外部录制记录已关联到当前组织下的其他会议（minuteId=${otherMeetingMinute.id}, meetingId=${otherMeetingMinute.meetingId}），不能重复关联到不同会议`,
            );
          }

          const existing = await tx.minute.findFirst({
            where: {
              externalId: externalRecordId,
              meetingId: meeting.id,
              deletedAt: null,
              meeting: { orgId, platform: sourcePlatform, deletedAt: null },
            },
            select: {
              id: true,
              metadata: true,
              transcripts: {
                orderBy: { createdAt: 'desc' },
                take: 1,
                select: {
                  id: true,
                  _count: { select: { segments: true } },
                },
              },
            },
          });

          if (existing && onDuplicate === 'skip') {
            const existingTranscript = existing.transcripts[0] ?? null;
            return {
              status: 'skipped' as const,
              minuteId: existing.id,
              transcriptId: existingTranscript?.id ?? null,
              meetingId: meeting.id,
              sourcePlatform,
              externalRecordId,
              segmentCount: existingTranscript?._count.segments ?? 0,
            };
          }

          // 校验显式传入的 speakerId（PlatformUser.id）存在且与当前会议平台一致
          const uniqueSpeakerIds = Array.from(
            new Set(
              normalizedSegments
                .map((seg) => seg.speakerId)
                .filter((id): id is string => Boolean(id)),
            ),
          );
          const speakerDisplayNameById = new Map<string, string | null>();
          if (uniqueSpeakerIds.length > 0) {
            const platformUsers = await tx.platformUser.findMany({
              where: {
                id: { in: uniqueSpeakerIds },
                platform: userPlatform,
                deletedAt: null,
              },
              select: { id: true, displayName: true },
            });
            for (const pu of platformUsers) {
              speakerDisplayNameById.set(pu.id, pu.displayName ?? null);
            }
            const missingIds = uniqueSpeakerIds.filter(
              (id) => !speakerDisplayNameById.has(id),
            );
            if (missingIds.length > 0) {
              throw new BadRequestException(
                `找不到与平台 ${sourcePlatform} 匹配的 speakerId：${missingIds.join(', ')}`,
              );
            }
          }

          const baseMetadata =
            existing?.metadata &&
            typeof existing.metadata === 'object' &&
            !Array.isArray(existing.metadata)
              ? (existing.metadata as Record<string, unknown>)
              : {};

          const mergedMetadata = {
            ...baseMetadata,
            importAudit: {
              sourcePlatform,
              externalRecordId,
              sourceUrl: sanitizedUrl,
              importedAt: now.toISOString(),
              importedByUserId: auth?.userId ?? null,
              importedByAuthMethod: auth?.authMethod ?? null,
              importedByApiKeyId: auth?.apiKeyId ?? null,
              importedByOauthClientId: auth?.oauthClientId ?? null,
              segmentCount: normalizedSegments.length,
            },
          } as Prisma.InputJsonValue;

          let minuteId: string;
          if (existing) {
            await tx.minute.update({
              where: { id: existing.id },
              data: {
                source: RecordingSource.THIRD_PARTY,
                externalId: externalRecordId,
                startAt: dto.startAt ?? undefined,
                endAt: dto.endAt ?? undefined,
                errorMessage: null,
                metadata: mergedMetadata,
              },
            });
            minuteId = existing.id;
          } else {
            const created = await tx.minute.create({
              data: {
                meetingId: meeting.id,
                externalId: externalRecordId,
                source: RecordingSource.THIRD_PARTY,
                startAt: dto.startAt ?? null,
                endAt: dto.endAt ?? null,
                metadata: mergedMetadata,
              },
              select: { id: true },
            });
            minuteId = created.id;
          }

          const existingTranscript = await tx.transcript.findFirst({
            where: { minuteId },
            orderBy: { createdAt: 'desc' },
            select: { id: true },
          });

          let transcriptId: string;
          if (existingTranscript) {
            await tx.transcript.update({
              where: { id: existingTranscript.id },
              data: {
                source: transcriptSource,
                language,
                status: 2,
                startedAt: dto.startAt ?? undefined,
                finishedAt: dto.endAt ?? now,
              },
            });
            await tx.transcriptSegment.deleteMany({
              where: { transcriptId: existingTranscript.id },
            });
            transcriptId = existingTranscript.id;
          } else {
            const createdTranscript = await tx.transcript.create({
              data: {
                minuteId,
                source: transcriptSource,
                language,
                status: 2,
                startedAt: dto.startAt ?? null,
                finishedAt: dto.endAt ?? now,
              },
              select: { id: true },
            });
            transcriptId = createdTranscript.id;
          }

          for (
            let i = 0;
            i < normalizedSegments.length;
            i += SEGMENT_BATCH_SIZE
          ) {
            const batch = normalizedSegments.slice(i, i + SEGMENT_BATCH_SIZE);
            await tx.transcriptSegment.createMany({
              data: batch.map((seg) => ({
                transcriptId,
                speakerId: seg.speakerId,
                speakerName:
                  seg.speakerName ??
                  (seg.speakerId
                    ? (speakerDisplayNameById.get(seg.speakerId) ?? null)
                    : null),
                startTimeMs: BigInt(seg.startTimeMs),
                endTimeMs: BigInt(seg.endTimeMs),
                text: seg.text,
                confidence: seg.confidence,
              })),
            });
          }

          return {
            status: existing ? ('replaced' as const) : ('created' as const),
            minuteId,
            transcriptId,
            meetingId: meeting.id,
            sourcePlatform,
            externalRecordId,
            segmentCount: normalizedSegments.length,
          };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          timeout: 30000,
        },
      ),
    );

    this.logger.log(
      `Minute import completed orgId=${orgId} meetingId=${meeting.id} sourcePlatform=${sourcePlatform} status=${result.status} minuteId=${result.minuteId} segments=${result.segmentCount}`,
    );
    return result;
  }

  private normalizeInputSegments(
    dto: ImportMinuteTranscriptDto,
  ): NormalizedSegment[] {
    const normalized = dto.segments.map((seg, index) => {
      const text = seg.text.trim();
      if (!text) {
        throw new BadRequestException(`第 ${index + 1} 条转写片段文本为空`);
      }
      if (seg.endTimeMs < seg.startTimeMs) {
        throw new BadRequestException(
          `第 ${index + 1} 条转写片段结束时间早于开始时间`,
        );
      }
      return {
        startTimeMs: seg.startTimeMs,
        endTimeMs: seg.endTimeMs,
        text,
        speakerId: seg.speakerId?.trim() || null,
        speakerName: seg.speakerName?.trim() || null,
        confidence: seg.confidence ?? null,
      };
    });

    normalized.sort((a, b) => a.startTimeMs - b.startTimeMs);
    return normalized;
  }
}
