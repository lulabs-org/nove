import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { retryVersionTransaction } from '@/common/utils/prisma-transaction-retry';
import {
  MemoryCategory,
  MemoryStatus,
  Prisma,
  TrackingTargetType,
} from '@/generated/prisma/client';
import { PrismaService } from '@/prisma/prisma.service';

interface ProjectDecisionInput {
  orgId: string;
  projectId: string;
  topicKey: string;
  sourceMeetingId: string;
  content: string;
  confirmed: boolean;
  expectedCurrentId?: string | null;
}

@Injectable()
export class MemoryService {
  constructor(private readonly prisma: PrismaService) {}

  async recordProjectDecision(input: ProjectDecisionInput) {
    if (!input.confirmed) return { status: 'unconfirmed' } as const;

    const { orgId, projectId, sourceMeetingId } = input;
    const topicKey = input.topicKey.trim();
    const content = input.content.trim();
    if (!topicKey || topicKey.length > 100 || !content) {
      throw new BadRequestException('需要提供议题标识（1–100 字符）和决定内容');
    }

    return retryVersionTransaction(() =>
      this.prisma.$transaction(
        async (tx) => {
          const project = await tx.project.findFirst({
            where: { id: projectId, orgId, deletedAt: null },
            select: { title: true },
          });
          if (!project) throw new NotFoundException('当前组织下找不到项目');

          const meeting = await tx.meeting.findFirst({
            where: { id: sourceMeetingId, orgId, deletedAt: null },
            select: { startAt: true, scheduledStartAt: true },
          });
          if (!meeting) throw new NotFoundException('当前组织下找不到来源会议');

          const meetingAt = meeting.startAt ?? meeting.scheduledStartAt;
          if (!meetingAt) throw new BadRequestException('来源会议缺少开始时间');

          const target = await tx.trackingTarget.upsert({
            where: {
              targetType_targetId: {
                targetType: TrackingTargetType.PROJECT,
                targetId: projectId,
              },
            },
            create: {
              targetType: TrackingTargetType.PROJECT,
              targetId: projectId,
              nameSnapshot: project.title.slice(0, 100),
            },
            update: {},
          });
          const scope = {
            orgId,
            targetId: target.id,
            category: MemoryCategory.DECISION,
            topicKey,
          };

          const existing = await tx.memory.findUnique({
            where: {
              orgId_targetId_category_topicKey_sourceMeetingId: {
                ...scope,
                sourceMeetingId,
              },
            },
          });
          if (existing)
            return { status: 'duplicate', memory: existing } as const;

          const previous = await tx.memory.findFirst({
            where: { ...scope, status: MemoryStatus.ACTIVE },
          });
          if (previous && meetingAt.getTime() <= previous.meetingAt.getTime()) {
            return { status: 'not-newer', memory: previous } as const;
          }
          if (
            input.expectedCurrentId !== undefined &&
            input.expectedCurrentId !== (previous?.id ?? null)
          ) {
            throw new ConflictException('当前决定已变化，请重新分析纪要');
          }

          if (previous) {
            await tx.memory.update({
              where: { id: previous.id },
              data: { status: MemoryStatus.SUPERSEDED },
            });
          }
          const memory = await tx.memory.create({
            data: { ...scope, content, sourceMeetingId, meetingAt },
          });
          if (previous) {
            await tx.memory.update({
              where: { id: previous.id },
              data: { supersededById: memory.id },
            });
          }
          return { status: 'recorded', memory } as const;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  }

  async listCurrentProjectDecisions(orgId: string, projectId: string) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, orgId, deletedAt: null },
      select: { id: true },
    });
    if (!project) throw new NotFoundException('当前组织下找不到项目');

    return this.prisma.memory.findMany({
      where: {
        orgId,
        target: { targetType: TrackingTargetType.PROJECT, targetId: projectId },
        category: MemoryCategory.DECISION,
        status: MemoryStatus.ACTIVE,
      },
      select: {
        id: true,
        topicKey: true,
        content: true,
        sourceMeetingId: true,
        meetingAt: true,
      },
      orderBy: { topicKey: 'asc' },
    });
  }

  async getCurrentProjectDecision(
    orgId: string,
    projectId: string,
    topicKey: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, orgId, deletedAt: null },
      select: { id: true },
    });
    if (!project) return null;

    return this.prisma.memory.findFirst({
      where: {
        orgId,
        target: {
          targetType: TrackingTargetType.PROJECT,
          targetId: project.id,
        },
        category: MemoryCategory.DECISION,
        topicKey: topicKey.trim(),
        status: MemoryStatus.ACTIVE,
      },
    });
  }
}
