import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  MeetingPlatform,
  Platform,
  Prisma,
  RecordingSource,
} from '@/generated/prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import type { AuthContext } from '@/auth/types/auth-context.interface';
import { MinuteService as LarkMinuteService } from '@/lark/services/meeting-recording.service';
import {
  ImportMinuteTranscriptDto,
  ImportMinuteTranscriptResponseDto,
  ImportMinuteTxtFileDto,
  MinuteImportParseWarningDto,
  UploadedTranscriptFile,
} from '../dto/minute-import.dto';
import { parseFeishuTranscriptTxt } from '../utils/feishu-transcript-txt.parser';

const SEGMENT_BATCH_SIZE = 500;
const TIME_MISMATCH_WINDOW_MS = 6 * 60 * 60 * 1000; // 6 hours

interface NormalizedSegment {
  startTimeMs: number;
  endTimeMs: number;
  text: string;
  speakerName: string | null;
  speakerUnionId: string | null;
  speakerUserId: string | null;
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
    // Strip query string and fragment so temporary tokens/tickets in URLs are never persisted
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return null;
  }
}

function countCodePoints(value: string): number {
  return Array.from(value).length;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

@Injectable()
export class MinuteImportService {
  private readonly logger = new Logger(MinuteImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly larkMinuteService?: LarkMinuteService,
  ) {}

  async importTranscriptTxtFile(
    dto: ImportMinuteTxtFileDto,
    file: UploadedTranscriptFile | undefined,
    orgId: string,
    auth?: AuthContext,
  ): Promise<ImportMinuteTranscriptResponseDto> {
    if (!file?.buffer || file.buffer.length === 0) {
      throw new BadRequestException('请上传非空的 .txt 逐字稿文件');
    }
    if (
      file.originalname &&
      !file.originalname.toLowerCase().endsWith('.txt')
    ) {
      throw new BadRequestException('仅支持上传 .txt 格式的逐字稿文件');
    }
    if (file.buffer.includes(0)) {
      throw new BadRequestException(
        '上传文件包含二进制内容，请提供 UTF-8 编码的 .txt 文本文件',
      );
    }

    const rawText = file.buffer.toString('utf8');
    return this.importTranscript({ ...dto, rawText }, orgId, auth);
  }

  async importTranscript(
    dto: ImportMinuteTranscriptDto,
    orgId: string,
    auth?: AuthContext,
  ): Promise<ImportMinuteTranscriptResponseDto> {
    const sourcePlatform = dto.sourcePlatform ?? MeetingPlatform.FEISHU;
    const minuteToken = dto.minuteToken?.trim();
    const externalRecordId = (dto.externalRecordId ?? minuteToken ?? '').trim();
    const onDuplicate = dto.onDuplicate ?? 'skip';

    if (minuteToken && sourcePlatform !== MeetingPlatform.FEISHU) {
      throw new BadRequestException('minuteToken 仅支持 FEISHU 来源');
    }
    if (
      minuteToken &&
      dto.externalRecordId &&
      dto.externalRecordId.trim() !== minuteToken
    ) {
      throw new BadRequestException(
        '同时提供 minuteToken 与 externalRecordId 时，两者必须一致',
      );
    }

    if (!externalRecordId || countCodePoints(externalRecordId) > 100) {
      throw new BadRequestException(
        'externalRecordId 必须为 1–100 个字符的非空字符串',
      );
    }

    const hasSegments = Array.isArray(dto.segments) && dto.segments.length > 0;
    const hasRawText =
      typeof dto.rawText === 'string' && dto.rawText.trim().length > 0;
    const fetchFromFeishu = Boolean(minuteToken);

    if ([hasSegments, hasRawText, fetchFromFeishu].filter(Boolean).length > 1) {
      throw new BadRequestException(
        'minuteToken、segments 与 rawText 只能选择一种导入方式',
      );
    }
    if (!hasSegments && !hasRawText && !fetchFromFeishu) {
      throw new BadRequestException(
        '请提供 minuteToken、segments 或 rawText；直接读取飞书需要当前组织已配置并获准访问妙记的企业应用',
      );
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

    // 跨会议冲突校验：同一组织下同一外部记录不能关联到另一场未删除会议
    const otherMeetingMinute = await this.prisma.minute.findFirst({
      where: {
        sourcePlatform,
        externalId: externalRecordId,
        deletedAt: null,
        meeting: { orgId, deletedAt: null },
        NOT: { meetingId: meeting.id },
      },
      select: { id: true, meetingId: true },
    });
    if (otherMeetingMinute) {
      throw new ConflictException(
        `该外部录制记录已关联到当前组织下的其他会议（minuteId=${otherMeetingMinute.id}, meetingId=${otherMeetingMinute.meetingId}），不能重复关联到不同会议`,
      );
    }

    const existing = await this.findExistingForMeeting(
      sourcePlatform,
      externalRecordId,
      meeting.id,
    );
    if (existing && onDuplicate === 'skip') {
      const existingTranscript = existing.transcripts[0] ?? null;
      const existingSegmentCount = existingTranscript?._count.segments ?? 0;
      this.logger.log(
        `Skipped duplicate minute import orgId=${orgId} meetingId=${meeting.id} sourcePlatform=${sourcePlatform} minuteId=${existing.id}`,
      );
      return {
        status: 'skipped',
        minuteId: existing.id,
        transcriptId: existingTranscript?.id ?? null,
        meetingId: meeting.id,
        sourcePlatform,
        externalRecordId,
        segmentCount: existingSegmentCount,
        parseWarnings: [],
      };
    }

    let inputDto = dto;
    if (fetchFromFeishu) {
      try {
        if (!this.larkMinuteService) {
          throw new BadGatewayException('飞书逐字稿读取服务未配置');
        }
        const rawText = await this.larkMinuteService.getTranscript(
          minuteToken!,
          orgId,
        );
        inputDto = { ...dto, rawText };
      } catch (error) {
        if (error instanceof HttpException) throw error;
        const details = error as {
          code?: number;
          response?: { data?: { code?: number } };
        };
        const feishuCode = details?.response?.data?.code ?? details?.code;
        if (feishuCode === 2091005 || feishuCode === 403) {
          throw new ForbiddenException(
            '飞书拒绝读取此妙记。请管理员为组织级飞书应用开通“导出文字转录”权限并检查应用数据范围，或确认该妙记已授权给应用。',
          );
        }
        if (feishuCode === 2091002 || feishuCode === 404) {
          throw new NotFoundException('飞书中找不到此妙记，请核对 minuteToken');
        }
        if (feishuCode === 2091003) {
          throw new BadRequestException('飞书妙记的转写尚未生成，请稍后重试');
        }
        throw new BadGatewayException(
          '读取飞书妙记失败，请检查组织级应用配置和飞书权限后重试',
        );
      }
    }

    const { segments: normalizedSegments, parseWarnings } =
      this.normalizeInputSegments(inputDto, hasSegments);

    try {
      const result = await this.persistImport({
        dto,
        orgId,
        meetingId: meeting.id,
        sourcePlatform,
        externalRecordId,
        existingMinuteId: existing?.id ?? null,
        existingMetadata: existing?.metadata ?? null,
        normalizedSegments,
        parseWarnings,
        inputFormat: fetchFromFeishu
          ? 'feishu_api'
          : hasSegments
            ? 'structured'
            : 'txt',
        auth,
      });

      this.logger.log(
        `Imported minute transcript orgId=${orgId} meetingId=${meeting.id} sourcePlatform=${sourcePlatform} status=${result.status} minuteId=${result.minuteId} segments=${result.segmentCount}`,
      );
      return result;
    } catch (error: unknown) {
      if (isUniqueConstraintError(error) && onDuplicate === 'skip') {
        const concurrent = await this.findExistingForMeeting(
          sourcePlatform,
          externalRecordId,
          meeting.id,
        );
        if (concurrent) {
          const transcript = concurrent.transcripts[0] ?? null;
          return {
            status: 'skipped',
            minuteId: concurrent.id,
            transcriptId: transcript?.id ?? null,
            meetingId: meeting.id,
            sourcePlatform,
            externalRecordId,
            segmentCount: transcript?._count.segments ?? 0,
            parseWarnings: [],
          };
        }
      }
      if (isUniqueConstraintError(error)) {
        throw new ConflictException(
          '检测到同一外部录制记录的并发导入冲突，请重试',
        );
      }
      throw error;
    }
  }

  private normalizeInputSegments(
    dto: ImportMinuteTranscriptDto,
    hasSegments: boolean,
  ): {
    segments: NormalizedSegment[];
    parseWarnings: MinuteImportParseWarningDto[];
  } {
    if (hasSegments) {
      const normalized = dto.segments!.map((seg, index) => {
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
          speakerName: seg.speakerName?.trim() || null,
          speakerUnionId: seg.speakerUnionId?.trim() || null,
          speakerUserId: seg.speakerUserId?.trim() || null,
          confidence: seg.confidence ?? null,
        };
      });

      // Preserve chronological order stably
      normalized.sort((a, b) => a.startTimeMs - b.startTimeMs);
      return { segments: normalized, parseWarnings: [] };
    }

    const parsed = parseFeishuTranscriptTxt(dto.rawText!, {
      allowPartialTxtParse: dto.allowPartialTxtParse ?? false,
    });
    const normalized: NormalizedSegment[] = parsed.segments.map((seg) => ({
      startTimeMs: seg.startTimeMs,
      endTimeMs: seg.endTimeMs,
      text: seg.text,
      speakerName: seg.speakerName,
      speakerUnionId: null,
      speakerUserId: null,
      confidence: null,
    }));
    normalized.sort((a, b) => a.startTimeMs - b.startTimeMs);
    return { segments: normalized, parseWarnings: parsed.warnings };
  }

  private async findExistingForMeeting(
    sourcePlatform: MeetingPlatform,
    externalRecordId: string,
    meetingId: string,
  ) {
    return this.prisma.minute.findFirst({
      where: {
        sourcePlatform,
        externalId: externalRecordId,
        meetingId,
        deletedAt: null,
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
  }

  private async persistImport(params: {
    dto: ImportMinuteTranscriptDto;
    orgId: string;
    meetingId: string;
    sourcePlatform: MeetingPlatform;
    externalRecordId: string;
    existingMinuteId: string | null;
    existingMetadata: Prisma.JsonValue | null;
    normalizedSegments: NormalizedSegment[];
    parseWarnings: MinuteImportParseWarningDto[];
    inputFormat: 'structured' | 'txt' | 'feishu_api';
    auth?: AuthContext;
  }): Promise<ImportMinuteTranscriptResponseDto> {
    const {
      dto,
      meetingId,
      sourcePlatform,
      externalRecordId,
      existingMinuteId,
      existingMetadata,
      normalizedSegments,
      parseWarnings,
      inputFormat,
      auth,
    } = params;

    const now = new Date();
    const sanitizedUrl = sanitizeSourceUrl(dto.sourceUrl);
    const language = dto.language?.trim() || 'zh-CN';
    const transcriptSource = `${sourcePlatform.toLowerCase()}-minutes:${externalRecordId}`;

    const baseMetadata =
      existingMetadata &&
      typeof existingMetadata === 'object' &&
      !Array.isArray(existingMetadata)
        ? (existingMetadata as Record<string, unknown>)
        : {};

    const importAudit = {
      sourcePlatform,
      externalRecordId,
      sourceUrl: sanitizedUrl,
      inputFormat,
      importedAt: now.toISOString(),
      importedByUserId: auth?.userId ?? null,
      importedByAuthMethod: auth?.authMethod ?? null,
      importedByApiKeyId: auth?.apiKeyId ?? null,
      importedByOauthClientId: auth?.oauthClientId ?? null,
      segmentCount: normalizedSegments.length,
      parseWarnings: parseWarnings.map((w) => ({
        lineNumber: w.lineNumber,
        reason: w.reason,
      })),
    };

    const mergedMetadata = {
      ...baseMetadata,
      importAudit,
    } as Prisma.InputJsonValue;

    const userPlatform = MEETING_TO_USER_PLATFORM[sourcePlatform];

    return this.prisma.$transaction(
      async (tx) => {
        // 仅当显式传入平台唯一身份（speakerUnionId）时才关联 PlatformUser，绝不自动绑定本地 User
        const speakerIdByUnionId = new Map<string, string>();
        for (const seg of normalizedSegments) {
          if (
            !seg.speakerUnionId ||
            speakerIdByUnionId.has(seg.speakerUnionId)
          ) {
            continue;
          }
          const platformUser = await tx.platformUser.upsert({
            where: {
              unique_platform_union_user: {
                platform: userPlatform,
                ptUnionId: seg.speakerUnionId,
              },
            },
            create: {
              platform: userPlatform,
              ptUnionId: seg.speakerUnionId,
              ptUserId: seg.speakerUserId ?? undefined,
              displayName: seg.speakerName ?? undefined,
              lastSeenAt: now,
            },
            update: {
              ...(seg.speakerName ? { displayName: seg.speakerName } : {}),
              ...(seg.speakerUserId ? { ptUserId: seg.speakerUserId } : {}),
              lastSeenAt: now,
              deletedAt: null,
            },
            select: { id: true },
          });
          speakerIdByUnionId.set(seg.speakerUnionId, platformUser.id);
        }

        let minuteId: string;
        if (existingMinuteId) {
          await tx.minute.update({
            where: { id: existingMinuteId },
            data: {
              source: RecordingSource.THIRD_PARTY,
              sourcePlatform,
              externalId: externalRecordId,
              startAt: dto.startAt ?? undefined,
              endAt: dto.endAt ?? undefined,
              errorMessage: null,
              metadata: mergedMetadata,
            },
          });
          minuteId = existingMinuteId;
        } else {
          const created = await tx.minute.create({
            data: {
              meetingId,
              externalId: externalRecordId,
              sourcePlatform,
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
              speakerId: seg.speakerUnionId
                ? (speakerIdByUnionId.get(seg.speakerUnionId) ?? null)
                : null,
              speakerName: seg.speakerName,
              startTimeMs: BigInt(seg.startTimeMs),
              endTimeMs: BigInt(seg.endTimeMs),
              text: seg.text,
              confidence: seg.confidence,
            })),
          });
        }

        return {
          status: existingMinuteId ? 'replaced' : 'created',
          minuteId,
          transcriptId,
          meetingId,
          sourcePlatform,
          externalRecordId,
          segmentCount: normalizedSegments.length,
          parseWarnings,
        };
      },
      { timeout: 30000 },
    );
  }
}
