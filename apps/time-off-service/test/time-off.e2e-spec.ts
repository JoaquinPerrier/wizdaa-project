import { Test, TestingModule } from '@nestjs/testing';
import {
  INestApplication, ValidationPipe, Controller, Get, Post, Body, Param,
  HttpCode, Injectable, Module, NotFoundException, UnprocessableEntityException,
} from '@nestjs/common';
import * as request from 'supertest';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';

// ---------------------------------------------------------------------------
// Embedded HCM Mock (self-contained, no cross-package import needed)
// ---------------------------------------------------------------------------

interface BalanceRecord {
  employeeId: string;
  locationId: string;
  balance: number;
}

@Injectable()
class EmbeddedHcmService {
  private balances = new Map<string, number>();
  private validPairs = new Set<string>();

  constructor() {
    this.seed();
  }

  private key(employeeId: string, locationId: string) {
    return `${employeeId}::${locationId}`;
  }

  seed() {
    const initial: BalanceRecord[] = [
      { employeeId: 'emp-1', locationId: 'loc-us', balance: 10 },
      { employeeId: 'emp-2', locationId: 'loc-us', balance: 5 },
      { employeeId: 'emp-3', locationId: 'loc-eu', balance: 15 },
      { employeeId: 'emp-1', locationId: 'loc-eu', balance: 8 },
    ];
    this.balances.clear();
    this.validPairs.clear();
    for (const r of initial) {
      const k = this.key(r.employeeId, r.locationId);
      this.balances.set(k, r.balance);
      this.validPairs.add(k);
    }
  }

  getBalance(employeeId: string, locationId: string) {
    const k = this.key(employeeId, locationId);
    if (!this.validPairs.has(k)) return null;
    return { employeeId, locationId, balance: this.balances.get(k) };
  }

  submitTimeOff(employeeId: string, locationId: string, days: number): { success: boolean; error?: string; status?: number } {
    const k = this.key(employeeId, locationId);
    if (!this.validPairs.has(k)) return { success: false, error: 'Invalid dimensions', status: 404 };
    const current = this.balances.get(k);
    if (current < days) return { success: false, error: `Insufficient balance in HCM: have ${current}, requested ${days}`, status: 422 };
    this.balances.set(k, current - days);
    return { success: true };
  }

  getBatch(): BalanceRecord[] {
    const result: BalanceRecord[] = [];
    for (const [k, balance] of this.balances.entries()) {
      const [employeeId, locationId] = k.split('::');
      result.push({ employeeId, locationId, balance });
    }
    return result;
  }

  setBalance(employeeId: string, locationId: string, balance: number) {
    const k = this.key(employeeId, locationId);
    this.balances.set(k, balance);
    this.validPairs.add(k);
  }

  triggerBonus(employeeId: string, locationId: string, bonusDays: number) {
    const k = this.key(employeeId, locationId);
    const current = this.balances.get(k) || 0;
    this.balances.set(k, current + bonusDays);
  }
}

@Controller('hcm')
class EmbeddedHcmController {
  constructor(private readonly svc: EmbeddedHcmService) {}

  @Get('balance/:employeeId/:locationId')
  getBalance(@Param('employeeId') emp: string, @Param('locationId') loc: string) {
    const result = this.svc.getBalance(emp, loc);
    if (!result) throw new NotFoundException(`No HCM record for employee=${emp} location=${loc}`);
    return result;
  }

  @Post('time-off')
  @HttpCode(200)
  submitTimeOff(@Body() body: any) {
    const result = this.svc.submitTimeOff(body.employeeId, body.locationId, body.days);
    if (!result.success) {
      if (result.status === 404) throw new NotFoundException(result.error);
      throw new UnprocessableEntityException(result.error);
    }
    return result;
  }

  @Get('batch')
  getBatch() {
    return this.svc.getBatch();
  }

  @Post('admin/set-balance')
  @HttpCode(200)
  setBalance(@Body() body: any) {
    this.svc.setBalance(body.employeeId, body.locationId, body.balance);
    return { success: true };
  }

  @Post('admin/trigger-bonus')
  @HttpCode(200)
  triggerBonus(@Body() body: any) {
    this.svc.triggerBonus(body.employeeId, body.locationId, body.bonusDays);
    return { success: true };
  }

