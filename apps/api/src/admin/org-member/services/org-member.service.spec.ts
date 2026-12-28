/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@/generated/prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { OrgMemberRepository } from '../repositories/org-member.repository';
import { OrgMemberService } from './org-member.service';

describe('OrgMemberService.createMember', () => {
  const now = new Date('2026-08-05T00:00:00.000Z');
  const member = {
    id: 'member-1',
    orgId: 'org-1',
    userId: 'user-1',
    type: 'INTERNAL',
    status: 'INVITED',
    orgDisplayName: '张三',
    employeeNo: null,
    primaryDeptId: null,
    externalCompany: null,
    title: null,
    joinedAt: now,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  const activeUser = {
    id: 'user-1',
    username: null,
    email: null,
    countryCode: null,
    phone: null,
    active: true,
    deletedAt: null,
  };

  let tx: {
    user: {
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    orgMember: {
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    dept: { count: jest.Mock };
    role: { count: jest.Mock };
    memberDepartment: { createMany: jest.Mock; deleteMany: jest.Mock };
    memberRole: { createMany: jest.Mock; deleteMany: jest.Mock };
  };
  let prisma: { $transaction: jest.Mock };
  let repository: { findDetailById: jest.Mock };
  let service: OrgMemberService;

  beforeEach(() => {
    tx = {
      user: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'user-1' }),
        update: jest.fn().mockResolvedValue(activeUser),
      },
      orgMember: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue(member),
        update: jest.fn().mockResolvedValue(member),
      },
      dept: { count: jest.fn().mockResolvedValue(0) },
      role: { count: jest.fn().mockResolvedValue(0) },
      memberDepartment: {
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      memberRole: {
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    prisma = {
      $transaction: jest.fn(
        (callback: (client: typeof tx) => Promise<string>) => callback(tx),
      ),
    };
    repository = {
      findDetailById: jest.fn().mockResolvedValue({
        ...member,
        user: {
          id: 'user-1',
          username: null,
          email: 'test@example.com',
          countryCode: null,
          phone: null,
          profile: { displayName: '张三', avatar: null },
        },
        primaryDept: null,
        memberDepartments: [],
        memberRoles: [],
      }),
    };
    service = new OrgMemberService(
      repository as unknown as OrgMemberRepository,
      prisma as unknown as PrismaService,
    );
  });

  it('normalizes an email and creates an unverified user and membership', async () => {
    await service.createMember('org-1', {
      email: ' Test@Example.COM ',
      orgDisplayName: '张三',
    });

    expect(tx.user.findFirst).toHaveBeenCalledWith({
      where: {
        email: { equals: 'test@example.com', mode: 'insensitive' },
      },
    });
    expect(tx.user.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        email: 'test@example.com',
        passwordHash: null,
        emailVerifiedAt: null,
        phoneVerifiedAt: null,
      }),
    });
    expect(tx.orgMember.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId: 'org-1',
        userId: 'user-1',
        status: 'INVITED',
      }),
    });
  });

  it('links an existing phone user and fills only a missing email', async () => {
    tx.user.findUnique.mockResolvedValue({
      ...activeUser,
      countryCode: '+86',
      phone: '13800138000',
    });

    await service.createMember('org-1', {
      email: 'new@example.com',
      countryCode: '86',
      phone: '138 0013 8000',
    });

    expect(tx.user.create).not.toHaveBeenCalled();
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: expect.objectContaining({ email: 'new@example.com' }),
    });
  });

  it('matches a legacy country code stored without the plus sign', async () => {
    tx.user.findFirst.mockResolvedValueOnce({
      ...activeUser,
      countryCode: '86',
      phone: '13800138000',
    });

    await service.createMember('org-1', {
      countryCode: '+86',
      phone: '13800138000',
    });

    expect(tx.user.create).not.toHaveBeenCalled();
    expect(tx.user.findFirst).toHaveBeenCalledWith({
      where: { countryCode: '86', phone: '13800138000' },
    });
  });

  it('rejects contacts that resolve to different users', async () => {
    tx.user.findFirst.mockResolvedValue({ ...activeUser, id: 'email-user' });
    tx.user.findUnique.mockResolvedValue({ ...activeUser, id: 'phone-user' });

    await expect(
      service.createMember('org-1', {
        email: 'test@example.com',
        countryCode: '+86',
        phone: '13800138000',
      }),
    ).rejects.toThrow('该邮箱和手机号属于不同用户');
  });

  it('does not overwrite a non-empty contact on an existing user', async () => {
    tx.user.findUnique.mockResolvedValue({
      ...activeUser,
      email: 'old@example.com',
      countryCode: '+86',
      phone: '13800138000',
    });

    await expect(
      service.createMember('org-1', {
        email: 'new@example.com',
        countryCode: '+86',
        phone: '13800138000',
      }),
    ).rejects.toThrow('邮箱与已有用户资料不一致');
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('rejects a disabled user', async () => {
    tx.user.findFirst.mockResolvedValue({
      ...activeUser,
      email: 'test@example.com',
      active: false,
    });

    await expect(
      service.createMember('org-1', { email: 'test@example.com' }),
    ).rejects.toThrow('匹配到的用户已停用或删除');
  });

  it('rejects an active duplicate membership', async () => {
    tx.user.findFirst.mockResolvedValue({
      ...activeUser,
      email: 'test@example.com',
    });
    tx.orgMember.findUnique.mockResolvedValue(member);

    await expect(
      service.createMember('org-1', { email: 'test@example.com' }),
    ).rejects.toThrow('该用户已是当前组织成员');
  });

  it('restores a soft-deleted member and rebuilds departments and roles', async () => {
    tx.user.findFirst.mockResolvedValue({
      ...activeUser,
      email: 'test@example.com',
    });
    tx.orgMember.findUnique.mockResolvedValue({ ...member, deletedAt: now });
    tx.dept.count.mockResolvedValue(2);
    tx.role.count.mockResolvedValue(1);

    await service.createMember('org-1', {
      email: 'test@example.com',
      primaryDeptId: 'dept-1',
      departmentIds: ['dept-2'],
      roleIds: ['role-1'],
    });

    expect(tx.orgMember.update).toHaveBeenCalledWith({
      where: { id: 'member-1' },
      data: expect.objectContaining({ deletedAt: null, status: 'INVITED' }),
    });
    expect(tx.memberDepartment.deleteMany).toHaveBeenCalledWith({
      where: { memberId: 'member-1' },
    });
    expect(tx.memberDepartment.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({ deptId: 'dept-1', isPrimary: true }),
        expect.objectContaining({ deptId: 'dept-2', isPrimary: false }),
      ]),
    });
    expect(tx.memberRole.createMany).toHaveBeenCalled();
  });

  it('retries once after a concurrent unique constraint conflict', async () => {
    const uniqueError = new Prisma.PrismaClientKnownRequestError('unique', {
      code: 'P2002',
      clientVersion: '6.10.1',
    });
    prisma.$transaction
      .mockRejectedValueOnce(uniqueError)
      .mockImplementationOnce(
        (callback: (client: typeof tx) => Promise<string>) => callback(tx),
      );

    await service.createMember('org-1', { email: 'test@example.com' });

    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('validates that a phone has a country code at the service boundary', async () => {
    await expect(
      service.createMember('org-1', { phone: '13800138000' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('OrgMemberService.batchImportMembers', () => {
  it('keeps partial successes and masks failed contact details', async () => {
    const prisma = {
      $transaction: jest
        .fn()
        .mockResolvedValueOnce('member-1')
        .mockRejectedValueOnce(new ConflictException('该用户已是当前组织成员')),
    };
    const service = new OrgMemberService(
      { findDetailById: jest.fn() } as unknown as OrgMemberRepository,
      prisma as unknown as PrismaService,
    );

    await expect(
      service.batchImportMembers('org-1', {
        members: [
          { email: 'first@example.com' },
          { countryCode: '+86', phone: '13800138000' },
        ],
      }),
    ).resolves.toEqual({
      successCount: 1,
      failureCount: 1,
      failures: [
        {
          index: 1,
          email: undefined,
          phone: '138****8000',
          code: 'CONFLICT',
          reason: '该用户已是当前组织成员',
        },
      ],
    });
  });
});

describe('OrgMemberService.listMembers', () => {
  const repository = {
    findList: jest.fn(),
    getDepartmentIds: jest.fn(),
    findMemberRoleOptions: jest.fn(),
  };
  const service = new OrgMemberService(
    repository as unknown as OrgMemberRepository,
    {} as PrismaService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    repository.findList.mockResolvedValue({ items: [], total: 0 });
  });

  it('combines organization, department, keyword, type and status filters', async () => {
    repository.getDepartmentIds.mockResolvedValue(['dept-1', 'dept-2']);

    await service.listMembers('org-1', {
      page: 2,
      pageSize: 20,
      keyword: 'Alice',
      deptId: 'dept-1',
      includeChildren: true,
      type: 'INTERNAL',
      status: 'ACTIVE',
    });

    expect(repository.getDepartmentIds).toHaveBeenCalledWith(
      'org-1',
      'dept-1',
      true,
    );
    expect(repository.findList).toHaveBeenCalledWith({
      skip: 20,
      take: 20,
      where: expect.objectContaining({
        orgId: 'org-1',
        deletedAt: null,
        type: 'INTERNAL',
        status: 'ACTIVE',
        OR: expect.arrayContaining([
          {
            user: {
              phone: { contains: 'Alice', mode: 'insensitive' },
            },
          },
          {
            userId: { contains: 'Alice', mode: 'insensitive' },
          },
        ]),
        memberDepartments: {
          some: {
            orgId: 'org-1',
            deptId: { in: ['dept-1', 'dept-2'] },
            deletedAt: null,
          },
        },
      }),
    });
  });

  it('returns member departments for the list department column', async () => {
    repository.findList.mockResolvedValue({
      total: 1,
      items: [
        {
          id: 'member-1',
          userId: 'user-1',
          type: 'INTERNAL',
          status: 'ACTIVE',
          orgDisplayName: null,
          employeeNo: null,
          title: null,
          joinedAt: new Date('2026-01-01T00:00:00.000Z'),
          user: null,
          memberDepartments: [{ dept: { id: 'dept-1', name: '销售部' } }],
        },
      ],
    });

    const result = await service.listMembers('org-1', {});

    expect(result.items[0]).toEqual(
      expect.objectContaining({
        departments: [{ id: 'dept-1', name: '销售部' }],
      }),
    );
  });

  it('returns lightweight role options without detail lookups', async () => {
    repository.findMemberRoleOptions.mockResolvedValue({
      total: 1,
      items: [
        {
          id: 'member-1',
          userId: 'user-1',
          orgDisplayName: null,
          user: {
            username: 'alice',
            email: 'alice@example.com',
            profile: { displayName: 'Alice', avatar: null },
          },
          primaryDept: { name: '研发部' },
          memberDepartments: [{ dept: { name: '研发部' } }],
          memberRoles: [{ id: 'binding-1', roleId: 'role-1' }],
        },
      ],
    });

    await expect(
      service.listMemberRoleOptions('org-1', {
        roleId: 'role-1',
        assignment: 'assigned',
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            id: 'member-1',
            displayName: 'Alice',
            departmentNames: ['研发部'],
            roleIds: ['role-1'],
            roleBindings: [{ id: 'binding-1', roleId: 'role-1' }],
          }),
        ],
      }),
    );
    expect(repository.findMemberRoleOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          orgId: 'org-1',
          memberRoles: {
            some: {
              roleId: 'role-1',
              deletedAt: null,
              role: { orgId: 'org-1', deletedAt: null },
            },
          },
        }),
      }),
    );
  });
});

