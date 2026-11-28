import { IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';

export class UpdateCampaignPrefixesDto {
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(300)
  campaign_prefixes?: string | null;
}
