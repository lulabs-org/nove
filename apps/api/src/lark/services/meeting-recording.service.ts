import { Injectable, Logger } from '@nestjs/common';
import { text } from 'node:stream/consumers';
import { LarkClient } from '../client/lark.client';

/**
 * 飞书会议录制文件信息接口
 */
export interface MinuteFile {
  url?: string;
  duration?: string;
}

/**
 * 获取会议录制文件响应接口
 */
export interface GetMinuteResponse {
  recording?: MinuteFile;
}

@Injectable()
export class MinuteService {
  private readonly logger = new Logger(MinuteService.name);

  constructor(private readonly larkClient: LarkClient) {}

  /**
   * 获取飞书会议录制文件信息
   * @param meetingId 会议ID
   */
  async getMinuteInfo(meetingId: string): Promise<GetMinuteResponse> {
    this.larkClient.assertConfigured();

    try {
      // 直接调用 VC 接口，SDK 自动管理 token
      const response = await this.larkClient.client.vc.v1.meetingRecording.get({
        path: { meeting_id: meetingId },
      });

      // this.logger.debug(`Meeting recording retrieved for ${meetingId}`);

      // 给默认值，确保返回值不为 undefined
      return response.data ?? {};
    } catch (error: any) {
      this.logger.error('Failed to get meeting recording', error);
      throw error;
    }
  }

  /**
   * Fetches the Feishu Minutes transcript with the organization's app identity.
   * Feishu still enforces the app's approved scopes and data access range.
   */
  async getTranscript(minuteToken: string, orgId: string): Promise<string> {
    const client = await this.larkClient.getClientForOrg(orgId);
    const result = await client.minutes.v1.minuteTranscript.get({
      path: { minute_token: minuteToken },
      params: {
        need_speaker: true,
        need_timestamp: true,
        file_format: 'txt',
      },
    });
    return text(result.getReadableStream());
  }
}