describe('OrgMemberService.updateMemberDepartments', () => {
  it('re-reads the cleared primary and appended departments after a commit conflict', async () => {
    const member = { id: 'm', orgId: 'org', primaryDeptId: null };
    const tx = {
      orgMember: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({ ...member, primaryDeptId: 'A' })
          .mockResolvedValue(member),
        update: jest.fn(),
      },
      memberDepartment: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ deptId: 'A' }])
          .mockResolvedValue([{ deptId: 'B' }]),
        deleteMany: jest.fn(),
        create: jest.fn(),
      },
    };
    const transaction = jest.fn(
      async (run: (client: typeof tx) => Promise<void>) => {
        await run(tx);
        if (tx.orgMember.update.mock.calls.length === 1) {
          throw Object.assign(new Error('commit'), {
            name: 'DriverAdapterError',
            cause: { kind: 'TransactionWriteConflict' },
          });
        }
      },
    );
    const service = new OrgMemberService(
      {
        findDetailById: jest.fn().mockResolvedValue(member),
      } as unknown as OrgMemberRepository,
      { $transaction: transaction } as unknown as PrismaService,
    );
    await service.updateMemberDepartments('m', {
      departmentIds: ['C'],
      append: true,
    });
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(tx.orgMember.update).toHaveBeenLastCalledWith({
      where: { id: 'm' },
      data: { primaryDeptId: null },
    });
    expect(tx.memberDepartment.create.mock.calls.slice(2)).toEqual(
      ['B', 'C'].map((deptId) => [
        { data: { memberId: 'm', orgId: 'org', deptId, isPrimary: false } },
      ]),
    );
  });

  it.each(['P2034', '40001', 'P2002'])(
    'limits retries for primary-only updates on %s',
    async (code) => {
      const error =
        code === '40001'
          ? Object.assign(new Error(), { code })
          : new Prisma.PrismaClientKnownRequestError('failure', {
              code,
              clientVersion: 'test',
            });
      const transaction = jest.fn().mockRejectedValue(error);
      const service = new OrgMemberService(
        {} as OrgMemberRepository,
        { $transaction: transaction } as unknown as PrismaService,
      );
      const result = service.updateMemberDepartments('m', {
        primaryDeptId: null,
      });
      if (code === 'P2002') {
        await expect(result).rejects.toBe(error);
        expect(transaction).toHaveBeenCalledTimes(1);
      } else {
        await expect(result).rejects.toThrow(ConflictException);
        expect(transaction).toHaveBeenCalledTimes(3);
      }
    },
  );

  it.each([
    { primaryDeptId: null, departmentIds: undefined, expected: null },
    { primaryDeptId: 'B', departmentIds: undefined, expected: 'B' },
    { primaryDeptId: 'C', departmentIds: undefined, expected: 'invalid' },
    { primaryDeptId: null, departmentIds: ['A', 'B'], expected: null },
    { primaryDeptId: null, departmentIds: ['B'], expected: null },
    { primaryDeptId: undefined, departmentIds: ['A'], expected: 'A' },
    { primaryDeptId: 'B', departmentIds: ['A', 'B'], expected: 'B' },
  ])(
    'applies $primaryDeptId with $departmentIds',
    async ({ primaryDeptId, departmentIds, expected }) => {
      const member = { id: 'm', orgId: 'org', primaryDeptId: 'A' };
      const repository = {
        findDetailById: jest.fn().mockResolvedValue(member),
      };
      const tx = {
        memberDepartment: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ deptId: 'A' }, { deptId: 'B' }]),
          updateMany: jest
            .fn()
            .mockResolvedValue({ count: primaryDeptId === 'C' ? 0 : 1 }),
          deleteMany: jest.fn(),
          create: jest.fn(),
        },
        orgMember: {
          findUnique: jest.fn().mockResolvedValue(member),
          update: jest.fn(),
        },
      };
      const transaction = jest.fn((run: (client: typeof tx) => Promise<void>) =>
        run(tx),
      );
      const service = new OrgMemberService(
        repository as unknown as OrgMemberRepository,
        {
          $transaction: transaction,
        } as unknown as PrismaService,
      );

      const result = service.updateMemberDepartments('m', {
        primaryDeptId,
        departmentIds,
      });
      if (expected === 'invalid') {
        await expect(result).rejects.toThrow(BadRequestException);
        expect(transaction).toHaveBeenCalledTimes(1);
        expect(tx.orgMember.update).not.toHaveBeenCalled();
        return;
      }
      await result;
      expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
      expect(tx.orgMember.update).toHaveBeenCalledWith({
        where: { id: 'm' },
        data: { primaryDeptId: expected },
      });
      if (departmentIds === undefined) {
        expect(tx.memberDepartment.deleteMany).not.toHaveBeenCalled();
        expect(tx.memberDepartment.create).not.toHaveBeenCalled();
        expect(tx.memberDepartment.updateMany).toHaveBeenCalledWith({
          where: { memberId: 'm', isPrimary: true, deletedAt: null },
          data: { isPrimary: false },
        });
        if (expected !== null) {
          expect(tx.memberDepartment.updateMany).toHaveBeenCalledWith({
            where: { memberId: 'm', deptId: expected, deletedAt: null },
            data: { isPrimary: true },
          });
        }
        return;
      }
      expect(tx.memberDepartment.create).toHaveBeenCalledTimes(
        departmentIds.length,
      );
      for (const deptId of departmentIds) {
        expect(tx.memberDepartment.create).toHaveBeenCalledWith({
          data: {
            memberId: 'm',
            orgId: 'org',
            deptId,
            isPrimary: deptId === expected,
          },
        });
      }
    },
  );
});
