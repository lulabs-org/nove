import { useQuery } from '@tanstack/react-query';
import { driveApi } from '../api/driveApi';

/** Prefix of every node list in a space, including the trash; invalidate it to refresh them all. */
export const driveNodesKey = (spaceId: string | undefined) => ['drive-nodes', spaceId] as const;

export function useDriveSpaces({ enabled = true } = {}) {
  return useQuery({
    queryKey: ['drive-spaces'],
    queryFn: () => driveApi.listSpaces(),
    enabled,
    staleTime: 0,
  });
}

export function useDriveNodes(
  spaceId: string | undefined,
  parentId: string | null,
  { enabled = true } = {}
) {
  // No placeholderData: rows of the previous folder must not be actionable in the new one.
  return useQuery({
    queryKey: [...driveNodesKey(spaceId), parentId],
    queryFn: () => driveApi.listNodes(spaceId!, parentId),
    enabled: enabled && Boolean(spaceId),
    // Other users change the drive too, so always revalidate cached lists.
    staleTime: 0,
  });
}
