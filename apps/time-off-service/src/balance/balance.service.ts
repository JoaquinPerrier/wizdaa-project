import {
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TimeOffBalance } from '../entities/time-off-balance.entity';
import { HcmClientService } from '../hcm-client/hcm-client.service';

@Injectable()
export class BalanceService {
  private readonly logger = new Logger(BalanceService.name);

  constructor(
    @InjectRepository(TimeOffBalance)
    private readonly balanceRepo: Repository<TimeOffBalance>,
    private readonly hcmClient: HcmClientService,
  ) {}

  async getLocalBalance(employeeId: string, locationId: string): Promise<TimeOffBalance> {
    const record = await this.balanceRepo.findOne({
      where: { employeeId, locationId },
    });
    if (!record) {
      throw new NotFoundException(
        `No local balance found for employee=${employeeId} location=${locationId}`,
      );
    }
    return record;
  }

  async refreshFromHcm(employeeId: string, locationId: string): Promise<TimeOffBalance> {
    const hcmData = await this.hcmClient.getBalance(employeeId, locationId);
    const existing = await this.balanceRepo.findOne({ where: { employeeId, locationId } });
    if (existing) {
      const previousBalance = existing.balance;
      existing.balance = hcmData.balance;
      existing.lastSyncedAt = new Date();
      if (Math.abs(previousBalance - hcmData.balance) > 0.01) {
        this.logger.warn(
          `Balance discrepancy detected for emp=${employeeId} loc=${locationId}: local=${previousBalance} hcm=${hcmData.balance}`,
        );
      }
      return this.balanceRepo.save(existing);
    }
    const newRecord = this.balanceRepo.create({
      employeeId,
      locationId,
      balance: hcmData.balance,
      lastSyncedAt: new Date(),
    });
    return this.balanceRepo.save(newRecord);
  }

  async debitBalance(employeeId: string, locationId: string, days: number): Promise<void> {
    const record = await this.balanceRepo.findOne({ where: { employeeId, locationId } });
    if (!record) {
      throw new NotFoundException(`Balance record not found`);
    }
    if (record.balance < days) {
      throw new UnprocessableEntityException(
        `Insufficient local balance: have ${record.balance}, requested ${days}`,
      );
    }
    record.balance = record.balance - days;
    await this.balanceRepo.save(record);
  }

  async creditBalance(employeeId: string, locationId: string, days: number): Promise<void> {
    const record = await this.balanceRepo.findOne({ where: { employeeId, locationId } });
    if (!record) return;
    record.balance = record.balance + days;
    await this.balanceRepo.save(record);
  }

  async upsertBalance(employeeId: string, locationId: string, balance: number): Promise<void> {
    const existing = await this.balanceRepo.findOne({ where: { employeeId, locationId } });
    if (existing) {
      existing.balance = balance;
      existing.lastSyncedAt = new Date();
      await this.balanceRepo.save(existing);
    } else {
      await this.balanceRepo.save(
        this.balanceRepo.create({ employeeId, locationId, balance, lastSyncedAt: new Date() }),
      );
    }
  }
}
