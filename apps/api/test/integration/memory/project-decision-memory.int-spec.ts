import { randomUUID } from 'node:crypto';
import * as request from 'supertest';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { validationPipeOptions } from '@/configs/app.config';
import { MemoryStatus, MeetingPlatform } from '@/generated/prisma/client';
import { MemoryService } from '@/memory/memory.service';
import { ProjectDecisionMemoryController } from '@/memory/project-decision-memory.controller';
import { PrismaService } from '@/prisma/prisma.service';

describe('Project decision memory with PostgreSQL', () => {
  let prisma: PrismaService;
  let service: MemoryService;
  let orgId: string;
  let otherOrgId: string;
  let projectId: string;
  let otherProjectId: string;
  let earlyMeeting: string;
  let mondayMeeting: string;
  let fridayMeeting: string;
  let otherOrgMeeting: string;
  const fixture = randomUUID();

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    service = new MemoryService(prisma);

    const createOrg = (label: string) =>
      prisma.org.create({ data: { name: label, code: `${fixture}-${label}` } });
    const createProject = (orgId: string, title: string) =>
      prisma.project.create({ data: { orgId, title } });
    const createMeeting = (orgId: string, title: string, date: string) =>
      prisma.meeting.create({
        data: {
          orgId,
          title,
          platform: MeetingPlatform.OTHER,
          meetingId: `${fixture}-${title}`,
          startAt: new Date(date),
        },
      });

    orgId = (await createOrg('主组织')).id;
    otherOrgId = (await createOrg('另一组织')).id;
    projectId = (await createProject(orgId, '比赛分析')).id;
    otherProjectId = (await createProject(orgId, '训练分析')).id;
    earlyMeeting = (
      await createMeeting(orgId, '上周会议', '2026-11-20T08:00:00Z')
    ).id;
    mondayMeeting = (
      await createMeeting(orgId, '周一会议', '2026-11-23T08:00:00Z')
    ).id;
    fridayMeeting = (
      await createMeeting(orgId, '周五会议', '2026-11-27T08:00:00Z')
    ).id;
    otherOrgMeeting = (
      await createMeeting(otherOrgId, '其他组织会议', '2026-11-27T08:00:00Z')
    ).id;
  });

  afterAll(async () => {
    try {
      const orgIds = [orgId, otherOrgId].filter(Boolean);
      await prisma.memory.deleteMany({ where: { orgId: { in: orgIds } } });
      await prisma.trackingTarget.deleteMany({
        where: {
          targetId: { in: [projectId, otherProjectId].filter(Boolean) },
        },
      });
      await prisma.meeting.deleteMany({ where: { orgId: { in: orgIds } } });
      await prisma.project.deleteMany({ where: { orgId: { in: orgIds } } });
      await prisma.org.deleteMany({ where: { id: { in: orgIds } } });
    } finally {
      await prisma.$disconnect();
    }
  });

  it('lets an agent read active decisions and submit a confirmed replacement over HTTP', async () => {
    const module = await Test.createTestingModule({
      controllers: [ProjectDecisionMemoryController],
      providers: [{ provide: MemoryService, useValue: service }],
    }).compile();
    const app = module.createNestApplication();
    let callerOrgId = orgId;
    app.use((_req: unknown, _res: unknown, _next: () => void) => {
      Object.assign(_req as object, { authContext: { orgId: callerOrgId } });
      _next();
    });
    app.useGlobalPipes(new ValidationPipe(validationPipeOptions));
    await app.init();
    const http = request(app.getHttpServer() as import('node:http').Server);
    const path = `/projects/${otherProjectId}/decision-memory`;
    const first = {
      topicKey: '发布计划',
      content: '周三上线',
      sourceMeetingId: mondayMeeting,
      confirmed: true,
    };
    try {
      await http.get(path).expect(200, []);
      await http.post(path).send(first).expect(400);
      await http
        .post(path)
        .send({ ...first, confirmed: false, expectedCurrentId: null })
        .expect(400);
      await http
        .post(path)
        .send({ ...first, expectedCurrentId: null })
        .expect(200);
      const previous = await service.getCurrentProjectDecision(
        orgId,
        otherProjectId,
        first.topicKey,
      );
      expect(previous).not.toBeNull();
      await http.get(path).expect(200, [
        {
          id: previous!.id,
          topicKey: first.topicKey,
          content: first.content,
          sourceMeetingId: mondayMeeting,
          meetingAt: '2026-11-23T08:00:00.000Z',
        },
      ]);

      const next = {
        ...first,
        sourceMeetingId: fridayMeeting,
        content: '周五上线',
      };
      await http
        .post(path)
        .send({ ...next, expectedCurrentId: null })
        .expect(409);
      await http
        .post(path)
        .send({ ...next, expectedCurrentId: previous!.id })
        .expect(200);
      expect(
        await prisma.memory.findUnique({ where: { id: previous!.id } }),
      ).toMatchObject({
        status: MemoryStatus.SUPERSEDED,
      });
      callerOrgId = otherOrgId;
      await http.get(path).expect(404);
      await http
        .post(path)
        .send({ ...next, expectedCurrentId: previous!.id })
        .expect(404);
    } finally {
      await app.close();
    }
  });

  it('keeps the original decision until a newer confirmed decision supersedes it', async () => {
    const topic = { orgId, projectId, topicKey: '控球分析上线安排' };
    const monday = {
      ...topic,
      confirmed: true,
      sourceMeetingId: mondayMeeting,
      content: '下个版本再做',
    };
    const friday = {
      ...monday,
      sourceMeetingId: fridayMeeting,
      content: '先做小范围试点',
    };

    const first = await service.recordProjectDecision(monday);
    expect(first).toMatchObject({
      status: 'recorded',
      memory: { content: monday.content },
    });
    expect(
      await service.recordProjectDecision({ ...friday, confirmed: false }),
    ).toEqual({ status: 'unconfirmed' });
    expect(
      await service.getCurrentProjectDecision(orgId, projectId, topic.topicKey),
    ).toMatchObject({
      sourceMeetingId: mondayMeeting,
      status: MemoryStatus.ACTIVE,
    });

    const latest = await service.recordProjectDecision(friday);
    expect(latest).toMatchObject({
      status: 'recorded',
      memory: { content: friday.content, sourceMeetingId: fridayMeeting },
    });
    expect(await service.recordProjectDecision(friday)).toMatchObject({
      ...latest,
      status: 'duplicate',
    });
    expect(await service.recordProjectDecision(monday)).toMatchObject({
      status: 'duplicate',
    });
    expect(
      await service.recordProjectDecision({
        ...monday,
        sourceMeetingId: earlyMeeting,
      }),
    ).toMatchObject({ status: 'not-newer' });

    const records = await prisma.memory.findMany({
      where: { orgId, topicKey: topic.topicKey },
      orderBy: { meetingAt: 'asc' },
    });
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      status: MemoryStatus.SUPERSEDED,
      supersededById: records[1].id,
      sourceMeetingId: mondayMeeting,
    });
    expect(records[1]).toMatchObject({
      status: MemoryStatus.ACTIVE,
      sourceMeetingId: fridayMeeting,
    });
  });

  it('keeps topics and projects independent and rejects a source from another organization', async () => {
    const input = {
      orgId,
      projectId,
      topicKey: '联调安排',
      confirmed: true,
      sourceMeetingId: mondayMeeting,
      content: '周三联调',
    };
    await service.recordProjectDecision(input);
    await service.recordProjectDecision({ ...input, topicKey: '发布安排' });
    await service.recordProjectDecision({
      ...input,
      projectId: otherProjectId,
    });

    expect(
      await prisma.memory.count({
        where: {
          orgId,
          status: MemoryStatus.ACTIVE,
          topicKey: { in: ['联调安排', '发布安排'] },
        },
      }),
    ).toBe(3);
    await expect(
      service.recordProjectDecision({
        ...input,
        sourceMeetingId: otherOrgMeeting,
      }),
    ).rejects.toThrow('当前组织下找不到来源会议');
    expect(
      await service.getCurrentProjectDecision(
        otherOrgId,
        projectId,
        input.topicKey,
      ),
    ).toBeNull();
  });

  it('keeps only the newest decision active under concurrent writes', async () => {
    const input = {
      orgId,
      projectId,
      topicKey: '并发写入',
      confirmed: true,
      sourceMeetingId: mondayMeeting,
      content: '周一决定',
    };
    await Promise.all([
      service.recordProjectDecision(input),
      service.recordProjectDecision({
        ...input,
        sourceMeetingId: fridayMeeting,
        content: '周五决定',
      }),
    ]);

    const active = await prisma.memory.findMany({
      where: { orgId, topicKey: input.topicKey, status: MemoryStatus.ACTIVE },
    });
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({
      sourceMeetingId: fridayMeeting,
      content: '周五决定',
    });
  });
});
