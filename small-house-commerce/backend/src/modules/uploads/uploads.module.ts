import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AdminUploadsController } from './admin/uploads.controller.js';
import { UploadsService } from './uploads.service.js';
import { VideoTranscoderService } from './video-transcoder.service.js';
import { ProductMediaOptimizerService } from './product-media-optimizer.service.js';

@Module({
  imports: [AuthModule],
  controllers: [AdminUploadsController],
  providers: [VideoTranscoderService, ProductMediaOptimizerService, UploadsService],
  exports: [VideoTranscoderService, ProductMediaOptimizerService, UploadsService],
})
export class UploadsModule {}