  @Post('admin/reset')
  @HttpCode(200)
  reset() {
    this.svc.seed();
    return { success: true };
  }
}

@Module({
  controllers: [EmbeddedHcmController],
  providers: [EmbeddedHcmService],
})
class EmbeddedHcmModule {}

// ---------------------------------------------------------------------------
// Test Setup
// ---------------------------------------------------------------------------

const HCM_PORT = 3099;

let app: INestApplication;
let hcmApp: INestApplication;

async function apiCall(method: 'get' | 'post', path: string, body?: any) {
  const http = await import('http');
  return new Promise<any>((resolve, reject) => {
    const data = body ? JSON.stringify(body) : undefined;
    const opts = {
      hostname: 'localhost',
      port: HCM_PORT,
      path,
      method: method.toUpperCase(),
      headers: {
        'Content-Type': 'application/json',
        ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
      },
    };
    const req = http.request(opts, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve(JSON.parse(body || '{}')));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

beforeAll(async () => {
  hcmApp = await NestFactory.create(EmbeddedHcmModule, { logger: false });
  await hcmApp.listen(HCM_PORT);

  process.env.HCM_BASE_URL = `http://localhost:${HCM_PORT}`;
  process.env.DB_PATH = ':memory:';

  const moduleFixture: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  app = moduleFixture.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.init();
}, 30000);

afterAll(async () => {
  await app?.close();
  await hcmApp?.close();
});

beforeEach(async () => {
  await apiCall('post', '/hcm/admin/reset');
});

// ---------------------------------------------------------------------------
// Scenario 1: Happy path
// ---------------------------------------------------------------------------
describe('Scenario 1: Happy path', () => {
  it('should create a PENDING request and debit the local balance', async () => {
    await request(app.getHttpServer()).post('/time-off/sync/batch').expect(200);

    const before = await request(app.getHttpServer())
      .get('/time-off/balance/emp-1/loc-us')
      .expect(200);
    expect(before.body.balance).toBe(10);

    const res = await request(app.getHttpServer())
      .post('/time-off/requests')
      .send({ employeeId: 'emp-1', locationId: 'loc-us', days: 2 })
      .expect(201);

    expect(res.body.status).toBe('PENDING');
    expect(res.body.days).toBe(2);

    const after = await request(app.getHttpServer())
      .get('/time-off/balance/emp-1/loc-us')
      .expect(200);
    expect(after.body.balance).toBe(8);
  });
});

// ---------------------------------------------------------------------------
// Scenario 2: Insufficient balance detected locally
// ---------------------------------------------------------------------------
describe('Scenario 2: Insufficient balance (local check)', () => {
  it('should return 422 when HCM reports insufficient balance', async () => {
    await apiCall('post', '/hcm/admin/set-balance', { employeeId: 'emp-1', locationId: 'loc-us', balance: 1 });

    const res = await request(app.getHttpServer())
      .post('/time-off/requests')
      .send({ employeeId: 'emp-1', locationId: 'loc-us', days: 5 })
      .expect(422);

    expect(res.body.message).toMatch(/insufficient/i);
  });
});

// ---------------------------------------------------------------------------
// Scenario 3: HCM balance drained externally — local check catches it
// ---------------------------------------------------------------------------
describe('Scenario 3: Balance drained externally before request', () => {
  it('should return 422 when HCM has insufficient balance for a stale local record', async () => {
    // Set both to 5 and sync locally
    await apiCall('post', '/hcm/admin/set-balance', { employeeId: 'emp-1', locationId: 'loc-us', balance: 5 });
    await request(app.getHttpServer())
      .post('/time-off/balance/refresh')
      .send({ employeeId: 'emp-1', locationId: 'loc-us' })
      .expect(200);

    // HCM balance drained externally
    await apiCall('post', '/hcm/admin/set-balance', { employeeId: 'emp-1', locationId: 'loc-us', balance: 0 });

    const res = await request(app.getHttpServer())
      .post('/time-off/requests')
      .send({ employeeId: 'emp-1', locationId: 'loc-us', days: 3 })
      .expect(422);

    expect(res.body.message).toMatch(/insufficient/i);

    // Local balance should have been updated to 0 (fresh fetch from HCM)
    const balance = await request(app.getHttpServer())
      .get('/time-off/balance/emp-1/loc-us')
      .expect(200);
    expect(balance.body.balance).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Scenario 4: Invalid employee/location combination
// ---------------------------------------------------------------------------
describe('Scenario 4: Invalid dimension combination', () => {
  it('should return 422 for a non-existent employee/location pair', async () => {
    const res = await request(app.getHttpServer())
      .post('/time-off/requests')
      .send({ employeeId: 'emp-999', locationId: 'loc-nonexistent', days: 1 })
      .expect(422);

    expect(res.body.message).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Scenario 5: Manager approves a PENDING request
// ---------------------------------------------------------------------------
describe('Scenario 5: Manager approves request', () => {
  it('should set status to APPROVED', async () => {
    await apiCall('post', '/hcm/admin/set-balance', { employeeId: 'emp-1', locationId: 'loc-us', balance: 10 });

    const createRes = await request(app.getHttpServer())
      .post('/time-off/requests')
      .send({ employeeId: 'emp-1', locationId: 'loc-us', days: 2 })
      .expect(201);

    const id = createRes.body.id;

    const approveRes = await request(app.getHttpServer())
      .patch(`/time-off/requests/${id}/approve`)
      .expect(200);

    expect(approveRes.body.status).toBe('APPROVED');
    expect(approveRes.body.resolvedAt).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Scenario 6: Manager rejects request — balance is restored
// ---------------------------------------------------------------------------
describe('Scenario 6: Manager rejects request, balance restored', () => {
  it('should set status to REJECTED and restore the debited balance', async () => {
    await apiCall('post', '/hcm/admin/set-balance', { employeeId: 'emp-1', locationId: 'loc-us', balance: 10 });
    await request(app.getHttpServer())
      .post('/time-off/balance/refresh')
      .send({ employeeId: 'emp-1', locationId: 'loc-us' });

    const createRes = await request(app.getHttpServer())
      .post('/time-off/requests')
      .send({ employeeId: 'emp-1', locationId: 'loc-us', days: 3 })
      .expect(201);

    const id = createRes.body.id;

    const balAfterRequest = await request(app.getHttpServer())
      .get('/time-off/balance/emp-1/loc-us')
      .expect(200);
    expect(balAfterRequest.body.balance).toBe(7);

    const rejectRes = await request(app.getHttpServer())
      .patch(`/time-off/requests/${id}/reject`)
      .expect(200);
    expect(rejectRes.body.status).toBe('REJECTED');

    const balAfterReject = await request(app.getHttpServer())
      .get('/time-off/balance/emp-1/loc-us')
      .expect(200);
    expect(balAfterReject.body.balance).toBe(10);
  });
});

// ---------------------------------------------------------------------------
// Scenario 7: Batch sync updates local balances from HCM
// ---------------------------------------------------------------------------
describe('Scenario 7: Batch sync updates local balances', () => {
  it('should overwrite local balances with HCM corpus after batch sync', async () => {
    await apiCall('post', '/hcm/admin/set-balance', { employeeId: 'emp-1', locationId: 'loc-us', balance: 99 });

    await request(app.getHttpServer()).post('/time-off/sync/batch').expect(200);

    const balance = await request(app.getHttpServer())
      .get('/time-off/balance/emp-1/loc-us')
      .expect(200);
    expect(balance.body.balance).toBe(99);
  });
});

// ---------------------------------------------------------------------------
// Scenario 8: Anniversary bonus in HCM detected by batch sync
// ---------------------------------------------------------------------------
describe('Scenario 8: Anniversary bonus detected by batch sync', () => {
  it('should reflect bonus balance after batch sync', async () => {
    await apiCall('post', '/hcm/admin/set-balance', { employeeId: 'emp-2', locationId: 'loc-us', balance: 5 });
    await request(app.getHttpServer()).post('/time-off/sync/batch').expect(200);

    const balBefore = await request(app.getHttpServer())
      .get('/time-off/balance/emp-2/loc-us')
      .expect(200);
    expect(balBefore.body.balance).toBe(5);

    // HCM independently credits a work-anniversary bonus
    await apiCall('post', '/hcm/admin/trigger-bonus', { employeeId: 'emp-2', locationId: 'loc-us', bonusDays: 3 });

    // Run batch sync — ReadyOn should now reflect the bonus
    await request(app.getHttpServer()).post('/time-off/sync/batch').expect(200);

    const balAfter = await request(app.getHttpServer())
      .get('/time-off/balance/emp-2/loc-us')
      .expect(200);
    expect(balAfter.body.balance).toBe(8);
  });
});

// ---------------------------------------------------------------------------
// Scenario 9: Webhook updates local balance immediately
// ---------------------------------------------------------------------------
describe('Scenario 9: Webhook updates balance immediately', () => {
  it('should update local balance when HCM webhook is received', async () => {
    await apiCall('post', '/hcm/admin/set-balance', { employeeId: 'emp-1', locationId: 'loc-us', balance: 10 });
    await request(app.getHttpServer())
      .post('/time-off/balance/refresh')
      .send({ employeeId: 'emp-1', locationId: 'loc-us' });

    await request(app.getHttpServer())
      .post('/time-off/webhook')
      .send({
        employeeId: 'emp-1',
        locationId: 'loc-us',
        balance: 15,
        eventType: 'ANNIVERSARY_BONUS',
      })
      .expect(200);

    const balance = await request(app.getHttpServer())
      .get('/time-off/balance/emp-1/loc-us')
      .expect(200);
    expect(balance.body.balance).toBe(15);
  });
});

// ---------------------------------------------------------------------------
// Scenario 10: Idempotency — double approval returns 409
// ---------------------------------------------------------------------------
describe('Scenario 10: Idempotency — double approval', () => {
  it('should return 409 when approving an already-approved request', async () => {
    await apiCall('post', '/hcm/admin/set-balance', { employeeId: 'emp-1', locationId: 'loc-us', balance: 10 });

    const createRes = await request(app.getHttpServer())
      .post('/time-off/requests')
      .send({ employeeId: 'emp-1', locationId: 'loc-us', days: 1 })
      .expect(201);

    const id = createRes.body.id;

    await request(app.getHttpServer())
      .patch(`/time-off/requests/${id}/approve`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/time-off/requests/${id}/approve`)
      .expect(409);
  });
});

// ---------------------------------------------------------------------------
// Scenario 11: Input validation
// ---------------------------------------------------------------------------
describe('Scenario 11: Input validation', () => {
  it('should return 400 when days is missing', async () => {
    await request(app.getHttpServer())
      .post('/time-off/requests')
      .send({ employeeId: 'emp-1', locationId: 'loc-us' })
      .expect(400);
  });

  it('should return 400 when days is 0', async () => {
    await request(app.getHttpServer())
      .post('/time-off/requests')
      .send({ employeeId: 'emp-1', locationId: 'loc-us', days: 0 })
      .expect(400);
  });

  it('should return 400 when employeeId is missing', async () => {
    await request(app.getHttpServer())
      .post('/time-off/requests')
      .send({ locationId: 'loc-us', days: 2 })
      .expect(400);
  });
});

// ---------------------------------------------------------------------------
// Scenario 12: Concurrent requests do not exceed balance
// ---------------------------------------------------------------------------
describe('Scenario 12: Concurrent requests respect balance', () => {
  it('should not allow two simultaneous requests to together exceed available balance', async () => {
    await apiCall('post', '/hcm/admin/set-balance', { employeeId: 'emp-3', locationId: 'loc-eu', balance: 3 });
    await request(app.getHttpServer())
      .post('/time-off/balance/refresh')
      .send({ employeeId: 'emp-3', locationId: 'loc-eu' });

    const [res1, res2] = await Promise.all([
      request(app.getHttpServer())
        .post('/time-off/requests')
        .send({ employeeId: 'emp-3', locationId: 'loc-eu', days: 2 }),
      request(app.getHttpServer())
        .post('/time-off/requests')
        .send({ employeeId: 'emp-3', locationId: 'loc-eu', days: 2 }),
    ]);

    const statuses = [res1.status, res2.status];
    // At most one should succeed; SQLite serializes writes so at least one must fail
    const successes = statuses.filter((s) => s === 201).length;
    expect(successes).toBeLessThanOrEqual(1);

    const balance = await request(app.getHttpServer())
      .get('/time-off/balance/emp-3/loc-eu')
      .expect(200);
    // Balance must never go negative
    expect(balance.body.balance).toBeGreaterThanOrEqual(0);
  });
});
