import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { SyncService } from './sync.service';
import { SyncLog, SyncStatus, SyncType } from '../entities/sync-log.entity';
import { BalanceService } from '../balance/balance.service';
import { HcmClientService } from '../hcm-client/hcm-client.service';

const mockRepo = () => ({
  create: jest.fn(),
  save: jest.fn(),
});

const mockBalanceService = () => ({
  upsertBalance: jest.fn(),
  refreshFromHcm: jest.fn(),
});

const mockHcmClient = () => ({
  getBatch: jest.fn(),
});

describe('SyncService', () => {
  let service: SyncService;
  let repo: ReturnType<typeof mockRepo>;
  let balanceService: ReturnType<typeof mockBalanceService>;
  let hcmClient: ReturnType<typeof mockHcmClient>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SyncService,
        { provide: getRepositoryToken(SyncLog), useFactory: mockRepo },
        { provide: BalanceService, useFactory: mockBalanceService },
        { provide: HcmClientService, useFactory: mockHcmClient },
      ],
    }).compile();

    service = module.get(SyncService);
    repo = module.get(getRepositoryToken(SyncLog));
    balanceService = module.get(BalanceService);
    hcmClient = module.get(HcmClientService);

    repo.create.mockImplementation((data) => data);
    repo.save.mockResolvedValue({});
  });

  describe('runBatchSync', () => {
    it('should sync all records from HCM and log SUCCESS', async () => {
      hcmClient.getBatch.mockResolvedValue([
        { employeeId: 'emp-1', locationId: 'loc-us', balance: 10 },
        { employeeId: 'emp-2', locationId: 'loc-us', balance: 5 },
      ]);
      balanceService.upsertBalance.mockResolvedValue(undefined);

      const result = await service.runBatchSync();

      expect(result.synced).toBe(2);
      expect(result.errors).toBe(0);
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ type: SyncType.BATCH, status: SyncStatus.SUCCESS }),
      );
    });

    it('should log PARTIAL when some records fail to upsert', async () => {
      hcmClient.getBatch.mockResolvedValue([
        { employeeId: 'emp-1', locationId: 'loc-us', balance: 10 },
        { employeeId: 'bad-emp', locationId: 'loc-xx', balance: 0 },
      ]);
      balanceService.upsertBalance
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('DB error'));

      const result = await service.runBatchSync();

      expect(result.synced).toBe(1);
      expect(result.errors).toBe(1);
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: SyncStatus.PARTIAL }),
      );
    });

    it('should log FAILURE and rethrow when HCM batch call fails', async () => {
      hcmClient.getBatch.mockRejectedValue(new Error('HCM down'));

      await expect(service.runBatchSync()).rejects.toThrow('HCM down');
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ type: SyncType.BATCH, status: SyncStatus.FAILURE }),
      );
    });
  });

  describe('refreshSingleEmployee', () => {
    it('should refresh and log REALTIME SUCCESS', async () => {
      balanceService.refreshFromHcm.mockResolvedValue({ balance: 7 });

      const result = await service.refreshSingleEmployee('emp-1', 'loc-us');

      expect(result.balance).toBe(7);
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ type: SyncType.REALTIME, status: SyncStatus.SUCCESS }),
      );
    });

    it('should log REALTIME FAILURE and rethrow when HCM is unreachable', async () => {
      balanceService.refreshFromHcm.mockRejectedValue(new Error('Timeout'));

      await expect(service.refreshSingleEmployee('emp-1', 'loc-us')).rejects.toThrow('Timeout');
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ type: SyncType.REALTIME, status: SyncStatus.FAILURE }),
      );
    });
  });

  describe('handleWebhook', () => {
    it('should upsert balance and log WEBHOOK SUCCESS', async () => {
      balanceService.upsertBalance.mockResolvedValue(undefined);

      await service.handleWebhook({
        employeeId: 'emp-1',
        locationId: 'loc-us',
        balance: 15,
        eventType: 'ANNIVERSARY_BONUS',
      });

      expect(balanceService.upsertBalance).toHaveBeenCalledWith('emp-1', 'loc-us', 15);
      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ type: SyncType.WEBHOOK, status: SyncStatus.SUCCESS }),
      );
    });

    it('should log WEBHOOK FAILURE when upsert throws', async () => {
      balanceService.upsertBalance.mockRejectedValue(new Error('DB locked'));

      await expect(
        service.handleWebhook({
          employeeId: 'emp-1',
          locationId: 'loc-us',
          balance: 15,
          eventType: 'ANNIVERSARY_BONUS',
        }),
      ).rejects.toThrow('DB locked');

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({ type: SyncType.WEBHOOK, status: SyncStatus.FAILURE }),
      );
    });
  });
});
