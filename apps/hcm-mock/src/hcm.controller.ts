import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { HcmService } from './hcm.service';

class SubmitTimeOffDto {
  employeeId: string;
  locationId: string;
  days: number;
  idempotencyKey?: string;
}

class SetBalanceDto {
  employeeId: string;
  locationId: string;
  balance: number;
}

class TriggerBonusDto {
  employeeId: string;
  locationId: string;
  bonusDays: number;
}

class ChaosDto {
  enabled: boolean;
  failureRate?: number;
}

@Controller('hcm')
export class HcmController {
  constructor(private readonly hcmService: HcmService) {}

  @Get('balance/:employeeId/:locationId')
  getBalance(
    @Param('employeeId') employeeId: string,
    @Param('locationId') locationId: string,
  ) {
    try {
      return this.hcmService.getBalance(employeeId, locationId);
    } catch (err) {
      throw new HttpException(err.message, err.status || HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }

  @Post('time-off')
  @HttpCode(200)
  submitTimeOff(@Body() dto: SubmitTimeOffDto) {
    try {
      this.hcmService.submitTimeOff(dto.employeeId, dto.locationId, dto.days, dto.idempotencyKey);
      return { success: true, message: 'Time-off submitted successfully' };
    } catch (err) {
      throw new HttpException(err.message, err.status || HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }

  @Get('batch')
  getBatch() {
    try {
      return this.hcmService.getBatch();
    } catch (err) {
      throw new HttpException(err.message, err.status || HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }

  @Post('admin/set-balance')
  @HttpCode(200)
  setBalance(@Body() dto: SetBalanceDto) {
    this.hcmService.setBalance(dto.employeeId, dto.locationId, dto.balance);
    return { success: true };
  }

  @Post('admin/trigger-bonus')
  @HttpCode(200)
  triggerBonus(@Body() dto: TriggerBonusDto) {
    try {
      this.hcmService.triggerBonus(dto.employeeId, dto.locationId, dto.bonusDays);
      return { success: true };
    } catch (err) {
      throw new HttpException(err.message, err.status || HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }

  @Post('admin/chaos')
  @HttpCode(200)
  setChaos(@Body() dto: ChaosDto) {
    this.hcmService.setChaos(dto.enabled, dto.failureRate);
    return { success: true, chaosEnabled: dto.enabled };
  }

  @Post('admin/reset')
  @HttpCode(200)
  reset() {
    this.hcmService.reset();
    return { success: true, message: 'HCM state reset to seed data' };
  }
}
