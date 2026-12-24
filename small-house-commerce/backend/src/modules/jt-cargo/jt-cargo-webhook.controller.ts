import {
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  JtCargoCallbackService,
  type JtCargoCallbackHeaders,
} from './jt-cargo-callback.service.js';

function header(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

@Controller('webhooks/jt-cargo')
export class JtCargoWebhookController {
  constructor(private readonly callbacks: JtCargoCallbackService) {}

  @Post('order-status')
  @HttpCode(HttpStatus.OK)
  orderStatus(@Req() request: Request) {
    return this.receive(request, (headers, body) =>
      this.callbacks.orderStatus(headers, body),
    );
  }

  @Post('logistics')
  @HttpCode(HttpStatus.OK)
  logistics(@Req() request: Request) {
    return this.receive(request, (headers, body) =>
      this.callbacks.logistics(headers, body),
    );
  }

  @Post('settlement')
  @HttpCode(HttpStatus.OK)
  settlement(@Req() request: Request) {
    return this.receive(request, (headers, body) =>
      this.callbacks.settlement(headers, body),
    );
  }

  private async receive(
    request: Request,
    handler: (
      headers: JtCargoCallbackHeaders,
      bizContent: string,
    ) => Promise<unknown>,
  ) {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const bizContent =
      typeof body.bizContent === 'string'
        ? body.bizContent
        : JSON.stringify(body);
    await handler(
      {
        apiAccount:
          header(request.headers['apiaccount']) ??
          header(request.headers['api-account']),
        digest: header(request.headers.digest),
        timestamp: header(request.headers.timestamp),
      },
      bizContent,
    );
    return { code: '1', msg: 'success', data: 'SUCCESS' };
  }
}
