import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { BalanceService } from './balance.service';
import { TimeOffBalance } from '../entities/time-off-balance.entity';
import { HcmClientService } from '../hcm-client/hcm-client.service';

const mockRepo = () => ({
  findOne: jest.fn(),
  save: jest.fn(),
  create: jest.fn(),
});

const mockHcmClient = () => ({
  getBalance: jest.fn(),
});

describe('BalanceService', () => {
  let service: BalanceService;
  let repo: ReturnType<typeof mockRepo>;
  let hcmClient: ReturnType<typeof mockHcmClient>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BalanceService,
        { provide: getRepositoryToken(TimeOffBalance), useFactory: mockRepo },
        { provide: HcmClientService, useFactory: mockHcmClient },
      ],
    }).compile();

    service = module.get(BalanceService);
    repo = module.get(getRepositoryToken(TimeOffBalance));
    hcmClient = module.get(HcmClientService);
  });

  describe('getLocalBalance', () => {
    it('should return the balance record when found', async () => {
      const record = { id: 1, employeeId: 'emp-1', locationId: 'loc-us', balance: 10 };
      repo.findOne.mockResolvedValue(record);

      const result = await service.getLocalBalance('emp-1', 'loc-us');
      expect(result).toEqual(record);
      expect(repo.findOne).toHaveBeenCalledWith({ where: { employeeId: 'emp-1', locationId: 'loc-us' } });
    });

    it('should throw NotFoundException when no record exists', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.getLocalBalance('emp-x', 'loc-y')).rejects.toThrow(NotFoundException);
    });
  });

  describe('refreshFromHcm', () => {
    it('should update existing balance from HCM', async () => {
      const existing = { id: 1, employeeId: 'emp-1', locationId: 'loc-us', balance: 8, lastSyncedAt: null };
      hcmClient.getBalance.mockResolvedValue({ employeeId: 'emp-1', locationId: 'loc-us', balance: 12 });
      repo.findOne.mockResolvedValue(existing);
      repo.save.mockResolvedValue({ ...existing, balance: 12 });

      const result = await service.refreshFromHcm('emp-1', 'loc-us');
      expect(result.balance).toBe(12);
      expect(repo.save).toHaveBeenCalled();
    });

    it('should create a new record if none exists', async () => {
      hcmClient.getBalance.mockResolvedValue({ employeeId: 'emp-new', locationId: 'loc-us', balance: 5 });
      repo.findOne.mockResolvedValue(null);
      const newRecord = { employeeId: 'emp-new', locationId: 'loc-us', balance: 5 };
      repo.create.mockReturnValue(newRecord);
      repo.save.mockResolvedValue({ id: 2, ...newRecord });

      const result = await service.refreshFromHcm('emp-new', 'loc-us');
      expect(result.balance).toBe(5);
    });
  });

  describe('debitBalance', () => {
    it('should debit the balance when sufficient', async () => {
      const record = { id: 1, employeeId: 'emp-1', locationId: 'loc-us', balance: 10 };
      repo.findOne.mockResolvedValue(record);
      repo.save.mockResolvedValue({ ...record, balance: 7 });

      await service.debitBalance('emp-1', 'loc-us', 3);
      expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ balance: 7 }));
    });

    it('should throw UnprocessableEntityException when balance is insufficient', async () => {
      repo.findOne.mockResolvedValue({ id: 1, balance: 2 });
      await expect(service.debitBalance('emp-1', 'loc-us', 5)).rejects.toThrow(
        UnprocessableEntityException,
      );
    });

    it('should throw NotFoundException when balance record does not exist', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.debitBalance('emp-1', 'loc-us', 1)).rejects.toThrow(NotFoundException);
    });
  });

  describe('creditBalance', () => {
    it('should credit the balance when record exists', async () => {
      const record = { id: 1, employeeId: 'emp-1', locationId: 'loc-us', balance: 5 };
      repo.findOne.mockResolvedValue(record);
      repo.save.mockResolvedValue({ ...record, balance: 8 });

      await service.creditBalance('emp-1', 'loc-us', 3);
      expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ balance: 8 }));
    });

    it('should do nothing when balance record does not exist', async () => {
      repo.findOne.mockResolvedValue(null);
      await service.creditBalance('emp-x', 'loc-y', 5);
      expect(repo.save).not.toHaveBeenCalled();
    });
  });

  describe('upsertBalance', () => {
    it('should update existing balance', async () => {
      const existing = { id: 1, employeeId: 'emp-1', locationId: 'loc-us', balance: 5 };
      repo.findOne.mockResolvedValue(existing);
      repo.save.mockResolvedValue({ ...existing, balance: 20 });

      await service.upsertBalance('emp-1', 'loc-us', 20);
      expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ balance: 20 }));
    });

    it('should create record when none exists', async () => {
      repo.findOne.mockResolvedValue(null);
      const newRecord = { employeeId: 'emp-2', locationId: 'loc-eu', balance: 7 };
      repo.create.mockReturnValue(newRecord);
      repo.save.mockResolvedValue({ id: 3, ...newRecord });

      await service.upsertBalance('emp-2', 'loc-eu', 7);
      expect(repo.create).toHaveBeenCalled();
      expect(repo.save).toHaveBeenCalled();
    });
  });
});
