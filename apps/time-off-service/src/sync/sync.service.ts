import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SyncLog, SyncStatus, SyncType } from '../entities/sync-log.entity';
import { BalanceService } from '../balance/balance.service';
import { HcmClientService } from '../hcm-client/hcm-client.service';

export interface WebhookPayload {
  employeeId: string;
  locationId: string;
  balance: number;
  eventType: string;
}

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(
    @InjectRepository(SyncLog)
    private readonly syncLogRepo: Repository<SyncLog>,
    private readonly balanceService: BalanceService,
    private readonly hcmClient: HcmClientService,
  ) {}

  @Cron(process.env.SYNC_CRON_INTERVAL || CronExpression.EVERY_10_MINUTES)
  async runBatchSync(): Promise<{ synced: number; errors: number }> {
    this.logger.log('Starting batch sync from HCM');
    const result = { synced: 0, errors: 0, discrepancies: [] };

    try {
      const corpus = await this.hcmClient.getBatch();
      for (const record of corpus) {
        try {
          await this.balanceService.upsertBalance(
            record.employeeId,
            record.locationId,
            record.balance,
          );
          result.synced++;
        } catch (err) {
          this.logger.error(
            `Failed to upsert balance for emp=${record.employeeId} loc=${record.locationId}: ${err.message}`,
          );
          result.errors++;
        }
      }
      await this.writeLog(
        SyncType.BATCH,
        result.errors === 0 ? SyncStatus.SUCCESS : SyncStatus.PARTIAL,
        result,
      );
      this.logger.log(`Batch sync complete: synced=${result.synced} errors=${result.errors}`);
      return result;
    } catch (err) {
      this.logger.error(`Batch sync failed: ${err.message}`);
      await this.writeLog(SyncType.BATCH, SyncStatus.FAILURE, { error: err.message });
      throw err;
    }
  }

  async refreshSingleEmployee(
    employeeId: string,
    locationId: string,
  ): Promise<{ balance: number }> {
    try {
      const updated = await this.balanceService.refreshFromHcm(employeeId, locationId);
      await this.writeLog(SyncType.REALTIME, SyncStatus.SUCCESS, { employeeId, locationId });
      return { balance: updated.balance };
    } catch (err) {
      await this.writeLog(SyncType.REALTIME, SyncStatus.FAILURE, {
        employeeId,
        locationId,
        error: err.message,
      });
      throw err;
    }
  }

  async handleWebhook(payload: WebhookPayload): Promise<void> {
    this.logger.log(
      `Webhook received: emp=${payload.employeeId} loc=${payload.locationId} balance=${payload.balance} event=${payload.eventType}`,
    );
    try {
      await this.balanceService.upsertBalance(
        payload.employeeId,
        payload.locationId,
        payload.balance,
      );
      await this.writeLog(SyncType.WEBHOOK, SyncStatus.SUCCESS, payload);
    } catch (err) {
      this.logger.error(`Webhook processing failed: ${err.message}`);
      await this.writeLog(SyncType.WEBHOOK, SyncStatus.FAILURE, {
        ...payload,
        error: err.message,
      });
      throw err;
    }
  }

  private async writeLog(type: SyncType, status: SyncStatus, details: object): Promise<void> {
    const log = this.syncLogRepo.create({
      type,
      status,
      details: JSON.stringify(details),
    });
    await this.syncLogRepo.save(log);
  }
}
