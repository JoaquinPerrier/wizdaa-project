import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';

export interface BalanceRecord {
  employeeId: string;
  locationId: string;
  balance: number;
}

@Injectable()
export class HcmService {
  private balances: Map<string, number> = new Map();
  private validPairs: Set<string> = new Set();
  private chaosMode = false;
  private chaosFailureRate = 0.3;

  constructor() {
    this.seed();
  }

  private key(employeeId: string, locationId: string): string {
    return `${employeeId}::${locationId}`;
  }

  private seed() {
    const initialData: BalanceRecord[] = [
      { employeeId: 'emp-1', locationId: 'loc-us', balance: 10 },
      { employeeId: 'emp-2', locationId: 'loc-us', balance: 5 },
      { employeeId: 'emp-3', locationId: 'loc-eu', balance: 15 },
      { employeeId: 'emp-1', locationId: 'loc-eu', balance: 8 },
    ];
    for (const record of initialData) {
      const k = this.key(record.employeeId, record.locationId);
      this.balances.set(k, record.balance);
      this.validPairs.add(k);
    }
  }

  reset() {
    this.balances.clear();
    this.validPairs.clear();
    this.chaosMode = false;
    this.seed();
  }

  private maybeChaos() {
    if (this.chaosMode && Math.random() < this.chaosFailureRate) {
      throw new Error('HCM chaos mode: simulated failure');
    }
  }

  getBalance(employeeId: string, locationId: string): BalanceRecord {
    this.maybeChaos();
    const k = this.key(employeeId, locationId);
    if (!this.validPairs.has(k)) {
      throw new NotFoundException(`No HCM record for employee=${employeeId} location=${locationId}`);
    }
    return { employeeId, locationId, balance: this.balances.get(k) };
  }

  submitTimeOff(employeeId: string, locationId: string, days: number, idempotencyKey?: string): void {
    this.maybeChaos();
    const k = this.key(employeeId, locationId);
    if (!this.validPairs.has(k)) {
      throw new NotFoundException(`Invalid dimension combination: employee=${employeeId} location=${locationId}`);
    }
    const current = this.balances.get(k);
    if (current < days) {
      throw new UnprocessableEntityException(
        `Insufficient balance in HCM: have ${current}, requested ${days}`,
      );
    }
    this.balances.set(k, current - days);
  }

  restoreBalance(employeeId: string, locationId: string, days: number): void {
    const k = this.key(employeeId, locationId);
    if (!this.validPairs.has(k)) return;
    const current = this.balances.get(k) || 0;
    this.balances.set(k, current + days);
  }

  getBatch(): BalanceRecord[] {
    this.maybeChaos();
    const result: BalanceRecord[] = [];
    for (const [k, balance] of this.balances.entries()) {
      const [employeeId, locationId] = k.split('::');
      result.push({ employeeId, locationId, balance });
    }
    return result;
  }

  setBalance(employeeId: string, locationId: string, balance: number): void {
    const k = this.key(employeeId, locationId);
    this.balances.set(k, balance);
    this.validPairs.add(k);
  }

  triggerBonus(employeeId: string, locationId: string, bonusDays: number): void {
    const k = this.key(employeeId, locationId);
    if (!this.validPairs.has(k)) {
      throw new NotFoundException(`No HCM record for employee=${employeeId} location=${locationId}`);
    }
    const current = this.balances.get(k) || 0;
    this.balances.set(k, current + bonusDays);
  }

  setChaos(enabled: boolean, failureRate?: number): void {
    this.chaosMode = enabled;
    if (failureRate !== undefined) {
      this.chaosFailureRate = failureRate;
    }
  }
}
