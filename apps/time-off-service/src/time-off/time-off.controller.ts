import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { TimeOffService } from './time-off.service';
import { BalanceService } from '../balance/balance.service';
import { SyncService } from '../sync/sync.service';
import { CreateRequestDto } from './dto/create-request.dto';
import { RefreshBalanceDto } from './dto/refresh-balance.dto';
import { WebhookDto } from './dto/webhook.dto';

@Controller()
export class TimeOffController {
  constructor(
    private readonly timeOffService: TimeOffService,
    private readonly balanceService: BalanceService,
    private readonly syncService: SyncService,
  ) {}

  // --- Time-off requests ---

  @Post('time-off/requests')
  createRequest(@Body() dto: CreateRequestDto) {
    return this.timeOffService.createRequest(dto);
  }

  @Get('time-off/requests/:id')
  getRequest(@Param('id', ParseIntPipe) id: number) {
    return this.timeOffService.getRequest(id);
  }

  @Patch('time-off/requests/:id/approve')
  @HttpCode(200)
  approveRequest(@Param('id', ParseIntPipe) id: number) {
    return this.timeOffService.approveRequest(id);
  }

  @Patch('time-off/requests/:id/reject')
  @HttpCode(200)
  rejectRequest(@Param('id', ParseIntPipe) id: number) {
    return this.timeOffService.rejectRequest(id);
  }

  // --- Balance ---

  @Get('time-off/balance/:employeeId/:locationId')
  getBalance(
    @Param('employeeId') employeeId: string,
    @Param('locationId') locationId: string,
  ) {
    return this.balanceService.getLocalBalance(employeeId, locationId);
  }

  @Post('time-off/balance/refresh')
  @HttpCode(200)
  refreshBalance(@Body() dto: RefreshBalanceDto) {
    return this.syncService.refreshSingleEmployee(dto.employeeId, dto.locationId);
  }

  // --- Sync ---

  @Post('time-off/sync/batch')
  @HttpCode(200)
  triggerBatchSync() {
    return this.syncService.runBatchSync();
  }

  // --- Webhook ---

  @Post('time-off/webhook')
  @HttpCode(200)
  handleWebhook(@Body() dto: WebhookDto) {
    return this.syncService.handleWebhook(dto);
  }
}
