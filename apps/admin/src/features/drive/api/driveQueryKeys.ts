export type DriveListScope = { view: 'folder'; parentId: string | null } | { view: 'trash' };

export const driveQueryKeys = {
  all: ['drive'] as const,
  spaces: () => [...driveQueryKeys.all, 'spaces'] as const,
  nodeLists: (spaceId: string | undefined) =>
    [...driveQueryKeys.all, 'node-list', spaceId ?? null] as const,
  nodeList: (spaceId: string | undefined, scope: DriveListScope) =>
    [...driveQueryKeys.nodeLists(spaceId), scope] as const,
};
