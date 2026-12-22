import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as lark from '@larksuiteoapi/node-sdk';
import { OnEvent } from '@nestjs/event-emitter';
import { createHash } from 'node:crypto';
import {
  IntegrationChangeEvent,
  INTEGRATION_EVENT_PATTERNS,
  IntegrationsService,
  IntegrationValues,
} from '@/admin/integrations';
import { LarkClientNotConfiguredException } from '../exceptions';

@Injectable()
export class LarkClient implements OnModuleInit {
  private readonly logger = new Logger(LarkClient.name);
  public client: lark.Client;
  public wsClient: lark.WSClient;
  public isConfigured = false;
  public orgId: string | null = null;
  private readonly orgClients = new Map<
    string,
    { fingerprint: string; client: lark.Client }
  >();

  constructor(private readonly integrationsService: IntegrationsService) {
    this.setupClients(undefined, false);
  }

  async onModuleInit() {
    const { value, orgId } =
      await this.integrationsService.getEffectiveConfig('lark');
    this.orgId = orgId;
    this.setupClients(value, true);
    if (this.isConfigured) {
      this.logger.log('Lark client initialized successfully');
    }
  }

  @OnEvent(INTEGRATION_EVENT_PATTERNS.LARK_UPDATED)
  handleConfigUpdated(event: IntegrationChangeEvent) {
    this.orgClients.delete(event.orgId);
    if (this.orgId && event.orgId !== this.orgId) return;
    this.orgId = event.orgId;
    this.setupClients(event.value, true);
    this.logger.log('Lark client updated from config event');
  }

  @OnEvent(INTEGRATION_EVENT_PATTERNS.LARK_DELETED)
  handleConfigDeleted(event: IntegrationChangeEvent) {
    this.orgClients.delete(event.orgId);
    if (this.orgId && event.orgId !== this.orgId) return;
    this.orgId = null;
    this.setupClients(event.value, true);
    this.logger.log('Lark client reset from config delete event');
  }

  private setupClients(value?: IntegrationValues, notifyWarn = true) {
    const appId = String(value?.appId ?? '').trim();
    const appSecret = String(value?.appSecret ?? '').trim();
    this.isConfigured = Boolean(appId && appSecret);

    if (!this.isConfigured && notifyWarn) {
      this.logger.warn(
        'Lark credentials are not configured or incomplete. Lark API calls will fail.',
      );
    }

    this.client = new lark.Client({ appId, appSecret });
    this.wsClient = new lark.WSClient({ appId, appSecret });
  }

  assertConfigured(): void {
    if (!this.isConfigured) {
      throw new LarkClientNotConfiguredException();
    }
  }

  /** Create or reuse the Feishu app-identity client configured for this organization. */
  async getClientForOrg(orgId: string): Promise<lark.Client> {
    const { value, configured } =
      await this.integrationsService.getEffectiveConfig(orgId, 'lark');
    const appId = String(value.appId ?? '').trim();
    const appSecret = String(value.appSecret ?? '').trim();
    if (!configured || !appId || !appSecret) {
      throw new LarkClientNotConfiguredException(
        '当前组织未配置飞书企业应用，请先在组织集成设置中配置 App ID 和 App Secret',
      );
    }

    const fingerprint = createHash('sha256')
      .update(appId)
      .update('\0')
      .update(appSecret)
      .digest('hex');
    const cached = this.orgClients.get(orgId);
    if (cached?.fingerprint === fingerprint) return cached.client;

    const client = new lark.Client({ appId, appSecret });
    this.orgClients.set(orgId, { fingerprint, client });
    return client;
  }
}
