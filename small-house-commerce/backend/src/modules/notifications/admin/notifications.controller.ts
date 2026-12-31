import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../auth/current-user.decorator.js';
import { JwtAuthGuard, type RequestUser } from '../../auth/jwt-auth.guard.js';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe.js';
import {
  markActivitiesReadSchema,
  type MarkActivitiesReadDto,
} from '../dto/mark-activities-read.dto.js';
import { NotificationsService } from '../notifications.service.js';

@Controller('admin/notifications')
@UseGuards(JwtAuthGuard)
export class AdminNotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  notifications(@CurrentUser() user: RequestUser) {
    return this.notificationsService.notifications(user.userId);
  }

  @Get('activities')
  @Header('Cache-Control', 'private, no-store')
  activities(@CurrentUser() user: RequestUser) {
    return this.notificationsService.activities(user.userId);
  }

  @Post('activities/read')
  @HttpCode(HttpStatus.OK)
  markActivitiesRead(
    @CurrentUser() user: RequestUser,
    @Body(new ZodValidationPipe(markActivitiesReadSchema))
    input: MarkActivitiesReadDto,
  ) {
    return this.notificationsService.markActivitiesRead(user.userId, input);
  }
}
