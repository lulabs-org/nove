import './DriveMediaPicker.css';
import {
  CloudOutlined,
  DeleteOutlined,
  FileProtectOutlined,
  FolderOpenOutlined,
  PictureOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import Alert from 'antd/es/alert';
import Avatar from 'antd/es/avatar';
import Breadcrumb from 'antd/es/breadcrumb';
import Button from 'antd/es/button';
import Empty from 'antd/es/empty';
import message from 'antd/es/message';
import Modal from 'antd/es/modal';
import Select from 'antd/es/select';
import Space from 'antd/es/space';
import Spin from 'antd/es/spin';
import Tag from 'antd/es/tag';
import Upload from 'antd/es/upload';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { driveApi } from '../api/driveApi';
import { toDriveFileReference } from '../lib/driveFileReference';
import type { DriveNode } from '../model/types';
import { useProjectCoverUrl } from '../../projects/hooks/useProjectCoverUrl';

const PART_SIZE = 16 * 1024 * 1024;

function isAllowedMedia(node: DriveNode, mediaType: 'image' | 'video' | 'document'): boolean {
  return (
    node.type === 'FILE' &&
    Boolean(node.fileId) &&
    (mediaType === 'document'
      ? Boolean(node.contentType?.startsWith('image/')) || node.contentType === 'application/pdf'
      : Boolean(node.contentType?.startsWith(`${mediaType}/`)))
  );
}

async function calculateSha256(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join(
    ''
  );
}

async function uploadMedia(
  spaceId: string,
  parentId: string | null,
  file: File
): Promise<DriveNode> {
  const checksum = await calculateSha256(file);
  const session = await driveApi.createUploadSession(spaceId, parentId, file, checksum);
  try {
    const partSize = session.recommendedPartSizeBytes || PART_SIZE;
    const partNumbers = Array.from(
      { length: Math.ceil(file.size / partSize) },
      (_, index) => index + 1
    );
    const signed = await driveApi.signParts(session.id, partNumbers);
    const completed: Array<{ number: number; etag: string }> = [];

    for (const part of signed.parts) {
      const start = (part.partNumber - 1) * partSize;
      const response = await fetch(part.url, {
        method: 'PUT',
        body: file.slice(start, Math.min(file.size, start + partSize)),
      });
      if (!response.ok) throw new Error(`分片 ${part.partNumber} 上传失败`);
      const etag = response.headers.get('etag');
      if (!etag) throw new Error('OSS CORS 必须暴露 ETag 响应头');
      completed.push({ number: part.partNumber, etag });
    }

    return await driveApi.completeUpload(session.id, completed);
  } catch (error) {
    await driveApi.abortUpload(session.id).catch(() => undefined);
    throw error;
  }
}

export function ProjectCoverAvatar({ reference }: { reference?: string | null }) {
  const url = useProjectCoverUrl(reference);
  return (
    <Avatar
      className="project-primary-cell-avatar"
      shape="square"
      size={50}
      src={url}
      icon={!url ? <PictureOutlined /> : undefined}
    />
  );
}

export interface DriveMediaPickerProps {
  value?: string;
  onChange?: (value?: string) => void;
  orgId: string;
  mediaType?: 'image' | 'video' | 'document';
  label?: string;
  entityLabel?: string;
}

export function DriveMediaPicker({
  value,
  onChange,
  orgId,
  mediaType = 'image',
  label = '项目封面',
  entityLabel = '项目',
}: DriveMediaPickerProps) {
  const maxSizeMb = mediaType === 'image' ? 10 : mediaType === 'video' ? 200 : 20;
  const mediaLabel = mediaType === 'image' ? '图片' : mediaType === 'video' ? '视频' : '文件';
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const [selectedSpaceId, setSelectedSpaceId] = useState<string>();
  const [path, setPath] = useState<DriveNode[]>([]);
  const [uploading, setUploading] = useState(false);
  const previewUrl = useProjectCoverUrl(value);
  const parentId = path.at(-1)?.id ?? null;

  const spacesQuery = useQuery({
    queryKey: ['drive-spaces'],
    queryFn: () => driveApi.listSpaces(),
    enabled: open,
    staleTime: 0,
  });
  const organizationSpaces = (spacesQuery.data ?? []).filter(
    (space) => space.type === 'ORG' && space.orgId === orgId
  );
  const spaceId = (
    organizationSpaces.find((space) => space.id === selectedSpaceId) ?? organizationSpaces[0]
  )?.id;

  const nodesQuery = useQuery({
    queryKey: ['drive-nodes', spaceId, parentId],
    queryFn: () => driveApi.listNodes(spaceId!, parentId),
    enabled: open && Boolean(spaceId),
    // Other users change the drive too, so always revalidate cached lists.
    staleTime: 0,
  });
  // No placeholderData: files of the previous folder must not be selectable in the new one.
  const nodes = nodesQuery.data?.items.filter(
    (node) => node.type === 'FOLDER' || isAllowedMedia(node, mediaType)
  );
  const loading = spacesQuery.isFetching || nodesQuery.isFetching;

  const selectImage = (node: DriveNode) => {
    if (!node.fileId) return;
    onChange?.(toDriveFileReference(node.fileId));
    setOpen(false);
    message.success(`已选择云盘${mediaLabel}`);
  };

  const beforeUpload = async (file: File) => {
    const allowed =
      mediaType === 'document'
        ? file.type.startsWith('image/') || file.type === 'application/pdf'
        : file.type.startsWith(`${mediaType}/`);
    if (!allowed) {
      message.error(mediaType === 'document' ? '仅支持图片或 PDF' : `仅支持${mediaLabel}文件`);
      return Upload.LIST_IGNORE;
    }
    if (file.size > maxSizeMb * 1024 * 1024) {
      message.error(`${mediaLabel}大小不能超过 ${maxSizeMb} MB`);
      return Upload.LIST_IGNORE;
    }
    if (!spaceId) {
      message.error('当前组织没有可用的云盘空间');
      return Upload.LIST_IGNORE;
    }

    setUploading(true);
    try {
      const root = await driveApi.listNodes(spaceId, null);
      let folder = root.items.find((node) => node.type === 'FOLDER' && node.name === label);
      if (!folder) {
        const legacyFolder = root.items.find(
          (node) => node.type === 'FOLDER' && label === '项目封面' && node.name === '项目封面待关联'
        );
        folder = legacyFolder
          ? await driveApi.rename(legacyFolder.id, label)
          : await driveApi.createFolder(spaceId, null, label);
      }
      const node = await uploadMedia(spaceId, folder.id, file);
      if (!node.fileId) throw new Error('上传完成后未返回云盘文件标识');
      onChange?.(toDriveFileReference(node.fileId));
      setOpen(false);
      message.success(
        node.fileStatus === 'ACTIVE'
          ? `${label}已上传到云盘`
          : `${label}已上传，安全校验完成后即可预览`
      );
    } catch (error) {
      message.error(error instanceof Error ? error.message : `${label}上传失败`);
    } finally {
      setUploading(false);
      // Also after a failure: the target folder may already have been created.
      void queryClient.invalidateQueries({ queryKey: ['drive-nodes', spaceId] });
    }
    return Upload.LIST_IGNORE;
  };

  return (
    <div className="project-cover-picker">
      <div
        className="project-cover-preview"
        style={mediaType === 'video' ? { width: 240, height: 135 } : undefined}
      >
        {mediaType === 'document' ? (
          <div
            className="drive-document-reference"
            title={value ? '已选择证件文件' : '尚未选择证件文件'}
          >
            <FileProtectOutlined />
          </div>
        ) : previewUrl ? (
          mediaType === 'video' ? (
            <video
              src={previewUrl}
              controls
              preload="metadata"
              style={{ width: '100%', height: '100%' }}
            />
          ) : (
            <img src={previewUrl} alt={`${label}预览`} />
          )
        ) : (
          <PictureOutlined />
        )}
      </div>
      <Space wrap>
        <Button icon={<CloudOutlined />} onClick={() => setOpen(true)}>
          从云盘选择
        </Button>
        <Button icon={<UploadOutlined />} onClick={() => setOpen(true)}>
          上传到云盘
        </Button>
        {value ? (
          <Button
            danger
            type="text"
            icon={<DeleteOutlined />}
            onClick={() => onChange?.(undefined)}
          >
            移除{mediaLabel}
          </Button>
        ) : null}
      </Space>
      <span className="project-cover-help">
        {mediaType === 'image'
          ? '支持 JPG、PNG、WebP、GIF、SVG'
          : mediaType === 'video'
            ? '支持 MP4、MOV、WebM'
            : '支持图片或 PDF'}
        ，最大 {maxSizeMb} MB；保存{entityLabel}后自动归档并关联
      </span>

      <Modal
        title={`选择${label}`}
        open={open}
        width={720}
        footer={null}
        onCancel={() => setOpen(false)}
        destroyOnHidden
      >
        {organizationSpaces.length > 1 ? (
          <Select
            value={spaceId}
            options={organizationSpaces.map((space) => ({ value: space.id, label: space.name }))}
            onChange={(nextSpaceId) => {
              setSelectedSpaceId(nextSpaceId);
              setPath([]);
            }}
            style={{ width: 240, marginBottom: 16 }}
            aria-label="选择组织云盘"
          />
        ) : null}
        {spacesQuery.isError ? (
          <Alert
            type="error"
            showIcon
            title="读取组织云盘失败"
            action={
              <Button size="small" onClick={() => void spacesQuery.refetch()}>
                重试
              </Button>
            }
          />
        ) : !loading && organizationSpaces.length === 0 ? (
          <Alert type="warning" showIcon title="当前组织没有可用的云盘空间" />
        ) : (
          <>
            <div className="project-cover-browser-toolbar">
              <Breadcrumb
                items={[
                  {
                    title: (
                      <button type="button" onClick={() => setPath([])}>
                        组织云盘
                      </button>
                    ),
                  },
                  ...path.map((node, index) => ({
                    title: (
                      <button
                        type="button"
                        onClick={() => setPath((current) => current.slice(0, index + 1))}
                      >
                        {node.name}
                      </button>
                    ),
                  })),
                ]}
              />
              <Upload
                accept={
                  mediaType === 'image'
                    ? 'image/*'
                    : mediaType === 'video'
                      ? '.mp4,.mov,.webm'
                      : 'image/*,.pdf'
                }
                showUploadList={false}
                beforeUpload={beforeUpload}
              >
                <Button
                  type="primary"
                  icon={<UploadOutlined />}
                  loading={uploading}
                  disabled={!spaceId}
                >
                  上传{label}
                </Button>
              </Upload>
            </div>
            <Spin spinning={loading}>
              <div className="project-cover-file-list">
                {nodesQuery.isError ? (
                  <Alert
                    type="error"
                    showIcon
                    title="读取云盘目录失败"
                    action={
                      <Button size="small" onClick={() => void nodesQuery.refetch()}>
                        重试
                      </Button>
                    }
                  />
                ) : !nodes ? null : nodes.length === 0 ? (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={`当前目录没有${mediaLabel}`}
                  />
                ) : (
                  nodes.map((node) => (
                    <div className="project-cover-file-item" key={node.id}>
                      <span className="project-cover-file-icon">
                        {node.type === 'FOLDER' ? <FolderOpenOutlined /> : <PictureOutlined />}
                      </span>
                      <div className="project-cover-file-meta">
                        <strong>{node.name}</strong>
                        {node.type === 'FOLDER' ? (
                          <span>文件夹</span>
                        ) : (
                          <Tag color={node.fileStatus === 'ACTIVE' ? 'success' : 'processing'}>
                            {node.fileStatus === 'ACTIVE' ? '可用' : '校验中'}
                          </Tag>
                        )}
                      </div>
                      {node.type === 'FOLDER' ? (
                        <Button
                          type="link"
                          onClick={() => setPath((current) => [...current, node])}
                        >
                          打开
                        </Button>
                      ) : (
                        <Button
                          type="link"
                          disabled={node.fileStatus !== 'ACTIVE'}
                          onClick={() => selectImage(node)}
                        >
                          选择
                        </Button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </Spin>
          </>
        )}
      </Modal>
    </div>
  );
}
