import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { TimeOffService } from './time-off.service';
import { TimeOffRequest, RequestStatus } from '../entities/time-off-request.entity';
import { BalanceService } from '../balance/balance.service';
import { HcmClientService } from '../hcm-client/hcm-client.service';

const mockRepo = () => ({
  findOne: jest.fn(),
  save: jest.fn(),
  create: jest.fn(),
});

const mockBalanceService = () => ({
  upsertBalance: jest.fn(),
  debitBalance: jest.fn(),
  creditBalance: jest.fn(),
});

const mockHcmClient = () => ({
  getBalance: jest.fn(),
  submitTimeOff: jest.fn(),
});

describe('TimeOffService', () => {
  let service: TimeOffService;
  let repo: ReturnType<typeof mockRepo>;
  let balanceService: ReturnType<typeof mockBalanceService>;
  let hcmClient: ReturnType<typeof mockHcmClient>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TimeOffService,
        { provide: getRepositoryToken(TimeOffRequest), useFactory: mockRepo },
        { provide: BalanceService, useFactory: mockBalanceService },
        { provide: HcmClientService, useFactory: mockHcmClient },
      ],
    }).compile();

    service = module.get(TimeOffService);
    repo = module.get(getRepositoryToken(TimeOffRequest));
    balanceService = module.get(BalanceService);
    hcmClient = module.get(HcmClientService);
  });

  const makeRequest = (overrides = {}): TimeOffRequest => ({
    id: 1,
    employeeId: 'emp-1',
    locationId: 'loc-us',
    days: 2,
    status: RequestStatus.PENDING,
    idempotencyKey: 'some-key',
    createdAt: new Date(),
    resolvedAt: null,
    ...overrides,
  });

  describe('createRequest — happy path', () => {
    it('should create a PENDING request when HCM accepts', async () => {
      hcmClient.getBalance.mockResolvedValue({ balance: 10 });
      balanceService.upsertBalance.mockResolvedValue(undefined);
      balanceService.debitBalance.mockResolvedValue(undefined);
      const savedReq = makeRequest();
      repo.create.mockReturnValue(savedReq);
      repo.save.mockResolvedValue(savedReq);
      hcmClient.submitTimeOff.mockResolvedValue(undefined);

      const result = await service.createRequest({ employeeId: 'emp-1', locationId: 'loc-us', days: 2 });

      expect(result.status).toBe(RequestStatus.PENDING);
      expect(balanceService.debitBalance).toHaveBeenCalledWith('emp-1', 'loc-us', 2);
      expect(hcmClient.submitTimeOff).toHaveBeenCalled();
    });
  });

  describe('createRequest — insufficient balance (local check)', () => {
    it('should throw UnprocessableEntityException before calling HCM submit when balance is too low', async () => {
      hcmClient.getBalance.mockResolvedValue({ balance: 1 });
      balanceService.upsertBalance.mockResolvedValue(undefined);

      await expect(
        service.createRequest({ employeeId: 'emp-1', locationId: 'loc-us', days: 5 }),
      ).rejects.toThrow(UnprocessableEntityException);

      expect(hcmClient.submitTimeOff).not.toHaveBeenCalled();
    });
  });

  describe('createRequest — HCM real-time fetch fails', () => {
    it('should throw UnprocessableEntityException when HCM is unreachable', async () => {
      hcmClient.getBalance.mockRejectedValue(new Error('Connection refused'));

      await expect(
        service.createRequest({ employeeId: 'emp-1', locationId: 'loc-us', days: 2 }),
      ).rejects.toThrow(UnprocessableEntityException);
    });
  });

  describe('createRequest — HCM submission fails (rollback)', () => {
    it('should rollback local debit and cancel request when HCM rejects', async () => {
      hcmClient.getBalance.mockResolvedValue({ balance: 10 });
      balanceService.upsertBalance.mockResolvedValue(undefined);
      balanceService.debitBalance.mockResolvedValue(undefined);
      const savedReq = makeRequest();
      repo.create.mockReturnValue(savedReq);
      repo.save.mockResolvedValue(savedReq);
      const hcmError: any = new Error('Insufficient balance in HCM');
      hcmError.response = { data: 'Insufficient balance in HCM' };
      hcmClient.submitTimeOff.mockRejectedValue(hcmError);

      await expect(
        service.createRequest({ employeeId: 'emp-1', locationId: 'loc-us', days: 2 }),
      ).rejects.toThrow(UnprocessableEntityException);

      expect(balanceService.creditBalance).toHaveBeenCalledWith('emp-1', 'loc-us', 2);
    });
  });

  describe('getRequest', () => {
    it('should return the request when found', async () => {
      const req = makeRequest();
      repo.findOne.mockResolvedValue(req);
      const result = await service.getRequest(1);
      expect(result.id).toBe(1);
    });

    it('should throw NotFoundException when not found', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.getRequest(999)).rejects.toThrow(NotFoundException);
    });
  });

  describe('approveRequest', () => {
    it('should approve a PENDING request', async () => {
      const req = makeRequest({ status: RequestStatus.PENDING });
      repo.findOne.mockResolvedValue(req);
      repo.save.mockResolvedValue({ ...req, status: RequestStatus.APPROVED });

      const result = await service.approveRequest(1);
      expect(result.status).toBe(RequestStatus.APPROVED);
    });

    it('should throw ConflictException when already approved', async () => {
      repo.findOne.mockResolvedValue(makeRequest({ status: RequestStatus.APPROVED }));
      await expect(service.approveRequest(1)).rejects.toThrow(ConflictException);
    });

    it('should throw NotFoundException when not found', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.approveRequest(99)).rejects.toThrow(NotFoundException);
    });
  });

  describe('rejectRequest', () => {
    it('should reject a PENDING request and restore balance', async () => {
      const req = makeRequest({ status: RequestStatus.PENDING, days: 3 });
      repo.findOne.mockResolvedValue(req);
      balanceService.creditBalance.mockResolvedValue(undefined);
      repo.save.mockResolvedValue({ ...req, status: RequestStatus.REJECTED });

      const result = await service.rejectRequest(1);
      expect(result.status).toBe(RequestStatus.REJECTED);
      expect(balanceService.creditBalance).toHaveBeenCalledWith('emp-1', 'loc-us', 3);
    });

    it('should throw ConflictException when already rejected', async () => {
      repo.findOne.mockResolvedValue(makeRequest({ status: RequestStatus.REJECTED }));
      await expect(service.rejectRequest(1)).rejects.toThrow(ConflictException);
    });
  });
});
