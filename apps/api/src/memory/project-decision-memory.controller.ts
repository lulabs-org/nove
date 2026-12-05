import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { Equals, IsString, Length, Matches, ValidateIf } from 'class-validator';
import { RequireAllPermissions } from '@/admin/permission/decorators/permissions.decorator';
import { CurrentOrg } from '@/auth/decorators';
import { CuidPipe } from '@/common/pipes/cuid.pipe';
import { MemoryService } from './memory.service';

class RecordProjectDecisionDto {
  @ApiProperty({ description: '稳定的议题标识', maxLength: 100 })
  @IsString()
  @Length(1, 100)
  topicKey: string;

  @ApiProperty({ description: '已明确确认的决定', maxLength: 10000 })
  @IsString()
  @Length(1, 10000)
  content: string;

  @ApiProperty({ description: 'Nove 来源会议 ID' })
  @Matches(/^c[a-z0-9]{24}$/i)
  sourceMeetingId: string;

  @ApiProperty({ description: '调用方已确认决定成立', example: true })
  @Equals(true)
  confirmed: true;

  @ApiProperty({
    description: '读取时当前决定的 ID，新议题传 null',
    type: String,
    nullable: true,
  })
  @ValidateIf((_dto, value: unknown) => value !== null)
  @Matches(/^c[a-z0-9]{24}$/i)
  expectedCurrentId: string | null;
}

@ApiTags('Project Decision Memory')
@ApiBearerAuth()
@Controller('projects/:projectId/decision-memory')
export class ProjectDecisionMemoryController {
  constructor(private readonly memory: MemoryService) {}

  @Get()
  @RequireAllPermissions('project:read', 'meeting:read')
  @ApiOperation({ summary: '获取项目当前生效的决策记忆' })
  list(
    @Param('projectId', CuidPipe) projectId: string,
    @CurrentOrg() orgId: string,
  ) {
    return this.memory.listCurrentProjectDecisions(orgId, projectId);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @RequireAllPermissions('project:read', 'project:update', 'meeting:read')
  @ApiOperation({ summary: '保存 Agent 已确认的项目决定并保留替代历史' })
  record(
    @Param('projectId', CuidPipe) projectId: string,
    @CurrentOrg() orgId: string,
    @Body() dto: RecordProjectDecisionDto,
  ) {
    return this.memory.recordProjectDecision({
      orgId,
      projectId,
      topicKey: dto.topicKey,
      content: dto.content,
      confirmed: dto.confirmed,
      sourceMeetingId: dto.sourceMeetingId,
      expectedCurrentId: dto.expectedCurrentId,
    });
  }
}
