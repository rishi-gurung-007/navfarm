import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Query of the four range reports (trip register, utilisation, estimate vs actual, cost per farm). */
export class RangeQueryDto {
  @ApiPropertyOptional({
    description: 'Company UUID: taken from the workspace when it has one',
  })
  @IsOptional()
  @IsUUID()
  companyId?: string;
  @ApiProperty({ description: 'First day, YYYY-MM-DD' })
  @Matches(DATE)
  from: string;
  @ApiProperty({ description: 'Last day, YYYY-MM-DD' })
  @Matches(DATE)
  to: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() truckId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() routeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() driverId?: string;
  @ApiPropertyOptional({ enum: ['OWN', 'HIRED', 'COLCOM_POOL'] })
  @IsOptional()
  @IsIn(['OWN', 'HIRED', 'COLCOM_POOL'])
  ownership?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() vehicleType?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() farmId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() costType?: string;
}

/** Query of the two due-date reports (maintenance due, document expiry). */
export class DueQueryDto {
  @ApiPropertyOptional({
    description: 'Company UUID: taken from the workspace when it has one',
  })
  @IsOptional()
  @IsUUID()
  companyId?: string;
  @ApiPropertyOptional({
    description: 'Look-ahead in days, 0 to 365 (default 30)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  withinDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsUUID() truckId?: string;
  @ApiPropertyOptional({ enum: ['OWN', 'HIRED', 'COLCOM_POOL'] })
  @IsOptional()
  @IsIn(['OWN', 'HIRED', 'COLCOM_POOL'])
  ownership?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() state?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() documentType?: string;
}
