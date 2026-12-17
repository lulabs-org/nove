/**
 * React Query keys for the cloud drive.
 *
 * A node list is cached per space and per view, so a response always lands in
 * the entry of the directory (or trash) that requested it. Invalidating
 * `nodeLists(spaceId)` refreshes every directory and the trash of one space.
 */
export type DriveListScope = { view: 'folder'; parentId: string | null } | { view: 'trash' };

export const driveQueryKeys = {
  all: ['drive'] as const,
  spaces: () => [...driveQueryKeys.all, 'spaces'] as const,
  nodeLists: (spaceId: string | undefined) =>
    [...driveQueryKeys.all, 'node-list', spaceId ?? null] as const,
  nodeList: (spaceId: string | undefined, scope: DriveListScope) =>
    [...driveQueryKeys.nodeLists(spaceId), scope] as const,
};
