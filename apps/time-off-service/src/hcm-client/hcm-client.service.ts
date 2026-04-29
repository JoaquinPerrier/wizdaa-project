import { Injectable, Logger } from '@nestjs/common';
import axios, { AxiosInstance, AxiosError } from 'axios';

export interface HcmBalance {
  employeeId: string;
  locationId: string;
  balance: number;
}

@Injectable()
export class HcmClientService {
  private readonly logger = new Logger(HcmClientService.name);
  private readonly client: AxiosInstance;

  constructor() {
    this.client = axios.create({
      baseURL: process.env.HCM_BASE_URL || 'http://localhost:3001',
      timeout: 5000,
    });
  }

  async getBalance(employeeId: string, locationId: string): Promise<HcmBalance> {
    try {
      const response = await this.client.get(`/hcm/balance/${employeeId}/${locationId}`);
      return response.data;
    } catch (err) {
      throw this.wrapError(err);
    }
  }

  async submitTimeOff(
    employeeId: string,
    locationId: string,
    days: number,
    idempotencyKey: string,
  ): Promise<void> {
    try {
      await this.client.post('/hcm/time-off', {
        employeeId,
        locationId,
        days,
        idempotencyKey,
      });
    } catch (err) {
      throw this.wrapError(err);
    }
  }

  async getBatch(): Promise<HcmBalance[]> {
    try {
      const response = await this.client.get('/hcm/batch');
      return response.data;
    } catch (err) {
      throw this.wrapError(err);
    }
  }

  private wrapError(err: AxiosError | Error): Error {
    if (axios.isAxiosError(err)) {
      const message =
        (err.response?.data as any)?.message ||
        (typeof err.response?.data === 'string' ? err.response.data : null) ||
        err.message;
      const wrapped = new Error(message);
      (wrapped as any).response = err.response;
      (wrapped as any).status = err.response?.status;
      return wrapped;
    }
    return err;
  }
}
