import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { MeetingPlatform } from '@/generated/prisma/client';

export type MinuteImportDuplicateStrategy = 'skip' | 'replace';

export interface UploadedTranscriptFile {
  originalname?: string;
  mimetype?: string;
  size?: number;
  buffer?: Buffer;
}

function parseFormBoolean({ value }: { value: unknown }): unknown {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  if (value === '' || value === undefined || value === null) return undefined;
  return value;
}

function emptyToUndefined({ value }: { value: unknown }): unknown {
  return value === '' ? undefined : value;
}

export class ImportTranscriptSegmentDto {
  @ApiProperty({ description: '片段开始时间（毫秒）', example: 0 })
  @IsInt()
  @Min(0)
  startTimeMs: number;

  @ApiProperty({ description: '片段结束时间（毫秒）', example: 5200 })
  @IsInt()
  @Min(0)
  endTimeMs: number;

  @ApiProperty({ description: '片段文本内容' })
  @IsString()
  @IsNotEmpty()
  text: string;

  @ApiPropertyOptional({ description: '说话人显示名', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  speakerName?: string;

  @ApiPropertyOptional({
    description:
      '来源平台的说话人唯一标识（如飞书 union_id）；仅用于关联 PlatformUser，不会自动绑定 Nove 本地用户',
    maxLength: 128,
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  speakerUnionId?: string;

  @ApiPropertyOptional({
    description: '来源平台的说话人用户 ID（如飞书 open_id / user_id）',
    maxLength: 128,
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  speakerUserId?: string;

  @ApiPropertyOptional({
    description: '识别置信度（0.0 - 1.0）',
    minimum: 0,
    maximum: 1,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  confidence?: number;
}

export class ImportMinuteTranscriptDto {
  @ApiProperty({ description: '目标 Nove 会议 ID（CUID）' })
  @Matches(/^c[a-z0-9]{24}$/i, { message: 'meetingId 必须是合法的 CUID' })
  meetingId: string;

  @ApiPropertyOptional({
    description: '转写来源平台，默认 FEISHU',
    enum: MeetingPlatform,
    default: MeetingPlatform.FEISHU,
  })
  @IsOptional()
  @IsEnum(MeetingPlatform)
  sourcePlatform?: MeetingPlatform = MeetingPlatform.FEISHU;

  @ApiPropertyOptional({
    description:
      '外部记录唯一标识（如飞书妙记 minute_token）；使用 minuteToken 从已配置的组织级飞书应用拉取时可省略',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  externalRecordId?: string;

  @ApiPropertyOptional({
    description:
      '飞书妙记 token（24 位）；提供后，使用当前组织已配置的飞书企业应用读取逐字稿，仍受应用已获批权限和数据范围限制',
    minLength: 24,
    maxLength: 24,
  })
  @IsOptional()
  @IsString()
  @Length(24, 24)
  minuteToken?: string;

  @ApiPropertyOptional({
    description: '结构化逐字稿片段（与 rawText 二选一，优先使用）',
    type: [ImportTranscriptSegmentDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ImportTranscriptSegmentDto)
  segments?: ImportTranscriptSegmentDto[];

  @ApiPropertyOptional({
    description: '原始导出 TXT 逐字稿（与 segments 二选一）',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  rawText?: string;

  @ApiPropertyOptional({
    description:
      'TXT 解析遇到缺少时间戳或无法识别的行时是否允许继续导入并输出 parseWarnings；默认 false（严格校验报错）',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  allowPartialTxtParse?: boolean = false;

  @ApiPropertyOptional({
    description: '源平台妙记链接（仅作溯源记录，不存储授权凭据）',
    maxLength: 1000,
  })
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(1000)
  sourceUrl?: string;

  @ApiPropertyOptional({ description: '录制开始时间（用于核对目标会议时间）' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  startAt?: Date;

  @ApiPropertyOptional({ description: '录制结束时间' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  endAt?: Date;

  @ApiPropertyOptional({ description: '转写语言', default: 'zh-CN' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  language?: string = 'zh-CN';

  @ApiPropertyOptional({
    description:
      '重复导入同一会议的同一外部记录时的策略：skip 跳过，replace 覆盖更新',
    enum: ['skip', 'replace'],
    default: 'skip',
  })
  @IsOptional()
  @IsIn(['skip', 'replace'])
  onDuplicate?: MinuteImportDuplicateStrategy = 'skip';

  @ApiPropertyOptional({
    description:
      '当 startAt 与目标会议时间偏差超过 6 小时时是否仍允许强制导入；默认 false',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  allowTimeMismatch?: boolean = false;
}

export class MinuteImportParseWarningDto {
  @ApiProperty({ description: '出现异常的行号（从 1 开始）' })
  lineNumber: number;

  @ApiProperty({ description: '解析异常原因' })
  reason: string;
}

export class ImportMinuteTranscriptResponseDto {
  @ApiProperty({
    description: '导入执行结果',
    enum: ['created', 'skipped', 'replaced'],
  })
  status: 'created' | 'skipped' | 'replaced';

  @ApiProperty({ description: 'Nove Minute ID' })
  minuteId: string;

  @ApiPropertyOptional({
    description: 'Nove Transcript ID',
    type: String,
    nullable: true,
  })
  transcriptId: string | null;

  @ApiProperty({ description: '关联的 Nove 会议 ID' })
  meetingId: string;

  @ApiProperty({ description: '来源平台', enum: MeetingPlatform })
  sourcePlatform: MeetingPlatform;

  @ApiProperty({ description: '外部记录 ID（如 minute_token）' })
  externalRecordId: string;

  @ApiProperty({ description: '导入或已存在的转写片段数量' })
  segmentCount: number;

  @ApiProperty({
    description: 'TXT 解析告警（结构化导入为空数组）',
    type: [MinuteImportParseWarningDto],
  })
  parseWarnings: MinuteImportParseWarningDto[];
}

export class ImportMinuteTxtFileDto {
  @ApiProperty({ description: '目标 Nove 会议 ID（CUID）' })
  @Matches(/^c[a-z0-9]{24}$/i, { message: 'meetingId 必须是合法的 CUID' })
  meetingId: string;

  @ApiPropertyOptional({
    description: '转写来源平台，默认 FEISHU',
    enum: MeetingPlatform,
    default: MeetingPlatform.FEISHU,
  })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsEnum(MeetingPlatform)
  sourcePlatform?: MeetingPlatform = MeetingPlatform.FEISHU;

  @ApiProperty({
    description: '外部记录唯一标识（如飞书妙记 minute_token）',
    maxLength: 100,
  })
  @IsString()
  @Length(1, 100)
  externalRecordId: string;

  @ApiPropertyOptional({
    description:
      'TXT 解析遇到缺少时间戳或无法识别的行时是否允许继续导入并输出 parseWarnings；默认 false',
    default: false,
  })
  @IsOptional()
  @Transform(parseFormBoolean)
  @IsBoolean()
  allowPartialTxtParse?: boolean = false;

  @ApiPropertyOptional({
    description: '源平台妙记链接（仅作溯源记录，不存储授权凭据）',
    maxLength: 1000,
  })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(1000)
  sourceUrl?: string;

  @ApiPropertyOptional({ description: '录制开始时间（用于核对目标会议时间）' })
  @IsOptional()
  @Transform(emptyToUndefined)
  @Type(() => Date)
  @IsDate()
  startAt?: Date;

  @ApiPropertyOptional({ description: '录制结束时间' })
  @IsOptional()
  @Transform(emptyToUndefined)
  @Type(() => Date)
  @IsDate()
  endAt?: Date;

  @ApiPropertyOptional({ description: '转写语言', default: 'zh-CN' })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(20)
  language?: string = 'zh-CN';

  @ApiPropertyOptional({
    description:
      '重复导入同一会议的同一外部记录时的策略：skip 跳过，replace 覆盖更新',
    enum: ['skip', 'replace'],
    default: 'skip',
  })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(['skip', 'replace'])
  onDuplicate?: MinuteImportDuplicateStrategy = 'skip';

  @ApiPropertyOptional({
    description:
      '当 startAt 与目标会议时间偏差超过 6 小时时是否仍允许强制导入；默认 false',
    default: false,
  })
  @IsOptional()
  @Transform(parseFormBoolean)
  @IsBoolean()
  allowTimeMismatch?: boolean = false;
}
