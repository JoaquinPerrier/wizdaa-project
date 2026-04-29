import { IsNotEmpty, IsNumber, IsString } from 'class-validator';

export class WebhookDto {
  @IsString()
  @IsNotEmpty()
  employeeId: string;

  @IsString()
  @IsNotEmpty()
  locationId: string;

  @IsNumber()
  balance: number;

  @IsString()
  @IsNotEmpty()
  eventType: string;
}
