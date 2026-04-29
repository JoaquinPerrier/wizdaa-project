import { IsNotEmpty, IsString } from 'class-validator';

export class RefreshBalanceDto {
  @IsString()
  @IsNotEmpty()
  employeeId: string;

  @IsString()
  @IsNotEmpty()
  locationId: string;
}
