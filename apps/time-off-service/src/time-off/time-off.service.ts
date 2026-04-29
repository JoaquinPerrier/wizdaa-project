import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { RequestStatus, TimeOffRequest } from '../entities/time-off-request.entity';
import { BalanceService } from '../balance/balance.service';
import { HcmClientService } from '../hcm-client/hcm-client.service';
import { CreateRequestDto } from './dto/create-request.dto';

@Injectable()
export class TimeOffService {
  private readonly logger = new Logger(TimeOffService.name);

  constructor(
    @InjectRepository(TimeOffRequest)
    private readonly requestRepo: Repository<TimeOffRequest>,
    private readonly balanceService: BalanceService,
    private readonly hcmClient: HcmClientService,
  ) {}

  async createRequest(dto: CreateRequestDto): Promise<TimeOffRequest> {
    const { employeeId, locationId, days } = dto;

    // Step 1: fetch fresh balance from HCM (defensive sync before check)
    let hcmBalance: number;
    try {
      const hcmData = await this.hcmClient.getBalance(employeeId, locationId);
      hcmBalance = hcmData.balance;
      // Bring local cache in sync with what HCM just said
      await this.balanceService.upsertBalance(employeeId, locationId, hcmBalance);
    } catch (err) {
      this.logger.error(`Failed to fetch HCM balance: ${err.message}`);
      throw new UnprocessableEntityException(
        `Unable to verify balance with HCM: ${err.message}`,
      );
    }

    // Step 2: defensive local check (FR-6: do not rely solely on HCM)
    if (hcmBalance < days) {
      throw new UnprocessableEntityException(
        `Insufficient balance: have ${hcmBalance} days, requested ${days}`,
      );
    }

    // Step 3: optimistic local debit
    await this.balanceService.debitBalance(employeeId, locationId, days);

    const idempotencyKey = uuidv4();
    let request = this.requestRepo.create({
      employeeId,
      locationId,
      days,
      status: RequestStatus.PENDING,
      idempotencyKey,
    });
    request = await this.requestRepo.save(request);

    // Step 4: submit to HCM
    try {
      await this.hcmClient.submitTimeOff(employeeId, locationId, days, idempotencyKey);
    } catch (err) {
      this.logger.error(`HCM submission failed: ${err.message}. Rolling back local debit.`);
      // Rollback
      await this.balanceService.creditBalance(employeeId, locationId, days);
      request.status = RequestStatus.CANCELLED;
      request.resolvedAt = new Date();
      await this.requestRepo.save(request);

      throw new UnprocessableEntityException(
        `HCM rejected the request: ${err.response?.data || err.message}`,
      );
    }

    return request;
  }

  async getRequest(id: number): Promise<TimeOffRequest> {
    const request = await this.requestRepo.findOne({ where: { id } });
    if (!request) {
      throw new NotFoundException(`Request #${id} not found`);
    }
    return request;
  }

  async approveRequest(id: number): Promise<TimeOffRequest> {
    const request = await this.requestRepo.findOne({ where: { id } });
    if (!request) {
      throw new NotFoundException(`Request #${id} not found`);
    }
    if (request.status !== RequestStatus.PENDING) {
      throw new ConflictException(
        `Request #${id} cannot be approved: current status is ${request.status}`,
      );
    }
    request.status = RequestStatus.APPROVED;
    request.resolvedAt = new Date();
    return this.requestRepo.save(request);
  }

  async rejectRequest(id: number): Promise<TimeOffRequest> {
    const request = await this.requestRepo.findOne({ where: { id } });
    if (!request) {
      throw new NotFoundException(`Request #${id} not found`);
    }
    if (request.status !== RequestStatus.PENDING) {
      throw new ConflictException(
        `Request #${id} cannot be rejected: current status is ${request.status}`,
      );
    }
    // Restore balance on rejection
    await this.balanceService.creditBalance(request.employeeId, request.locationId, request.days);
    request.status = RequestStatus.REJECTED;
    request.resolvedAt = new Date();
    return this.requestRepo.save(request);
  }
}
